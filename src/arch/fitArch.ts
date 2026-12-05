/**
 * Arch and camera found from the teeth the photograph shows.
 *
 * Regularised least squares (Levenberg–Marquardt, written here): the residuals are the distances, in
 * shares of a central's width in the picture, between where the arch seen by the camera puts the
 * seams, edges, cusp tips and zeniths and where they are; the priors are residuals too, so the arch
 * stays near the mean where the picture does not speak. From one frontal picture the depth of the arch
 * shows only through how the apparent widths fall from the centrals to the canines and through the
 * difference of the two sides (the yaw), and the distance only through how much smaller the back of
 * the row is: both are held by their priors as much as the data allow.
 *
 * What is free: the scale (px per mm at the incisors), where the incisal contact stands, yaw, pitch,
 * roll, the distance, the arch's width, depth and exponent, and the person's own widths of the laterals
 * and canines against the centrals'. The centrals' width is the unit and stays the library's: a person
 * with larger teeth and the same arch is the same picture as a smaller arch.
 */
import type { Point } from "../core/view";
import { ARCH_PRIOR, type ArchShape } from "./archForm";
import type { ArchCamera } from "./camera";
import { layArch, seeArch, type ArchTeethOptions, type SeenTooth } from "./seeArch";

/** What the photograph shows of the row, photo px. A seam is between a crown and its distal neighbour (11|21 for the midline). */
export type ArchMarks = {
  readonly seams: readonly { readonly mesial: number; readonly distal: number; readonly x: number; readonly y?: number }[];
  readonly tips: readonly { readonly fdi: number; readonly point: Point }[];
  readonly zeniths: readonly { readonly fdi: number; readonly point: Point; readonly weight?: number }[];
};

export type ArchFitOptions = {
  /** A portrait (1–2 m) or a retracted macro photograph (30–50 cm): the prior of the distance. */
  readonly kind?: "retracted" | "portrait";
  readonly teeth?: ArchTeethOptions;
  /** A camera whose pose (yaw, pitch, roll, distance) is kept: the designed arch is seen by the camera found from the person's own. Its scale and centre stay free. */
  readonly camera?: ArchCamera;
  /** Seam marks behind the canines are used only when asked (they are not always measured). */
  readonly maxIterations?: number;
  /** The prior means of the arch (default `ARCH_PRIOR`), and of the distance, mm. */
  readonly prior?: Partial<{ width: number; depth: number; exponent: number }>;
  readonly distanceMm?: number;
};

export type ArchFit = {
  readonly shape: ArchShape;
  readonly camera: ArchCamera;
  readonly teeth: ArchTeethOptions;
  /** Every crown of the arch as the camera sees it. */
  readonly seen: ReadonlyMap<number, SeenTooth>;
  /** Residual of every mark, in shares of the centrals' width. */
  readonly residuals: readonly { readonly id: string; readonly share: number }[];
  /** Root mean square of the marks' residuals, shares of the centrals' width. */
  readonly rms: number;
  /** How much of the arch's depth the picture determined: 1 − posterior / prior SD (0: only the prior). */
  readonly determined: number;
  /** The centrals' width in the picture, px (the unit of the residuals). */
  readonly unitPx: number;
  /** False when the picture did not give a sane arch: the caller keeps its own way. */
  readonly ok: boolean;
};

const DEG = Math.PI / 180;
const PRIOR_SD = {
  yaw: 8 * DEG, pitch: 15 * DEG, roll: 10 * DEG, logDistance: 0.45, logLateral: 0.09, logCanine: 0.08,
};
const DISTANCE_MM = { retracted: 380, portrait: 1300 } as const;

/** Uncertainty of a mark, shares of a central's width. */
const SD = { seamX: 0.03, seamY: 0.1, tipX: 0.1, tipY: 0.045, zenithX: 0.12, zenithY: 0.08 } as const;

const HUBER = 2.5;

type Params = Float64Array;
// 0 ln s, 1 cx, 2 cy, 3 yaw, 4 pitch, 5 roll, 6 ln d, 7 W, 8 D, 9 p, 10 ln kLat, 11 ln kCan
const N = 12;

function unpack(p: Params, base: ArchFitOptions): { shape: ArchShape; camera: ArchCamera; teeth: ArchTeethOptions } {
  const camera: ArchCamera = base.camera
    ? { ...base.camera, pxPerMm: Math.exp(p[0]!), cx: p[1]!, cy: p[2]! }
    : { pxPerMm: Math.exp(p[0]!), cx: p[1]!, cy: p[2]!, yaw: p[3]!, pitch: p[4]!, roll: p[5]!, distanceMm: Math.exp(p[6]!) };
  const shape: ArchShape = { width: p[7]!, depth: p[8]!, exponent: Math.max(0.3, Math.min(1.6, p[9]!)) };
  const teeth: ArchTeethOptions = { ...base.teeth, lateralFactor: Math.exp(p[10]!), canineFactor: Math.exp(p[11]!) };
  return { shape, camera, teeth };
}

/** The centrals' width in the picture from the marks (the unit of the residuals). */
function unitOf(marks: ArchMarks): number | null {
  const at = (a: number, b: number) => marks.seams.find((s) => s.mesial === a && s.distal === b)?.x;
  const mid = at(11, 21), r = at(11, 12), l = at(21, 22);
  const widths = [mid !== undefined && r !== undefined ? Math.abs(mid - r) : NaN, mid !== undefined && l !== undefined ? Math.abs(l - mid) : NaN].filter(Number.isFinite);
  if (widths.length) return widths.reduce((a, b) => a + b, 0) / widths.length;
  const r2 = at(12, 13), l2 = at(22, 23);
  if (r2 !== undefined && l2 !== undefined) return Math.abs(l2 - r2) / 3.4;
  return null;
}

function predictedSeam(seen: ReadonlyMap<number, SeenTooth>, mesial: number, distal: number): Point | null {
  if (mesial % 10 === 1 && distal % 10 === 1) return seen.get(11)?.seam ?? null;
  return seen.get(distal)?.seam ?? null;
}

function residuals(p: Params, marks: ArchMarks, base: ArchFitOptions, unit: number, priorD: number, withPrior = true): { r: number[]; raw: number[]; ids: string[]; seen: Map<number, SeenTooth> } {
  const { shape, camera, teeth } = unpack(p, base);
  const lastPosition = Math.max(3, ...marks.seams.map((s) => s.distal % 10), ...marks.tips.map((t) => t.fdi % 10), ...marks.zeniths.map((z) => z.fdi % 10), base.teeth?.lastPosition ?? 3);
  const seen = seeArch(layArch(shape, { ...teeth, lastPosition }), camera);
  const r: number[] = [], ids: string[] = [];
  for (const s of marks.seams) {
    const q = predictedSeam(seen, s.mesial, s.distal);
    if (!q) continue;
    r.push((q.x - s.x) / unit / SD.seamX); ids.push(`seam-${s.mesial}-${s.distal}-x`);
    if (s.y !== undefined) { r.push((q.y - s.y) / unit / SD.seamY); ids.push(`seam-${s.mesial}-${s.distal}-y`); }
  }
  for (const t of marks.tips) {
    const q = seen.get(t.fdi)?.tip;
    if (!q) continue;
    r.push((q.x - t.point.x) / unit / SD.tipX, (q.y - t.point.y) / unit / SD.tipY); ids.push(`tip-${t.fdi}-x`, `tip-${t.fdi}-y`);
  }
  for (const z of marks.zeniths) {
    const q = seen.get(z.fdi)?.zenith;
    if (!q) continue;
    const w = z.weight ?? 1;
    r.push(((q.x - z.point.x) / unit / SD.zenithX) * w, ((q.y - z.point.y) / unit / SD.zenithY) * w); ids.push(`zenith-${z.fdi}-x`, `zenith-${z.fdi}-y`);
  }
  // Huber: a mark further off than 2.5 of its SDs weighs as if linear, so one tooth read wrong
  // (a mis-segmented lateral) does not turn the whole camera. r² of the pseudo-residual is Huber's loss.
  const raw = [...r];
  for (let i = 0; i < r.length; i++) {
    const a = Math.abs(r[i]!);
    if (a > HUBER) r[i] = Math.sign(r[i]!) * Math.sqrt(2 * HUBER * a - HUBER * HUBER);
  }
  if (withPrior) {
    if (!base.camera) {
      r.push(p[3]! / PRIOR_SD.yaw, p[4]! / PRIOR_SD.pitch, p[5]! / PRIOR_SD.roll, (p[6]! - Math.log(priorD)) / PRIOR_SD.logDistance);
      ids.push("prior-yaw", "prior-pitch", "prior-roll", "prior-distance");
    }
    r.push(
      (p[7]! - (base.prior?.width ?? ARCH_PRIOR.width.mean)) / ARCH_PRIOR.width.sd,
      (p[8]! - (base.prior?.depth ?? ARCH_PRIOR.depth.mean)) / ARCH_PRIOR.depth.sd,
      (p[9]! - (base.prior?.exponent ?? ARCH_PRIOR.exponent.mean)) / ARCH_PRIOR.exponent.sd,
      p[10]! / PRIOR_SD.logLateral,
      p[11]! / PRIOR_SD.logCanine,
    );
    ids.push("prior-width", "prior-depth", "prior-exponent", "prior-lateral", "prior-canine");
  }
  return { r, raw, ids, seen };
}

/** Solves A x = b (A symmetric positive definite, small) by Cholesky; null when it is not. */
function solveSpd(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const L = A.map(() => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = A[i]![j]!;
      for (let k = 0; k < j; k++) sum -= L[i]![k]! * L[j]![k]!;
      if (i === j) { if (!(sum > 1e-14)) return null; L[i]![i] = Math.sqrt(sum); } else L[i]![j] = sum / L[j]![j]!;
    }
  }
  const y = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) { let s = b[i]!; for (let k = 0; k < i; k++) s -= L[i]![k]! * y[k]!; y[i] = s / L[i]![i]!; }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) { let s = y[i]!; for (let k = i + 1; k < n; k++) s -= L[k]![i]! * x[k]!; x[i] = s / L[i]![i]!; }
  return x;
}

const STEP = [1e-4, 0.05, 0.05, 1e-4, 1e-4, 1e-4, 1e-3, 0.01, 0.01, 1e-4, 1e-4, 1e-4];

export function fitArch(marks: ArchMarks, options: ArchFitOptions = {}): ArchFit | null {
  const unit = unitOf(marks);
  if (!unit || !(unit > 2)) return null;
  const mid = marks.seams.find((s) => s.mesial === 11 && s.distal === 21);
  const edges = marks.tips.filter((t) => t.fdi === 11 || t.fdi === 21).map((t) => t.point.y);
  const anyY = [...marks.tips.map((t) => t.point.y), ...marks.seams.flatMap((s) => (s.y === undefined ? [] : [s.y]))];
  const cx0 = mid?.x ?? marks.seams.reduce((a, s) => a + s.x, 0) / Math.max(1, marks.seams.length);
  const cy0 = edges.length ? edges.reduce((a, b) => a + b, 0) / edges.length : anyY.length ? Math.max(...anyY) : 0;
  const priorD = options.distanceMm ?? DISTANCE_MM[options.kind ?? "retracted"];
  const p: Params = new Float64Array(N);
  const centralMm = options.teeth?.widthsMm?.get(11) ?? 8.5;
  p[0] = Math.log(unit / centralMm); p[1] = cx0; p[2] = cy0;
  p[6] = Math.log(priorD);
  p[7] = options.prior?.width ?? ARCH_PRIOR.width.mean; p[8] = options.prior?.depth ?? ARCH_PRIOR.depth.mean; p[9] = options.prior?.exponent ?? ARCH_PRIOR.exponent.mean;
  if (options.camera) { p[0] = Math.log(options.camera.pxPerMm); p[1] = options.camera.cx; p[2] = options.camera.cy; }
  const free = options.camera ? [0, 1, 2, 7, 8, 9, 10, 11] : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  let current = residuals(p, marks, options, unit, priorD);
  let cost = current.r.reduce((a, v) => a + v * v, 0);
  let lambda = 1e-2;
  const maxIt = options.maxIterations ?? 40;
  let JtJ: number[][] = [];
  for (let it = 0; it < maxIt; it++) {
    // Forward-difference Jacobian over the free parameters.
    const m = current.r.length, k = free.length;
    const J: number[][] = Array.from({ length: m }, () => new Array<number>(k).fill(0));
    for (let c = 0; c < k; c++) {
      const i = free[c]!, h = STEP[i]!;
      const q = Float64Array.from(p); q[i] = q[i]! + h;
      const rq = residuals(q, marks, options, unit, priorD).r;
      for (let row = 0; row < m; row++) J[row]![c] = ((rq[row] ?? current.r[row]!) - current.r[row]!) / h;
    }
    JtJ = Array.from({ length: k }, (_, a) => Array.from({ length: k }, (_, b) => { let s = 0; for (let row = 0; row < m; row++) s += J[row]![a]! * J[row]![b]!; return s; }));
    const g = Array.from({ length: k }, (_, a) => { let s = 0; for (let row = 0; row < m; row++) s += J[row]![a]! * current.r[row]!; return s; });
    let improved = false;
    for (let tries = 0; tries < 8; tries++) {
      const A = JtJ.map((row, a) => row.map((v, b) => (a === b ? v * (1 + lambda) + 1e-9 : v)));
      const delta = solveSpd(A, g.map((v) => -v));
      if (!delta) { lambda *= 10; continue; }
      const q = Float64Array.from(p);
      free.forEach((i, c) => { q[i] = q[i]! + delta[c]!; });
      const next = residuals(q, marks, options, unit, priorD);
      const nextCost = next.r.length === current.r.length ? next.r.reduce((a, v) => a + v * v, 0) : Infinity;
      if (nextCost < cost) {
        p.set(q); current = next;
        const gain = cost - nextCost;
        cost = nextCost; lambda = Math.max(1e-7, lambda / 4); improved = true;
        if (gain < 1e-7 * (1 + cost)) it = maxIt;
        break;
      }
      lambda *= 6;
    }
    if (!improved) break;
  }
  const { shape, camera, teeth } = unpack(p, options);
  const dataIds = current.ids.map((id, i) => ({ id, i })).filter(({ id }) => !id.startsWith("prior-"));
  const residualsOut = dataIds.map(({ id, i }) => {
    const sd = id.startsWith("seam") ? (id.endsWith("-x") ? SD.seamX : SD.seamY) : id.startsWith("tip") ? (id.endsWith("-x") ? SD.tipX : SD.tipY) : id.endsWith("-x") ? SD.zenithX : SD.zenithY;
    return { id, share: current.raw[i]! * sd };
  });
  const seamResiduals = residualsOut.filter((r) => r.id.startsWith("seam") && r.id.endsWith("-x"));
  const rms = Math.sqrt(seamResiduals.reduce((a, r) => a + r.share * r.share, 0) / Math.max(1, seamResiduals.length));
  // The posterior SD of the depth: the inverse of JᵀJ (priors included) at the depth's place.
  let determined = 0;
  const dIndex = free.indexOf(8);
  if (dIndex >= 0 && JtJ.length) {
    const e = new Array<number>(JtJ.length).fill(0); e[dIndex] = 1;
    const col = solveSpd(JtJ.map((row, a) => row.map((v, b) => (a === b ? v + 1e-12 : v))), e);
    if (col) determined = Math.max(0, Math.min(1, 1 - Math.sqrt(Math.max(0, col[dIndex]!)) / ARCH_PRIOR.depth.sd));
  }
  // An arch the data pulled more than three of its prior's SDs away from the mean is the fit explaining
  // something else (a photograph from far below, a misread tooth): the caller keeps its own way.
  const z = (v: number, mean: number, sd: number) => Math.abs(v - mean) / sd;
  const plausible = z(shape.width, options.prior?.width ?? ARCH_PRIOR.width.mean, ARCH_PRIOR.width.sd) < 3
    && z(shape.depth, options.prior?.depth ?? ARCH_PRIOR.depth.mean, ARCH_PRIOR.depth.sd) < 3
    && z(shape.exponent, options.prior?.exponent ?? ARCH_PRIOR.exponent.mean, ARCH_PRIOR.exponent.sd) < 3;
  const sane = plausible && Number.isFinite(cost) && shape.width > 36 && shape.width < 70 && shape.depth > 26 && shape.depth < 58
    && Math.abs(camera.yaw) < 35 * DEG && seamResiduals.length >= 4;
  const seen = seeArch(layArch(shape, { ...teeth, lastPosition: 7 }), camera);
  return { shape, camera, teeth, seen, residuals: residualsOut, rms, determined, unitPx: unit, ok: sane && rms < 0.08 };
}
