/**
 * A crown generated under the boundaries of its place.
 *
 * The design gives every tooth a skeleton (`crownSkeleton.ts`): the gingival
 * zenith, the two contact points, the two incisal corners and the incisal
 * edge or cusp tip. Every library crown has the same landmarks, found here
 * once from its own geometry, as the dentist would point at them on the crown
 * seen from the front at its turn in the arch. The crown is then not
 * stretched into a box: a thin-plate spline (Bookstein FL, IEEE Trans Pattern
 * Anal Mach Intell 1989;11:567–585) carries its landmarks exactly onto the
 * skeleton and keeps the form between them; depth follows the local width,
 * so a narrowed crown keeps its convexity instead of going flat.
 *
 * Two halves use the same pieces:
 * - `generateCrownOutline` (the design): skeleton → the warped silhouette of
 *   the crown, laid out with its landmarks at fixed indices
 *   (`LAYOUT`), so that every later affine edit of the outline carries the
 *   skeleton with it and a regeneration reads it back exactly.
 * - `generatedCrownMesh` (the renderer): the crown's closed mesh warped so its
 *   silhouette lies on the outline it is drawn with, whatever made that
 *   outline (a generated one, an old saved one, a hand-shaped gingival
 *   margin). The two can no longer disagree.
 *
 * The canine and the upper teeth behind it are not warped: a frontal photograph
 * sees them from the side, and a warp onto a place crushes them into slabs.
 * They are drawn as bodies (`drawnAsBody`): the whole crown rigid at its turn
 * and inclination, at the camera's scale where the arch stands it, what is
 * seen of it bounded by its neighbour and the gum (`bodyFace`, `bodyMesh`). A
 * premolar's outline is a premolar's as the photograph shows it (`premolarFace`),
 * its body laid into it row by row.
 *
 * Coordinates. Frame-local (w, u): u from the top of the tooth's box (its
 * zenith level) towards the incisal edge, w across with the mesial side
 * positive. View (x, y, z) of a mesh: the crown turned with the arch and
 * inclined (`ARCH_TURN_DEG`, `ARCH_TORQUE_DEG`, the same rotations the renderer
 * applies), x to the photo's right, y towards the incisal edge, z away from
 * the camera, millimetres.
 */
import type { CrownFamily, Point, ToothDesign } from "../core/view";
import type { Fdi } from "../core/fdi";
import {
  isNaturalCrownFormId,
  isUserCrownFormId,
  naturalCrownForm,
} from "../library";
import { NATURAL_SHAPE_FIELDS } from "../library/naturalLibrary";
import { userCrownPreview } from "../library/runtimeCatalogue";
import { crownFaceOutline, projectUserCrownSilhouette } from "../library/silhouette";
import {
  ARCH_TORQUE_DEG,
  archTurnDeg,
  createCrownForm,
  createCrownFormFromRecord,
  filterVestibularTriangles,
  isCrownFdi,
  type CrownParameters,
} from "../teeth";
import { curveThrough, distToPolyline, pointInPolygon, polygonCentroid, sampleCurve } from "./geometry";
import { mesialSign, toothClassOf, toothFrame, type ToothClass, type ToothFrame } from "./teeth2d";
import { baseOutline, withPull } from "./toothPull";
import { morphDefaults, typeShares } from "../teeth/morphology";

type Vec3 = readonly [number, number, number];
type Tri = readonly [number, number, number];

/** A crown mesh in its tooth-local frame (+X photo right, +Y incisal, +Z palatal). */
export type CrownSource = {
  readonly key: string;
  readonly vertices: readonly Vec3[];
  readonly triangles: readonly Tri[];
  readonly parameters: CrownParameters;
  /** Scanned or imported meshes (filtered to their vestibular wall for the outline). */
  readonly isUserMesh: boolean;
};

/** The crown a tooth is drawn with: built-in natural, imported, parametric, or the arch default. */
export function resolveCrownSource(tooth: ToothDesign, fallbackFamily: CrownFamily = "ovoid"): CrownSource | null {
  if (!isCrownFdi(tooth.fdi)) return null;
  if (tooth.form && isNaturalCrownFormId(tooth.form.id)) {
    const form = naturalCrownForm(tooth.fdi, tooth.form);
    if (!form) return null;
    const { widthMm, lengthMm, depthMm } = form.parameters;
    const shape = NATURAL_SHAPE_FIELDS.map((field) => form.parameters[field]).join(":");
    return { key: `n:${tooth.form.id}:${widthMm}:${lengthMm}:${depthMm}:${shape}`, vertices: form.vertices, triangles: form.triangles, parameters: form.parameters, isUserMesh: true };
  }
  if (tooth.form && isUserCrownFormId(tooth.form.id)) {
    const form = userCrownPreview(tooth.fdi as Fdi, tooth.form);
    if (!form) return null;
    const { widthMm, lengthMm, depthMm } = form.parameters;
    return { key: `u:${tooth.form.id}:${widthMm.toFixed(2)}:${lengthMm.toFixed(2)}:${depthMm.toFixed(2)}`, vertices: form.vertices, triangles: form.triangles, parameters: form.parameters, isUserMesh: true };
  }
  if (tooth.form) {
    const restored = createCrownFormFromRecord(tooth.fdi, tooth.form);
    if (restored) {
      const p = restored.parameters;
      const key = `b:${tooth.fdi}:${restored.id}:${p.cervicalFullness.toFixed(3)}:${p.incisalRoundness.toFixed(3)}:${p.distalEmbrasure.toFixed(3)}:${p.labialConvexity.toFixed(3)}:${p.lineAngleFullness.toFixed(3)}`;
      return { key, vertices: restored.vertices, triangles: restored.triangles, parameters: restored.parameters, isUserMesh: false };
    }
  }
  const fallback = createCrownForm(tooth.fdi, { family: fallbackFamily });
  return { key: `f:${tooth.fdi}:${fallbackFamily}`, vertices: fallback.vertices, triangles: fallback.triangles, parameters: fallback.parameters, isUserMesh: false };
}

/** Teeth this path generates: every crown of both arches. */
export function generatesCrown(fdi: number): boolean {
  return isCrownFdi(fdi);
}

// Turn of a crown --------------------------------------------------------------

/** Signed yaw the renderer gives a crown of this side turned by `turnDeg` (in the crown's own frame). */
function yawOf(fdi: number, turnDeg: number): number {
  return (-mesialSign(fdi) * turnDeg * Math.PI) / 180;
}

/**
 * The inclination a crown of the arch is drawn at, degrees, about its own row (positive: the edge leans to the lip).
 * A lower crown is seen from the front leaning the other way, by six tenths as much (the renderer's own reading of
 * lower crowns since they were first drawn).
 */
export function archTorqueDeg(fdi: number): number {
  return (fdi < 30 ? 1 : -0.6) * ARCH_TORQUE_DEG[toothClassOf(fdi)];
}

const torqueOf = (fdi: number) => (archTorqueDeg(fdi) * Math.PI) / 180;

/**
 * How far a crown may turn from its class turn to show its own proportion in
 * the width its place gives it, degrees. A canine or premolar narrower in the
 * photo than its crown seen at the class turn is turned further along the arch
 * instead of being squeezed into a post; a wider one is turned less.
 * Incisors keep their class turn: their width is the design.
 */
const TURN_RANGE: Readonly<Record<ToothClass, readonly [number, number]>> = {
  central: [0, 0], lateral: [0, 0],
  canine: [-6, 8], premolar1: [-6, 10], premolar2: [-6, 10], molar1: [-6, 8], molar2: [-6, 8],
};
const TURN_STEP_DEG = 2;

/** Rotation of a tooth-local vertex into the view, about `pivot` (the shader's order: torque, then yaw). */
function rotateToView(p: Vec3, pivot: Vec3, yaw: number, torque: number): Vec3 {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), ct = Math.cos(torque), st = Math.sin(torque);
  const dx = p[0] - pivot[0], dy = p[1] - pivot[1], dz = p[2] - pivot[2];
  const ty = dy * ct + dz * st;
  const tz = -dy * st + dz * ct;
  return [dx * cy - tz * sy, ty, dx * sy + tz * cy];
}

/** The inverse of `rotateToView` (without the pivot). */
export function unrotateFromView(x: number, y: number, z: number, yaw: number, torque: number): Vec3 {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), ct = Math.cos(torque), st = Math.sin(torque);
  const dx = x * cy + z * sy;
  const tz = -x * sy + z * cy;
  return [dx, y * ct - tz * st, y * st + tz * ct];
}

function meshPivot(vertices: readonly Vec3[]): Vec3 {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, y, z] of vertices) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  return [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2];
}

const aspectCache = new Map<string, number>();

/** Width / length of the crown's vestibular face seen from the front at this turn. */
function faceAspect(src: CrownSource, fdi: number, turnDeg: number): number {
  const key = `${src.key}|${fdi}|${turnDeg}`;
  const hit = aspectCache.get(key);
  if (hit !== undefined) return hit;
  const cls = toothClassOf(fdi);
  const yaw = yawOf(fdi, turnDeg), torque = torqueOf(fdi);
  const tris = filterVestibularTriangles(src.vertices, src.triangles, cls, yaw);
  const pivot = meshPivot(src.vertices);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  const seen = new Uint8Array(src.vertices.length);
  for (const t of tris) for (const i of t) {
    if (seen[i]) continue;
    seen[i] = 1;
    const [x, y] = rotateToView(src.vertices[i]!, pivot, yaw, torque);
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  const aspect = maxY > minY ? (maxX - minX) / (maxY - minY) : 1;
  if (aspectCache.size > 4000) aspectCache.clear();
  aspectCache.set(key, aspect);
  return aspect;
}

/** The turn at which the crown shows the proportion of its place (quantized, so the design and the renderer agree). */
export function crownTurnDeg(src: CrownSource, fdi: number, boxAspect: number): number {
  const cls = toothClassOf(fdi);
  const base = archTurnDeg(fdi);
  const [lo, hi] = TURN_RANGE[cls];
  if (!(boxAspect > 0) || lo === hi) return base;
  let best = base, bestCost = Infinity;
  for (let d = lo; d <= hi; d += TURN_STEP_DEG) {
    const turn = base + d;
    const cost = Math.abs(Math.log(faceAspect(src, fdi, turn) / boxAspect)) + 0.002 * Math.abs(d);
    if (cost < bestCost) { bestCost = cost; best = turn; }
  }
  return best;
}

/**
 * The turn the arch gives a crown seen by the camera (`src/arch/placeRow.ts`): its labial face
 * against the line of sight, degrees, in steps of two. Kept with the crown's form as its own value,
 * so the hand's Rotation stays an offset on top of it. A crown without it is turned by the
 * proportion of its box (`crownTurnDeg`).
 */
export const ARCH_TURN_KEY = "archTurnDeg";

export function archTurnOf(tooth: ToothDesign): number | null {
  const v = tooth.form?.params[ARCH_TURN_KEY];
  return typeof v === "number" && Number.isFinite(v) ? Math.round(Math.max(0, Math.min(80, v)) / TURN_STEP_DEG) * TURN_STEP_DEG : null;
}

/** The crown's turn before the hand's: the arch's when it has one, else the one its box's proportion asks for. */
export function baseTurnDeg(src: CrownSource, tooth: ToothDesign, box: { readonly width: number; readonly length: number }): number {
  return archTurnOf(tooth) ?? crownTurnDeg(src, tooth.fdi, box.width / box.length);
}

/** How far behind the incisors the arch stands the crown, mm (the depth of the cheek's shade it is drawn in). */
export const ARCH_DEPTH_KEY = "archDepthMm";

export function archDepthOf(tooth: ToothDesign): number | null {
  const v = tooth.form?.params[ARCH_DEPTH_KEY];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/**
 * The camera's scale at a side tooth when the arch placed it (photo px per mm) and the width of the box
 * it was placed in (px): a tooth drawn as a body is drawn at that scale, times what a hand has since done
 * to its width (`bodyScaleOf`).
 */
export const ARCH_SCALE_KEYS = { pxPerMm: "archPxPerMm", boxPx: "archBoxPx" } as const;

/** The tooth with the arch's turn (and depth, and scale) kept in its form (null takes them away). */
export function withArchTurn(tooth: ToothDesign, turnDeg: number | null, depthMm: number | null = null, scale: { readonly pxPerMm: number; readonly boxPx: number } | null = null): ToothDesign {
  if (!tooth.form) return tooth;
  const depth = turnDeg === null || depthMm === null ? null : Math.round(depthMm * 10) / 10;
  const px = turnDeg === null || !scale || !(scale.pxPerMm > 0 && scale.boxPx > 0) ? null : { pxPerMm: Math.round(scale.pxPerMm * 1000) / 1000, boxPx: Math.round(scale.boxPx * 100) / 100 };
  const now = tooth.form.params[ARCH_TURN_KEY], nowDepth = tooth.form.params[ARCH_DEPTH_KEY];
  const nowPx = tooth.form.params[ARCH_SCALE_KEYS.pxPerMm], nowBox = tooth.form.params[ARCH_SCALE_KEYS.boxPx];
  if ((turnDeg === null ? now === undefined : now === turnDeg) && (depth === null ? nowDepth === undefined : nowDepth === depth)
    && (px === null ? nowPx === undefined : nowPx === px.pxPerMm && nowBox === px.boxPx)) return tooth;
  const params = { ...tooth.form.params };
  if (turnDeg === null) delete params[ARCH_TURN_KEY]; else params[ARCH_TURN_KEY] = turnDeg;
  if (depth === null) delete params[ARCH_DEPTH_KEY]; else params[ARCH_DEPTH_KEY] = depth;
  if (px === null) { delete params[ARCH_SCALE_KEYS.pxPerMm]; delete params[ARCH_SCALE_KEYS.boxPx]; }
  else { params[ARCH_SCALE_KEYS.pxPerMm] = px.pxPerMm; params[ARCH_SCALE_KEYS.boxPx] = px.boxPx; }
  return { ...tooth, form: { ...tooth.form, params } };
}

/**
 * The turn and the inclination a hand gave a crown, on top of its place in
 * the arch, degrees: `turnDeg` about the long axis (positive: the distal side
 * goes back, as along the arch), `torqueDeg` about the row (positive: the
 * crown leans to the lip). Kept with the crown's form (`form.params`), so any
 * regeneration and the renderer read the same pose; steps of two degrees, so
 * a slider being dragged does not build a new crown at every pixel.
 */
export const HAND_POSE_LIMITS = { turnDeg: 30, torqueDeg: 16 } as const;
export const HAND_POSE_KEYS = { turnDeg: "handTurnDeg", torqueDeg: "handTorqueDeg" } as const;
export type HandPose = { readonly turnDeg: number; readonly torqueDeg: number };

export function handPoseOf(tooth: ToothDesign): HandPose {
  const read = (key: keyof typeof HAND_POSE_KEYS) => {
    const v = tooth.form?.params[HAND_POSE_KEYS[key]];
    if (typeof v !== "number" || !Number.isFinite(v)) return 0;
    const limit = HAND_POSE_LIMITS[key];
    const q = Math.round(Math.max(-limit, Math.min(limit, v)) / TURN_STEP_DEG) * TURN_STEP_DEG;
    return q === 0 ? 0 : q;
  };
  return { turnDeg: read("turnDeg"), torqueDeg: read("torqueDeg") };
}

// The face of a crown at a turn ------------------------------------------------

export type CrownFace = {
  readonly turnDeg: number;
  readonly yaw: number;
  readonly torque: number;
  readonly pivot: Vec3;
  /** +1 when mesial is the photo's right. */
  readonly ms: 1 | -1;
  /** The face outline in the frame-local (w, u) of the view, mm, dense and closed. */
  readonly polygon: readonly Point[];
  readonly landmarks: FaceLandmarks;
  /** Depth (view z) of the face's middle, mm. */
  readonly zMid: number;
  readonly depth: number;
};

const faceCache = new Map<string, CrownFace>();

/** The crown seen from the front at a turn: its vestibular silhouette, smoothed, with the gum-line scallop over the neck. */
export function crownFace(src: CrownSource, fdi: number, turnDeg: number, torqueDeg = 0): CrownFace | null {
  const key = `${src.key}|${fdi}|${turnDeg}|${torqueDeg}`;
  const hit = faceCache.get(key);
  if (hit) return hit;
  const cls = toothClassOf(fdi);
  const yaw = yawOf(fdi, turnDeg), torque = torqueOf(fdi) + (torqueDeg * Math.PI) / 180;
  const pivot = meshPivot(src.vertices);
  const ms = mesialSign(fdi);
  const view = src.vertices.map((v) => rotateToView(v, pivot, yaw, torque));
  const tris = filterVestibularTriangles(src.vertices, src.triangles, cls, yaw);
  const traced = projectUserCrownSilhouette(view.map(([x, y]) => ({ x, y })), tris)[0];
  if (!traced || traced.length < 8) return null;
  const face = crownFaceOutline(traced, 0.3, 160);
  const polygon = face.map((p) => ({ x: ms * p.x, y: p.y }));
  const landmarks = detectLandmarks(polygon, cls);
  if (!landmarks) return null;
  let minZ = Infinity, maxZ = -Infinity;
  for (const [, , z] of view) { if (z < minZ) minZ = z; if (z > maxZ) maxZ = z; }
  const result: CrownFace = { turnDeg, yaw, torque, pivot, ms, polygon, landmarks, zMid: (minZ + maxZ) / 2, depth: Math.max(0.5, maxZ - minZ) };
  if (faceCache.size > 400) faceCache.clear();
  faceCache.set(key, result);
  return result;
}

// Landmarks ---------------------------------------------------------------------

/** Indices into a closed outline in frame-local (w, u) coordinates, mesial w positive. */
export type FaceLandmarks = {
  readonly zenith: number;
  readonly mesialContact: number;
  readonly mesialCorner: number;
  readonly tip: number;
  readonly distalCorner: number;
  readonly distalContact: number;
  /** +1 when the indices run mesial contact → tip → distal contact with increasing index. */
  readonly dir: 1 | -1;
};

const INCISOR = (cls: ToothClass) => cls === "central" || cls === "lateral";

/** The middle of the run of points around `i` that are within `tol` of point i's score. */
function runMiddle(n: number, i: number, score: (j: number) => number, tol: number): number {
  const best = score(i);
  let a = 0, b = 0;
  while (a < n / 4 && score((i - a - 1 + n) % n) >= best - tol) a++;
  while (b < n / 4 && score((i + b + 1) % n) >= best - tol) b++;
  return (i + Math.round((b - a) / 2) + n) % n;
}

/**
 * Where a dentist points on a crown seen from the front: the contacts are the
 * most mesial and most distal points of the proximal outline (the height of
 * contour, between a fifth and the whole of the length from the neck), the
 * incisal corners the extremes of the incisal outline in the diagonal
 * directions (Nelson SJ, Wheeler's Dental Anatomy, 10th ed., 2015: the
 * mesioincisal angle of a central nearly square, the distoincisal one
 * rounded; the canine and premolar cusp ridges ending at their "shoulders"),
 * the tip the most incisal point of a cusp or the middle of an incisor's
 * edge between its corners, and the zenith the most cervical point of the
 * gingival outline.
 */
export function detectLandmarks(poly: readonly Point[], cls: ToothClass): FaceLandmarks | null {
  const n = poly.length;
  if (n < 12) return null;
  let wMin = Infinity, wMax = -Infinity, uMin = Infinity, uMax = -Infinity;
  for (const p of poly) { if (p.x < wMin) wMin = p.x; if (p.x > wMax) wMax = p.x; if (p.y < uMin) uMin = p.y; if (p.y > uMax) uMax = p.y; }
  const W = wMax - wMin, L = uMax - uMin;
  if (!(W > 0 && L > 0)) return null;
  const inBand = (j: number) => { const t = (poly[j]!.y - uMin) / L; return t >= 0.33 && t <= 0.97; };
  let iCm = -1, iCd = -1;
  for (let j = 0; j < n; j++) {
    if (!inBand(j)) continue;
    if (iCm < 0 || poly[j]!.x > poly[iCm]!.x) iCm = j;
    if (iCd < 0 || poly[j]!.x < poly[iCd]!.x) iCd = j;
  }
  if (iCm < 0 || iCd < 0 || iCm === iCd) return null;
  iCm = runMiddle(n, iCm, (j) => (inBand(j) ? poly[j]!.x : -Infinity), 0.004 * W);
  iCd = runMiddle(n, iCd, (j) => (inBand(j) ? -poly[j]!.x : -Infinity), 0.004 * W);
  let iU = 0;
  for (let j = 1; j < n; j++) if (poly[j]!.y > poly[iU]!.y) iU = j;
  // Which way round from the mesial contact reaches the incisal end first.
  const steps = (from: number, to: number, d: 1 | -1) => ((to - from) * d + n) % n;
  const dir: 1 | -1 = steps(iCm, iU, 1) < steps(iCm, iCd, 1) ? 1 : -1;
  const arc = (from: number, to: number, d: 1 | -1) => { const out: number[] = []; for (let j = from; ; j = (j + d + n) % n) { out.push(j); if (j === to) break; } return out; };
  const incisal = arc(iCm, iCd, dir);
  const argmax = (idx: readonly number[], f: (p: Point) => number) => idx.reduce((b, j) => (f(poly[j]!) > f(poly[b]!) ? j : b), idx[0]!);
  const tipCusp = runMiddle(n, argmax(incisal, (p) => p.y), (j) => poly[j]!.y, 0.002 * L);
  const tipAt = incisal.indexOf(tipCusp) >= 0 ? incisal.indexOf(tipCusp) : Math.floor(incisal.length / 2);
  const mesialPart = incisal.slice(1, Math.max(2, tipAt));
  const distalPart = incisal.slice(Math.min(incisal.length - 2, tipAt + 1), incisal.length - 1);
  if (!mesialPart.length || !distalPart.length) return null;
  const iKm = argmax(mesialPart, (p) => (p.x - wMin) / W + (p.y - uMin) / L);
  const iKd = argmax(distalPart, (p) => (wMax - p.x) / W + (p.y - uMin) / L);
  let tip = tipCusp;
  if (INCISOR(cls)) {
    const a = incisal.indexOf(iKm), b = incisal.indexOf(iKd);
    const mid = (poly[iKm]!.x + poly[iKd]!.x) / 2;
    let best = incisal[Math.floor((a + b) / 2)]!;
    for (let k = a; k <= b; k++) if (Math.abs(poly[incisal[k]!]!.x - mid) < Math.abs(poly[best]!.x - mid)) best = incisal[k]!;
    tip = best;
  }
  const cervical = arc(iCd, iCm, dir);
  let zenith = cervical[0]!;
  for (const j of cervical) if (poly[j]!.y < poly[zenith]!.y) zenith = j;
  zenith = runMiddle(n, zenith, (j) => -poly[j]!.y, 0.003 * L);
  return { zenith, mesialContact: iCm, mesialCorner: iKm, tip, distalCorner: iKd, distalContact: iCd, dir };
}

// Thin-plate spline ---------------------------------------------------------------

const tpsU = (r2: number) => (r2 > 1e-20 ? r2 * Math.log(r2) : 0);

export type Tps = {
  readonly map: (p: Point) => Point;
  /** ∂x'/∂x at p: how much the warp stretches the width there. */
  readonly stretchX: (p: Point) => number;
};

/** Exact 2D thin-plate spline through `from[i] → to[i]`. */
export function thinPlateSpline(from: readonly Point[], to: readonly Point[]): Tps | null {
  const n = from.length;
  if (n < 3 || to.length !== n) return null;
  let cx = 0, cy = 0;
  for (const p of from) { cx += p.x; cy += p.y; }
  cx /= n; cy /= n;
  let scale = 0;
  for (const p of from) scale = Math.max(scale, Math.hypot(p.x - cx, p.y - cy));
  if (!(scale > 0)) return null;
  const src = from.map((p) => ({ x: (p.x - cx) / scale, y: (p.y - cy) / scale }));
  const m = n + 3;
  const A = Array.from({ length: m }, () => new Float64Array(m + 2));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) A[i]![j] = tpsU((src[i]!.x - src[j]!.x) ** 2 + (src[i]!.y - src[j]!.y) ** 2);
    A[i]![n] = 1; A[i]![n + 1] = src[i]!.x; A[i]![n + 2] = src[i]!.y;
    A[n]![i] = 1; A[n + 1]![i] = src[i]!.x; A[n + 2]![i] = src[i]!.y;
    A[i]![m] = to[i]!.x; A[i]![m + 1] = to[i]!.y;
  }
  // Gaussian elimination with partial pivoting, two right-hand sides.
  for (let c = 0; c < m; c++) {
    let p = c;
    for (let r = c + 1; r < m; r++) if (Math.abs(A[r]![c]!) > Math.abs(A[p]![c]!)) p = r;
    if (Math.abs(A[p]![c]!) < 1e-12) return null;
    [A[c], A[p]] = [A[p]!, A[c]!];
    const row = A[c]!;
    for (let r = 0; r < m; r++) {
      if (r === c) continue;
      const f = A[r]![c]! / row[c]!;
      if (f === 0) continue;
      const target = A[r]!;
      for (let k = c; k < m + 2; k++) target[k]! -= f * row[k]!;
    }
  }
  const wx = new Float64Array(m), wy = new Float64Array(m);
  for (let r = 0; r < m; r++) { wx[r] = A[r]![m]! / A[r]![r]!; wy[r] = A[r]![m + 1]! / A[r]![r]!; }
  const map = (p: Point): Point => {
    const x = (p.x - cx) / scale, y = (p.y - cy) / scale;
    let ox = wx[n]! + wx[n + 1]! * x + wx[n + 2]! * y;
    let oy = wy[n]! + wy[n + 1]! * x + wy[n + 2]! * y;
    for (let i = 0; i < n; i++) {
      const k = tpsU((x - src[i]!.x) ** 2 + (y - src[i]!.y) ** 2);
      ox += wx[i]! * k; oy += wy[i]! * k;
    }
    return { x: ox, y: oy };
  };
  const stretchX = (p: Point): number => {
    const x = (p.x - cx) / scale, y = (p.y - cy) / scale;
    let d = wx[n + 1]!;
    for (let i = 0; i < n; i++) {
      const dx = x - src[i]!.x, r2 = dx * dx + (y - src[i]!.y) ** 2;
      if (r2 > 1e-20) d += wx[i]! * 2 * dx * (Math.log(r2) + 1);
    }
    return d / scale;
  };
  return { map, stretchX };
}

// The layout of a generated outline -------------------------------------------

/**
 * A generated outline has `LAYOUT.count` points: the first is the cervical
 * point on the long axis (the zenith of `toothFrame`), then, mesial side
 * first, the mesial contact, the mesial corner, the tip, the distal corner
 * and the distal contact at fixed indices. Any affine edit carries them.
 */
export const LAYOUT = { count: 127, mesialContact: 32, mesialCorner: 47, tip: 64, distalCorner: 81, distalContact: 96 } as const;

/** The skeleton of a tooth in its box: w across from the box middle, mesial positive, in box widths; u from the top in box lengths. */
export type Skeleton = {
  readonly zenith: Point;
  readonly mesialContact: Point;
  readonly mesialCorner: Point;
  readonly tip: Point;
  readonly distalCorner: Point;
  readonly distalContact: Point;
};

const SKELETON_KEYS = ["zenith", "mesialContact", "mesialCorner", "tip", "distalCorner", "distalContact"] as const;

/** A tooth's box: its frame with the mesial sign. */
export type ToothBox = ToothFrame & { readonly ms: 1 | -1 };

export function toothBox(tooth: ToothDesign): ToothBox {
  const frame = toothFrame(baseOutline(tooth)); // a pulled outline's box is its base's (`toothPull.ts`)
  // v points to the photo's right with u down (an upper tooth); mesial is the photo's right on the person's right side.
  return { ...frame, ms: mesialSign(tooth.fdi) };
}

const boxMid = (b: ToothBox) => (b.vMin + b.vMax) / 2;

/** Photo point → box-normalized skeleton coordinates. */
export function toBoxNormal(b: ToothBox, p: Point): Point {
  const dx = p.x - b.zenith.x, dy = p.y - b.zenith.y;
  const v = dx * b.v.x + dy * b.v.y, u = dx * b.u.x + dy * b.u.y;
  return { x: (b.ms * (v - boxMid(b))) / b.width, y: u / b.length };
}

export function fromBoxNormal(b: ToothBox, q: Point): Point {
  const v = boxMid(b) + b.ms * q.x * b.width, u = q.y * b.length;
  return { x: b.zenith.x + b.v.x * v + b.u.x * u, y: b.zenith.y + b.v.y * v + b.u.y * u };
}

/** The skeleton a generated outline carries, or null for any other outline. */
export function readLayoutSkeleton(tooth: ToothDesign): Skeleton | null {
  if (tooth.outline.length !== LAYOUT.count) return null;
  const b = toothBox(tooth);
  if (!(b.width > 1e-6 && b.length > 1e-6)) return null;
  const at = (i: number) => toBoxNormal(b, baseOutline(tooth)[i]!);
  const s: Skeleton = {
    zenith: { x: 0, y: 0 },
    mesialContact: at(LAYOUT.mesialContact),
    mesialCorner: at(LAYOUT.mesialCorner),
    tip: at(LAYOUT.tip),
    distalCorner: at(LAYOUT.distalCorner),
    distalContact: at(LAYOUT.distalContact),
  };
  // A list of 127 points that is not a generated outline fails these at once.
  const ok = s.mesialContact.x > 0.3 && s.distalContact.x < -0.3 && s.tip.y > 0.8
    && s.mesialCorner.y > 0.45 && s.distalCorner.y > 0.45 && s.mesialCorner.x > s.distalCorner.x
    && s.mesialContact.y > 0.1 && s.distalContact.y > 0.1 && s.mesialContact.y < 1 && s.distalContact.y < 1;
  return ok ? s : null;
}

/** Landmarks of the library face, box-normalized in its own box (contacts span the width, top to tip the length). */
export function faceSkeleton(face: CrownFace): Skeleton {
  const p = face.polygon, lm = face.landmarks;
  let uMin = Infinity, uMax = -Infinity, wMin = Infinity, wMax = -Infinity;
  for (const q of p) { uMin = Math.min(uMin, q.y); uMax = Math.max(uMax, q.y); wMin = Math.min(wMin, q.x); wMax = Math.max(wMax, q.x); }
  const W = wMax - wMin, L = uMax - uMin, mid = (wMin + wMax) / 2;
  const n = (i: number) => ({ x: (p[i]!.x - mid) / W, y: (p[i]!.y - uMin) / L });
  return {
    zenith: n(lm.zenith), mesialContact: n(lm.mesialContact), mesialCorner: n(lm.mesialCorner),
    tip: n(lm.tip), distalCorner: n(lm.distalCorner), distalContact: n(lm.distalContact),
  };
}

// Generation of the outline -------------------------------------------------------

function arcIndices(n: number, from: number, to: number, dir: 1 | -1): number[] {
  const out: number[] = [];
  for (let j = from; ; j = (j + dir + n) % n) { out.push(j); if (j === to) break; }
  return out;
}

function arcLengths(pts: readonly Point[]): number[] {
  const s = [0];
  for (let i = 1; i < pts.length; i++) s.push(s[i - 1]! + Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y));
  return s;
}

/** `count` points from the start of an open polyline at even arc length, its end excluded. */
function resampleOpen(pts: readonly Point[], count: number): Point[] {
  const s = arcLengths(pts), total = s[s.length - 1]!;
  const out: Point[] = [];
  let j = 0;
  for (let k = 0; k < count; k++) {
    const t = (k / count) * total;
    while (j < pts.length - 2 && s[j + 1]! < t) j++;
    const a = pts[j]!, b = pts[j + 1] ?? a;
    const f = (t - s[j]!) / Math.max(1e-12, s[j + 1]! - s[j]!);
    out.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });
  }
  return out;
}

/** Point at fraction `t` of the arc length of an open polyline. */
function atFraction(pts: readonly Point[], s: readonly number[], t: number): Point {
  const total = s[s.length - 1]!, target = Math.max(0, Math.min(1, t)) * total;
  let j = 0;
  while (j < pts.length - 2 && s[j + 1]! < target) j++;
  const a = pts[j]!, b = pts[j + 1] ?? a;
  const f = (target - s[j]!) / Math.max(1e-12, s[j + 1]! - s[j]!);
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
}

export type GenerateOptions = {
  readonly fallbackFamily?: CrownFamily;
  /** The skeleton to generate under; by default the one the outline carries. */
  readonly skeleton?: Skeleton;
};

/** The skeleton in absolute frame-local (w, u) of the box, mesial positive, w from the box zenith line. */
function skeletonInBox(b: ToothBox, s: Skeleton): Record<(typeof SKELETON_KEYS)[number], Point> {
  const mid = b.ms * boxMid(b);
  const out = {} as Record<(typeof SKELETON_KEYS)[number], Point>;
  for (const k of SKELETON_KEYS) out[k] = { x: mid + s[k].x * b.width, y: s[k].y * b.length };
  return out;
}




/**
 * Width of the crown at the cemento-enamel junction as a share of its width
 * at the contacts (Nelson SJ, Wheeler's Dental Anatomy, 10th ed., 2015,
 * tables of chapter 1, maxillary: central 7.0 / 8.5, lateral 5.0 / 6.5,
 * canine 5.5 / 7.5, first premolar 5.0 / 7.0, second 5.0 / 6.5, first molar
 * 8.0 / 10.0, second 7.0 / 9.0).
 */
const NECK_SHARE: Readonly<Record<ToothClass, number>> = {
  central: 0.82, lateral: 0.77, canine: 0.73, premolar1: 0.71, premolar2: 0.77, molar1: 0.8, molar2: 0.78,
};

/**
 * The contacts are the widest points of a crown seen from the front, and the
 * neck narrows towards the junction: no point of the generated outline stands
 * wider than its contacts, and above them none wider than the neck allows
 * (a scanned crown turned with the arch shows its proximal wall at the
 * cervical corners, wider than the crown the photograph shows).
 */
/**
 * From the contacts down a crown keeps its own side. A face seen turned is widest a little away from
 * the point found as its contact, and cut at the contact's line its side would be a straight edge: the
 * half that stands out is drawn in as a whole instead (most at its widest point, nothing at the middle),
 * so the widest point comes to the contact's line and the side stays the crown's own curve. Returns the
 * map of a point's place across the crown, and its inverse.
 */
function drawIn(pts: readonly Point[], target: Record<(typeof SKELETON_KEYS)[number], Point>): ((x: number) => number) & { back: (x: number) => number; any: boolean } {
  const wM = target.mesialContact.x, wD = target.distalContact.x, mid = (wM + wD) / 2;
  let overM = 0, overD = 0;
  for (const p of pts) {
    if (p.y >= target.mesialContact.y) overM = Math.max(overM, p.x - wM);
    if (p.y >= target.distalContact.y) overD = Math.max(overD, wD - p.x);
  }
  const forward = (x: number): number => {
    const d = x - mid, over = d >= 0 ? overM : overD, half = (d >= 0 ? wM - mid : mid - wD) + over;
    if (!(over > 0) || !(half > 1e-9)) return x;
    const t = Math.min(1, Math.abs(d) / half), s = t * t * (3 - 2 * t);
    return mid + d * (1 - (over / half) * s);
  };
  // The map grows with x, so its inverse is found by halving.
  const back = (x: number): number => {
    const d = x - mid, over = d >= 0 ? overM : overD;
    if (!(over > 0)) return x;
    let lo = Math.min(x, mid), hi = Math.max(x, mid) + (d >= 0 ? 1 : 0) * over;
    if (d < 0) { lo = x - over; hi = mid; }
    for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (forward(m) < x) lo = m; else hi = m; }
    return (lo + hi) / 2;
  };
  return Object.assign(forward, { back, any: overM > 0 || overD > 0 });
}

function keepWithinContacts(pts: Point[], target: Record<(typeof SKELETON_KEYS)[number], Point>, cls: ToothClass): Point[] {
  const wM = target.mesialContact.x, wD = target.distalContact.x;
  const mid = (wM + wD) / 2, neck = NECK_SHARE[cls];
  const g = (t: number) => { const c = 1 - Math.max(0, Math.min(1, t)); return neck + (1 - neck) * (1 - c * c); };
  const drawn = drawIn(pts, target);
  return pts.map((p) => ({ x: drawn(p.x), y: p.y })).map((p) => {
    const hi = mid + (wM - mid) * g(p.y / Math.max(1e-6, target.mesialContact.y));
    const lo = mid - (mid - wD) * g(p.y / Math.max(1e-6, target.distalContact.y));
    return { x: Math.max(lo, Math.min(hi, p.x)), y: p.y };
  });
}

/**
 * The neck of a generated crown: what the gingiva draws over it, a smooth
 * convex arch from one contact over the zenith to the other. The scanned
 * crowns are cut at the cemento-enamel junction, and seen turned the cut
 * leaves steps and points at the neck that the gum would hide; the arch keeps
 * the crown's own width at the neck and its zenith, and nothing of the cut.
 */
function gingivalArc(arc: readonly Point[], zenithU: number): Point[] {
  if (arc.length < 4) return [...arc];
  const first = arc[0]!, last = arc[arc.length - 1]!;
  // Upper convex chain (u grows towards the edge) from the distal contact to the mesial one.
  const pts = [...arc].sort((a, b) => a.x - b.x || a.y - b.y);
  const side = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const chain: Point[] = [];
  for (const p of pts) {
    while (chain.length >= 2 && side(chain[chain.length - 2]!, chain[chain.length - 1]!, p) <= 0) chain.pop();
    chain.push(p);
  }
  // The chain runs from the smaller w to the larger; the arc from the distal contact (smaller w) to the mesial.
  const ordered = first.x <= last.x ? chain : [...chain].reverse();
  ordered[0] = first;
  ordered[ordered.length - 1] = last;
  const s = arcLengths(ordered), total = s[s.length - 1]!;
  const n = Math.max(24, Math.round(arc.length * 1.5));
  let out = Array.from({ length: n + 1 }, (_, i) => atFraction(ordered, s, i / n));
  if (!(total > 0)) return [...arc];
  for (let pass = 0; pass < 8; pass++) {
    out = out.map((p, i) => (i === 0 || i === n ? p : {
      x: 0.25 * out[i - 1]!.x + 0.5 * p.x + 0.25 * out[i + 1]!.x,
      y: 0.25 * out[i - 1]!.y + 0.5 * p.y + 0.25 * out[i + 1]!.y,
    }));
  }
  // Smoothing lowers the top; it is lifted back to the zenith's level, the ends staying at the contacts.
  let top = 0;
  for (let i = 1; i < n; i++) if (out[i]!.y < out[top]!.y) top = i;
  const lift = out[top]!.y - zenithU;
  if (top > 0 && top < n && Math.abs(lift) > 1e-9) {
    out = out.map((p, i) => {
      const t = i <= top ? i / top : (n - i) / (n - top);
      return { x: p.x, y: p.y - lift * Math.sin((Math.PI / 2) * t) };
    });
  }
  return out;
}

/**
 * The superellipse a body's neck is drawn with over its place (`ownNeck`): 2 an ellipse, more a squarer arch. (A
 * premolar's neck is its own: `premolarNeck`.)
 */
const NECK_ROUNDNESS: Readonly<Record<ToothClass, number>> = {
  central: 2.6, lateral: 2.6, canine: 2.6, premolar1: 2.0, premolar2: 2.0, molar1: 2.3, molar2: 2.3,
};

/** How far a cusp's slope may round out below the straight line from its corner to its tip, as a share of the corner's drop. */
const CUSP_BULGE = 0.2;

/**
 * The neck of a premolar or a molar: one smooth arch from the distal contact over the zenith to the mesial
 * one, a quarter of a superellipse on each side (as a neck seated on the gum is drawn, `seatNecks.ts`): it
 * leaves each contact along the crown's side and rounds over, convex everywhere, with no corner and no
 * straight run. Frame-local (w, u), from the distal contact to the mesial.
 */
function ownNeck(distal: Point, mesial: Point, zenith: Point, n = 2.6): Point[] {
  const steps = 20;
  const zw = Math.max(distal.x + 0.3 * (mesial.x - distal.x), Math.min(mesial.x - 0.3 * (mesial.x - distal.x), zenith.x));
  const quarter = (contact: Point): Point[] => {
    const a = contact.x - zw, b = contact.y - zenith.y;
    return Array.from({ length: steps }, (_, i) => {
      const t = ((Math.PI / 2) * i) / steps;
      return { x: zw + a * Math.pow(Math.cos(t), 2 / n), y: contact.y - b * Math.pow(Math.sin(t), 2 / n) };
    });
  };
  return [...quarter(distal), { x: zw, y: zenith.y }, ...quarter(mesial).reverse()];
}

/**
 * The warp of a face onto skeleton points: exact at the six landmarks, and
 * local. Four points of the neck (a third and two thirds of the way from each
 * contact to the zenith) follow the least-squares affine map of the landmarks,
 * so moving a contact or a corner bends the outline near it and not the
 * whole crown.
 */
function landmarkWarp(poly: readonly Point[], lm: FaceLandmarks, to: readonly Point[]): Tps | null {
  const from = SKELETON_KEYS.map((k) => poly[lm[k]]!);
  const affine = leastSquaresAffine(from, to);
  if (!affine) return null;
  const anchors: Point[] = [];
  for (const [a, c] of [[lm.distalContact, lm.zenith], [lm.zenith, lm.mesialContact]] as const) {
    const pts = arcIndices(poly.length, a, c, lm.dir).map((i) => poly[i]!);
    const s = arcLengths(pts);
    for (const t of [1 / 3, 2 / 3]) anchors.push(atFraction(pts, s, t));
  }
  return thinPlateSpline([...from, ...anchors], [...to, ...anchors.map(affine)]);
}

function leastSquaresAffine(from: readonly Point[], to: readonly Point[]): ((p: Point) => Point) | null {
  // Normal equations of x' = a x + b y + c (and the same for y').
  let sxx = 0, sxy = 0, syy = 0, sx = 0, sy = 0;
  let tx = [0, 0, 0], ty = [0, 0, 0];
  const n = from.length;
  for (let i = 0; i < n; i++) {
    const { x, y } = from[i]!, q = to[i]!;
    sxx += x * x; sxy += x * y; syy += y * y; sx += x; sy += y;
    tx = [tx[0]! + x * q.x, tx[1]! + y * q.x, tx[2]! + q.x];
    ty = [ty[0]! + x * q.y, ty[1]! + y * q.y, ty[2]! + q.y];
  }
  const M = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]];
  const det = (m: number[][]) => m[0]![0]! * (m[1]![1]! * m[2]![2]! - m[1]![2]! * m[2]![1]!) - m[0]![1]! * (m[1]![0]! * m[2]![2]! - m[1]![2]! * m[2]![0]!) + m[0]![2]! * (m[1]![0]! * m[2]![1]! - m[1]![1]! * m[2]![0]!);
  const D = det(M);
  if (Math.abs(D) < 1e-12) return null;
  const solve = (r: number[]) => [0, 1, 2].map((c) => det(M.map((row, i) => row.map((v, j) => (j === c ? r[i]! : v)))) / D);
  const [a, bb, c] = solve(tx), [d, e, f] = solve(ty);
  return (p) => ({ x: a! * p.x + bb! * p.y + c!, y: d! * p.x + e! * p.y + f! });
}

/**
 * The outline of the tooth's crown generated under a skeleton in the tooth's
 * current box (`toothFrame` of its outline): the crown's face at the turn that
 * shows its own proportion, warped so its landmarks lie on the skeleton,
 * laid out (`LAYOUT`), and kept to the box's centre, width and length.
 */
export function generateCrownOutline(tooth: ToothDesign, skeleton: Skeleton, options: GenerateOptions = {}): Point[] | null {
  if (!generatesCrown(tooth.fdi)) return null;
  const src = resolveCrownSource(tooth, options.fallbackFamily);
  if (!src) return null;
  const b = toothBox(tooth);
  if (!(b.width > 1 && b.length > 1)) return null;
  const hand = handPoseOf(tooth);
  const target = skeletonInBox(b, skeleton);
  const cls = toothClassOf(tooth.fdi);
  // A side tooth is its own body, scaled to its place: no warp (`drawnAsBody`).
  const made = drawnAsBody(tooth) ? bodyOutline(src, tooth, target, cls, hand.torqueDeg) : warpedOutline(src, tooth, b, target, cls, hand);
  if (!made) return null;
  const { warped, lm, cervical } = made;
  const n = warped.length, dir = lm.dir;
  const seg = (a: number, c: number) => arcIndices(n, a, c, dir).map((i) => warped[i]!);
  return layOutline(tooth, b, warped, lm, cervical, seg, target);
}

/** A body's outline under a skeleton (`bodyFace`). */
function bodyOutline(src: CrownSource, tooth: ToothDesign, target: Record<(typeof SKELETON_KEYS)[number], Point>, cls: ToothClass, torqueDeg: number) {
  const body = bodyView(src, tooth.fdi, bodyTurnDeg(tooth), torqueDeg);
  return body ? bodyFace(tooth, body, target, cls) : null;
}

/** The crown's face at its turn warped so its landmarks lie on the skeleton, its neck a tooth's own arch. */
function warpedOutline(src: CrownSource, tooth: ToothDesign, b: ToothBox, target: Record<(typeof SKELETON_KEYS)[number], Point>, cls: ToothClass, hand: HandPose): { warped: Point[]; lm: FaceLandmarks; cervical: Point[] } | null {
  const turn = baseTurnDeg(src, tooth, b) + hand.turnDeg;
  const face = crownFace(src, tooth.fdi, turn, hand.torqueDeg);
  if (!face) return null;
  const lm = face.landmarks, poly = face.polygon;
  const tps = landmarkWarp(poly, lm, SKELETON_KEYS.map((k) => target[k]));
  if (!tps) return null;
  let mapped = poly.map(tps.map);
  // Where a side will be drawn in to its contact's line (`drawIn`), the corners and the tip are sent out
  // by as much beforehand, so they come to rest where the skeleton has them: generated again under the
  // skeleton it carries, a crown is itself.
  const drawn = drawIn(mapped, target);
  if (drawn.any) {
    const out = (p: Point): Point => ({ x: drawn.back(p.x), y: p.y });
    const sent = { ...target, mesialCorner: out(target.mesialCorner), tip: out(target.tip), distalCorner: out(target.distalCorner) };
    const again = landmarkWarp(poly, lm, SKELETON_KEYS.map((k) => sent[k]));
    if (again) mapped = poly.map(again.map);
  }
  // Nothing stands below the tip (the edge's lowest point is the box's length).
  const warped = keepWithinContacts(mapped, target, toothClassOf(tooth.fdi))
    .map((p) => (p.y > target.tip.y ? { x: p.x, y: target.tip.y } : p));
  const n = warped.length, dir = lm.dir;
  // A cusp has two slopes that fall to its tip. A scanned crown seen turned shows a second low place beside
  // its cusp (the proximal ridge, the palatal cusp behind), and held at the tip's level that place was a flat
  // run from a corner to the tip. From each corner to the tip a side tooth's edge stands no lower than a
  // gently rounded slope between the two.
  if (INCISOR(toothClassOf(tooth.fdi)) === false) {
    for (const corner of [lm.mesialCorner, lm.distalCorner]) {
      const a = warped[corner]!, t = warped[lm.tip]!;
      const span = t.x - a.x, drop = t.y - a.y;
      if (!(Math.abs(span) > 1e-6 && drop > 0)) continue;
      const run = corner === lm.mesialCorner ? arcIndices(n, lm.mesialCorner, lm.tip, dir) : arcIndices(n, lm.tip, lm.distalCorner, dir);
      for (const i of run) {
        const p = warped[i]!, f = Math.max(0, Math.min(1, (p.x - a.x) / span));
        const most = a.y + drop * (f + CUSP_BULGE * 4 * f * (1 - f));
        if (p.y > most) warped[i] = { x: p.x, y: most };
      }
    }
  }
  if (cls === "lateral") lateralEdge(tooth, warped, lm, target);
  // Orientation: from the mesial contact through the tip to the distal contact.
  const seg = (a: number, c: number) => arcIndices(n, a, c, dir).map((i) => warped[i]!);
  // Behind the canine a scanned crown turned with the arch shows the flat cut of its neck and the corner of
  // its proximal wall; its neck is drawn as a tooth's own arch instead (`ownNeck`).
  const cervical = cls === "central" || cls === "lateral" || cls === "canine"
    ? gingivalArc(seg(lm.distalContact, lm.mesialContact), target.zenith.y)
    : ownNeck(warped[lm.distalContact]!, warped[lm.mesialContact]!, target.zenith);
  return { warped, lm, cervical };
}

/**
 * A lateral incisor's incisal outline, in place in `warped` (box-local, w mesial positive): the scanned lateral warped
 * onto its skeleton kept its own round incisal end between the landmarks, an egg's, and read as a drop. A lateral's
 * own: the mesial side leaves its contact nearly upright and turns at a nearly square mesial angle (`mesialAngleRadius`,
 * about 0.05 of the width), the edge runs gently convex through the tip and rises distally to a distal angle rounded
 * and lowered from some 15 % of the length (`distalAngleRadius`, about 0.2), and the distal side runs inclined up to
 * its contact. Through the skeleton's corners and tip exactly (the outline still carries its skeleton); towards each
 * contact the crown's own side (its type) takes over.
 */
function lateralEdge(tooth: ToothDesign, warped: Point[], lm: FaceLandmarks, target: Record<(typeof SKELETON_KEYS)[number], Point>): void {
  const n = warped.length;
  const kM = warped[lm.mesialContact]!, cM = warped[lm.mesialCorner]!, tip = warped[lm.tip]!, cD = warped[lm.distalCorner]!, kD = warped[lm.distalContact]!;
  const width = target.mesialContact.x - target.distalContact.x;
  if (!(width > 1e-6) || !(cM.y > kM.y && cD.y > kD.y)) return;
  const params = tooth.form?.params ?? {}, neutral = morphDefaults(tooth.fdi);
  const num = (k: string, d: number) => { const v = params[k]; return typeof v === "number" && Number.isFinite(v) ? v : d; };
  const rM = (0.03 + Math.max(0, Math.min(0.3, num("mesialAngleRadius", neutral.mesialAngleRadius)))) * width;
  const rD = (0.04 + Math.max(0, Math.min(0.3, num("distalAngleRadius", neutral.distalAngleRadius)))) * width;
  // The sides leave their contacts upright; the corners and the tip are where the rounded outline passes.
  const vM = { x: kM.x, y: kM.y + 0.45 * (cM.y - kM.y) }, vD = { x: kD.x, y: kD.y + 0.35 * (cD.y - kD.y) };
  const big = width;
  const radii = [0, big, rM, big, rD, big, 0];
  const pts = [kM, vM, { ...cM }, { ...tip }, { ...cD }, vD, kD];
  const mid = (i: number): Point => {
    const prev = pts[i - 1]!, p = pts[i]!, next = pts[i + 1]!;
    const lp = Math.hypot(p.x - prev.x, p.y - prev.y) || 1, ln = Math.hypot(next.x - p.x, next.y - p.y) || 1;
    const d = Math.min(radii[i]!, 0.4 * lp, 0.4 * ln);
    return { x: p.x + 0.25 * d * ((prev.x - p.x) / lp + (next.x - p.x) / ln), y: p.y + 0.25 * d * ((prev.y - p.y) / lp + (next.y - p.y) / ln) };
  };
  // The virtual corners whose rounding passes through the skeleton's points.
  for (let pass = 0; pass < 12; pass++) {
    for (const [i, want] of [[2, cM], [3, tip], [4, cD]] as const) {
      const m = mid(i);
      pts[i] = { x: pts[i]!.x + want.x - m.x, y: pts[i]!.y + want.y - m.y };
    }
  }
  const curve = roundedPolyline(pts, radii);
  // Split the curve at the points nearest the skeleton's corners and tip.
  const nearest = (q: Point, from: number) => { let best = from; for (let i = from; i < curve.length; i++) if (Math.hypot(curve[i]!.x - q.x, curve[i]!.y - q.y) < Math.hypot(curve[best]!.x - q.x, curve[best]!.y - q.y)) best = i; return best; };
  const iM = nearest(cM, 0), iT = nearest(tip, iM), iD = nearest(cD, iT);
  const parts = [curve.slice(0, iM + 1), curve.slice(iM, iT + 1), curve.slice(iT, iD + 1), curve.slice(iD)];
  const marks = [lm.mesialContact, lm.mesialCorner, lm.tip, lm.distalCorner, lm.distalContact];
  const ease = (t: number) => { const c = Math.max(0, Math.min(1, t)); return c * c * (3 - 2 * c); };
  for (let k = 0; k < 4; k++) {
    const idx = arcIndices(n, marks[k]!, marks[k + 1]!, lm.dir);
    const part = parts[k]!, s = arcLengths(part);
    idx.forEach((i, j) => {
      const f = idx.length > 1 ? j / (idx.length - 1) : 0;
      const q = atFraction(part, s, f);
      // Near each contact the crown's own side, the designed outline from the corners on.
      const w = k === 0 ? ease(f / 0.6) : k === 3 ? ease((1 - f) / 0.6) : 1;
      warped[i] = { x: warped[i]!.x + (q.x - warped[i]!.x) * w, y: warped[i]!.y + (q.y - warped[i]!.y) * w };
    });
  }
}

/**
 * An outline laid out (`LAYOUT`) from a face in the box, its cervical arc from the distal contact to
 * the mesial one, and kept to the box's centre, width and length.
 */
function layOutline(
  tooth: ToothDesign, b: ToothBox, warped: readonly Point[], lm: FaceLandmarks, cervical: readonly Point[],
  seg: (a: number, c: number) => Point[], target: Record<(typeof SKELETON_KEYS)[number], Point>,
): Point[] {
  // The axis point: on the cervical arc straight above the centroid. Whatever
  // of the neck stands above its level (the zenith, a little distal of the
  // axis) is held at that level: the renderer draws nothing above the box.
  const { c: centroid } = polygonCentroid(warped);
  let ai = 0;
  for (let i = 1; i < cervical.length; i++) if (Math.abs(cervical[i]!.x - centroid.x) < Math.abs(cervical[ai]!.x - centroid.x)) ai = i;
  // The zenith's level is the top of the box (u = 0); the arc between the axis and the
  // zenith, within a fraction of a pixel of it, is held there.
  // A lower crown's neck is shown as it is generated (an upper one's is drawn again on the gum, `seatNecks.ts`): where
  // its arch ends a hair under the place's zenith (a body that does not reach it), the axis point put at the zenith
  // stood over the arch as a barb. Its top is its arch's own, and the box is kept by the scaling below.
  const top = tooth.fdi > 30 ? Math.min(...cervical.map((p) => p.y)) : Math.min(target.zenith.y, ...cervical.map((p) => p.y));
  const near = cervical[ai]!.y;
  // Where the zenith stands away from the axis (a canine seen turned), the arch at the axis is lower than its
  // top, and an axis point put at the top's level would stand over the arch as a barb. The arch is lifted to
  // the top's level from the zenith to the axis, and eased back down over as much again beyond the axis, so
  // the top of the box is a short level piece of the neck and the outline has no point of its own.
  let zi = 0;
  for (let i = 1; i < cervical.length; i++) if (cervical[i]!.y < cervical[zi]!.y) zi = i;
  const rise = near - top, reachBeyond = Math.abs(ai - zi);
  const flat = cervical.map((p, i) => {
    if (!(rise > 1e-9) || reachBeyond === 0) return p;
    const between = (i - zi) * (ai - zi) >= 0 && Math.abs(i - zi) <= reachBeyond;
    if (between) return { x: p.x, y: top };
    const past = (i - ai) * (ai - zi) > 0 ? Math.abs(i - ai) : Infinity;
    if (past > reachBeyond) return p;
    const t = past / reachBeyond, ease = t * t * (3 - 2 * t);
    // No higher than the top, no lower than the arch was.
    return { x: p.x, y: Math.min(p.y, Math.max(top, p.y - rise * (1 - ease))) };
  });
  const axis = { x: centroid.x, y: top };
  // cervical runs distal contact → … → mesial contact; split at the axis point.
  const toMesial = [axis, ...flat.slice(ai + 1)];
  const fromDistal = [...flat.slice(0, ai + 1), axis];
  const parts: Point[] = [
    ...resampleOpen(toMesial, LAYOUT.mesialContact),
    ...resampleOpen(seg(lm.mesialContact, lm.mesialCorner), LAYOUT.mesialCorner - LAYOUT.mesialContact),
    ...resampleOpen(seg(lm.mesialCorner, lm.tip), LAYOUT.tip - LAYOUT.mesialCorner),
    ...resampleOpen(seg(lm.tip, lm.distalCorner), LAYOUT.distalCorner - LAYOUT.tip),
    ...resampleOpen(seg(lm.distalCorner, lm.distalContact), LAYOUT.distalContact - LAYOUT.distalCorner),
    ...resampleOpen(fromDistal, LAYOUT.count - LAYOUT.distalContact),
  ];
  // The axis point stands straight above the centroid `toothFrame` takes (of the smooth
  // curve through the points), so the long axis of the box is kept and not turned a little
  // at every generation.
  for (let pass = 0; pass < 2; pass++) {
    const c = toothFrame(parts).centre;
    parts[0] = { x: c.x, y: parts[0]!.y };
  }
  let outline = parts.map((p) => {
    const v = b.ms * p.x, u = p.y;
    return { x: b.zenith.x + b.v.x * v + b.u.x * u, y: b.zenith.y + b.v.y * v + b.u.y * u };
  });
  // Keep the box: the same centre, width, length and long axis as before (ACCEPTANCE E3).
  for (let pass = 0; pass < 3; pass++) {
    const f = toothFrame(outline);
    if (!(f.width > 1e-6 && f.length > 1e-6)) break;
    const angle = Math.atan2(f.u.x * b.u.y - f.u.y * b.u.x, f.u.x * b.u.x + f.u.y * b.u.y);
    const sw = b.width / f.width, sl = b.length / f.length;
    if (Math.abs(angle) < 1e-7 && Math.abs(sw - 1) < 1e-7 && Math.abs(sl - 1) < 1e-7
      && Math.hypot(f.centre.x - b.centre.x, f.centre.y - b.centre.y) < 1e-6) break;
    const c = Math.cos(angle), s = Math.sin(angle);
    outline = outline.map((p) => {
      const dx = p.x - f.centre.x, dy = p.y - f.centre.y;
      const rx = dx * c - dy * s, ry = dx * s + dy * c;
      const v = (rx * b.v.x + ry * b.v.y) * sw, u = (rx * b.u.x + ry * b.u.y) * sl;
      return { x: b.centre.x + b.v.x * v + b.u.x * u, y: b.centre.y + b.v.y * v + b.u.y * u };
    });
  }
  if (drawnAsBody(tooth)) {
    // A body's sides on its box's sides: a crown cut at its place has its centroid off the box's middle, and
    // kept by its centroid it would leave a sliver between it and the nearer neighbour.
    let v0 = Infinity, v1 = -Infinity;
    for (const p of outline) { const v = (p.x - b.zenith.x) * b.v.x + (p.y - b.zenith.y) * b.v.y; v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    const dv = (b.vMin + b.vMax) / 2 - (v0 + v1) / 2;
    if (Math.abs(dv) > 1e-9) outline = outline.map((p) => ({ x: p.x + b.v.x * dv, y: p.y + b.v.y * dv }));
  }
  return withPull(tooth, outline); // what a hand pulled is laid on again (`toothPull.ts`)
}

// The mesh drawn under an outline ---------------------------------------------------

/** A crown mesh already warped onto its outline, for the renderer. */
export type GeneratedCrownMesh = {
  readonly key: string;
  readonly turnDeg: number;
  /** Per vertex: x across the box 0..1 (vMin..vMax), y down the box 0..1, z depth (mm, + away from the camera). */
  readonly view: Float32Array;
  /** Per vertex unit normals in (v, u, z) of the box. */
  readonly normals: Float32Array;
  /**
   * Per vertex, where it stands across the crown's own mesiodistal width, -0.5..0.5 (+ toward the box's +x), when
   * that is not its place across the box: a body seen turned, part of it behind its neighbour. The shader's
   * ridge, lobes and contact shade stand on the tooth, not on what is seen of it.
   */
  readonly across?: Float32Array;
  readonly triangles: readonly Tri[];
  readonly depthMm: number;
  /** Largest distance between the warped mesh's landmarks and the outline's, photo px. */
  readonly landmarkErrorPx: number;
  /** Largest distance of the warped face edge from the drawn outline, photo px. */
  readonly silhouetteErrorPx: number;
};

/** The outline as it is drawn (a polyline with a crown form, a smooth curve without). */
function drawnOutline(tooth: ToothDesign): { pts: Point[]; perPoint: number } {
  if (tooth.form) return { pts: [...tooth.outline], perPoint: 1 };
  const per = 6;
  const pts = sampleCurve(curveThrough(tooth.outline, true), per);
  pts.pop();
  return { pts, perPoint: per };
}

/** Landmark indices of a drawn outline: from its layout, or found on it. */
function targetLandmarks(tooth: ToothDesign, local: readonly Point[], perPoint: number): FaceLandmarks | null {
  if (tooth.outline.length === LAYOUT.count && readLayoutSkeleton(tooth)) {
    let zenith = 0;
    const cervical = arcIndices(local.length, LAYOUT.distalContact * perPoint, LAYOUT.mesialContact * perPoint, 1);
    for (const j of cervical) if (local[j]!.y < local[zenith]!.y) zenith = j;
    return {
      zenith, mesialContact: LAYOUT.mesialContact * perPoint, mesialCorner: LAYOUT.mesialCorner * perPoint,
      tip: LAYOUT.tip * perPoint, distalCorner: LAYOUT.distalCorner * perPoint, distalContact: LAYOUT.distalContact * perPoint, dir: 1,
    };
  }
  return detectLandmarks(local, toothClassOf(tooth.fdi));
}

/** Corresponding points along two closed outlines split at the same landmarks. */
function correspondence(
  a: readonly Point[], la: FaceLandmarks, b: readonly Point[], lb: FaceLandmarks, perSegment: readonly number[],
): { from: Point[]; to: Point[] } {
  const order = [la.mesialContact, la.mesialCorner, la.tip, la.distalCorner, la.distalContact] as const;
  const orderB = [lb.mesialContact, lb.mesialCorner, lb.tip, lb.distalCorner, lb.distalContact] as const;
  const from: Point[] = [], to: Point[] = [];
  for (let s = 0; s < 4; s++) {
    const a0 = order[s]!, a1 = order[s + 1]!, b0 = orderB[s]!, b1 = orderB[s + 1]!;
    const pa = arcIndices(a.length, a0, a1, la.dir).map((i) => a[i]!);
    const pb = arcIndices(b.length, b0, b1, lb.dir).map((i) => b[i]!);
    const sa = arcLengths(pa), sb = arcLengths(pb), k = perSegment[s]!;
    for (let i = 0; i < k; i++) { from.push(atFraction(pa, sa, i / k)); to.push(atFraction(pb, sb, i / k)); }
  }
  // The cervical arc, distal contact → mesial contact, sampled more densely.
  const pa = arcIndices(a.length, la.distalContact, la.mesialContact, la.dir).map((i) => a[i]!);
  const pb = arcIndices(b.length, lb.distalContact, lb.mesialContact, lb.dir).map((i) => b[i]!);
  const sa = arcLengths(pa), sb = arcLengths(pb), k = perSegment[4]!;
  for (let i = 0; i < k; i++) { from.push(atFraction(pa, sa, i / k)); to.push(atFraction(pb, sb, i / k)); }
  return { from, to };
}

const meshCache = new Map<string, GeneratedCrownMesh>();

/** Points per boundary segment: mesial contact → corner → tip → corner → distal contact, cervical arc. */
const BOUNDARY_SAMPLES = [10, 10, 10, 10, 24] as const;

/**
 * The crown's closed mesh warped so its silhouette is the drawn outline: the
 * face at the turn the outline's proportion asks for, every vertex outside
 * the face (the proximal walls, the palatal cusp, the cut at the neck, which
 * stand behind the neighbour or under the gum) laid onto the face's edge, and
 * the whole carried by a thin-plate spline through corresponding points of
 * the face and the outline. Depth follows the local width.
 */
export function generatedCrownMesh(tooth: ToothDesign, fallbackFamily: CrownFamily = "ovoid"): GeneratedCrownMesh | null {
  // A crown placed on a scan keeps its own 3D pose and projection.
  if (!generatesCrown(tooth.fdi) || tooth.pose3d) return null;
  const src = resolveCrownSource(tooth, fallbackFamily);
  if (!src) return null;
  const hand = handPoseOf(tooth);
  const sourceKey = `${src.key}|${hand.turnDeg}|${hand.torqueDeg}`;
  const same = byOutline.get(tooth.outline);
  if (same && same.source === sourceKey && same.fdi === tooth.fdi) return same.mesh;
  const b = toothBox(tooth);
  if (!(b.width > 0.5 && b.length > 0.5)) return null;
  const { pts, perPoint } = drawnOutline(tooth);
  const local = pts.map((p) => {
    const dx = p.x - b.zenith.x, dy = p.y - b.zenith.y;
    return { x: b.ms * (dx * b.v.x + dy * b.v.y), y: dx * b.u.x + dy * b.u.y };
  });
  // The mesh is drawn into the tooth's box, so it depends on the outline's shape in the box
  // and on the box's proportion (depth follows width). Both are quantized finely enough to be
  // invisible (a 200th of the box, 5 % of the proportion: the depth only) and coarsely enough that a drag does
  // not build a new mesh at every frame.
  const shapeKey = radialSignature(local, b.width, b.length).join(",");
  const body = drawnAsBody(tooth);
  const turn = body ? bodyTurnDeg(tooth) : baseTurnDeg(src, tooth, b) + hand.turnDeg;
  const key = `${body ? `body|${bodyLightTurnDeg(tooth)}|` : ""}${src.key}|${tooth.fdi}|${turn}|${hand.torqueDeg}|${Math.round(Math.log(b.width / b.length) / 0.05)}|${hashString(shapeKey)}`;
  const hit = meshCache.get(key);
  if (hit) {
    byOutline.set(tooth.outline, { source: sourceKey, fdi: tooth.fdi, mesh: hit });
    return hit;
  }
  if (body) {
    const made = bodyMesh(tooth, src, b, local, key);
    if (made) {
      if (meshCache.size > 96) meshCache.delete(meshCache.keys().next().value!);
      meshCache.set(key, made);
      byOutline.set(tooth.outline, { source: sourceKey, fdi: tooth.fdi, mesh: made });
    }
    return made;
  }
  const face = crownFace(src, tooth.fdi, turn, hand.torqueDeg);
  const lt = targetLandmarks(tooth, local, perPoint);
  if (!face || !lt) return null;
  const { from, to } = correspondence(face.polygon, face.landmarks, local, lt, BOUNDARY_SAMPLES);
  const tps = thinPlateSpline(from, to);
  if (!tps) return null;
  const ms = b.ms;
  const vCount = src.vertices.length;
  const view = new Float32Array(vCount * 3);
  const poly = face.polygon;
  // Scale of the warp: photo px per mm, from the lengths.
  let fMin = Infinity, fMax = -Infinity;
  for (const p of poly) { fMin = Math.min(fMin, p.y); fMax = Math.max(fMax, p.y); }
  const pxPerMm = b.length / Math.max(1e-6, fMax - fMin);
  // Each welded position once (a scanned crown comes as a triangle soup).
  const fv = faceVertices(src, face);
  const metricW = new Float64Array(fv.count * 3);
  // Where a hand pulled the outline (`toothPull.ts`), the warped crown follows it row by row as a body does
  // (`rowSqueeze`): the warp lays the crown under its skeleton's landmarks, and between them a pull of 16 px or more
  // left a band of the old tooth between the new outline and the painted crown.
  const pulledBase = baseOutline(tooth);
  const squeeze = pulledBase === tooth.outline ? (w: number) => w : rowSqueeze(pulledBase.map((p) => {
    const dx = p.x - b.zenith.x, dy = p.y - b.zenith.y;
    return { x: b.ms * (dx * b.v.x + dy * b.v.y), y: dx * b.u.x + dy * b.u.y };
  }), local);
  for (let k = 0; k < fv.count; k++) {
    const p = { x: fv.w[k]!, y: fv.u[k]! };
    const q0 = tps.map(p), q = { x: squeeze(q0.x, q0.y), y: q0.y };
    const stretch = Math.max(0.5, Math.min(1.8, tps.stretchX(p) / pxPerMm));
    metricW[k * 3] = ms * q.x; metricW[k * 3 + 1] = q.y; metricW[k * 3 + 2] = (fv.z[k]! - face.zMid) * pxPerMm * stretch;
  }
  for (let i = 0; i < vCount; i++) {
    const o = fv.weld.bucket[i]! * 3;
    view[i * 3] = (metricW[o]! - b.vMin) / b.width;
    view[i * 3 + 1] = metricW[o + 1]! / b.length;
    view[i * 3 + 2] = metricW[o + 2]! / pxPerMm;
  }
  const normals = vertexNormals(fv.weld, src.triangles, metricW);
  // How far the warped landmarks are from the outline's (exact up to float rounding).
  const lf = face.landmarks;
  let err = 0;
  for (const k of SKELETON_KEYS) {
    if (k === "zenith") continue;
    const p = tps.map(poly[lf[k]]!), t = local[lt[k]]!;
    err = Math.max(err, Math.hypot(p.x - t.x, p.y - t.y));
  }
  let edge = 0;
  for (let i = 0; i < poly.length; i += 2) edge = Math.max(edge, distToPolyline(tps.map(poly[i]!), local, true).d);
  const result: GeneratedCrownMesh = { key, turnDeg: turn, view, normals, triangles: src.triangles, depthMm: face.depth, landmarkErrorPx: err, silhouetteErrorPx: edge };
  if (meshCache.size > 96) meshCache.delete(meshCache.keys().next().value!);
  meshCache.set(key, result);
  byOutline.set(tooth.outline, { source: sourceKey, fdi: tooth.fdi, mesh: result });
  return result;
}

// Side teeth drawn as bodies ----------------------------------------------------------

/**
 * Which teeth are drawn as bodies: the canine and every upper tooth behind it. A frontal photograph
 * sees the front four from the front, and a crown generated under its boundaries is right for them;
 * a canine or a premolar it sees from the side, turned along the arch by 30–60°, and its silhouette
 * warped into a place crushes it into a slab. Such a tooth is drawn as what it is: its own whole crown
 * (cusps, proximal walls, the cemento-enamel junction), rigid, turned as the arch turns it and inclined
 * as its class leans, scaled to its place (one scale across and in depth, the length kept at least to
 * reach the gum), and the gum line cuts what is seen of its neck.
 */
/** The form parameter of a canine whose outline is the person's own canine, corrected (`ownCanine.ts`): it is drawn into its outline. */
export const OWN_OUTLINE_PARAM = "ownOutline";

export function drawnAsBody(tooth: number | { readonly fdi: number; readonly form?: { readonly params: Readonly<Record<string, number>> } }): boolean {
  // A canine saved as the person's own outline (projects made before 2 December 2026, `OWN_OUTLINE_PARAM`) is a
  // body too: the library crown laid inside the saved outline with its own light, as cleanly as a new one. Drawn
  // as a crown warped into that outline it came out creased; its carried picture is no longer drawn.
  const fdi = typeof tooth === "number" ? tooth : tooth.fdi;
  return generatesCrown(fdi) && fdi % 10 >= 3 && !(globalThis as { __crownBodiesOff?: boolean }).__crownBodiesOff;
}

/** Switches the bodies off and on (development sheets: the warped side teeth beside the bodies). */
export function setCrownBodies(on: boolean): void {
  (globalThis as { __crownBodiesOff?: boolean }).__crownBodiesOff = !on;
}

/** The turn a body is drawn at: the arch's (or its class's), and the hand's on top. */
export function bodyTurnDeg(tooth: ToothDesign): number {
  const arch = archTurnOf(tooth) ?? archTurnDeg(tooth.fdi);
  const cls = toothClassOf(tooth.fdi);
  const base = cls === "canine" ? Math.min(arch, CANINE_SEEN_TURN) : PREMOLAR(cls) ? Math.min(arch, PREMOLAR_SEEN_TURN) : arch;
  return base + handPoseOf(tooth).turnDeg;
}

/**
 * The turn a body's surface is lit at: the arch's whole turn, and the hand's on top. A canine's outline is drawn
 * at `CANINE_SEEN_TURN`, but its faces take the light as they stand in the arch: its mesial slope toward the lens,
 * its distal slope nearly edge-on and dark.
 */
export function bodyLightTurnDeg(tooth: ToothDesign): number {
  return (archTurnOf(tooth) ?? archTurnDeg(tooth.fdi)) + handPoseOf(tooth).turnDeg;
}

/**
 * The turn a canine's outline is drawn at, degrees, at most. Turned to the arch's turn (34° and more) the library
 * canine's silhouette is a slanted almond, its cusp in the mesial part of what is seen, read as a leaning canine; up
 * to this it keeps a canine's frontal outline, its cusp near the middle. Its light is the arch's whole turn
 * (`bodyLightTurnDeg`): drawn at this turn alone, it was lit as a front view, flat beside the centrals.
 */
export const CANINE_SEEN_TURN = 14;

/**
 * The turn a premolar's outline is drawn at, degrees, at most (its light is the arch's whole turn, as a canine's). Turned
 * as far as the arch stands it on a photograph (50–64°) the library premolar's silhouette loses its cusp: its buccal
 * ridges run back, and seen that far round they bow into a U under a narrow capsule. Up to this turn it keeps a
 * premolar's buccal outline: a cusp with two straight slopes, its shoulders, a bulge at its contacts.
 */
export const PREMOLAR_SEEN_TURN = 34;

/** A crown seen as a body at a turn: its vertices in the view (mm) and its whole silhouette, (w, u) mesial positive. */
export type BodyView = {
  /** Per vertex (w mesial positive, u down, z away), mm. */
  readonly w: Float64Array; readonly u: Float64Array; readonly z: Float64Array;
  /** The silhouette's top and bottom in each of `BODY_COLUMNS` columns across [wMin, wMax], mm. */
  readonly top: Float64Array; readonly bottom: Float64Array;
  readonly wMin: number; readonly wMax: number; readonly uMin: number; readonly uMax: number;
  readonly zMid: number; readonly depth: number;
};

const BODY_COLUMNS = 160;
const bodyCache = new Map<string, BodyView>();

/** The crown turned and inclined into the view, and its whole silhouette column by column. */
export function bodyView(src: CrownSource, fdi: number, turnDeg: number, torqueDeg: number): BodyView | null {
  const key = `${src.key}|${fdi}|${turnDeg}|${torqueDeg}`;
  const hit = bodyCache.get(key);
  if (hit) return hit;
  const yaw = yawOf(fdi, turnDeg), torque = torqueOf(fdi) + (torqueDeg * Math.PI) / 180;
  const pivot = meshPivot(src.vertices);
  const ms = mesialSign(fdi);
  const n = src.vertices.length;
  const w = new Float64Array(n), u = new Float64Array(n), z = new Float64Array(n);
  let zMin = Infinity, zMax = -Infinity;
  for (let i = 0; i < n; i++) {
    const [x, y, zz] = rotateToView(src.vertices[i]!, pivot, yaw, torque);
    w[i] = ms * x; u[i] = y; z[i] = zz;
    if (zz < zMin) zMin = zz; if (zz > zMax) zMax = zz;
  }
  const seen = seenTriangles(src);
  let wMin = Infinity, wMax = -Infinity, uMin = Infinity, uMax = -Infinity;
  for (const t of seen) for (const i of t) {
    if (w[i]! < wMin) wMin = w[i]!; if (w[i]! > wMax) wMax = w[i]!;
    if (u[i]! < uMin) uMin = u[i]!; if (u[i]! > uMax) uMax = u[i]!;
  }
  if (!(wMax - wMin > 0.5 && uMax - uMin > 0.5)) return null;
  // Every edge of every triangle seen widens the covered span of the columns it crosses.
  const top = new Float64Array(BODY_COLUMNS).fill(Infinity), bottom = new Float64Array(BODY_COLUMNS).fill(-Infinity);
  const step = (wMax - wMin) / (BODY_COLUMNS - 1);
  for (const [a, b, c] of seen) {
    for (const [i, j] of [[a, b], [b, c], [c, a]] as const) {
      const w0 = w[i]!, w1 = w[j]!, u0 = u[i]!, u1 = u[j]!;
      const k0 = Math.max(0, Math.ceil((Math.min(w0, w1) - wMin) / step - 1e-9));
      const k1 = Math.min(BODY_COLUMNS - 1, Math.floor((Math.max(w0, w1) - wMin) / step + 1e-9));
      for (let k = k0; k <= k1; k++) {
        const t = Math.abs(w1 - w0) > 1e-12 ? (wMin + k * step - w0) / (w1 - w0) : 0;
        const at = u0 + (u1 - u0) * Math.max(0, Math.min(1, t));
        if (at < top[k]!) top[k] = at;
        if (at > bottom[k]!) bottom[k] = at;
      }
    }
  }
  for (let k = 0; k < BODY_COLUMNS; k++) if (!Number.isFinite(top[k]!)) { top[k] = (uMin + uMax) / 2; bottom[k] = top[k]!; }
  // The facets of the mesh are a few hundredths of a millimetre: a light smoothing of the traced edge.
  const smooth = (a: Float64Array) => { const s = Float64Array.from(a); for (let k = 1; k < BODY_COLUMNS - 1; k++) s[k] = (a[k - 1]! + 2 * a[k]! + a[k + 1]!) / 4; return s; };
  const view: BodyView = { w, u, z, top: smooth(top), bottom: smooth(bottom), wMin, wMax, uMin, uMax, zMid: (zMin + zMax) / 2, depth: Math.max(0.5, zMax - zMin) };
  if (bodyCache.size > 200) bodyCache.clear();
  bodyCache.set(key, view);
  return view;
}

const seenCache = new WeakMap<readonly Tri[], readonly Tri[]>();

/**
 * The triangles of a crown a frontal photograph sees of it: not the cut closed at the cemento-enamel
 * junction (the gum covers the neck; seen inclined, the flat cap would show over the labial face),
 * and not the palatal half (the palatal cusp, the cingulum and the palatal wall stand behind the
 * buccal face; seen turned they would stand out beside the buccal cusp as a second point). Crown-local
 * frame: +Y incisal, +Z palatal.
 */
function seenTriangles(src: CrownSource): readonly Tri[] {
  const hit = seenCache.get(src.triangles);
  if (hit && src.vertices.length) return hit;
  let yMin = Infinity, yMax = -Infinity, zMin = Infinity, zMax = -Infinity, cx = 0, cy = 0, cz = 0;
  for (const [x, y, z] of src.vertices) { yMin = Math.min(yMin, y); yMax = Math.max(yMax, y); zMin = Math.min(zMin, z); zMax = Math.max(zMax, z); cx += x; cy += y; cz += z; }
  const k = 1 / Math.max(1, src.vertices.length);
  cx *= k; cy *= k; cz *= k;
  const palatal = zMin + 0.55 * (zMax - zMin), neckBand = yMin + 0.4 * (yMax - yMin);
  const out = src.triangles.filter((t) => {
    const [a, b, c] = t;
    const p = src.vertices[a]!, q = src.vertices[b]!, r = src.vertices[c]!;
    const behind = p[2] > palatal && q[2] > palatal && r[2] > palatal;
    const ux = q[0] - p[0], uy = q[1] - p[1], uz = q[2] - p[2], vx = r[0] - p[0], vy = r[1] - p[1], vz = r[2] - p[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (!(l > 1e-12)) return !behind;
    nx /= l; ny /= l; nz /= l;
    // Outward: away from the crown's middle.
    const mx = (p[0] + q[0] + r[0]) / 3 - cx, my = (p[1] + q[1] + r[1]) / 3 - cy, mz = (p[2] + q[2] + r[2]) / 3 - cz;
    if (nx * mx + ny * my + nz * mz < 0) { nx = -nx; ny = -ny; nz = -nz; }
    const cap = ny < -0.6 && p[1] < neckBand && q[1] < neckBand && r[1] < neckBand;
    return !cap && !behind;
  });
  seenCache.set(src.triangles, out);
  return out;
}


/**
 * Of a body, what a frontal photograph sees beside its nearer neighbour when no arch gave its scale:
 * a share of its whole silhouette (the rest stands behind the neighbour).
 */
const BODY_SEEN_SHARE = 0.7;

/**
 * The scales of a body in a box `width` px wide: across (and in depth) its own scale (`ownScaleOf`);
 * lengthwise the same, or up to `MOST_STRETCH` times more where that brings it from its cusp up to the
 * gum over it (`span`, px) — a canine or a premolar with a long clinical crown is a little longer than the
 * library's, not a larger tooth. Beyond that its neck goes on up (`bodyNeck`).
 */
export function bodyScaleOf(tooth: ToothDesign, body: BodyView, width: number, span?: number): { readonly sx: number; readonly sy: number } {
  const sx = ownScaleOf(tooth, body, width);
  if (span === undefined) return { sx, sy: sx };
  // A premolar keeps its own proportion (stretched to its place it read as a narrow pill); what it lacks to reach
  // the gum its cervical third gives (`bodyNeck`).
  const stretch = toothClassOf(tooth.fdi) === "canine" ? MOST_STRETCH : 1;
  return { sx, sy: Math.max(sx, Math.min(stretch * sx, span / bodyHeight(body))) };
}

/**
 * What a crown still lacks to reach the gum once lengthened by `MOST_STRETCH` (a gum receded far above
 * its junction): its cervical third goes on up, as wide as it is there, so no old tooth shows between it and
 * the gum; the middle and incisal thirds keep their form. A map of a body height (mm, u down) to the drawn
 * one, before scaling; identity where the crown reaches. `span` is the height to reach, mm at the drawn scale.
 */
export function bodyNeck(body: BodyView, span: number, need?: (wb: number) => number): (u: number) => number {
  const uC = body.uMin + 0.35 * (body.uMax - body.uMin);
  // How far its cervical third must go on so that across the middle of the crown its top reaches what is asked:
  // `need(wb)` — the height above the cusp to reach in each column (mm, before scaling) — else `span` everywhere.
  let k = 1;
  for (let c = Math.floor(0.2 * BODY_COLUMNS); c <= Math.ceil(0.8 * BODY_COLUMNS) && c < BODY_COLUMNS; c++) {
    const t = body.top[c]!;
    if (!(uC > t + 1e-6)) continue;
    const wb = body.wMin + ((body.wMax - body.wMin) * c) / (BODY_COLUMNS - 1);
    const reach = body.uMax - (need ? need(wb) : span);
    if (reach < t) k = Math.max(k, (uC - reach) / (uC - t));
  }
  return k <= 1 + 1e-9 ? (u) => u : (u) => (u < uC ? uC - (uC - u) * k : u);
}

/** The teeth drawn in a premolar's own outline (`premolarFace`), their body laid into it (`sideWarp`, `rowFit`). */
const PREMOLAR = (cls: ToothClass) => cls === "premolar1" || cls === "premolar2";

/** A premolar's cusp, share of its own length from its tip: its body's cusp is kept as it is when it is drawn longer. */
const CUSP_SHARE = 0.22;

/**
 * A premolar's outline on a frontal photograph, the class's. `tipFromMesial`: its cusp tip, share of what is seen of
 * it from the mesial side (the first's a little distal of the middle, the second's in it); `slopeTilt`: how much
 * steeper its distal slope is than its mesial one, degrees; `contact`: the height of its greatest convexity over its
 * tip, mesial and distal, share of its own length; `corner`: how far inside its greatest width its slopes end, share
 * of the width seen.
 */
const PREMOLAR_FACE: Readonly<Record<"premolar1" | "premolar2", { tipFromMesial: number; slopeTilt: number; contact: readonly [number, number]; corner: number }>> = {
  premolar1: { tipFromMesial: 0.55, slopeTilt: 2, contact: [0.44, 0.41], corner: 0.06 },
  premolar2: { tipFromMesial: 0.5, slopeTilt: 3, contact: [0.42, 0.42], corner: 0.08 },
};

/**
 * The outline of a premolar in its place, box-local (w mesial positive, u down): a premolar's buccal outline as a
 * frontal photograph shows it, not its body's silhouette. Its scanned crown, turned as far as the arch stands it
 * (50–64°), showed its buccal ridges bowed into a U, and in a place one and a half to two times its own length (the
 * gum over a premolar on most photographs) its cervical third went on up as a column under a dome: a capsule. Here:
 * a cusp with two straight slopes at the crown's cusp angle (`cuspAngleDeg`: about 115° on a first premolar, a
 * "roof"; 130° on a second, flatter), its tip where the class has it (`cuspTipShift` moves it), the slopes ending at
 * rounded shoulders (`mesialAngleRadius`, `distalAngleRadius`) a little inside the greatest width, which stands at
 * the contacts some 0.42 of the crown's own length over the tip (the contact heights a hand set, as shares of the
 * place's length, win), and from the contacts up a neck narrowing to the zenith, convex all the way (`premolarNeck`):
 * at the junction about two thirds of the greatest width. Its type (`shapeOval`, `shapeRect`, `shapeTri`) and its
 * wear move these as they move a premolar. The body is laid into it (`bodyMesh`), lit as it is.
 */
function premolarFace(tooth: ToothDesign, body: BodyView, target: Record<(typeof SKELETON_KEYS)[number], Point>, cls: ToothClass): { warped: Point[]; lm: FaceLandmarks; cervical: Point[] } | null {
  const face = PREMOLAR_FACE[cls as "premolar1" | "premolar2"];
  const length = target.tip.y - target.zenith.y;
  const wLo = target.distalContact.x, wHi = target.mesialContact.x, width = wHi - wLo;
  if (!(width > 1e-6 && length > 1e-6)) return null;
  const { sy } = bodyScaleOf(tooth, body, width, length);
  const crown = Math.min(length, bodyHeight(body) * sy);
  const params = tooth.form?.params ?? {}, neutral = morphDefaults(tooth.fdi);
  const num = (k: string, d: number) => { const v = params[k]; return typeof v === "number" && Number.isFinite(v) ? v : d; };
  // The crown's type moves what a premolar's type moves: a square one is fuller at the neck with crisper shoulders, a
  // tapered one narrower at the neck with a sharper cusp, an ovoid one rounder at its shoulders with a flatter cusp.
  const type = typeShares(params);
  const angle = Math.max(80, Math.min(160, num("cuspAngleDeg", neutral.cuspAngleDeg) + 10 * (type.oval - type.tri)));
  const neckRatio = num("cervicalWidthRatio", neutral.cervicalWidthRatio) + 0.08 * (type.rect - type.tri);
  const shoulderOf = (r: number) => Math.max(0, r + 0.06 * (type.oval - type.rect));
  const tipW = wHi - Math.max(0.3, Math.min(0.7, face.tipFromMesial - num("cuspTipShift", 0))) * width;
  const tan = (deg: number) => Math.tan((Math.max(5, Math.min(60, deg)) * Math.PI) / 180);
  const slope = 90 - angle / 2, tanM = tan(slope - face.slopeTilt / 2), tanD = tan(slope + face.slopeTilt / 2);
  const tip = { x: tipW, y: target.tip.y };
  const cornerD = { x: wLo + face.corner * width, y: 0 }, cornerM = { x: wHi - face.corner * width, y: 0 };
  cornerD.y = tip.y - tanD * (tip.x - cornerD.x);
  cornerM.y = tip.y - tanM * (cornerM.x - tip.x);
  // The contacts over the shoulders, the neck's arch from them to the zenith.
  const contactAt = (side: "mesial" | "distal", corner: Point) => {
    const set = params[side === "mesial" ? "mesialContactTop" : "distalContactTop"];
    const over = typeof set === "number" ? set * length : face.contact[side === "mesial" ? 0 : 1] * crown;
    return Math.max(target.zenith.y + 0.2 * length, Math.min(target.tip.y - over, corner.y - 0.08 * crown));
  };
  const kD = { x: wLo, y: contactAt("distal", cornerD) }, kM = { x: wHi, y: contactAt("mesial", cornerM) };
  const zenith = { x: Math.max(wLo + 0.3 * width, Math.min(wHi - 0.3 * width, target.zenith.x)), y: target.zenith.y };
  const neck = premolarNeck(kD, kM, zenith, neckRatio);
  // Rounded where the side turns into a slope (the shoulder), a hair at the tip, softly at the contacts.
  const shoulder = (r: number) => (0.08 + Math.max(0, Math.min(0.3, shoulderOf(r)))) * width;
  // Worn (`wear`), the cusp is ground to a facet: its tip cut level a share of the way up its slopes.
  const wear = Math.max(0, Math.min(1, num("wear", neutral.wear)));
  const cut = 0.3 * wear * Math.min(tip.y - cornerD.y, tip.y - cornerM.y);
  const cusp = cut > 1e-6
    ? [{ x: tip.x - cut / tanD, y: tip.y - cut }, { x: tip.x + cut / tanM, y: tip.y - cut }]
    : [tip];
  const lower = roundedPolyline([kD, cornerD, ...cusp, cornerM, kM], [0, shoulder(num("distalAngleRadius", neutral.distalAngleRadius)), ...cusp.map(() => (cut > 1e-6 ? 0.02 : 0.04) * width), shoulder(num("mesialAngleRadius", neutral.mesialAngleRadius)), 0]);
  const warped = [...lower, ...[...neck].reverse().slice(1, -1)];
  const lm = detectLandmarks(warped, cls);
  if (!lm) return null;
  const a = arcIndices(warped.length, lm.distalContact, lm.mesialContact, lm.dir).map((i) => warped[i]!);
  const b = arcIndices(warped.length, lm.distalContact, lm.mesialContact, lm.dir === 1 ? -1 : 1).map((i) => warped[i]!);
  const highest = (pts: Point[]) => Math.min(...pts.map((p) => p.y));
  return { warped, lm, cervical: highest(a) <= highest(b) ? a : b };
}

/**
 * A premolar's neck from its distal contact to its mesial one (`kD`, `kM`, box-local) over the zenith: each side
 * leaves its contact along the crown's side and narrows, convex all the way, slowly at first (the cervical bulge),
 * then to the gum's arch over the junction. Across, at a height share s from the contact to the zenith, the side
 * stands √(1 − s^a) of its contact's distance from the zenith's line (an ellipse's top over the junction); `a` is
 * such that a fifth of the way down from the zenith the neck is `ratio` (less a little) of the contacts' width.
 */
function premolarNeck(kD: Point, kM: Point, zenith: Point, ratio: number): Point[] {
  const r = Math.max(0.3, Math.min(0.9, ratio - 0.07));
  const a = Math.log(1 - r * r) / Math.log(0.82);
  const cx = Math.max(kD.x + 0.2 * (kM.x - kD.x), Math.min(kM.x - 0.2 * (kM.x - kD.x), zenith.x));
  // Spaced evenly across near the zenith, where the side turns over.
  const side = (k: Point): Point[] => Array.from({ length: 32 }, (_, i) => {
    const t = 1 - Math.pow(1 - i / 32, 2);
    return { x: cx + (k.x - cx) * Math.sqrt(Math.max(0, 1 - Math.pow(t, a))), y: k.y - (k.y - zenith.y) * t };
  });
  return [...side(kD), { x: cx, y: zenith.y }, ...side(kM).reverse()];
}

/**
 * A polyline through `pts`, dense (a point every share of a hundredth of its length), each inner corner `i` cut at
 * `round[i]` along both its sides (at most two fifths of either) and replaced by the quadratic curve between.
 */
function roundedPolyline(pts: readonly Point[], round: readonly number[]): Point[] {
  const out: Point[] = [];
  const along = (a: Point, b: Point, d: number): Point => { const l = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: a.x + ((b.x - a.x) * d) / l, y: a.y + ((b.y - a.y) * d) / l }; };
  const ends: { from: Point; to: Point; corner: Point }[] = pts.map((p, i) => {
    const r = round[i] ?? 0;
    if (i === 0 || i === pts.length - 1 || !(r > 0)) return { from: p, to: p, corner: p };
    const prev = pts[i - 1]!, next = pts[i + 1]!;
    const d = Math.min(r, 0.4 * Math.hypot(p.x - prev.x, p.y - prev.y), 0.4 * Math.hypot(next.x - p.x, next.y - p.y));
    return { from: along(p, prev, d), to: along(p, next, d), corner: p };
  });
  let total = 0;
  for (let i = 0; i + 1 < pts.length; i++) total += Math.hypot(pts[i + 1]!.x - pts[i]!.x, pts[i + 1]!.y - pts[i]!.y);
  const step = Math.max(1e-6, total / 160);
  for (let i = 0; i < pts.length; i++) {
    const e = ends[i]!;
    if (e.from !== e.to) {
      for (let k = 0; k <= 12; k++) {
        const t = k / 12, s = 1 - t;
        out.push({ x: s * s * e.from.x + 2 * s * t * e.corner.x + t * t * e.to.x, y: s * s * e.from.y + 2 * s * t * e.corner.y + t * t * e.to.y });
      }
    } else out.push(e.to);
    if (i + 1 < pts.length) {
      const a = e.to, b = ends[i + 1]!.from, n = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / step));
      for (let k = 1; k < n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
    }
  }
  return out;
}

/** A body of the side placed in its box (px, w mesial positive, u down). */
type SideWarp = {
  readonly U: (ub: number) => number;
  /** What is seen of the crown across the row `u`. */
  readonly seen: (u: number) => readonly [number, number] | null;
};

/**
 * A premolar's body laid into its outline (`premolarFace`) lengthwise: its cusp (`CUSP_SHARE`) as it is, the rest of
 * its own length drawn longer as a whole up to the place's neck (in a place longer than the crown), contacts and
 * cervical bulge with it: not a column. Across, row by row (`rowFit`). `wLo`, `wHi`: the box's distal and mesial
 * sides; `tipU`, `topU`: its cusp level and its neck's (px).
 */
function sideWarp(body: BodyView, sc: number, sy: number, wLo: number, wHi: number, tipU: number, topU: number): SideWarp {
  const W = (wb: number) => wLo + (wb - body.wMin) * sc;
  const own = bodyHeight(body), need = Math.max(0, tipU - topU) / sy;
  const f = need > own ? (need / own - CUSP_SHARE) / (1 - CUSP_SHARE) : 1;
  // Depth below the tip in shares of its own length, drawn: 1 over the cusp, `f` above it, eased over ±0.06.
  const step = 0.01, knee = 0.06, table = [0];
  for (let i = 1; i <= 300; i++) {
    const s = (i - 0.5) * step, t = Math.max(0, Math.min(1, (s - CUSP_SHARE + knee) / (2 * knee)));
    table.push(table[i - 1]! + step * (1 + (f - 1) * t * t * (3 - 2 * t)));
  }
  const drawnShare = (s: number) => {
    if (s <= 0) return s;
    const i = Math.min(299, Math.floor(s / step)), k = s / step - i;
    return table[i]! + (table[i + 1]! - table[i]!) * k;
  };
  const U = (ub: number) => tipU - drawnShare((body.uMax - ub) / own) * own * sy;
  const rows = 128, uTop = topU - 0.1 * (tipU - topU), du = (tipU - uTop) / (rows - 1);
  const lo = new Float64Array(rows).fill(Infinity), hi = new Float64Array(rows).fill(-Infinity);
  for (let k = 0; k < BODY_COLUMNS; k++) {
    const w = W(body.wMin + ((body.wMax - body.wMin) * k) / (BODY_COLUMNS - 1));
    const a = U(body.top[k]!), b = U(body.bottom[k]!);
    for (let r = Math.max(0, Math.ceil((a - uTop) / du)); r <= Math.min(rows - 1, Math.floor((b - uTop) / du)); r++) {
      lo[r] = Math.min(lo[r]!, w); hi[r] = Math.max(hi[r]!, w);
    }
  }
  const seen = (u: number): [number, number] | null => {
    const r = Math.max(0, Math.min(rows - 1, Math.round((u - uTop) / du)));
    const a = Math.max(wLo, lo[r]!), b = Math.min(wHi, hi[r]!);
    return b > a ? [a, b] : null;
  };
  return { U, seen };
}

/**
 * A premolar's rows from what is seen of it (`SideWarp.seen`) to the drawn outline's extent in the same row: inside
 * linearly, beyond either side shifted with that side. Identity where either is missing.
 */
function rowFit(warp: SideWarp, drawn: readonly Point[]): (w: number, u: number) => number {
  const extentAt = (u: number): [number, number] | null => {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < drawn.length; i++) {
      const p = drawn[i]!, q = drawn[(i + 1) % drawn.length]!;
      if ((p.y - u) * (q.y - u) > 0 || p.y === q.y) continue;
      const x = p.x + ((u - p.y) / (q.y - p.y)) * (q.x - p.x);
      lo = Math.min(lo, x); hi = Math.max(hi, x);
    }
    return hi > lo ? [lo, hi] : null;
  };
  const uLo = Math.min(...drawn.map((p) => p.y)), uHi = Math.max(...drawn.map((p) => p.y)), rows = 96;
  const map: ([number, number, number, number] | null)[] = [];
  for (let r = 0; r <= rows; r++) {
    const u = uLo + ((uHi - uLo) * r) / rows, a = warp.seen(u), d = extentAt(u);
    map.push(a && d && a[1] - a[0] > 1e-6 ? [a[0], a[1], d[0], d[1]] : null);
  }
  return (w, u) => {
    const r = Math.round(((Math.max(uLo, Math.min(uHi, u)) - uLo) / Math.max(1e-9, uHi - uLo)) * rows), m = map[r];
    if (!m) return w;
    if (w < m[0]) return w - m[0] + m[2];
    if (w > m[1]) return w - m[1] + m[3];
    return m[2] + ((w - m[0]) * (m[3] - m[2])) / (m[1] - m[0]);
  };
}

/** How far a body's neck arch comes down at most to stand on the crown's own junction, share of the place's length. */
const ARCH_DROP_MOST = 0.06;

/** How much longer than its own proportion a side tooth's crown may be drawn (a clinical crown is taller than the library's anatomical one by up to about this). */
const MOST_STRETCH = 1.25;

/** A body's own length from its cusp to its junction over the middle of its crown, mm. */
function bodyHeight(body: BodyView): number {
  let top = Infinity;
  for (let k = Math.floor(0.25 * BODY_COLUMNS); k <= Math.ceil(0.75 * BODY_COLUMNS) && k < BODY_COLUMNS; k++) top = Math.min(top, body.top[k]!);
  return Math.max(0.5, body.uMax - top);
}

/** The scale of a body by its place's width alone (`bodyScaleOf`). */
function ownScaleOf(tooth: ToothDesign, body: BodyView, width: number): number {
  const whole = width / (body.wMax - body.wMin);
  // A canine meets the lateral in front of it at its own mesial side, which the lateral does not cover:
  // it is never wider than its place (a straight cut there would show). A premolar or a molar shows its
  // cusp in what is seen of it: from its distal side to its cusp it takes at most half its place.
  const most = toothClassOf(tooth.fdi) === "canine" ? whole : (0.5 * width) / Math.max(1e-6, bodyTipW(body) - body.wMin);
  // A canine fills its place: its visible width is the row's proportion. Held to the
  // camera's millimetres as well, it came out narrower than its place on most photographs — the arch's turn taken
  // twice — and read as a thin almond leaning to the lateral. (Larger, with its mesial fifth behind the lateral, its
  // cusp stood in the mesial third of what is seen; turned further, its silhouette hardly narrows: 6.8 mm at 14°,
  // 6.4 at 34°, 6.2 at 54°, the labial half's depth taking the place of the width lost. What reads as its turn is
  // its light: `bodyLightTurnDeg`.)
  if (toothClassOf(tooth.fdi) === "canine") return whole;
  const px = tooth.form?.params[ARCH_SCALE_KEYS.pxPerMm], box = tooth.form?.params[ARCH_SCALE_KEYS.boxPx];
  if (typeof px === "number" && typeof box === "number" && px > 0 && box > 0) return Math.min(most, (px * width) / box);
  return Math.min(most, whole / BODY_SEEN_SHARE);
}

/** The column of a body's cusp tip (its lowest point), mm across. */
function bodyTipW(body: BodyView): number {
  let k = 0;
  for (let i = 1; i < BODY_COLUMNS; i++) if (body.bottom[i]! > body.bottom[k]!) k = i;
  return body.wMin + ((body.wMax - body.wMin) * k) / (BODY_COLUMNS - 1);
}

/**
 * A crown's own cervical line seen from the front, smooth: the upper chain of its top profile (the
 * junction where the gum covers it), convex towards the root, without the facets of the cut.
 */
function smoothTop(cols: readonly { readonly w: number; readonly top: number }[]): (w: number) => number {
  const side = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const chain: Point[] = [];
  for (const c of cols) {
    const p = { x: c.w, y: c.top };
    // The chain that bulges towards smaller u (the root): drop a point that would make it bend the other way.
    while (chain.length >= 2 && side(chain[chain.length - 2]!, chain[chain.length - 1]!, p) <= 0) chain.pop();
    chain.push(p);
  }
  return (w: number) => {
    if (w <= chain[0]!.x) return chain[0]!.y;
    for (let i = 0; i + 1 < chain.length; i++) {
      const a = chain[i]!, b = chain[i + 1]!;
      if (w <= b.x) return a.y + ((b.y - a.y) * (w - a.x)) / Math.max(1e-9, b.x - a.x);
    }
    return chain[chain.length - 1]!.y;
  };
}

/**
 * The outline of a body under a skeleton, box-local (w, u): the crown at its one scale (`bodyScaleOf`),
 * its distal side on the box's, its cusp at the skeleton's tip level; its top is the lower of its own
 * cervical line (`smoothTop`) and the neck of a tooth of its kind over the skeleton's zenith (`ownNeck`):
 * a crown longer than its place goes on under the gum, a shorter one ends at its own junction. What is wider than the box stands mesially,
 * behind the nearer neighbour: the outline, what is seen, ends at the box.
 */
function bodyFace(tooth: ToothDesign, body: BodyView, target: Record<(typeof SKELETON_KEYS)[number], Point>, cls: ToothClass): { warped: Point[]; lm: FaceLandmarks; cervical: Point[] } | null {
  if (PREMOLAR(cls)) return premolarFace(tooth, body, target, cls);
  const length = target.tip.y - target.zenith.y;
  const wLo = target.distalContact.x, wHi = target.mesialContact.x;
  const { sx: sc, sy } = bodyScaleOf(tooth, body, wHi - wLo, length);
  const W = (wb: number) => wLo + (wb - body.wMin) * sc;
  // Up to the arch of the neck over the place's zenith, in every column of the crown's middle.
  const reachArch = ownNeck({ x: W(body.wMin), y: target.zenith.y + 0.45 * length }, { x: W(body.wMax), y: target.zenith.y + 0.45 * length }, { x: target.zenith.x, y: target.zenith.y });
  const archAt = (w: number) => { for (let i = 0; i + 1 < reachArch.length; i++) { const a = reachArch[i]!, b = reachArch[i + 1]!; if ((w - a.x) * (w - b.x) <= 0 && Math.abs(b.x - a.x) > 1e-9) return a.y + ((b.y - a.y) * (w - a.x)) / (b.x - a.x); } return target.zenith.y; };
  const neckOf = bodyNeck(body, length / sy, (wb) => (target.tip.y - archAt(W(wb))) / sy);
  const U = (u: number) => target.tip.y - (body.uMax - neckOf(u)) * sy;
  const cols = Array.from({ length: BODY_COLUMNS }, (_, k) => {
    const wb = body.wMin + ((body.wMax - body.wMin) * k) / (BODY_COLUMNS - 1);
    return { w: W(wb), top: U(body.top[k]!), bottom: U(body.bottom[k]!) };
  }).filter((c) => c.w <= wHi + 1e-9);
  if (cols.length < 24) return null;
  // The neck leaves the silhouette at its two ends, at the height of a contact (the middle third).
  const at = (c: { top: number; bottom: number }) => Math.max(c.top, Math.min(c.bottom, target.zenith.y + 0.45 * length));
  const first = cols[0]!, last = cols[cols.length - 1]!;
  const own = smoothTop(cols);
  const zx = Math.max(first.w + 0.2 * (last.w - first.w), Math.min(last.w - 0.2 * (last.w - first.w), target.zenith.x));
  // The neck is a gum's scallop over the crown: at the place's zenith where the crown reaches it, else a hair
  // below the crown's own junction there (the crown ends, and the gum comes down to it as one arch).
  const zenith = { x: zx, y: Math.max(target.zenith.y, own(zx) + 0.02 * length) };
  const archOf = (z: Point) => ownNeck({ x: first.w, y: Math.max(at(first), z.y + 0.2 * length) }, { x: last.w, y: Math.max(at(last), z.y + 0.2 * length) }, z, NECK_ROUNDNESS[cls]);
  let neck = archOf(zenith);
  const neckAt = (w: number): number => {
    for (let i = 0; i + 1 < neck.length; i++) {
      const a = neck[i]!, b = neck[i + 1]!;
      if ((w - a.x) * (w - b.x) <= 0 && Math.abs(b.x - a.x) > 1e-9) return a.y + ((b.y - a.y) * (w - a.x)) / (b.x - a.x);
    }
    return w < zenith.x ? neck[0]!.y : neck[neck.length - 1]!.y;
  };
  // Where the crown's own junction stands under the arch beside its top, its convex hull showed as a straight oblique
  // cut over the crown's shoulder: the arch comes down onto it instead (the gum comes down to it), a little at most.
  const planned = zenith.y;
  for (let pass = 0; pass < 12; pass++) {
    let drop = 0;
    for (const c of cols) drop = Math.max(drop, own(c.w) - neckAt(c.w));
    if (!(drop > 0.002 * length) || zenith.y >= planned + ARCH_DROP_MOST * length) break;
    zenith.y = Math.min(planned + ARCH_DROP_MOST * length, zenith.y + 0.7 * drop);
    neck = archOf(zenith);
  }
  // Where the crown goes on behind its neighbour, what is seen of it ends in a rounded mesial corner (a
  // quarter ellipse over the last sixth of the place) instead of a straight cut that would show under the
  // neighbour's corner.
  const cut = W(body.wMax) > wHi + 1e-6, round = 0.17 * (wHi - wLo);
  const kept = cols.map((c) => {
    const top = Math.max(own(c.w), neckAt(c.w));
    const t = cut ? Math.max(0, (c.w - (wHi - round)) / round) : 0;
    const bottom = t > 0 ? c.bottom - 0.4 * (c.bottom - top) * (1 - Math.sqrt(Math.max(0, 1 - t * t))) : c.bottom;
    return { w: c.w, top, bottom };
  }).filter((c) => c.bottom > c.top + 0.02 * length);
  if (kept.length < 24) return null;
  // Closed: the lower chain from the distal end to the mesial one, the upper chain back.
  const warped = [...kept.map((c) => ({ x: c.w, y: c.bottom })), ...[...kept].reverse().map((c) => ({ x: c.w, y: c.top }))];
  const lm = detectLandmarks(warped, cls);
  if (!lm) return null;
  // The cervical arc from the distal contact to the mesial one, the way round that passes over the top.
  const a = arcIndices(warped.length, lm.distalContact, lm.mesialContact, lm.dir).map((i) => warped[i]!);
  const b = arcIndices(warped.length, lm.distalContact, lm.mesialContact, lm.dir === 1 ? -1 : 1).map((i) => warped[i]!);
  const highest = (pts: Point[]) => Math.min(...pts.map((p) => p.y));
  return { warped, lm, cervical: highest(a) <= highest(b) ? a : b };
}

/**
 * The mesh of a body under its outline: the crown rigid at its turn and inclination, its whole width
 * across the outline's (the base outline's, without what a hand pulled), its lowest point at the
 * outline's, and whatever of it stands above the outline's neck (under the gum) laid onto the neck.
 */
function bodyMesh(tooth: ToothDesign, src: CrownSource, b: ToothBox, local: readonly Point[], key: string): GeneratedCrownMesh | null {
  const turn = bodyTurnDeg(tooth);
  const body = bodyView(src, tooth.fdi, turn, handPoseOf(tooth).torqueDeg);
  if (!body) return null;
  const base = baseOutline(tooth).map((p) => {
    const dx = p.x - b.zenith.x, dy = p.y - b.zenith.y;
    return { x: b.ms * (dx * b.v.x + dy * b.v.y), y: dx * b.u.x + dy * b.u.y };
  });
  let wLo = Infinity, wHi = -Infinity, tipU = -Infinity;
  for (const p of base) { wLo = Math.min(wLo, p.x); wHi = Math.max(wHi, p.x); tipU = Math.max(tipU, p.y); }
  if (!(wHi - wLo > 1e-3)) return null;
  // The drawn outline in each column: its topmost crossing (the neck) and its lowest (the edge).
  const nCols = 96, neck = new Float64Array(nCols).fill(Infinity), edge = new Float64Array(nCols).fill(-Infinity);
  const colW = (k: number) => wLo + ((wHi - wLo) * k) / (nCols - 1);
  for (let i = 0; i < local.length; i++) {
    const p = local[i]!, q = local[(i + 1) % local.length]!;
    const k0 = Math.max(0, Math.ceil(((Math.min(p.x, q.x) - wLo) / (wHi - wLo)) * (nCols - 1) - 1e-9));
    const k1 = Math.min(nCols - 1, Math.floor(((Math.max(p.x, q.x) - wLo) / (wHi - wLo)) * (nCols - 1) + 1e-9));
    for (let k = k0; k <= k1; k++) {
      const t = Math.abs(q.x - p.x) > 1e-12 ? (colW(k) - p.x) / (q.x - p.x) : 0;
      const at = p.y + (q.y - p.y) * Math.max(0, Math.min(1, t));
      neck[k] = Math.min(neck[k]!, at);
      edge[k] = Math.max(edge[k]!, at);
    }
  }
  for (let k = 0; k < nCols; k++) if (!Number.isFinite(neck[k]!)) { neck[k] = k > 0 ? neck[k - 1]! : 0; edge[k] = k > 0 ? edge[k - 1]! : tipU; }
  const profileAt = (profile: Float64Array, w: number) => {
    const t = Math.max(0, Math.min(nCols - 1, ((w - wLo) / (wHi - wLo)) * (nCols - 1)));
    const k = Math.min(nCols - 2, Math.floor(t)), f = t - k;
    return profile[k]! * (1 - f) + profile[k + 1]! * f;
  };
  const neckAt = (w: number) => profileAt(neck, w);
  // The crown at its one scale (`bodyScaleOf`), its distal side on the outline's, the cusp at its lowest point,
  // under the outline's neck what is under the gum.
  const span = tipU - Math.min(...Array.from(neck));
  const { sx: sc, sy } = bodyScaleOf(tooth, body, wHi - wLo, span);
  const warp = PREMOLAR(toothClassOf(tooth.fdi)) ? sideWarp(body, sc, sy, wLo, wHi, tipU, tipU - span) : null;
  const neckOf = warp ? (u: number) => u : bodyNeck(body, span / sy, (wb) => (tipU - neckAt(Math.min(wHi, wLo + (wb - body.wMin) * sc))) / sy);
  const place = { sx: sc, w: (w: number) => wLo + (w - body.wMin) * sc, u: warp ? warp.U : (u: number) => tipU - (body.uMax - neckOf(u)) * sy };
  // A premolar's rows go from what is seen of it to the drawn outline's, row by row: its neck drawn in as the outline
  // draws it (its own, or the one seated on the gum), its hidden mesial part staying behind its neighbour.
  const fit = warp ? rowFit(warp, local) : null;
  // Where a hand pulled the outline's side in or out (`toothPull.ts`), the crown follows it row by row: across each
  // row its width goes from the base outline's extent to the drawn one's, so a canine narrowed at its cervical third
  // is painted narrower there with its own light, not cut by the outline.
  const squeeze = rowSqueeze(base, local);
  const weld = weldOf(src.vertices);
  const metric = new Float64Array(weld.count * 3), rigid = new Float64Array(weld.count * 3);
  for (let k = 0; k < weld.count; k++) {
    const i = weld.first[k]!;
    // The light is the rigid crown's: its surface as it is, whatever is drawn out or laid onto the outline.
    rigid[k * 3] = b.ms * body.w[i]!; rigid[k * 3 + 1] = body.u[i]!; rigid[k * 3 + 2] = body.z[i]! - body.zMid;
    // What stands outside the outline (under the gum, the palatal half beside or below the buccal face)
    // is laid onto it: the drawn crown is the outline's, and inside it the body's own.
    // Mesially beyond the outline the crown goes on behind its nearer neighbour, under the gum all the same.
    const pu = place.u(body.u[i]!);
    const pw = Math.max(wLo, place.w(body.w[i]!));
    const w = fit ? fit(pw, pu) : squeeze(pw, pu), u = Math.max(pu, neckAt(Math.min(w, wHi)));
    metric[k * 3] = b.ms * w;
    metric[k * 3 + 1] = w > wHi ? u : Math.min(u, Math.max(neckAt(w), profileAt(edge, w)));
    metric[k * 3 + 2] = (body.z[i]! - body.zMid) * place.sx;
  }
  const vCount = src.vertices.length;
  const view = new Float32Array(vCount * 3);
  for (let i = 0; i < vCount; i++) {
    const o = weld.bucket[i]! * 3;
    view[i * 3] = (metric[o]! - b.vMin) / b.width;
    view[i * 3 + 1] = metric[o + 1]! / b.length;
    view[i * 3 + 2] = metric[o + 2]! / place.sx;
  }
  // The whole closed crown is drawn: through a crown open at its junction the inside of its palatal wall would
  // show above the labial face where the neck is carried up. The cut's facets take the light of their
  // neighbours (`smoothNeckNormals`).
  // The light is the crown's at its whole turn in the arch (`bodyLightTurnDeg`), the same vertices turned further.
  const lightTurn = bodyLightTurnDeg(tooth);
  const lit = lightTurn === turn ? body : bodyView(src, tooth.fdi, lightTurn, handPoseOf(tooth).torqueDeg) ?? body;
  if (lit !== body) for (let k = 0; k < weld.count; k++) {
    const i = weld.first[k]!;
    rigid[k * 3] = b.ms * lit.w[i]!; rigid[k * 3 + 1] = lit.u[i]!; rigid[k * 3 + 2] = lit.z[i]! - lit.zMid;
  }
  const normals = smoothNeckNormals(vertexNormals(weld, src.triangles, rigid), weld, src.triangles, body);
  // Across the crown itself, between its own mesial and distal contacts (crown-local x, +x the photo's right).
  let xLo = Infinity, xHi = -Infinity;
  for (const v of src.vertices) { if (v[0] < xLo) xLo = v[0]; if (v[0] > xHi) xHi = v[0]; }
  const across = new Float32Array(vCount);
  for (let i = 0; i < vCount; i++) across[i] = (src.vertices[i]![0] - (xLo + xHi) / 2) / Math.max(1e-6, xHi - xLo);
  return { key, turnDeg: turn, view, normals, across, triangles: src.triangles, depthMm: body.depth, landmarkErrorPx: 0, silhouetteErrorPx: 0 };
}

/**
 * A row-by-row map across a body's place from the base outline's extent to the drawn outline's (identity where they
 * are the same: no pull). Both outlines in the box's (w across, u down) coordinates.
 */
function rowSqueeze(base: readonly Point[], drawn: readonly Point[]): (w: number, u: number) => number {
  const extentAt = (o: readonly Point[], u: number): [number, number] | null => {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < o.length; i++) {
      const p = o[i]!, q = o[(i + 1) % o.length]!;
      if ((p.y - u) * (q.y - u) > 0 || p.y === q.y) continue;
      const x = p.x + ((u - p.y) / (q.y - p.y)) * (q.x - p.x);
      lo = Math.min(lo, x); hi = Math.max(hi, x);
    }
    return hi > lo ? [lo, hi] : null;
  };
  let same = base.length === drawn.length;
  for (let i = 0; same && i < base.length; i++) same = Math.abs(base[i]!.x - drawn[i]!.x) < 1e-6 && Math.abs(base[i]!.y - drawn[i]!.y) < 1e-6;
  if (same) return (w) => w;
  const uLo = Math.min(...base.map((p) => p.y)), uHi = Math.max(...base.map((p) => p.y)), rows = 64;
  const map: ([number, number, number, number] | null)[] = [];
  for (let r = 0; r <= rows; r++) {
    const u = uLo + ((uHi - uLo) * r) / rows, b = extentAt(base, u), d = extentAt(drawn, u);
    map.push(b && d && b[1] - b[0] > 1e-6 ? [b[0], b[1], d[0], d[1]] : null);
  }
  return (w, u) => {
    const r = Math.round(((Math.max(uLo, Math.min(uHi, u)) - uLo) / Math.max(1e-9, uHi - uLo)) * rows), m = map[r];
    if (!m || w < m[0] || w > m[1]) return w;
    return m[2] + ((w - m[0]) * (m[3] - m[2])) / (m[1] - m[0]);
  };
}

/**
 * The normals of a body's cervical third smoothed over their neighbours: the crown's cut at the junction
 * leaves a fine rim whose facets would show as streaks at the neck. The middle and incisal thirds keep their own relief.
 */
function smoothNeckNormals(normals: Float32Array, weld: Weld, triangles: readonly Tri[], body: BodyView): Float32Array {
  const uC = body.uMin + 0.4 * (body.uMax - body.uMin);
  const n = weld.count, acc = new Float64Array(n * 3);
  for (let k = 0; k < n; k++) { const o = weld.first[k]! * 3; acc[k * 3] = normals[o]!; acc[k * 3 + 1] = normals[o + 1]!; acc[k * 3 + 2] = normals[o + 2]!; }
  const neck = new Uint8Array(n);
  for (let k = 0; k < n; k++) neck[k] = body.u[weld.first[k]!]! < uC ? 1 : 0;
  for (let pass = 0; pass < 8; pass++) {
    const sum = new Float64Array(n * 3), cnt = new Float64Array(n);
    for (const [a, b, c] of triangles) {
      const ka = weld.bucket[a]!, kb = weld.bucket[b]!, kc = weld.bucket[c]!;
      for (const [p, q] of [[ka, kb], [kb, kc], [kc, ka], [kb, ka], [kc, kb], [ka, kc]] as const) {
        if (!neck[p]) continue;
        sum[p * 3]! += acc[q * 3]!; sum[p * 3 + 1]! += acc[q * 3 + 1]!; sum[p * 3 + 2]! += acc[q * 3 + 2]!; cnt[p]!++;
      }
    }
    for (let k = 0; k < n; k++) {
      if (!neck[k] || !cnt[k]) continue;
      const x = acc[k * 3]! + sum[k * 3]! / cnt[k]!, y = acc[k * 3 + 1]! + sum[k * 3 + 1]! / cnt[k]!, z = acc[k * 3 + 2]! + sum[k * 3 + 2]! / cnt[k]!;
      const l = Math.hypot(x, y, z) || 1;
      acc[k * 3] = x / l; acc[k * 3 + 1] = y / l; acc[k * 3 + 2] = z / l;
    }
  }
  const out = new Float32Array(normals.length);
  for (let i = 0; i < weld.bucket.length; i++) { const k = weld.bucket[i]! * 3; out[i * 3] = acc[k]!; out[i * 3 + 1] = acc[k + 1]!; out[i * 3 + 2] = acc[k + 2]!; }
  return out;
}

/** The mesh last made for an outline (the same array between frames of a drag of another tooth). */
const byOutline = new WeakMap<readonly Point[], { readonly source: string; readonly fdi: number; readonly mesh: GeneratedCrownMesh }>();

type Weld = { readonly bucket: Int32Array; readonly first: Int32Array; readonly count: number };
const welds = new WeakMap<readonly Vec3[], Weld>();

/** Vertices at one position share one bucket (an STL is a triangle soup). */
function weldOf(vertices: readonly Vec3[]): Weld {
  const hit = welds.get(vertices);
  if (hit) return hit;
  const bucket = new Int32Array(vertices.length);
  const firsts: number[] = [];
  const map = new Map<string, number>();
  for (let i = 0; i < vertices.length; i++) {
    const [x, y, z] = vertices[i]!;
    const k = `${Math.round(x * 500)},${Math.round(y * 500)},${Math.round(z * 500)}`;
    let id = map.get(k);
    if (id === undefined) { id = firsts.length; firsts.push(i); map.set(k, id); }
    bucket[i] = id;
  }
  const weld = { bucket, first: Int32Array.from(firsts), count: firsts.length };
  welds.set(vertices, weld);
  return weld;
}

type FaceVertices = { readonly weld: Weld; readonly count: number; readonly w: Float64Array; readonly u: Float64Array; readonly z: Float64Array };
const faceVertexCache = new WeakMap<CrownFace, FaceVertices>();

/**
 * The welded vertices of a crown in the view of a face, every one outside
 * the face (the proximal walls, the palatal cusp, the cut at the neck, which
 * stand behind the neighbour or under the gum) laid onto the face's edge.
 */
function faceVertices(src: CrownSource, face: CrownFace): FaceVertices {
  const hit = faceVertexCache.get(face);
  if (hit) return hit;
  const weld = weldOf(src.vertices);
  const poly = face.polygon;
  const ms = face.ms;
  const w = new Float64Array(weld.count), u = new Float64Array(weld.count), z = new Float64Array(weld.count);
  for (let k = 0; k < weld.count; k++) {
    const [x, y, zz] = rotateToView(src.vertices[weld.first[k]!]!, face.pivot, face.yaw, face.torque);
    let p: Point = { x: ms * x, y };
    if (!pointInPolygon(p, poly)) {
      const near = distToPolyline(p, poly, true);
      const a = poly[near.index]!, c = poly[(near.index + 1) % poly.length]!;
      p = { x: a.x + (c.x - a.x) * near.t, y: a.y + (c.y - a.y) * near.t };
    }
    w[k] = p.x; u[k] = p.y; z[k] = zz;
  }
  const result = { weld, count: weld.count, w, u, z };
  faceVertexCache.set(face, result);
  return result;
}

/** Smooth area-weighted normals of the warped mesh per welded position, facing the camera on the labial side. */
function vertexNormals(weld: Weld, triangles: readonly Tri[], metric: Float64Array): Float32Array {
  const { bucket, count } = weld;
  const acc = new Float64Array(count * 3);
  for (const [a, b, c] of triangles) {
    const oa = bucket[a]! * 3, ob = bucket[b]! * 3, oc = bucket[c]! * 3;
    const ax = metric[oa]!, ay = metric[oa + 1]!, az = metric[oa + 2]!;
    const ux = metric[ob]! - ax, uy = metric[ob + 1]! - ay, uz = metric[ob + 2]! - az;
    const vx = metric[oc]! - ax, vy = metric[oc + 1]! - ay, vz = metric[oc + 2]! - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    acc[oa]! += nx; acc[oa + 1]! += ny; acc[oa + 2]! += nz;
    acc[ob]! += nx; acc[ob + 1]! += ny; acc[ob + 2]! += nz;
    acc[oc]! += nx; acc[oc + 1]! += ny; acc[oc + 2]! += nz;
  }
  // Outward on the labial side means towards the camera (−z).
  let labial = 0;
  for (let k = 0; k < count; k++) if (metric[k * 3 + 2]! < 0) labial += acc[k * 3 + 2]!;
  const flip = labial > 0 ? -1 : 1;
  const out = new Float32Array(bucket.length * 3);
  for (let i = 0; i < bucket.length; i++) {
    const o = bucket[i]! * 3;
    let x = acc[o]! * flip, y = acc[o + 1]! * flip, z = acc[o + 2]! * flip;
    const l = Math.hypot(x, y, z);
    if (l > 1e-12) { x /= l; y /= l; z /= l; } else { x = 0; y = 0; z = -1; }
    out[i * 3] = x; out[i * 3 + 1] = y; out[i * 3 + 2] = z;
  }
  return out;
}

/**
 * The outline's shape in its box as its reach in 64 directions from the box's
 * middle, in 200ths of the box: the same however the points slide along it.
 */
function radialSignature(local: readonly Point[], width: number, length: number): number[] {
  let wMin = Infinity, wMax = -Infinity;
  for (const p of local) { wMin = Math.min(wMin, p.x); wMax = Math.max(wMax, p.x); }
  const cx = (wMin + wMax) / 2 / width, cy = 0.5;
  const pts = local.map((p) => ({ x: p.x / width - cx, y: p.y / length - cy }));
  const out: number[] = [];
  for (let k = 0; k < 64; k++) {
    const a = (k / 64) * 2 * Math.PI, dx = Math.cos(a), dy = Math.sin(a);
    let reach = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]!, q = pts[(i + 1) % pts.length]!;
      const ex = q.x - p.x, ey = q.y - p.y;
      const den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-12) continue;
      const t = (p.x * ey - p.y * ex) / den, s2 = (p.x * dy - p.y * dx) / den;
      if (t > reach && s2 >= 0 && s2 <= 1) reach = t;
    }
    out.push(Math.round(reach * 200));
  }
  return out;
}

function hashString(s: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 + c, 2246822519);
  }
  return `${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`;
}

/**
 * The labial height of contour: where the labial profile of the crown stands
 * furthest out from the chord between its cervical and incisal ends, on the
 * middle of the face, as a share of the crown length from the neck (Wheeler:
 * in the cervical third of the incisors and the canine, the cervical third
 * to the middle of the premolars).
 */
export function labialHeightOfContour(src: CrownSource): number | null {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of src.vertices) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  const midX = (minX + maxX) / 2, W = maxX - minX, L = maxY - minY;
  if (!(W > 0 && L > 0)) return null;
  // The labial profile: the most labial point of the middle strip in each of 40 bands of height.
  const bands = 40, profile: (Vec3 | null)[] = new Array(bands).fill(null);
  for (const v of src.vertices) {
    if (Math.abs(v[0] - midX) > 0.12 * W) continue;
    const b = Math.min(bands - 1, Math.floor(((v[1] - minY) / L) * bands));
    if (!profile[b] || v[2] < profile[b]![2]) profile[b] = v;
  }
  const pts = profile.slice(1, bands - 2).filter((p): p is Vec3 => !!p);
  if (pts.length < 5) return null;
  const a = pts[0]!, c = pts[pts.length - 1]!;
  const dy = c[1] - a[1], dz = c[2] - a[2], len = Math.hypot(dy, dz);
  let best = a, out = -Infinity;
  for (const p of pts) {
    // Distance towards the labial side (−z) from the chord.
    const d = ((p[1] - a[1]) * dz - (p[2] - a[2]) * dy) / len * Math.sign(dy || 1);
    if (d > out) { out = d; best = p; }
  }
  return (best[1] - minY) / L;
}
