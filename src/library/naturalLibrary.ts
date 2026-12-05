/**
 * Built-in natural crown libraries (`public/libraries/natural`, `natural-2`,
 * `natural-3`): three sets of crowns. The incisors of each set are from one
 * intraoral scan of the figshare dataset 10.6084/m9.figshare.26965903 (Xiang
 * Li, CC BY 4.0), with the part under the gum and between the teeth completed
 * from the University of Dundee School of Dentistry tooth models (CC BY 4.0).
 * A scanner sees a canine, a premolar or a molar only from the cheek, so those
 * are the Dundee teeth themselves, whole anatomical crowns, stood upright on
 * each set's arch and sized to its incisors (`scripts/build-side-teeth.mjs`).
 *
 * A crown record names its set in its id (`natural-crown-21`,
 * `natural-2-crown-21`), so a saved design reopens with the crowns it was
 * made with. Where no record is given, the active set answers.
 *
 * Files are fetched lazily from this origin only when needed (never at page
 * start). The 16 STL files describe the patient's left side (FDI 21–28, 31–38)
 * in millimetres in the dentition frame (x: patient's left, y: posterior,
 * z: up). Right-side crowns (11–18, 41–48) are mirrored about x = midline_x
 * with triangle winding reversed, and normalized into the module's tooth-local
 * frame (+X: patient's left, +Y: incisal, +Z: palatal, origin at gingival
 * zenith / labial rim).
 */
import type { Fdi } from "../core/fdi";
import { parseScan } from "../scan";
import {
  ARCH_TURN_DEG,
  filterVestibularTriangles,
  getDefaultCrownParameters,
  toothClassOf,
  isCrownFdi,
  surfaceFormParams,
  type CrownFdi,
  type CrownFormRecord,
  type CrownParameters,
  type SurfaceCharacter,
} from "../teeth";
import { crownFaceOutline, projectUserCrownSilhouette } from "./silhouette";
import { morphDeformer } from "./naturalSculpt";
import { MORPH_FIELDS, MORPH_RANGES, morphDefaults, type MorphField } from "../teeth/morphology";
import type { UserCrownDimensions, UserCrownForm } from "./types";

export const NATURAL_LIBRARY_ID = "natural";
export const NATURAL_LIBRARY_TITLE = "Natural";
export const NATURAL_LIBRARY_DEFAULT_CREDIT =
  "Crowns from: 3D multimodal dental dataset based on CBCT and oral scan, Xiang Li, figshare, https://doi.org/10.6084/m9.figshare.26965903.v3, CC BY 4.0. Completed with: Tooth models by the University of Dundee, School of Dentistry (https://sketchfab.com/DundeeDental), CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Changed: the incisors are single crowns taken from one intraoral scan and mirrored about the midline; the gum-line margin trimmed; the part of every crown under the gum and between the teeth completed with the Dundee tooth of the same kind, warped onto the scanned crown; cut at the cemento-enamel junction, closed, smoothed and reduced in polygon count. The canines, premolars and molars (FDI 13-17, 23-27, 33-37, 43-47) are the Dundee teeth themselves: scaled to millimetres, cut at the cemento-enamel junction painted in the published textures, closed, reduced in polygon count, stood upright on this set's arch and scaled by one factor per jaw to this set's incisors (scripts/build-side-teeth.mjs).";

/** The built-in sets. The first is the default; its id is also the folder under `libraries/`. */
export const NATURAL_SETS = [
  { id: "natural", title: "Natural 1" },
  { id: "natural-2", title: "Natural 2" },
  { id: "natural-3", title: "Natural 3" },
] as const;
export type NaturalSetId = (typeof NATURAL_SETS)[number]["id"];

export function isNaturalSetId(value: unknown): value is NaturalSetId {
  return NATURAL_SETS.some((set) => set.id === value);
}

let activeSet: NaturalSetId = NATURAL_LIBRARY_ID;

/** The set that answers when no crown record says which one is meant. */
export function activeNaturalSet(): NaturalSetId {
  return activeSet;
}

export function setActiveNaturalSet(set: NaturalSetId): void {
  if (isNaturalSetId(set)) activeSet = set;
}

export const NATURAL_SURFACE_CHARACTER: SurfaceCharacter = Object.freeze({
  lobeRelief: 0.34,
  microTexture: 0.28,
  translucency: 0.44,
  gloss: 0.66,
});

export type NaturalLibraryToothMeta = {
  readonly file: string;
  readonly name: string;
  readonly crown_height_mm: number;
  readonly crown_width_mm: number;
  readonly centre_mm: readonly [number, number, number];
  readonly long_axis_to_occlusal: readonly [number, number, number];
  readonly faces: number;
};

export type NaturalLibraryMetadata = {
  readonly id: string;
  readonly title: string;
  readonly frame: string;
  readonly sides: string;
  readonly midline_x: { readonly upper: number; readonly lower: number };
  readonly cut: string;
  readonly credit: string;
  readonly teeth: Readonly<Record<string, NaturalLibraryToothMeta>>;
};

export type NaturalCrownForm = Omit<UserCrownForm, "fdi"> & {
  readonly fdi: CrownFdi;
};

type Vertex = readonly [number, number, number];
type Triangle = readonly [number, number, number];

const NATURAL_CROWN_ID_RE = /^(natural(?:-[23])?)-crown-(1[1-8]|2[1-8]|3[1-8]|4[1-8])$/;
const UPPER_FRONT_FDIS: readonly CrownFdi[] = [15, 14, 13, 12, 11, 21, 22, 23, 24, 25];

const cachedMeta = new Map<NaturalSetId, NaturalLibraryMetadata>();
const metaPromises = new Map<NaturalSetId, Promise<NaturalLibraryMetadata | null>>();
const crownCache = new Map<string, NaturalCrownForm>();
// Cache the latest geometry per tooth. History keeps immutable parameter records only.
const editedCrowns = new Map<string, { seed: NaturalCrownForm; record: CrownFormRecord; form: NaturalCrownForm }>();
const crownPromises = new Map<string, Promise<void>>();
const cacheKey = (set: NaturalSetId, fdi: number) => `${set}:${fdi}`;

export function naturalCrownFormId(fdi: CrownFdi, set: NaturalSetId = activeSet): string {
  return `${set}-crown-${fdi}`;
}

export function isNaturalCrownFormId(id: unknown): id is string {
  return typeof id === "string" && NATURAL_CROWN_ID_RE.test(id);
}

export function naturalCrownFdiFromId(id: string): Fdi | null {
  const match = NATURAL_CROWN_ID_RE.exec(id);
  if (!match) return null;
  return Number(match[2]) as Fdi;
}

/** The set a crown record belongs to, or null if it is not a built-in natural crown. */
export function naturalSetOfFormId(id: unknown): NaturalSetId | null {
  const match = typeof id === "string" ? NATURAL_CROWN_ID_RE.exec(id) : null;
  return match && isNaturalSetId(match[1]) ? match[1] : null;
}

export function naturalLibraryCredit(set: NaturalSetId = activeSet): string {
  return cachedMeta.get(set)?.credit || NATURAL_LIBRARY_DEFAULT_CREDIT;
}

export function leftSourceFdi(fdi: CrownFdi): number {
  const quadrant = Math.floor(fdi / 10);
  const index = fdi % 10;
  if (quadrant === 1) return 20 + index;
  if (quadrant === 4) return 30 + index;
  return fdi;
}

function mirrorCounterpartFdi(leftFdi: number): CrownFdi | null {
  const quadrant = Math.floor(leftFdi / 10);
  const index = leftFdi % 10;
  const result = quadrant === 2 ? 10 + index : quadrant === 3 ? 40 + index : null;
  if (isCrownFdi(result)) return result;
  return null;
}

function sameOriginAssetUrl(set: NaturalSetId, relPath: string): URL | null {
  if (typeof location === "undefined") return null;
  try {
    const base = typeof import.meta !== "undefined" && import.meta.env?.BASE_URL
      ? import.meta.env.BASE_URL
      : "/";
    const url = new URL(`${base}libraries/${set}/${relPath}`, location.href);
    return url.origin === location.origin ? url : null;
  } catch {
    return null;
  }
}

/**
 * Computes the unit mesiodistal tangent (ux, uy) in the dentition XY plane
 * pointing distally (towards patient's left) for a left-side maxillary tooth.
 */
function archTangentForLeftTooth(
  meta: NaturalLibraryMetadata,
  leftFdi: number,
): readonly [number, number] {
  const entry = meta.teeth[String(leftFdi)];
  if (!entry) return [1, 0];
  const c = entry.centre_mm;
  const midlineX = leftFdi < 30 ? meta.midline_x.upper : meta.midline_x.lower;
  const prevEntry = leftFdi % 10 === 1 ? null : meta.teeth[String(leftFdi - 1)];
  const nextEntry = meta.teeth[String(leftFdi + 1)];
  const prev: readonly [number, number, number] = prevEntry
    ? prevEntry.centre_mm
    : [2 * midlineX - c[0], c[1], c[2]];
  const next: readonly [number, number, number] = nextEntry ? nextEntry.centre_mm : c;
  const tx = next[0] - prev[0];
  const ty = next[1] - prev[1];
  const length = Math.hypot(tx, ty);
  return length > 1e-6 ? [tx / length, ty / length] : [1, 0];
}

function normalizeNaturalOutline(
  rawLoop: readonly { readonly x: number; readonly y: number }[],
  widthMm: number,
  lengthMm: number,
  side: "left" | "right",
): readonly { readonly x: number; readonly y: number }[] {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of rawLoop) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const spanX = Math.max(1e-6, maxX - minX);
  const spanY = Math.max(1e-6, maxY - minY);
  const midX = (minX + maxX) * 0.5;
  const scaled = rawLoop.map((p) => ({
    x: ((p.x - midX) / spanX) * widthMm,
    y: ((p.y - minY) / spanY) * lengthMm,
  }));

  // Winding: mesial side first from the cervical zenith.
  // Compute signed area in (x right, y down): positive area = clockwise (going +x from top).
  let signedArea = 0;
  for (let i = 0; i < scaled.length; i++) {
    const a = scaled[i]!;
    const b = scaled[(i + 1) % scaled.length]!;
    signedArea += a.x * b.y - b.x * a.y;
  }
  // For right-side teeth (11..15, photo-left), mesial is +x -> clockwise (signedArea > 0).
  // For left-side teeth (21..25, photo-right), mesial is -x -> counter-clockwise (signedArea < 0).
  const wantPositive = side === "right";
  const ordered = (signedArea >= 0) === wantPositive ? scaled : [...scaled].reverse();

  // Start at the gingival zenith: the exact x = 0 crossing along the cervical rim
  // so toothFrame(outline) computes a straight long axis (no spurious 5° tilt).
  let insertEdge = -1;
  let bestY = Infinity;
  let crossingPoint: { readonly x: number; readonly y: number } | null = null;
  for (let i = 0; i < ordered.length; i++) {
    const a = ordered[i]!;
    const b = ordered[(i + 1) % ordered.length]!;
    if ((a.x <= 0 && b.x >= 0) || (a.x >= 0 && b.x <= 0)) {
      const dx = b.x - a.x;
      const t = Math.abs(dx) > 1e-9 ? (0 - a.x) / dx : 0.5;
      const y = a.y + (b.y - a.y) * t;
      if (y < bestY) {
        bestY = y;
        insertEdge = i;
        crossingPoint = { x: 0, y };
      }
    }
  }
  if (insertEdge >= 0 && crossingPoint) {
    const a = ordered[insertEdge]!;
    const nextIdx = (insertEdge + 1) % ordered.length;
    const b = ordered[nextIdx]!;
    // Avoid duplicating a vertex if the crossing coincides with an existing point
    if (Math.hypot(a.x - crossingPoint.x, a.y - crossingPoint.y) < 1e-4) {
      return [crossingPoint, ...ordered.slice(insertEdge + 1), ...ordered.slice(0, insertEdge)];
    }
    if (Math.hypot(b.x - crossingPoint.x, b.y - crossingPoint.y) < 1e-4) {
      return [crossingPoint, ...ordered.slice(nextIdx + 1), ...ordered.slice(0, nextIdx)];
    }
    return [
      crossingPoint,
      ...ordered.slice(nextIdx),
      ...ordered.slice(0, nextIdx),
    ];
  }

  let zenithIdx = 0;
  let bestScore = Infinity;
  for (let i = 0; i < ordered.length; i++) {
    const p = ordered[i]!;
    const score = p.y * 2.4 + Math.abs(p.x);
    if (score < bestScore) {
      bestScore = score;
      zenithIdx = i;
    }
  }
  return [...ordered.slice(zenithIdx), ...ordered.slice(0, zenithIdx)];
}

/**
 * Parses a left-side Dundee natural crown STL buffer into normalized tooth-local
 * forms for the same arch on both sides of the midline.
 */
export function buildNaturalCrownPair(
  meta: NaturalLibraryMetadata,
  leftFdi: CrownFdi,
  stlBytes: ArrayBuffer,
  set: NaturalSetId = isNaturalSetId(meta.id) ? meta.id : NATURAL_LIBRARY_ID,
): { readonly left: NaturalCrownForm; readonly right: NaturalCrownForm | null } {
  const entry = meta.teeth[String(leftFdi)];
  if (!entry) throw new Error(`Natural library has no metadata for tooth ${leftFdi}.`);
  const parsed = parseScan(stlBytes, entry.file);
  const [ux, uy] = archTangentForLeftTooth(meta, leftFdi);
  const [cx0, cy0] = entry.centre_mm;

  const vertCount = parsed.positions.length / 3;
  const rawLocal: Vertex[] = new Array(vertCount);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  // Incisal points inferiorly above, superiorly below. Reverse both local
  // X and Y for the lower arch so local +Z stays lingual and winding is retained.
  const archSign = leftFdi < 30 ? 1 : -1;
  for (let i = 0; i < vertCount; i++) {
    const x = parsed.positions[i * 3]!;
    const y = parsed.positions[i * 3 + 1]!;
    const z = parsed.positions[i * 3 + 2]!;
    const dx = x - cx0;
    const dy = y - cy0;
    const lx = archSign*(dx * ux + dy * uy);
    const ly = -archSign*z;
    const lz = -dx * uy + dy * ux;
    if (lx < minX) minX = lx;
    if (lx > maxX) maxX = lx;
    if (ly < minY) minY = ly;
    if (ly > maxY) maxY = ly;
    if (lz < minZ) minZ = lz;
    if (lz > maxZ) maxZ = lz;
    rawLocal[i] = [lx, ly, lz];
  }

  const widthMm = Math.max(0.5, maxX - minX);
  const lengthMm = Math.max(0.5, maxY - minY);
  const depthMm = Math.max(0.5, maxZ - minZ);
  const midX = (minX + maxX) * 0.5;

  const cls = toothClassOf(leftFdi);
  // Subtle anatomical cervical taper on maxillary incisors (CEJ scan cuts are
  // slightly wider at the root collar than the clinical gingival scallop). The
  // canines, premolars and molars are whole anatomical crowns (Dundee) and are
  // taken as they are.
  const neckTaper = leftFdi < 30 ? (cls === "central" ? 0.14 : cls === "lateral" ? 0.08 : 0) : 0;
  const leftVertices: Vertex[] = rawLocal.map(([lx, ly, lz]) => {
    let x0 = lx - midX;
    const y0 = ly - minY;
    const z0 = lz - minZ;
    const v = Math.max(0, Math.min(1, y0 / lengthMm));
    if (neckTaper > 0 && v < 0.30) {
      const t = 1 - v / 0.30;
      x0 *= 1 - neckTaper * t * t;
    }
    return [x0, y0, z0];
  });
  const leftTriangles: Triangle[] = [];
  for (let i = 0; i < parsed.indices.length; i += 3) {
    leftTriangles.push([parsed.indices[i]!, parsed.indices[i + 1]!, parsed.indices[i + 2]!]);
  }

  // The outline is what the photo shows: the vestibular wall turned with the arch
  // (the same turn and vestibular shell the crown renderer draws), smoothed, with
  // the gum-line scallop over its neck.
  const turn = (leftFdi < 30 ? 1 : -1) * ARCH_TURN_DEG[cls] * Math.PI / 180;
  const outlineTriangles = filterVestibularTriangles(leftVertices, leftTriangles, cls, turn);
  let vMinY = Infinity;
  let vMaxY = -Infinity;
  let vMinZ = Infinity;
  let vMaxZ = -Infinity;
  for (const [ia, ib, ic] of outlineTriangles) {
    for (const idx of [ia, ib, ic]) {
      const [, y, z] = leftVertices[idx]!;
      if (y < vMinY) vMinY = y;
      if (y > vMaxY) vMaxY = y;
      if (z < vMinZ) vMinZ = z;
      if (z > vMaxZ) vMaxZ = z;
    }
  }
  const midZ = Number.isFinite(vMinZ) ? (vMinZ + vMaxZ) * 0.5 : depthMm * 0.5;
  const points2d = leftVertices.map(([x, y, z]) => ({ x: x * Math.cos(turn) - (z - midZ) * Math.sin(turn), y }));
  const traced = projectUserCrownSilhouette(points2d, outlineTriangles)[0];
  if (!traced || traced.length < 3) {
    throw new Error(`Natural crown ${leftFdi} produced an empty silhouette.`);
  }
  const perimeter = crownFaceOutline(traced);
  const apparentWidth = Math.max(...perimeter.map((p) => p.x)) - Math.min(...perimeter.map((p) => p.x));
  const apparentLength = Number.isFinite(vMinY) ? Math.max(0.5, vMaxY - vMinY) : lengthMm;
  const leftOutline = normalizeNaturalOutline(perimeter, apparentWidth, apparentLength, leftFdi < 30 ? "left" : "right");
  const baseParams = getDefaultCrownParameters(leftFdi);
  const leftParams: CrownParameters = { ...baseParams, ...morphDefaults(leftFdi), widthMm, lengthMm, depthMm };

  const left: NaturalCrownForm = {
    id: naturalCrownFormId(leftFdi, set),
    version: 1,
    unit: "mm",
    fdi: leftFdi,
    vertices: leftVertices,
    triangles: leftTriangles,
    parameters: leftParams,
    outline: leftOutline,
  };

  const rightFdi = mirrorCounterpartFdi(leftFdi);
  if (!rightFdi) return { left, right: null };

  // Mirror across x = midline_x in dentition coordinates equals mirroring X -> -X
  // in tooth-local coordinates with triangle winding reversed ([a, c, b]).
  const rightVertices: Vertex[] = leftVertices.map(([x, y, z]) => [-x, y, z]);
  const rightTriangles: Triangle[] = leftTriangles.map(([a, b, c]) => [a, c, b]);
  const mirroredLoop = leftOutline.map((p) => ({ x: -p.x, y: p.y }));
  // Keep outline[0] at the zenith and reverse the remainder so winding runs mesially (+x).
  const rightOutline = [mirroredLoop[0]!, ...mirroredLoop.slice(1).reverse()];
  const rightParams: CrownParameters = {
    ...getDefaultCrownParameters(rightFdi),
    ...morphDefaults(rightFdi),
    widthMm,
    lengthMm,
    depthMm,
  };

  const right: NaturalCrownForm = {
    id: naturalCrownFormId(rightFdi, set),
    version: 1,
    unit: "mm",
    fdi: rightFdi,
    vertices: rightVertices,
    triangles: rightTriangles,
    parameters: rightParams,
    outline: rightOutline,
  };

  return { left, right };
}

/** 2D edits need only the exact silhouette. Materialize the identical 3D vertices on first 3D access. */
function transformedNaturalForm(
  source: NaturalCrownForm, parameters: CrownParameters, outline: NaturalCrownForm["outline"],
  mapVertex: (vertex: Vertex) => Vertex,
): NaturalCrownForm {
  let vertices: NaturalCrownForm["vertices"] | undefined;
  return {
    id: source.id, version: source.version, fdi: source.fdi, unit: source.unit, triangles: source.triangles,
    parameters, outline,
    get vertices() { return vertices ??= source.vertices.map(mapVertex); },
  };
}

export function resizeNaturalCrownForm(
  form: NaturalCrownForm,
  dimensions: Partial<UserCrownDimensions>,
): NaturalCrownForm {
  const widthMm = dimensions.widthMm ?? form.parameters.widthMm;
  const lengthMm = dimensions.lengthMm ?? form.parameters.lengthMm;
  const depthMm = dimensions.depthMm ?? form.parameters.depthMm;
  if (![widthMm, lengthMm, depthMm].every((v) => Number.isFinite(v) && v >= 0.1 && v <= 60)) {
    throw new RangeError("Natural crown dimensions must be between 0.1 and 60 mm.");
  }
  const sx = widthMm / form.parameters.widthMm;
  const sy = lengthMm / form.parameters.lengthMm;
  const sz = depthMm / form.parameters.depthMm;
  if (Math.abs(sx - 1) < 1e-6 && Math.abs(sy - 1) < 1e-6 && Math.abs(sz - 1) < 1e-6) {
    return form;
  }
  return transformedNaturalForm(form, { ...form.parameters, widthMm, lengthMm, depthMm },
    form.outline.map(p => ({ x: p.x * sx, y: p.y * sy })),
    ([x, y, z]) => [x * sx, y * sy, z * sz],
  );
}

/** The five older shape controls. */
const BASIC_SHAPE_FIELDS = ["cervicalFullness", "incisalRoundness", "distalEmbrasure", "labialConvexity", "lineAngleFullness"] as const;
/** Every field that bends a natural crown's mesh; part of the keys of every cache of its geometry. */
export const NATURAL_SHAPE_FIELDS = [...BASIC_SHAPE_FIELDS, ...MORPH_FIELDS] as const;
export type NaturalShapeField = (typeof NATURAL_SHAPE_FIELDS)[number];

export function naturalShapeRange(field: NaturalShapeField): readonly [number, number] {
  return (MORPH_RANGES as Record<string, readonly [number, number]>)[field] ?? [0, 1];
}

function sculptNaturalForm(form: NaturalCrownForm, params: CrownFormRecord["params"]): NaturalCrownForm {
  const parameters: Record<string, number | undefined> = { ...form.parameters };
  for (const field of NATURAL_SHAPE_FIELDS) {
    const value = params[field];
    if (value === undefined) continue;
    const [lo, hi] = naturalShapeRange(field);
    if (!Number.isFinite(value) || value < lo || value > hi) throw new RangeError("Natural crown shape is outside its range");
    parameters[field] = value;
  }
  if (NATURAL_SHAPE_FIELDS.every(key => parameters[key] === form.parameters[key])) return form;

  const delta = (key: typeof BASIC_SHAPE_FIELDS[number]) => parameters[key]! - form.parameters[key];
  const neck = delta("cervicalFullness"), edge = delta("incisalRoundness"), distal = delta("distalEmbrasure");
  const labial = delta("labialConvexity"), lineAngle = delta("lineAngleFullness");
  const { widthMm, lengthMm, depthMm } = form.parameters;
  const distalSign = Math.floor(form.fdi / 10) % 2 === 1 ? -1 : 1;
  const neutral = morphDefaults(form.fdi);
  const morphOf = (source: Record<string, number | undefined>) =>
    Object.fromEntries(MORPH_FIELDS.map((k) => [k, source[k] ?? neutral[k]])) as Record<MorphField, number>;
  const morph = morphDeformer(form.fdi, morphOf(form.parameters), morphOf(parameters), widthMm, lengthMm, distalSign);
  const clamp = (t: number) => Math.max(0, Math.min(1, t));
  const deform = (x: number, y: number, z: number): Vertex => {
    const xRatio = x * 2 / widthMm, side = clamp(Math.abs(xRatio)), t = clamp(y / lengthMm);
    const edgeWeight = clamp((t - 0.58) / 0.42) ** 2;
    const corner = edge * side ** 2 + distal * clamp(distalSign * xRatio) ** 2;
    const neckWeight = Math.sin(Math.PI * clamp(t / 0.55)) ** 2;
    const midFace = Math.sin(Math.PI * t) ** 2 * (1 - clamp(z / depthMm)) ** 2;
    const bent: Vertex = [
      x * (1 + 0.20 * neck * neckWeight),
      y - 0.12 * lengthMm * corner * edgeWeight,
      z - 0.20 * depthMm * midFace * (labial * (1 - side ** 2) + lineAngle * 4 * side * (1 - side)),
    ];
    if (!morph) return bent;
    const [mx, my] = morph(bent[0], bent[1]);
    return [mx, my, bent[2]];
  };
  // X/Y deformation is depth-independent, so the boundary can be calculated before the mesh.
  const outline = form.outline.map(point => {
    const [x, y] = deform(point.x, point.y, 0);
    return { x, y };
  });
  return transformedNaturalForm(form, parameters as CrownParameters, outline, ([x, y, z]) => deform(x, y, z));
}

export function toNaturalCrownFormRecord(
  form: NaturalCrownForm,
  surface?: Partial<SurfaceCharacter>,
): CrownFormRecord {
  const merged = { ...NATURAL_SURFACE_CHARACTER, ...surface };
  return {
    id: form.id,
    version: 1,
    params: {
      widthMm: Number(form.parameters.widthMm.toFixed(3)),
      lengthMm: Number(form.parameters.lengthMm.toFixed(3)),
      depthMm: Number(form.parameters.depthMm.toFixed(3)),
      ...Object.fromEntries(BASIC_SHAPE_FIELDS.map(key => [key, form.parameters[key]])),
      // The finer shape is written only where it is not the library crown's own.
      ...Object.fromEntries(MORPH_FIELDS.flatMap(key => {
        const value = form.parameters[key];
        return value !== undefined && value !== morphDefaults(form.fdi)[key] ? [[key, value]] : [];
      })),
      ...surfaceFormParams(merged),
    },
  };
}

/**
 * Synchronously retrieves a cached natural crown form (resized to match
 * `record.params` when provided). Returns null if the library has not been
 * lazily loaded yet.
 */
export function naturalCrownForm(
  fdi: CrownFdi,
  record?: CrownFormRecord,
  set?: NaturalSetId,
): NaturalCrownForm | null {
  if (!isCrownFdi(fdi)) return null;
  if (record && (!isNaturalCrownFormId(record.id) || record.version !== 1)) return null;
  const from = (record && naturalSetOfFormId(record.id)) || set || activeSet;
  const seed = crownCache.get(cacheKey(from, fdi));
  if (!seed) return null;
  if (!record) return seed;
  const cached = editedCrowns.get(cacheKey(from, fdi));
  if (cached?.seed === seed && cached.record === record) return cached.form;
  const { widthMm, lengthMm, depthMm } = record.params;
  try {
    const resized = resizeNaturalCrownForm(seed, { widthMm, lengthMm, depthMm });
    const form = sculptNaturalForm(resized, record.params);
    editedCrowns.set(cacheKey(from, fdi), { seed, record, form });
    return form;
  } catch {
    return null;
  }
}

export function isNaturalLibraryReady(
  fdis: readonly CrownFdi[] = UPPER_FRONT_FDIS,
  set: NaturalSetId = activeSet,
): boolean {
  return fdis.every((fdi) => crownCache.has(cacheKey(set, fdi)));
}

async function fetchMetadata(set: NaturalSetId): Promise<NaturalLibraryMetadata | null> {
  const cached = cachedMeta.get(set);
  if (cached) return cached;
  const pending = metaPromises.get(set);
  if (pending) return pending;
  const url = sameOriginAssetUrl(set, "library.json");
  if (!url || typeof fetch !== "function") return null;
  const job = fetch(url.href, { redirect: "error" })
    .then(async (response) => {
      if (!response.ok) return null;
      const meta = (await response.json()) as NaturalLibraryMetadata;
      cachedMeta.set(set, meta);
      return meta;
    })
    .catch(() => null)
    .finally(() => {
      if (!cachedMeta.has(set)) metaPromises.delete(set);
    });
  metaPromises.set(set, job);
  return job;
}

async function fetchLeftCrown(set: NaturalSetId, meta: NaturalLibraryMetadata, leftFdi: CrownFdi): Promise<void> {
  const key = cacheKey(set, leftFdi);
  if (crownCache.has(key)) return;
  const pending = crownPromises.get(key);
  if (pending) return pending;
  // A tooth this set does not hold (a second molar, where the scan ended at the first)
  // is taken from the first set, under this set's name.
  let source: NaturalSetId = set;
  let sourceMeta = meta;
  if (!meta.teeth[String(leftFdi)] && set !== NATURAL_LIBRARY_ID) {
    const fallback = await fetchMetadata(NATURAL_LIBRARY_ID);
    if (!fallback) return;
    source = NATURAL_LIBRARY_ID;
    sourceMeta = fallback;
  }
  const entry = sourceMeta.teeth[String(leftFdi)];
  if (!entry) return;
  const url = sameOriginAssetUrl(source, entry.file);
  if (!url) return;
  const job = fetch(url.href, { redirect: "error" })
    .then(async (response) => {
      if (!response.ok) return;
      const bytes = await response.arrayBuffer();
      const { left, right } = buildNaturalCrownPair(sourceMeta, leftFdi, bytes, set);
      crownCache.set(cacheKey(set, left.fdi), left);
      if (right) crownCache.set(cacheKey(set, right.fdi), right);
    })
    .catch(() => {})
    .finally(() => {
      crownPromises.delete(key);
    });
  crownPromises.set(key, job);
  return job;
}

/**
 * Lazily fetches `library.json` and only the left-side STL crowns needed for
 * the requested upper teeth (defaults to 15–25, which fetches 21.stl–25.stl).
 * Never called at page start.
 */
export async function loadNaturalLibrary(
  fdis: readonly CrownFdi[] = UPPER_FRONT_FDIS,
  signal?: AbortSignal,
  set: NaturalSetId = activeSet,
): Promise<boolean> {
  if (signal?.aborted) return false;
  if (isNaturalLibraryReady(fdis, set)) return true;
  const meta = await fetchMetadata(set);
  if (!meta || signal?.aborted) return false;
  const leftFdis = [...new Set(fdis.map((fdi) => leftSourceFdi(fdi)))].filter(isCrownFdi);
  await Promise.all(leftFdis.map((fdi) => fetchLeftCrown(set, meta, fdi)));
  if (signal?.aborted) return false;
  return isNaturalLibraryReady(fdis, set);
}

/**
 * Loads the crowns that saved records name, each from its own set. A design
 * made with one set makes that set the active one, so teeth added to it later
 * come from the same crowns.
 */
export async function loadNaturalLibraryForRecords(
  teeth: readonly { readonly fdi: number; readonly form?: { readonly id: string } | null }[],
  signal?: AbortSignal,
): Promise<void> {
  const bySet = new Map<NaturalSetId, CrownFdi[]>();
  for (const tooth of teeth) {
    const set = tooth.form ? naturalSetOfFormId(tooth.form.id) : null;
    if (!set || !isCrownFdi(tooth.fdi)) continue;
    bySet.set(set, [...(bySet.get(set) ?? []), tooth.fdi]);
  }
  if (bySet.size === 1) setActiveNaturalSet([...bySet.keys()][0]!);
  await Promise.all([...bySet].map(([set, fdis]) => loadNaturalLibrary(fdis, signal, set)));
}

/** Populates the natural crown cache directly from in-memory buffers (for tests). */
export function loadNaturalLibraryFromBuffers(
  meta: NaturalLibraryMetadata,
  stlsByLeftFdi: Readonly<Record<number, ArrayBuffer>>,
): void {
  const set: NaturalSetId = isNaturalSetId(meta.id) ? meta.id : NATURAL_LIBRARY_ID;
  cachedMeta.set(set, meta);
  for (const [key, bytes] of Object.entries(stlsByLeftFdi)) {
    const fdi = Number(key);
    if (!isCrownFdi(fdi)) continue;
    const { left, right } = buildNaturalCrownPair(meta, fdi, bytes, set);
    crownCache.set(cacheKey(set, left.fdi), left);
    if (right) crownCache.set(cacheKey(set, right.fdi), right);
  }
}

/** Clears the in-memory cache (test helper). */
export function resetNaturalLibraryCache(): void {
  cachedMeta.clear();
  metaPromises.clear();
  crownCache.clear();
  editedCrowns.clear();
  crownPromises.clear();
  activeSet = NATURAL_LIBRARY_ID;
}
