import { describeFdi, type Fdi } from "../core/fdi";
import type { Matrix4 } from "../core/frames";
import type { ScanMesh } from "../scan";
import { getDefaultCrownParameters, isCrownFdi } from "../teeth";
import { projectUserCrownSilhouette } from "./silhouette";
import {
  MAX_USER_CROWN_PREVIEW_TRIANGLES,
  MAX_USER_CROWN_TRIANGLES,
  SIGNED_AXES,
  type SignedAxis,
  type UserCrownDimensions,
  type UserCrownForm,
  type UserCrownOrientation,
} from "./types";

type Vertex = UserCrownForm["vertices"][number];
type Triangle = UserCrownForm["triangles"][number];
type Geometry = { readonly vertices: readonly Vertex[]; readonly triangles: readonly Triangle[] };
type Axis = { readonly component: 0 | 1 | 2; readonly sign: 1 | -1 };
const AXES = ["x", "y", "z"] as const;

function parseAxis(axis: SignedAxis): Axis {
  if (!SIGNED_AXES.includes(axis)) throw new Error("Choose a signed source axis for the crown.");
  const component = AXES.indexOf(axis[1] as typeof AXES[number]) as Axis["component"];
  return { component, sign: axis[0] === "+" ? 1 : -1 };
}

function sameHand(incisal: Axis, palatal: Axis): Axis {
  if (incisal.component === palatal.component) throw new Error("Incisal and palatal must use different source axes.");
  const component = (3 - incisal.component - palatal.component) as Axis["component"];
  const order = (incisal.component + 1) % 3 === palatal.component ? 1 : -1;
  return { component, sign: (order * incisal.sign * palatal.sign) as Axis["sign"] };
}

function axisBound(mesh: ScanMesh, axis: Axis, bound: "min" | "max") {
  const choice = axis.sign === 1 ? bound : bound === "min" ? "max" : "min";
  return mesh.bounds[choice][AXES[axis.component]] * axis.sign;
}

function validateDimension(value: number): number {
  if (!(value >= 0.1 && value <= 60)) {
    throw new Error("Crown dimensions must be 0.1–60 mm. Check the source units and choose a single crown.");
  }
  return value;
}

export function normalizeUserCrown(mesh: ScanMesh, orientation: UserCrownOrientation) {
  const { mmPerUnit } = orientation;
  if (typeof mmPerUnit !== "number" || !(mmPerUnit >= 1e-6 && mmPerUnit <= 1e3)) {
    throw new Error("Choose a supported conversion from source units to millimetres.");
  }
  const y = parseAxis(orientation.incisal);
  const z = parseAxis(orientation.palatal);
  const x = sameHand(y, z);
  const axes = [x, y, z] as const;
  const spans = axes.map((axis) => validateDimension((axisBound(mesh, axis, "max") - axisBound(mesh, axis, "min")) * mmPerUnit));
  const dimensions = { widthMm: spans[0]!, lengthMm: spans[1]!, depthMm: spans[2]! };

  const triangleCount = mesh.indices.length / 3;
  if (triangleCount > MAX_USER_CROWN_TRIANGLES) throw new Error("The crown has more than 200,000 triangles.");
  const cervicalY = axisBound(mesh, y, "min");
  const rimY = cervicalY + 0.01 * dimensions.lengthMm / mmPerUnit;
  let left = Infinity;
  let right = -Infinity;
  let front = Infinity;
  const coordinate = (vertex: number, axis: Axis) => mesh.positions[vertex * 3 + axis.component]! * axis.sign;
  for (const vertex of mesh.indices) {
    if (coordinate(vertex, y) > rimY) continue;
    const across = coordinate(vertex, x);
    left = Math.min(left, across);
    right = Math.max(right, across);
    front = Math.min(front, coordinate(vertex, z));
  }
  // The input provides no named gingival landmark. Anchor at the center of
  // the cervical slice across X and at the slice's labial surface along Z.
  const origin = [(left / 2 + right / 2), cervicalY, front] as const;
  const row = (axis: Axis, offset: number, reflection = 1) => {
    const coefficients = [0, 0, 0, -offset * mmPerUnit * reflection];
    coefficients[axis.component] = axis.sign * mmPerUnit * reflection;
    return coefficients;
  };
  const toothFromSource = [...row(x, origin[0], orientation.mirror ? -1 : 1), ...row(y, origin[1]), ...row(z, origin[2]), 0, 0, 0, 1] as unknown as Matrix4;
  if (!toothFromSource.every(Number.isFinite)) throw new Error("The crown coordinates exceed the supported range.");

  const vertices: Vertex[] = [];
  const newIndices = new Int32Array(mesh.positions.length / 3).fill(-1);
  const localVertex = (i: number): number => {
    const existing = newIndices[i]!;
    if (existing !== -1) return existing;
    const point = axes.map((axis, j) => (coordinate(i, axis) - origin[j]!) * mmPerUnit) as unknown as Vertex;
    const index = vertices.push(orientation.mirror ? [-point[0], point[1], point[2]] : point) - 1;
    newIndices[i] = index;
    return index;
  };
  const triangles: Triangle[] = [];
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const a = localVertex(mesh.indices[i]!);
    const b = localVertex(mesh.indices[i + 1]!);
    const c = localVertex(mesh.indices[i + 2]!);
    triangles.push(orientation.mirror ? [a, c, b] : [a, b, c]);
  }
  return { vertices, triangles, dimensions, toothFromSource };
}

function clusterMesh({ vertices, triangles }: Geometry, size: number): Geometry {
  type Cell = { x: number; y: number; z: number; count: number; index: number };
  const cells = new Map<string, Cell>();
  const index = vertices.map(([x, y, z]) => {
    const key = [Math.floor(x / size), Math.floor(y / size), Math.floor(z / size)].join(",");
    const cell = cells.get(key) ?? { x: 0, y: 0, z: 0, count: 0, index: cells.size };
    cell.x += x;
    cell.y += y;
    cell.z += z;
    cell.count++;
    cells.set(key, cell);
    return cell.index;
  });
  const compactVertices: Vertex[] = [...cells.values()].map(({ x, y, z, count }) => [x / count, y / count, z / count]);
  const compactTriangles: Triangle[] = [];
  const seen = new Set<string>();
  for (const triangle of triangles) {
    const [a, b, c] = triangle.map((vertex) => index[vertex]!) as unknown as Triangle;
    if (a === b || a === c || b === c) continue;
    const [x, y, z] = compactVertices[a]!;
    const [bx, by, bz] = compactVertices[b]!;
    const [cx, cy, cz] = compactVertices[c]!;
    const [ux, uy, uz] = [bx - x, by - y, bz - z];
    const [vx, vy, vz] = [cx - x, cy - y, cz - z];
    if (Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) <= 1e-12) continue;
    const key = [a, b, c].sort((i, j) => i - j).join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    compactTriangles.push([a, b, c]);
  }
  return { vertices: compactVertices, triangles: compactTriangles };
}

export function previewUserCrown(mesh: Geometry & { readonly dimensions: UserCrownDimensions }): Geometry {
  if (mesh.triangles.length <= MAX_USER_CROWN_PREVIEW_TRIANGLES) return mesh;
  const longest = Math.max(mesh.dimensions.widthMm, mesh.dimensions.lengthMm, mesh.dimensions.depthMm);
  for (let cells = 75; cells >= 6; cells = Math.floor(cells * 0.74)) {
    const preview = clusterMesh(mesh, longest / cells);
    if (preview.triangles.length > MAX_USER_CROWN_PREVIEW_TRIANGLES) continue;
    if (preview.triangles.length > 0) return preview;
    break;
  }
  throw new Error("The crown could not be simplified for the preview.");
}

export function userCrownForm(
  id: string,
  fdi: Fdi | null,
  dimensions: UserCrownDimensions,
  geometry: Geometry,
  preview: Geometry,
): UserCrownForm {
  const points = preview.vertices.map(([x, y]) => ({ x, y }));
  const perimeter = projectUserCrownSilhouette(points, preview.triangles)[0];
  if (!perimeter || perimeter.length < 3) throw new Error("The crown has no labial outline in this orientation.");
  const winding = fdi !== null && describeFdi(fdi).side === "left" ? [...perimeter].reverse() : perimeter;
  let first = 0;
  for (let i = 1; i < winding.length; i++) {
    if (Math.hypot(winding[i]!.x, winding[i]!.y) < Math.hypot(winding[first]!.x, winding[first]!.y)) first = i;
  }
  return {
    id,
    version: 1,
    unit: "mm",
    fdi,
    vertices: geometry.vertices,
    triangles: geometry.triangles,
    parameters: { ...getDefaultCrownParameters(isCrownFdi(fdi) ? fdi : 11), ...dimensions },
    outline: [...winding.slice(first), ...winding.slice(0, first)],
  };
}

/** Resizing preserves the imported shape and operates in the anchored tooth-local frame. */
export function resizeUserCrownForm(form: UserCrownForm, dimensions: Partial<UserCrownDimensions>): UserCrownForm {
  const { widthMm, lengthMm, depthMm } = { ...form.parameters, ...dimensions };
  const x = validateDimension(widthMm) / form.parameters.widthMm;
  const y = validateDimension(lengthMm) / form.parameters.lengthMm;
  const z = validateDimension(depthMm) / form.parameters.depthMm;
  if (x === 1 && y === 1 && z === 1) return form;
  return {
    ...form,
    parameters: { ...form.parameters, widthMm, lengthMm, depthMm },
    vertices: form.vertices.map(([a, b, c]) => [a * x, b * y, c * z]),
    outline: form.outline.map((point) => ({ x: point.x * x, y: point.y * y })),
  };
}
