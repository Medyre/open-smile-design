/**
 * The first proposal of the lower teeth: an even row on what the photograph
 * shows of the lower arch.
 *
 * As the upper row's first proposal (`generalRow.ts`) it is a design, not a
 * tracing: the crowns stand in a lower row's proportions from one midline, and
 * only a few places are taken from the reading (`face/lowerRow.ts`), each from
 * several teeth so that no single one decides:
 *
 * - the midline is the contact read nearest to the upper row's (the two
 *   midlines of a person stand within a part of a tooth of each other), else
 *   the upper row's own, else the middle of what was read;
 * - a central's width is the middle of what the contacts of each side say
 *   (the four incisors of a lower row are alike), the two sides held near each
 *   other, and within what a lower central is beside the upper one;
 * - each neck stands on the gum read under it: the lower gum is not redrawn,
 *   so a crown ends where the person's own does;
 * - the edges are level with the centrals', at the lower teeth's own free edge
 *   where the mouth stands open over them, else a central's own length above
 *   its neck and behind the upper teeth, which cover it.
 *
 * Where nothing of the lower row was read the same row stands under the upper
 * one, and with no upper row either in the photograph's lower middle: the
 * program never answers a chosen tooth with nothing. The person moves it.
 */
import type { LowerRowReading } from "../face/lowerRow";
import type { CrownAnchors } from "./crownLandmarkFit";

/**
 * The width a lower tooth shows in a frontal photograph, as a share of the lower central's, positions 1–7. The front
 * six as read on the open set's clean rows (7 December 2026: a lateral 0.96–1.1 of a central, a canine 0.82–1.0);
 * behind the canine the arch turns from the camera as the upper one does (an estimate, not measured).
 */
export const LOWER_WIDTH_RATIO = [1, 1.03, 0.92, 0.72, 0.6, 0.55, 0.45] as const;
/** A lower central's width beside the upper central's on one photograph (read on the same rows: 0.60–0.69), and how far a reading may stand from it. */
const TO_UPPER = { share: 0.63, least: 0.48, most: 0.86 } as const;
/** A lower central's width as a share of the photograph's, when nothing was read (the upper one's, `generalRow.ts`, by `TO_UPPER`). */
const STANDARD_CENTRAL_SHARE = 0.07;
/** Width / length of a lower central incisor (5.4 x 9.5 mm, Wheeler's), and the squattest and the longest a proposal makes one. */
const CENTRAL_W_TO_H = { ideal: 0.58, most: 0.85, least: 0.42 } as const;
/** How far a closed row's lower edge stands behind the upper teeth's, in the lower central's length (an overbite of about 2 mm). */
const BEHIND_UPPER = 0.2;
/** The edges of a level lower row against the centrals', positions 1–7, in central lengths (towards the neck positive). */
const EDGE_STEP = [0, 0.01, -0.02, 0.04, 0.08, 0.12, 0.15] as const;
/** The two sides of one row differ at most by this share of their mean (as the upper row's). */
const SIDES_APART = 0.12;
/** A tooth is made longer to cover its own free edge by at most this share of the central's length. */
const COVER_MOST = 0.2;
/** A canine is made wider on its distal side, to the person's own canine's contact, by at most this share of its width. */
const CANINE_FULLER = 0.5;
/** A neck read further than this from its mesial neighbour's (central lengths) is a misreading and takes the neighbour's. */
const NECK_STEP_MOST = 0.3;

const middle = (values: readonly number[]): number | undefined => {
  const s = [...values].sort((a, b) => a - b), n = s.length;
  return n ? (n % 2 ? s[(n - 1) / 2]! : (s[n / 2 - 1]! + s[n / 2]!) / 2) : undefined;
};
const quantile = (values: readonly number[], f: number): number => {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.max(0, Math.min(s.length - 1, Math.round(f * (s.length - 1))))]!;
};
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export type LowerRowGuide = {
  /** The upper row on the same picture: its midline's column, a central's width, the level of the centrals' edge. */
  readonly upper?: { readonly x: number; readonly unit: number; readonly edgeY?: number };
  readonly photo: { readonly width: number; readonly height: number };
};

/**
 * The anchors of the lower row: [neck, edge, photo-left contact, photo-right contact] for every lower tooth 1–7 of
 * both sides, in the reading's pixels (the neck is the lower end of a lower crown).
 */
/** How far a lower crown reaches over each end of its place, as a share of a lower central's width. */
export const CONTACT_LAP = 0.03;

export function lowerRowAnchors(reading: LowerRowReading | null | undefined, guide: LowerRowGuide): Map<number, CrownAnchors> {
  const { photo, upper } = guide;
  const seams = (reading?.seams ?? []).filter((q) => q.s >= 0.2);
  const priorUnit = upper ? TO_UPPER.share * upper.unit : STANDARD_CENTRAL_SHARE * photo.width;
  const readX = reading?.margin.length ? (reading.margin[0]!.x + reading.margin[reading.margin.length - 1]!.x) / 2 : undefined;
  const priorX = upper?.x ?? readX ?? photo.width / 2;

  // A central's width by the contacts about the middle: four incisors alike, so the middle of their spacings.
  const strong = seams.filter((q) => q.s >= 0.25);
  const spacings: number[] = [];
  for (let i = 1; i < strong.length; i++) {
    const a = strong[i - 1]!.x, b = strong[i]!.x, w = b - a;
    if (Math.abs((a + b) / 2 - priorX) < 3 * priorUnit && w > 0.55 * priorUnit && w < 1.7 * priorUnit) spacings.push(w);
  }
  const limits = upper ? [TO_UPPER.least * upper.unit, TO_UPPER.most * upper.unit] as const : [0.5 * priorUnit, 2 * priorUnit] as const;
  const unit0 = clamp(spacings.length >= 2 ? middle(spacings)! : priorUnit, limits[0], limits[1]);
  // The midline: the contact read nearest to where it is expected.
  const near = strong.filter((q) => Math.abs(q.x - priorX) < 0.6 * unit0).sort((a, b) => Math.abs(a.x - priorX) - Math.abs(b.x - priorX))[0];
  const mid = near?.x ?? priorX;

  // Each side's contacts as read, outward from the midline, and the size they say.
  const cum = LOWER_WIDTH_RATIO.map((_, i) => LOWER_WIDTH_RATIO.slice(0, i + 1).reduce((s, v) => s + v, 0));
  const sideOf = (dir: -1 | 1) => {
    const said: number[] = [];
    let at = mid, canine: number | undefined;
    for (let k = 0; k < 3; k++) {
      const e = LOWER_WIDTH_RATIO[k]! * unit0;
      let best: { x: number; gain: number } | null = null;
      for (const q of seams) {
        const d = (q.x - at) * dir;
        if (d < 0.62 * e || d > 1.45 * e) continue;
        const gain = q.s - 1.2 * Math.abs(d / e - 1);
        if (!best || gain > best.gain) best = { x: q.x, gain };
      }
      if (best) { at = best.x; said.push(Math.abs(at - mid) / cum[k]!); if (k === 2) canine = Math.abs(at - mid); } else at += dir * e;
    }
    return { unit: middle(said), canine };
  };
  const right = sideOf(-1), left = sideOf(1);
  let unitR = right.unit ?? left.unit ?? unit0, unitL = left.unit ?? right.unit ?? unit0;
  const mean = clamp((unitR + unitL) / 2, limits[0], limits[1]);
  unitR = clamp(unitR, mean * (1 - SIDES_APART / 2), mean * (1 + SIDES_APART / 2));
  unitL = clamp(unitL, mean * (1 - SIDES_APART / 2), mean * (1 + SIDES_APART / 2));
  /** The contacts of a side, outward: the distal side of each tooth 1–7 (distance from the midline). */
  const reachOf = (unit: number, canine: number | undefined) => {
    const reach = cum.map((c) => c * unit);
    // The new canine covers the person's own: its distal contact out to the one read, the teeth behind moving with it.
    const out = canine !== undefined ? clamp(canine - reach[2]!, 0, CANINE_FULLER * LOWER_WIDTH_RATIO[2] * unit) : 0;
    return reach.map((r, i) => (i >= 2 ? r + out : r));
  };
  const reachR = reachOf(unitR, right.canine), reachL = reachOf(unitL, left.canine);

  // The levels. A lower row's gum is read per tooth; its edge is one level.
  const idealLength = mean / CENTRAL_W_TO_H.ideal;
  const margin = reading?.margin ?? [], edge = reading?.edge ?? [];
  const inner = (x0: number, x1: number) => { const a = Math.min(x0, x1), b = Math.max(x0, x1), pad = 0.2 * (b - a); return [a + pad, b - pad] as const; };
  /** The gum's zenith under a tooth: the lowest of its scallop, a stray column aside. */
  const zenithUnder = (x0: number, x1: number): number | undefined => {
    const [a, b] = inner(x0, x1);
    const ys = margin.filter((p) => p.x >= a && p.x <= b).map((p) => p.y);
    return ys.length >= 3 ? quantile(ys, 0.85) : undefined;
  };
  /** The tooth's own free edge: the highest of it, a stray column aside; undefined where the mouth is not open over it. */
  const freeEdgeOver = (x0: number, x1: number): number | undefined => {
    const [a, b] = inner(x0, x1);
    const cols = edge.filter((p) => p.x >= a && p.x <= b);
    const free = cols.filter((p) => p.free).map((p) => p.y);
    return cols.length >= 3 && free.length >= 0.5 * cols.length ? quantile(free, 0.15) : undefined;
  };
  /** The upper teeth's edge over a tooth (a closed mouth): the highest of it, a stray column aside. */
  const cover = reading?.cover ?? [];
  const coverOver = (x0: number, x1: number): number | undefined => {
    const [a, b] = inner(x0, x1);
    const ys = cover.filter((p) => p.x >= a && p.x <= b).map((p) => p.y);
    return ys.length >= 3 ? quantile(ys, 0.15) : undefined;
  };
  const spanOf = (side: -1 | 1, k: number) => { const reach = side < 0 ? reachR : reachL; return [mid + side * (k ? reach[k - 1]! : 0), mid + side * reach[k]!] as const; };
  const centralNecks = ([-1, 1] as const).flatMap((side) => { const z = zenithUnder(...spanOf(side, 0)); return z === undefined ? [] : [z]; });
  const centralEdges = ([-1, 1] as const).flatMap((side) => { const e = freeEdgeOver(...spanOf(side, 0)); return e === undefined ? [] : [e]; });
  // Without a gum read under the centrals the row stands where a lower row does under the upper one, else in the
  // photograph's lower middle.
  // The two centrals are a pair, on the lower of the two gums read under them (the upper centrals' rule turned
  // over): a new crown ends on the gum of the tooth it stands on, and no old neck is left under it. A recession
  // deeper than `NECK_STEP_MOST` of a crown is not followed with the pair.
  const meanNeck = centralNecks.reduce((s, v) => s + v, 0) / Math.max(1, centralNecks.length);
  let neck1 = centralNecks.length ? Math.min(Math.max(...centralNecks), meanNeck + NECK_STEP_MOST * idealLength)
    : upper?.edgeY !== undefined ? upper.edgeY + (1 - BEHIND_UPPER) * idealLength : 0.62 * photo.height + idealLength;
  let length = idealLength;
  if (centralEdges.length && centralNecks.length) {
    // The higher of the two centrals' edges: neither shows over its crown.
    const own = Math.min(...centralEdges);
    length = clamp(neck1 - own, mean / CENTRAL_W_TO_H.most, mean / CENTRAL_W_TO_H.least);
    // A tooth longer than a lower central can be (an extruded one, a deep recession): the crown ends at its edge and
    // is as long as a crown may be. An old edge standing over a new crown against the dark of the mouth is seen
    // before an old neck under it against the gum.
    if (neck1 - own > length) neck1 = own + length;
  } else if (centralNecks.length) {
    // A closed row: the edge is behind the upper teeth, `BEHIND_UPPER` of the crown above their edge (as read over
    // the centrals, else the upper centrals' own edge).
    const covers = ([-1, 1] as const).flatMap((side) => { const c = coverOver(...spanOf(side, 0)); return c === undefined ? [] : [c]; });
    const upperEdge = covers.length ? Math.min(...covers) : upper?.edgeY;
    if (upperEdge !== undefined) length = clamp(Math.max(idealLength, neck1 - upperEdge + BEHIND_UPPER * idealLength), idealLength, mean / CENTRAL_W_TO_H.least);
  }
  const edge1 = neck1 - length;

  const anchors = new Map<number, CrownAnchors>();
  for (const side of [-1, 1] as const) {
    let before = neck1;
    for (let k = 0; k < 7; k++) {
      const [x0, x1] = spanOf(side, k), x = (x0 + x1) / 2;
      const read = zenithUnder(x0, x1);
      const neck = k === 0 ? neck1 : read !== undefined && Math.abs(read - before) <= NECK_STEP_MOST * length ? read : before;
      before = neck;
      let top = edge1 + EDGE_STEP[k]! * length;
      const own = k < 3 ? freeEdgeOver(x0, x1) : undefined;
      if (own !== undefined && own < top) top = Math.max(own, top - COVER_MOST * length);
      // Under the upper teeth where they stand over it: no strip of the old tooth between the new edge and theirs.
      const over = own === undefined ? coverOver(x0, x1) : undefined;
      if (over !== undefined) top = Math.min(top, over - 0.5 * BEHIND_UPPER * length);
      // No crown shorter than half the central: a neck read high (a papilla, a tongue) does not make a chip of it.
      top = Math.min(top, neck - 0.5 * length);
      const level = (neck + top) / 2;
      // Quadrant 4 is the photograph's left.
      // Each crown a little over its place on both sides: neighbours lap as the upper row's do, so two crowns meet
      // in a contact (a row laid edge to edge left a hair of the old teeth between every two, and no contact for
      // the papilla and the embrasure between them to stand on).
      const lap = CONTACT_LAP * mean;
      anchors.set((side < 0 ? 40 : 30) + k + 1, [{ x, y: neck }, { x, y: top }, { x: Math.min(x0, x1) - lap, y: level }, { x: Math.max(x0, x1) + lap, y: level }]);
    }
  }
  return anchors;
}
