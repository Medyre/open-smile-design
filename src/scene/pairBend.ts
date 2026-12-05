import { transformPoint2, type Matrix3 } from "../core/frames";
import type { Point } from "../core/view";

/**
 * The row of teeth is not equally curved in two photographs of one mouth. The dental arch runs back from
 * the incisors (a parabola in the occlusal plane), and a camera above or below that plane shows its depth
 * as height: seen from below, as in most smiling portraits, the canines and premolars stand higher than
 * the incisors; seen level, as in a retracted photograph, the row is almost straight. The depth of a
 * parabola grows with the square of the distance from the midline, so the difference between the two
 * photographs is one number: how far the row rises, per squared distance across.
 *
 * A similarity alone (turn, size, place) cannot carry it: fitted to places along the row, it leaves the
 * centrals too high and everything behind the canines too low, by a quarter of a crown on an ordinary
 * pair of photographs. The matching is therefore a similarity and this rise, found together from the
 * same marked places, and applied both ways.
 */
export type PairBend = {
  /** Rise towards the gingiva per squared distance from the midline, 1 / portrait pixel. */
  readonly c: number;
  /** A point of the dental midline, portrait pixels. */
  readonly origin: Point;
  /** Unit vector along the row, portrait pixels. */
  readonly across: Point;
  /** Unit vector towards the gingiva of the upper teeth, portrait pixels. */
  readonly up: Point;
};

type Pair = { readonly moving: Point; readonly reference: Point };

/** The rise is not taken beyond this share of the row's half-width at its end: more is a mismarked place. */
const MOST_RISE = 0.3;
/** Below this many portrait pixels at the end of the marked row the two photographs agree. */
const LEAST_RISE_PX = 0.6;
/**
 * The rise is taken only when it stands at least one of its standard errors clear of none, the scatter
 * of a mark judged from what the five places leave over (pairBend.noise.test.ts). Marks 1 px off a
 * straight row bent it in 63 % of pairs without this, in 32 % with it, by up to 2.5 px at the canines of
 * a small portrait either way; a stricter floor (3: 1–3.5 %) also removed the rise of a second real
 * case (t 1.2, 1.4 px at its canines), whose premolars then stood low enough for painted gingiva to show
 * in blocks above them. Five places cannot tell more: a better floor needs more places or another reading.
 */
const LEAST_SIGNIFICANCE = 1;

function similarityOf(pairs: readonly Pair[]): Matrix3 | null {
  const n = pairs.length;
  const a = { x: pairs.reduce((v, p) => v + p.moving.x, 0) / n, y: pairs.reduce((v, p) => v + p.moving.y, 0) / n };
  const b = { x: pairs.reduce((v, p) => v + p.reference.x, 0) / n, y: pairs.reduce((v, p) => v + p.reference.y, 0) / n };
  let variance = 0, dot = 0, cross = 0;
  for (const { moving, reference } of pairs) {
    const x = moving.x - a.x, y = moving.y - a.y, u = reference.x - b.x, v = reference.y - b.y;
    variance += x * x + y * y;
    dot += x * u + y * v;
    cross += x * v - y * u;
  }
  if (!(variance > 1e-6)) return null;
  const c = dot / variance, s = cross / variance;
  return [c, -s, b.x - c * a.x + s * a.y, s, c, b.y - s * a.x - c * a.y, 0, 0, 1];
}

const shifted = (q: Point, bend: PairBend, sign: 1 | -1): Point => {
  const t = (q.x - bend.origin.x) * bend.across.x + (q.y - bend.origin.y) * bend.across.y;
  const d = sign * bend.c * t * t;
  return { x: q.x + d * bend.up.x, y: q.y + d * bend.up.y };
};

/** A point carried by the similarity, raised as the portrait's row rises. */
export const bendToPortrait = (q: Point, bend: PairBend | null | undefined): Point => (bend ? shifted(q, bend, 1) : q);
/** The inverse: exact, because the rise is along the teeth and depends only on the place across them. */
export const unbendFromPortrait = (q: Point, bend: PairBend | null | undefined): Point => (bend ? shifted(q, bend, -1) : q);

/**
 * The matching of a retracted photograph (`moving`) to a portrait (`reference`) from marked places: a
 * similarity and the rise of the portrait's row over it. `midline` is a point of the dental midline in the
 * retracted photograph (the seam between the centrals), when one was found; otherwise the middle of the
 * marked places stands for it. Without places on both sides of the midline, or with fewer than five, the
 * rise is not asked of the marks and `bend` is null.
 */
export function fitBentMatch(pairs: readonly Pair[], given: Matrix3, midline?: Point): { readonly matrix: Matrix3; readonly bend: PairBend | null } {
  const plain = { matrix: given, bend: null };
  if (pairs.length < 5) return plain;
  const scale = Math.hypot(given[0], given[3]);
  if (!(scale > 0)) return plain;
  const across = { x: given[0] / scale, y: given[3] / scale };
  const up = { x: across.y, y: -across.x };
  const along = (q: Point) => q.x * across.x + q.y * across.y;
  const ts = pairs.map((p) => along(p.reference)).sort((a, b) => a - b);
  const origin = midline ? transformPoint2(given, midline) : { x: across.x * ts[ts.length >> 1]!, y: across.y * ts[ts.length >> 1]! };
  const t = pairs.map((p) => along(p.reference) - along(origin));
  const half = Math.max(...t.map(Math.abs));
  // Places on both sides, and some nearer the midline than the ends: three levels of a parabola.
  if (!(Math.min(...t) < -0.5 * half && Math.max(...t) > 0.5 * half && t.some((v) => Math.abs(v) < 0.75 * half) && t.some((v) => Math.abs(v) < 0.3 * half))) return plain;

  const withRise = (c: number): Matrix3 | null => similarityOf(pairs.map((p, i) => ({
    moving: p.moving, reference: { x: p.reference.x - c * t[i]! * t[i]! * up.x, y: p.reference.y - c * t[i]! * t[i]! * up.y },
  })));
  const error = (c: number) => {
    const m = withRise(c);
    if (!m) return Infinity;
    return pairs.reduce((sum, p, i) => {
      const q = transformPoint2(m, p.moving), d = c * t[i]! * t[i]!;
      return sum + (q.x + d * up.x - p.reference.x) ** 2 + (q.y + d * up.y - p.reference.y) ** 2;
    }, 0);
  };
  // The sum of squares is a parabola in the rise (the similarity is linear in it): three values give its foot.
  const step = 0.1 / half, e0 = error(0), e1 = error(step), e2 = error(-step), curve = e1 + e2 - 2 * e0;
  if (!(curve > 1e-12) || !Number.isFinite(curve)) return plain;
  const limit = MOST_RISE / half;
  const found = (step * (e2 - e1)) / (2 * curve);
  // The sum of squares grows from its foot as a (c - found)², a = curve / (2 step²); what is left at the
  // foot over its degrees of freedom (two coordinates a place, less four for the similarity and one for
  // the rise) is the scatter of a mark, and found √(a / scatter) the rise in its standard errors.
  const a = curve / (2 * step * step), left = Math.max(0, e0 - a * found * found);
  if (left > 0 && Math.abs(found) * Math.sqrt(a / (left / (2 * pairs.length - 5))) < LEAST_SIGNIFICANCE) return plain;
  const c = Math.max(-limit, Math.min(limit, found));
  if (Math.abs(c) * half * half < LEAST_RISE_PX) return plain;
  const matrix = withRise(c);
  return matrix ? { matrix, bend: { c, origin, across, up } } : plain;
}
