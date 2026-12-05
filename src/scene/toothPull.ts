/**
 * A crown's outline pulled by hand, kept as its own data and laid on again
 * after every regeneration.
 *
 * A generated outline has `LAYOUT.count` points at fixed places (`crownShape.ts`);
 * the pull is a displacement of those points in the tooth's own box: across
 * (mesial +, in box widths) and down (in box lengths), kept at `STATIONS`
 * stations round the outline and read between them linearly. It lives in the
 * crown's form record (`form.params`, keys `pull.u.<station>` and
 * `pull.v.<station>`), so it is saved in the work file without a change of
 * schema, follows width, length, turn and inclination (they change the box, the
 * pull goes with it), mirrors for the twin (the box is mesial-signed), and goes
 * with the record when another library form is chosen.
 *
 * The box of a pulled tooth is the box of its outline without the pull (its
 * base): a regeneration builds the base in that box and lays the pull on again,
 * so a pull that stands out beyond the box does not grow at every regeneration.
 */
import type { Point, ToothDesign } from "../core/view";
import { onPhotoLeft, toothFrame, type ToothFrame } from "./teeth2d";

export const PULL_COUNT = 127;
export const STATIONS = 64;
const KEY_U = "pull.u.", KEY_V = "pull.v.";
/** Below this (box widths or lengths) a station is not kept. */
const EPS = 1e-4;

export type Pull = { readonly u: Float64Array; readonly v: Float64Array };

const stationOf = (i: number) => (i * STATIONS) / PULL_COUNT;
const isPullKey = (key: string) => key.startsWith(KEY_U) || key.startsWith(KEY_V);

export function readPull(tooth: ToothDesign): Pull | null {
  const params = tooth.form?.params;
  if (!params) return null;
  let any = false;
  const u = new Float64Array(STATIONS), v = new Float64Array(STATIONS);
  for (const key in params) {
    const isU = key.startsWith(KEY_U), isV = !isU && key.startsWith(KEY_V);
    if (!isU && !isV) continue;
    const s = Number(key.slice(KEY_U.length));
    const value = params[key];
    if (!Number.isInteger(s) || s < 0 || s >= STATIONS || typeof value !== "number" || !Number.isFinite(value)) continue;
    (isU ? u : v)[s] = value;
    any = true;
  }
  return any ? { u, v } : null;
}

/** The pull written into a copy of the params (all pull keys replaced; null takes the pull away). */
export function withPullParams(params: Readonly<Record<string, number>>, pull: Pull | null): Record<string, number> {
  const out: Record<string, number> = {};
  for (const key in params) if (!isPullKey(key)) out[key] = params[key]!;
  if (!pull) return out;
  for (let s = 0; s < STATIONS; s++) {
    const u = Math.round(pull.u[s]! * 1e4) / 1e4, v = Math.round(pull.v[s]! * 1e4) / 1e4;
    if (Math.abs(u) >= EPS) out[KEY_U + s] = u;
    if (Math.abs(v) >= EPS) out[KEY_V + s] = v;
  }
  return out;
}

/** The pull keys of one record, to carry into another of the same tooth. */
export function pullParamsOf(params: Readonly<Record<string, number>> | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  if (params) for (const key in params) if (isPullKey(key)) out[key] = params[key]!;
  return out;
}

export function hasPull(tooth: ToothDesign): boolean {
  const params = tooth.form?.params;
  if (!params) return false;
  for (const key in params) if (isPullKey(key)) return true;
  return false;
}

/** The pull at outline point i, in box units (x across, mesial +; y down). */
export function pullAt(pull: Pull, i: number): Point {
  const s = stationOf(i), s0 = Math.floor(s) % STATIONS, s1 = (s0 + 1) % STATIONS, t = s - Math.floor(s);
  return { x: pull.u[s0]! * (1 - t) + pull.u[s1]! * t, y: pull.v[s0]! * (1 - t) + pull.v[s1]! * t };
}

type Box = ToothFrame & { readonly ms: number };
const boxOf = (outline: readonly Point[], fdi: number): Box => ({ ...toothFrame(outline), ms: onPhotoLeft(fdi) ? 1 : -1 });

/** A box displacement (box units) as photo px in a box. */
function boxToPhoto(b: Box, d: Point): Point {
  const v = b.ms * d.x * b.width, u = d.y * b.length;
  return { x: b.v.x * v + b.u.x * u, y: b.v.y * v + b.u.y * u };
}

/** A photo displacement as box units in a box. */
function photoToBox(b: Box, d: Point): Point {
  return { x: (b.ms * (d.x * b.v.x + d.y * b.v.y)) / Math.max(1e-9, b.width), y: (d.x * b.u.x + d.y * b.u.y) / Math.max(1e-9, b.length) };
}

/** The pull laid on an outline that has none, in that outline's own box. */
export function layPull(base: readonly Point[], fdi: number, pull: Pull | null): Point[] {
  if (!pull || base.length !== PULL_COUNT) return [...base];
  const b = boxOf(base, fdi);
  if (!(b.width > 1e-6 && b.length > 1e-6)) return [...base];
  return base.map((p, i) => { const d = boxToPhoto(b, pullAt(pull, i)); return { x: p.x + d.x, y: p.y + d.y }; });
}

const baseCache = new WeakMap<readonly Point[], { params: unknown; fdi: number; base: readonly Point[] }>();

/** The outline of a tooth without its pull: what its box and its skeleton are read from. */
export function baseOutline(tooth: ToothDesign): readonly Point[] {
  if (tooth.outline.length !== PULL_COUNT || !hasPull(tooth)) return tooth.outline;
  const hit = baseCache.get(tooth.outline);
  if (hit && hit.params === tooth.form?.params && hit.fdi === tooth.fdi) return hit.base;
  const pull = readPull(tooth)!;
  // The box of the base is unknown until the base is: a few rounds settle it (the pull is small against the box).
  let base: Point[] = [...tooth.outline];
  for (let round = 0; round < 6; round++) {
    const b = boxOf(base, tooth.fdi);
    if (!(b.width > 1e-6 && b.length > 1e-6)) return tooth.outline;
    base = tooth.outline.map((p, i) => { const d = boxToPhoto(b, pullAt(pull, i)); return { x: p.x - d.x, y: p.y - d.y }; });
  }
  baseCache.set(tooth.outline, { params: tooth.form?.params, fdi: tooth.fdi, base });
  return base;
}

/** The tooth's freshly generated outline (no pull on it) with the tooth's pull laid on again. */
export function withPull(tooth: ToothDesign, generated: Point[]): Point[] {
  if (!hasPull(tooth)) return generated;
  return layPull(generated, tooth.fdi, readPull(tooth));
}

/** Whether the outline of this tooth can be pulled by hand: a crown whose outline is generated, with a record to keep the pull in. */
export function canPull(tooth: ToothDesign): boolean {
  // Every designed tooth, a canine or side tooth drawn as a body included: its silhouette is laid out like any
  // generated outline (127 points, zenith at 0), and the pull is laid on it again whenever it is drawn (`withPull`).
  return !!tooth.form && tooth.outline.length === PULL_COUNT && !tooth.pose3d && tooth.state !== "kept" && !tooth.locked;
}

/** A tooth with `d[i]` (photo px) added at each outline point i to its pull, in the tooth's base box. */
export function addPull(tooth: ToothDesign, d: readonly Point[]): ToothDesign {
  if (!canPull(tooth) || d.length !== PULL_COUNT) return tooth;
  const base = baseOutline(tooth);
  const b = boxOf(base, tooth.fdi);
  if (!(b.width > 1e-6 && b.length > 1e-6)) return tooth;
  const now = readPull(tooth) ?? { u: new Float64Array(STATIONS), v: new Float64Array(STATIONS) };
  const u = Float64Array.from(now.u), v = Float64Array.from(now.v);
  for (let s = 0; s < STATIONS; s++) {
    const x = (s * PULL_COUNT) / STATIONS, i0 = Math.floor(x) % PULL_COUNT, i1 = (i0 + 1) % PULL_COUNT, t = x - Math.floor(x);
    const q = photoToBox(b, { x: d[i0]!.x * (1 - t) + d[i1]!.x * t, y: d[i0]!.y * (1 - t) + d[i1]!.y * t });
    u[s] = u[s]! + q.x;
    v[s] = v[s]! + q.y;
  }
  const params = withPullParams(tooth.form!.params, { u, v });
  const form = { ...tooth.form!, params };
  return { ...tooth, origin: "hand", form, outline: layPull(base, tooth.fdi, readPull({ ...tooth, form })) };
}

/** The tooth without its pull: its outline is its base again. */
export function clearPull(tooth: ToothDesign): ToothDesign {
  if (!hasPull(tooth) || !tooth.form) return tooth;
  return { ...tooth, outline: [...baseOutline(tooth)], form: { ...tooth.form, params: withPullParams(tooth.form.params, null) } };
}

/**
 * Weights along a closed outline about point i for a pull where the hand takes it: one smooth bump that is
 * whole at i and falls to nothing `half` (outline units) away on either side; beyond it nothing moves.
 */
export function localWeights(poly: readonly Point[], i: number, half: number): number[] {
  const n = poly.length;
  const cum = [0];
  for (let k = 1; k < n; k++) cum.push(cum[k - 1]! + Math.hypot(poly[k]!.x - poly[k - 1]!.x, poly[k]!.y - poly[k - 1]!.y));
  const total = cum[n - 1]! + Math.hypot(poly[0]!.x - poly[n - 1]!.x, poly[0]!.y - poly[n - 1]!.y);
  const h = Math.max(1e-6, half);
  return poly.map((_, k) => {
    let along = Math.abs(cum[k]! - cum[i]!);
    along = Math.min(along, total - along);
    return along >= h ? 0 : 0.5 * (1 + Math.cos((Math.PI * along) / h));
  });
}

/**
 * How far a pull where the hand takes it reaches along the outline on either side, photo px: about a third of
 * a side each way (0.15 of width and length together). The weights are a raised cosine, whole at the point taken
 * and easing to nothing at the reach: the middle of it (what is lit) moves most, and the line eases out beyond,
 * so a pull of up to a third of the tooth's width leaves a tooth's line, no corner or dent (toothPull.test.ts).
 */
export function localReach(tooth: ToothDesign): number {
  const xs = tooth.outline.map((p) => p.x), ys = tooth.outline.map((p) => p.y);
  const w = Math.max(...xs) - Math.min(...xs), l = Math.max(...ys) - Math.min(...ys);
  return 0.15 * (w + l);
}

/** The tooth's outline pulled at point `i` by `amount` photo px along its outward normal, over the local stretch only. */
export function pullLineLocal(tooth: ToothDesign, i: number, amount: number): ToothDesign {
  if (!canPull(tooth)) return tooth;
  // A sensible distance: in no further than four tenths of the tooth's smaller size (never past its middle), out no
  // further than half of it.
  const xs = tooth.outline.map((p) => p.x), ys = tooth.outline.map((p) => p.y);
  const size = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const bounded = Math.max(-0.4 * size, Math.min(0.5 * size, amount));
  // The outline stays one simple closed curve and turns nowhere much more sharply than the tooth's own corners:
  // the part of a move that would cross it over itself or bend it into a spike is refused.
  const limit = sharpestTurn(baseOutline(tooth)) * 1.2 + 1;
  const ok = (outline: readonly Point[]) => isSimpleClosed(outline) && sharpestTurn(outline) <= limit;
  let pulled = pullLineOnce(tooth, i, bounded);
  if (!ok(pulled.outline)) {
    let lo = 0, hi = 1;
    for (let k = 0; k < 12; k++) {
      const mid = (lo + hi) / 2;
      if (ok(pullLineOnce(tooth, i, bounded * mid).outline)) lo = mid; else hi = mid;
    }
    pulled = lo > 0 ? pullLineOnce(tooth, i, bounded * lo) : tooth;
  }
  return pulled;
}

/**
 * The outline taken at point `i` and carried by `d` (box units of the tooth: across mesial +, down), as a hand
 * carries a curve in a drawing program: the point taken goes where the hand goes, the outline on either side
 * follows it smoothly over `localReach` (a raised cosine) and the rest stays. In box units the twin takes the
 * mirrored movement. The part of a movement that would cross the outline over itself or bend it sharper than
 * the tooth's own corners is refused, as for the pull along the normal.
 */
/** How much further than `localReach` the outline taken at a point follows the hand. */
export const AT_REACH = 1.9;

export function pullAtBox(tooth: ToothDesign, i: number, d: Point): ToothDesign {
  if (!canPull(tooth)) return tooth;
  const b = boxOf(baseOutline(tooth), tooth.fdi);
  if (!(b.width > 1e-6 && b.length > 1e-6)) return tooth;
  const xs = tooth.outline.map((p) => p.x), ys = tooth.outline.map((p) => p.y);
  const size = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  let dp = boxToPhoto(b, d);
  const len = Math.hypot(dp.x, dp.y);
  // No further than half the tooth's smaller size at once.
  if (len > 0.5 * size) dp = { x: (dp.x * 0.5 * size) / len, y: (dp.y * 0.5 * size) / len };
  // About a side of the tooth each way: what is taken is a side, a corner or an edge, eased over its length, never a
  // bump on it (a third of a side read as a notch beside the part that stayed).
  const w = localWeights(tooth.outline, i, AT_REACH * localReach(tooth));
  const once = (k: number) => addPull(tooth, w.map((x) => ({ x: dp.x * x * k, y: dp.y * x * k })));
  const limit = sharpestTurn(baseOutline(tooth)) * 1.2 + 1;
  const ok = (outline: readonly Point[]) => isSimpleClosed(outline) && sharpestTurn(outline) <= limit;
  const whole = once(1);
  if (ok(whole.outline)) return whole;
  let lo = 0, hi = 1;
  for (let k = 0; k < 12; k++) {
    const mid = (lo + hi) / 2;
    if (ok(once(mid).outline)) lo = mid; else hi = mid;
  }
  return lo > 0 ? once(lo) : tooth;
}

/** The largest turn of a closed outline between neighbouring segments, degrees: its sharpest corner. */
export function sharpestTurn(poly: readonly Point[]): number {
  let most = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[(i + poly.length - 1) % poly.length]!, b = poly[i]!, c = poly[(i + 1) % poly.length]!;
    let d = Math.abs(Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x));
    if (d > Math.PI) d = 2 * Math.PI - d;
    most = Math.max(most, (d * 180) / Math.PI);
  }
  return most;
}

/** Whether a closed outline crosses itself nowhere (segments that are not neighbours do not meet). */
export function isSimpleClosed(poly: readonly Point[]): boolean {
  const n = poly.length;
  const cross = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  for (let i = 0; i < n; i++) {
    const a = poly[i]!, b = poly[(i + 1) % n]!;
    const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const c = poly[j]!, d = poly[(j + 1) % n]!;
      if (Math.max(c.x, d.x) < x0 || Math.min(c.x, d.x) > x1 || Math.max(c.y, d.y) < y0 || Math.min(c.y, d.y) > y1) continue;
      const d1 = cross(a, b, c), d2 = cross(a, b, d), d3 = cross(c, d, a), d4 = cross(c, d, b);
      if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return false;
    }
  }
  return true;
}

function pullLineOnce(tooth: ToothDesign, i: number, amount: number): ToothDesign {
  const normals = outwardNormals(tooth.outline);
  // A larger pull reaches further, so that the line it leaves turns no more sharply than a tooth's own corners: a
  // cosine bump of height A over half-width h bends by about A·π²·ds / 2h² per outline step ds; that is held under
  // 0.03 rad (under 2°) at its crest.
  const n = tooth.outline.length;
  let perimeter = 0;
  for (let k = 0; k < n; k++) { const p = tooth.outline[k]!, q = tooth.outline[(k + 1) % n]!; perimeter += Math.hypot(q.x - p.x, q.y - p.y); }
  const reach = Math.max(localReach(tooth), Math.sqrt((Math.abs(amount) * (perimeter / n) * Math.PI * Math.PI) / (2 * 0.03)));
  const w = localWeights(tooth.outline, i, reach);
  // All of the stretch moves one way, the outline's normal at the point taken: the normals of a curved side converge,
  // and moved along their own they would fold the line into a corner.
  const dir = normals[i] ?? { x: 0, y: 0 };
  return addPull(tooth, w.map((wk) => ({ x: dir.x * wk * amount, y: dir.y * wk * amount })));
}

/** Weights along a closed outline about point i: a gaussian of `sigma` (outline units) along it. */
export function alongWeights(poly: readonly Point[], i: number, sigma: number): number[] {
  const n = poly.length;
  const cum = [0];
  for (let k = 1; k < n; k++) cum.push(cum[k - 1]! + Math.hypot(poly[k]!.x - poly[k - 1]!.x, poly[k]!.y - poly[k - 1]!.y));
  const total = cum[n - 1]! + Math.hypot(poly[0]!.x - poly[n - 1]!.x, poly[0]!.y - poly[n - 1]!.y);
  const s2 = 2 * Math.max(1e-6, sigma) ** 2;
  return poly.map((_, k) => {
    let along = Math.abs(cum[k]! - cum[i]!);
    along = Math.min(along, total - along);
    return Math.exp(-(along * along) / s2);
  });
}

/**
 * The tooth's outline pulled at point `i` by `amount` photo px along its
 * outward normal there, each point along its own normal, with a gaussian
 * falloff of `sigma` photo px along the outline.
 */
export function pullLine(tooth: ToothDesign, i: number, amount: number, sigma: number): ToothDesign {
  if (!canPull(tooth)) return tooth;
  const normals = outwardNormals(tooth.outline);
  const w = alongWeights(tooth.outline, i, sigma);
  return addPull(tooth, normals.map((nrm, k) => ({ x: nrm.x * w[k]! * amount, y: nrm.y * w[k]! * amount })));
}

/**
 * The tooth's outline pulled at point `i` by the photo displacement `d`
 * (a point of the form moved freely), with a gaussian falloff along the outline.
 */
export function pullPoint(tooth: ToothDesign, i: number, d: Point, sigma: number): ToothDesign {
  if (!canPull(tooth)) return tooth;
  const w = alongWeights(tooth.outline, i, sigma);
  return addPull(tooth, w.map((k) => ({ x: d.x * k, y: d.y * k })));
}

/** Outward unit normals of a closed outline. */
export function outwardNormals(poly: readonly Point[]): Point[] {
  const n = poly.length;
  let area = 0;
  for (let k = 0; k < n; k++) { const a = poly[k]!, b = poly[(k + 1) % n]!; area += a.x * b.y - b.x * a.y; }
  const sgn = area > 0 ? 1 : -1;
  return poly.map((_, k) => {
    const a = poly[(k - 1 + n) % n]!, b = poly[(k + 1) % n]!;
    const tx = b.x - a.x, ty = b.y - a.y, l = Math.hypot(tx, ty) || 1;
    // Positive area (shoelace, y down) runs clockwise on screen: the outward normal of (tx, ty) is (ty, −tx).
    return { x: (sgn * ty) / l, y: (-sgn * tx) / l };
  });
}

/** A photo displacement at a tooth as box units of that tooth (across mesial +, down). */
export function toToothBox(tooth: ToothDesign, d: Point): Point {
  return photoToBox(boxOf(baseOutline(tooth), tooth.fdi), d);
}

/**
 * Point `i` of a tooth's outline moved by `d` in box units (so a twin takes
 * the mirror image), with a gaussian falloff of `sigmaW` box widths.
 */
export function pullPointBox(tooth: ToothDesign, i: number, d: Point, sigmaW: number): ToothDesign {
  if (!canPull(tooth)) return tooth;
  const b = boxOf(baseOutline(tooth), tooth.fdi);
  return pullPoint(tooth, i, boxToPhoto(b, d), sigmaW * b.width);
}

/** The outline at point `i` pulled along its normal by `amount` box widths, falloff `sigmaW` box widths. */
export function pullLineBox(tooth: ToothDesign, i: number, amount: number, sigmaW: number): ToothDesign {
  if (!canPull(tooth)) return tooth;
  const b = boxOf(baseOutline(tooth), tooth.fdi);
  return pullLine(tooth, i, amount * b.width, sigmaW * b.width);
}
