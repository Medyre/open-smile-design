/**
 * The crowns' meshes made ready for the GPU: a library crown or a generated one (`crownShape.ts`) packed into
 * buffers with its thickness along the line of sight, and kept in a small cache. Used by `crownRender.ts`.
 */
import { NATURAL_SHAPE_FIELDS } from "../library/naturalLibrary";
import type { Fdi } from "../core/fdi";
import type { CrownFamily, ToothDesign } from "../core/view";
import {
  isNaturalCrownFormId,
  isUserCrownFormId,
  naturalCrownForm,
} from "../library";
import { userCrownPreview } from "../library/runtimeCatalogue";
import {
  createCrownForm,
  createCrownFormFromRecord,
  filterVestibularTriangles,
  isCrownFdi,
  type CrownForm,
} from "../teeth";
import {
  viewThickness,
} from "./restorationOptics";
import { EDGE_SAMPLE_X } from "./portraitCentralProjection";
import { type ToothClass } from "./teeth2d";
import { generatedCrownMesh, resolveCrownSource, unrotateFromView, type GeneratedCrownMesh } from "./crownShape";
import { type GlRenderer } from "./crownRender";

export type MeshSource = Pick<CrownForm, "vertices" | "triangles" | "parameters"> & {
  /** The crown already generated under its outline (`crownShape.ts`): drawn as it is, closed. */
  readonly generated?: GeneratedCrownMesh;
};

export type PackedMesh = {
  readonly vbo: WebGLBuffer;
  readonly ibo: WebGLBuffer;
  readonly indexCount: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly midX: number;
  readonly midZ: number;
  /** Compact 2D convex hull of `(x - midX, z - midZ)` for exact rotated X bounds. */
  readonly xzHull: readonly (readonly [number, number])[];
  readonly incisalEdge?: readonly [number, number];
  readonly depthMm: number;
  readonly isUserMesh: boolean;
  /** Labio-lingual thickness along the line of sight per vertex, mm (`withThickness`). */
  readonly tbo?: WebGLBuffer;
  /** Crown length, cervical to incisal, mm. */
  readonly lengthMm?: number;
};

export const MAX_CACHED_MESHES = 72;

/** Andrew's monotone chain 2D convex hull on `(dx, dz)` points. */
export function convexHull2d(points: readonly (readonly [number, number])[]): readonly (readonly [number, number])[] {
  if (points.length <= 3) return points;
  const sorted = [...points].sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
  const cross2 = (o: readonly [number, number], a: readonly [number, number], b: readonly [number, number]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: (readonly [number, number])[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross2(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: (readonly [number, number])[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i]!;
    while (upper.length >= 2 && cross2(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

export function rotatedBoundsX(
  hull: readonly (readonly [number, number])[],
  yawRad: number,
): readonly [number, number] {
  const cy = Math.cos(yawRad);
  const sy = Math.sin(yawRad);
  let lo = Infinity;
  let hi = -Infinity;
  for (const [dx, dz] of hull) {
    const rx = dx * cy - dz * sy;
    if (rx < lo) lo = rx;
    if (rx > hi) hi = rx;
  }
  return lo < hi ? [lo, hi] : [-0.5, 0.5];
}

export function packMesh(
  gl: WebGL2RenderingContext,
  source: MeshSource,
  isUserMesh: boolean,
  cls: ToothClass,
  yawRad: number,
  torqueRad: number,
): PackedMesh | null {
  const { vertices, triangles } = source;
  const vCount = vertices.length;
  const tCount = triangles.length;
  if (vCount < 3 || tCount < 1) return null;
  if (source.generated) return packGeneratedMesh(gl, source.generated, isUserMesh, yawRad, torqueRad);

  let fullMinZ = Infinity;
  let fullMaxZ = -Infinity;
  for (let i = 0; i < vCount; i++) {
    const z = vertices[i]![2];
    if (z < fullMinZ) fullMinZ = z;
    if (z > fullMaxZ) fullMaxZ = z;
  }
  const fullMidZ = (fullMinZ + fullMaxZ) * 0.5;

  // Render only the camera-facing vestibular (labial/buccal) wall on full-3D scan
  // meshes at their true arch turn angle so canines and premolars rotate naturally
  // along the dental arch without exposing palatal cusps or mesial cut borders,
  // while smooth normals are still computed over the full 360° surface.
  const renderTriangles = isUserMesh ? filterVestibularTriangles(vertices, triangles, cls, yawRad) : triangles;
  const usedVertex = new Uint8Array(vCount);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let t = 0; t < renderTriangles.length; t++) {
    const [ia, ib, ic] = renderTriangles[t]!;
    for (const idx of [ia, ib, ic]) {
      if (usedVertex[idx]) continue;
      usedVertex[idx] = 1;
      const [x, y, z] = vertices[idx]!;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
  }
  if (!Number.isFinite(minX)) return null;
  const spanX = Math.max(1e-4, maxX - minX);
  const spanY = Math.max(1e-4, maxY - minY);
  const midX = (minX + maxX) * 0.5;
  const midZ = (minZ + maxZ) * 0.5;

  const xzPoints: (readonly [number, number])[] = [];
  for (let i = 0; i < vCount; i++) {
    if (!usedVertex[i]) continue;
    const [x, , z] = vertices[i]!;
    xzPoints.push([x - midX, z - midZ]);
  }
  const xzHull = convexHull2d(xzPoints);
  const incisalEdge = cls === "central" ? (() => {
    const [left, right] = rotatedBoundsX(xzHull, yawRad);
    const cy = Math.cos(yawRad), sy = Math.sin(yawRad);
    const ct = Math.cos(torqueRad), st = Math.sin(torqueRad);
    const midY = (minY + maxY) * 0.5;
    const corners = vertices.map(([x, y, z]) => {
      const dy = y - midY, dz = z - midZ;
      const rx = (x - midX) * cy - (-dy * st + dz * ct) * sy;
      const ry = dy * ct + dz * st + midY;
      return { x: (rx - left) / (right - left), y: Math.max(0, Math.min(1, (ry - minY) / spanY)) };
    });
    const edge: [number, number] = [-Infinity, -Infinity];
    for (const triangle of renderTriangles) {
      for (let side = 0; side < 3; side++) {
        const a = corners[triangle[side]!]!, b = corners[triangle[(side + 1) % 3]!]!;
        EDGE_SAMPLE_X.forEach((x, i) => {
          if (!(a.x <= x && x < b.x) && !(b.x <= x && x < a.x)) return;
          const y = a.y + (x - a.x) / (b.x - a.x) * (b.y - a.y);
          edge[i] = Math.max(edge[i]!, y);
        });
      }
    }
    return edge.every(Number.isFinite) ? edge : undefined;
  })() : undefined;

  // Weld duplicate vertices (e.g. STL triangle soups) into spatial buckets so
  // area-weighted vertex normals are smooth across shared edges.
  const bucketOfVertex = new Int32Array(vCount);
  const bucketMap = new Map<string, number>();
  let bucketCount = 0;
  for (let i = 0; i < vCount; i++) {
    const [x, y, z] = vertices[i]!;
    const key = `${Math.round(x * 500)},${Math.round(y * 500)},${Math.round(z * 500)}`;
    let bid = bucketMap.get(key);
    if (bid === undefined) {
      bid = bucketCount++;
      bucketMap.set(key, bid);
    }
    bucketOfVertex[i] = bid;
  }

  // Area-weighted smooth vertex normals accumulated over the full 360° mesh
  const bucketNormals = new Float32Array(bucketCount * 3);
  for (let t = 0; t < tCount; t++) {
    const [ia, ib, ic] = triangles[t]!;
    const a = vertices[ia]!;
    const b = vertices[ib]!;
    const c = vertices[ic]!;
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const ba = bucketOfVertex[ia]! * 3;
    const bb = bucketOfVertex[ib]! * 3;
    const bc = bucketOfVertex[ic]! * 3;
    bucketNormals[ba]! += nx;
    bucketNormals[ba + 1]! += ny;
    bucketNormals[ba + 2]! += nz;
    bucketNormals[bb]! += nx;
    bucketNormals[bb + 1]! += ny;
    bucketNormals[bb + 2]! += nz;
    bucketNormals[bc]! += nx;
    bucketNormals[bc + 1]! += ny;
    bucketNormals[bc + 2]! += nz;
  }

  const indices = new Uint32Array(renderTriangles.length * 3);
  for (let t = 0; t < renderTriangles.length; t++) {
    const [ia, ib, ic] = renderTriangles[t]!;
    indices[t * 3] = ia;
    indices[t * 3 + 1] = ib;
    indices[t * 3 + 2] = ic;
  }

  // Ensure labial-side vertices (z < fullMidZ) face outward toward -Z (viewer)
  let labialNzSum = 0;
  for (let i = 0; i < vCount; i++) {
    if (vertices[i]![2] < fullMidZ) {
      labialNzSum += bucketNormals[bucketOfVertex[i]! * 3 + 2]!;
    }
  }
  const flipSign = labialNzSum > 0 ? -1 : 1;

  // Interleaved: pos(3) + norm(3) + uv(2) = 8 floats/vertex
  const data = new Float32Array(vCount * 8);
  for (let i = 0; i < vCount; i++) {
    const [x, y, z] = vertices[i]!;
    const bi = bucketOfVertex[i]! * 3;
    let nx = bucketNormals[bi]! * flipSign;
    let ny = bucketNormals[bi + 1]! * flipSign;
    let nz = bucketNormals[bi + 2]! * flipSign;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-8) {
      nx /= len;
      ny /= len;
      nz /= len;
    } else {
      nx = 0;
      ny = 0;
      nz = -1;
    }
    const base = i * 8;
    data[base] = x;
    data[base + 1] = y;
    data[base + 2] = z;
    data[base + 3] = nx;
    data[base + 4] = ny;
    data[base + 5] = nz;
    data[base + 6] = (x - minX) / spanX - 0.5;
    data[base + 7] = (y - minY) / spanY;
  }

  const vbo = gl.createBuffer();
  const ibo = gl.createBuffer();
  if (!vbo || !ibo) {
    if (vbo) gl.deleteBuffer(vbo);
    if (ibo) gl.deleteBuffer(ibo);
    return null;
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);

  return {
    vbo,
    ibo,
    indexCount: indices.length,
    minX,
    maxX,
    minY,
    maxY,
    midX,
    midZ,
    xzHull,
    incisalEdge,
    depthMm: Math.max(1, maxZ - minZ),
    isUserMesh,
  };
}

/**
 * A crown generated under its outline (`crownShape.ts`) is already where it is
 * drawn: x and y across and down the tooth's frame (0..1), depth in mm. The
 * vertex shader turns and inclines every crown and then maps its turned
 * bounds onto the frame; here the positions and normals are turned back by
 * the same rotation, and the bounds given as exactly 0..1, so the shader puts
 * each vertex where it was generated. The whole closed mesh is drawn.
 */
export function packGeneratedMesh(
  gl: WebGL2RenderingContext,
  mesh: GeneratedCrownMesh,
  isUserMesh: boolean,
  yawRad: number,
  torqueRad: number,
): PackedMesh | null {
  const vCount = mesh.view.length / 3;
  if (vCount < 3 || mesh.triangles.length < 1) return null;
  // The shader's pivot: x about 0, y about the middle of [minY, maxY] = 0.5, z about 0.
  const data = new Float32Array(vCount * 8);
  for (let i = 0; i < vCount; i++) {
    const x = mesh.view[i * 3]!, y = mesh.view[i * 3 + 1]!, z = mesh.view[i * 3 + 2]!;
    const [px, py, pz] = unrotateFromView(x, y - 0.5, z, yawRad, torqueRad);
    // Normals: the shader takes (x along v, y along u, z) and turns them by the same rotation.
    const [nx, ny, nz] = unrotateFromView(mesh.normals[i * 3]!, mesh.normals[i * 3 + 1]!, mesh.normals[i * 3 + 2]!, yawRad, torqueRad);
    const base = i * 8;
    data[base] = px;
    data[base + 1] = py + 0.5;
    data[base + 2] = pz;
    data[base + 3] = nx;
    data[base + 4] = ny;
    data[base + 5] = nz;
    // Across the tooth: its own width where the crown is seen turned and in part behind its neighbour (a body),
    // else the box's. Measured on the box, a body's ridge stood in the middle of what is seen of it and its contact
    // shade on the cut where it goes behind its neighbour.
    data[base + 6] = mesh.across ? mesh.across[i]! : x - 0.5;
    data[base + 7] = y;
  }
  const indices = new Uint32Array(mesh.triangles.length * 3);
  mesh.triangles.forEach(([a, b, c], t) => { indices[t * 3] = a; indices[t * 3 + 1] = b; indices[t * 3 + 2] = c; });
  const vbo = gl.createBuffer();
  const ibo = gl.createBuffer();
  if (!vbo || !ibo) {
    if (vbo) gl.deleteBuffer(vbo);
    if (ibo) gl.deleteBuffer(ibo);
    return null;
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  // `rotatedBoundsX(xzHull, yaw)` of these two points is exactly [0, 1].
  const cy = Math.cos(yawRad), sy = Math.sin(yawRad);
  return {
    vbo, ibo, indexCount: indices.length,
    minX: 0, maxX: 1, minY: 0, maxY: 1, midX: 0, midZ: 0,
    xzHull: [[0, 0], [cy, -sy]],
    depthMm: Math.max(1, mesh.depthMm),
    isUserMesh,
  };
}

/**
 * The crown's thickness along the line of sight at each vertex of the packed
 * buffer, as a second vertex buffer (attribute 3), and its length in mm.
 *
 * A library crown (natural, imported) is a whole crown, palatal surface
 * included, although only its labial wall is drawn: the line of sight is
 * turned back into the crown's own coordinates (the inverse of the shader's
 * torque, then yaw) and followed through the whole mesh. A crown generated
 * under its outline (`crownShape.ts`) is closed and stands in the view frame
 * with depth in mm, so its line of sight is +z. Where the line leaves through
 * an open cervical end, the crown counts as thick.
 */
export function withThickness(
  gl: WebGL2RenderingContext,
  packed: PackedMesh | null,
  mesh: MeshSource,
  yawRad: number,
  torqueRad: number,
): PackedMesh | null {
  if (!packed) return packed;
  let thick: Float32Array;
  let lengthMm: number;
  if (mesh.generated) {
    const g = mesh.generated;
    const n = g.view.length / 3;
    const pts: [number, number, number][] = [];
    for (let i = 0; i < n; i++) pts.push([g.view[i * 3]!, g.view[i * 3 + 1]!, g.view[i * 3 + 2]!]);
    thick = viewThickness(pts, g.triangles, new Uint8Array(n).fill(1), [0, 0, 1]);
    lengthMm = mesh.parameters.lengthMm;
  } else {
    const cy = Math.cos(yawRad), sy = Math.sin(yawRad), ct = Math.cos(torqueRad), st = Math.sin(torqueRad);
    thick = viewThickness(mesh.vertices, mesh.triangles, new Uint8Array(mesh.vertices.length).fill(1), [sy, -st * cy, ct * cy]);
    let lo = Infinity, hi = -Infinity;
    for (const v of mesh.vertices) { lo = Math.min(lo, v[1]); hi = Math.max(hi, v[1]); }
    lengthMm = Number.isFinite(hi - lo) && hi > lo ? hi - lo : mesh.parameters.lengthMm;
  }
  const tbo = gl.createBuffer();
  if (!tbo) return packed;
  gl.bindBuffer(gl.ARRAY_BUFFER, tbo);
  gl.bufferData(gl.ARRAY_BUFFER, thick, gl.STATIC_DRAW);
  return { ...packed, tbo, lengthMm };
}

export function getOrPackCachedMesh(
  r: GlRenderer,
  key: string,
  mesh: MeshSource,
  isUserMesh: boolean,
  cls: ToothClass,
  yawRad: number,
  torqueRad: number,
): PackedMesh | null {
  const fullKey = `${key}:y${Math.round((yawRad * 180) / Math.PI)}:t${torqueRad}`;
  const cached = r.cache.get(fullKey);
  if (cached) return cached;
  if (r.cache.size >= MAX_CACHED_MESHES) {
    const oldestKey = r.cache.keys().next().value;
    if (oldestKey !== undefined) {
      const old = r.cache.get(oldestKey);
      if (old) {
        r.gl.deleteBuffer(old.vbo);
        r.gl.deleteBuffer(old.ibo);
        if (old.tbo) r.gl.deleteBuffer(old.tbo);
      }
      r.cache.delete(oldestKey);
    }
  }
  const packed = withThickness(r.gl, packMesh(r.gl, mesh, isUserMesh, cls, yawRad, torqueRad), mesh, yawRad, torqueRad);
  if (packed) r.cache.set(fullKey, packed);
  return packed;
}

export function resolveMeshForTooth(
  tooth: ToothDesign,
  fallbackFamily: CrownFamily,
): { readonly key: string; readonly mesh: MeshSource; readonly isUserMesh: boolean } | null {
  if (!isCrownFdi(tooth.fdi)) return null;

  // 0. The crown generated under its outline (upper teeth).
  const generated = generatedCrownMesh(tooth, fallbackFamily);
  const source = generated && resolveCrownSource(tooth, fallbackFamily);
  if (generated && source) {
    return { key: generated.key, mesh: { vertices: source.vertices, triangles: source.triangles, parameters: source.parameters, generated }, isUserMesh: source.isUserMesh };
  }

  // 1. Built-in natural crown library (University of Dundee STL crowns)
  if (tooth.form && isNaturalCrownFormId(tooth.form.id)) {
    const naturalForm = naturalCrownForm(tooth.fdi, tooth.form);
    if (naturalForm) {
      const { widthMm, lengthMm, depthMm } = naturalForm.parameters;
      const shape = NATURAL_SHAPE_FIELDS.map(field => naturalForm.parameters[field]).join(":");
      const key = `n:${tooth.form.id}:${widthMm}:${lengthMm}:${depthMm}:${shape}`;
      return { key, mesh: naturalForm, isUserMesh: true };
    }
  }

  // 2. Imported 3D user crown library
  if (tooth.form && isUserCrownFormId(tooth.form.id)) {
    const userForm = userCrownPreview(tooth.fdi as Fdi, tooth.form);
    if (userForm) {
      const { widthMm, lengthMm, depthMm } = userForm.parameters;
      const key = `u:${tooth.form.id}:${widthMm.toFixed(2)}:${lengthMm.toFixed(2)}:${depthMm.toFixed(2)}`;
      return { key, mesh: userForm, isUserMesh: true };
    }
  }

  // 3. Built-in parametric / collection 3D crown
  if (tooth.form) {
    const restored = createCrownFormFromRecord(tooth.fdi, tooth.form);
    if (restored) {
      const p = restored.parameters;
      const key = `b:${tooth.fdi}:${restored.id}:${p.cervicalFullness.toFixed(3)}:${p.incisalRoundness.toFixed(3)}:${p.distalEmbrasure.toFixed(3)}:${p.labialConvexity.toFixed(3)}:${p.lineAngleFullness.toFixed(3)}`;
      return { key, mesh: restored, isUserMesh: false };
    }
  }

  // 4. Fallback default family 3D crown even before user selects a library
  const fallback = createCrownForm(tooth.fdi, { family: fallbackFamily });
  return { key: `f:${tooth.fdi}:${fallbackFamily}`, mesh: fallback, isUserMesh: false };
}
