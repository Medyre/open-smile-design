/**
 * The first proposal on a retracted photograph alone: an ideal row, not a
 * tracing of the person's teeth.
 *
 * A design is what the teeth should be. A row fitted tooth by tooth to what a
 * photograph measures takes every narrow, tilted, worn or misread tooth into
 * the proposal, and the set-up comes out crooked (* make the form and set the arch in a more generalised way, not adapting much,
 * so that at least the set-up is beautiful). So the row is the one the three
 * presses lay (`placeRow.ts`): the library's crowns in the proportions of a
 * proposed row, standing on three places. Here the places come from the
 * reading, each from several teeth so that no single tooth decides:
 *
 * - the midline is the contact of the central incisors, the incisal level the
 *   lower of their two edges (the row covers the person's own teeth);
 * - the row's direction is the line the two sides agree on (canine tips,
 *   lateral edges, central edges, each pair one vote weighted by its span);
 * - the size of each side is the middle of what its seams say (the central's
 *   distal contact, the lateral's, the canine's tip, the canine's distal
 *   contact, each divided by its share of the row), the two sides held near
 *   each other: a turned head makes them differ a little, a misread seam much;
 * - the centrals' length is from their edge to the gum over them, kept within
 *   the proportions a central has;
 * - a lateral or a canine whose own edge would still show under the ideal one
 *   is made that much longer, with its twin.
 *
 * Nothing else of a single tooth is taken: not its width, its tilt or its edge.
 */
import type { Point } from "../core/view";
import type { MeasuredTooth } from "../arch/placeRow";
import type { CrownAnchors } from "./crownLandmarkFit";
import { EXPECTED_WIDTH_RATIO } from "./rowProportions";
import { LATERAL_EDGE_STEP, rowAnchorsFromPresses, type RowPresses } from "./placeRow";

const RATIO = EXPECTED_WIDTH_RATIO.upper;
/** From the midline, in central widths: the distal contact of 1, of 2, the tip of 3, the distal contact of 3. */
const REACH = { central: RATIO[0], lateral: RATIO[0] + RATIO[1], tip: RATIO[0] + RATIO[1] + RATIO[2] / 2, canine: RATIO[0] + RATIO[1] + RATIO[2] } as const;
/**
 * Width / length of a central incisor: the ideal, and the most an unworn one has (Sterrett JD et al.,
 * J Clin Periodontol 1999;26:153–157: 0.76–0.86 by sex). A squatter central is a worn one, and the
 * proposal gives a part of its length back at the edge (`restore`: at most this share of what is left).
 */
const CENTRAL_W_TO_H = { ideal: 0.8, most: 0.86, least: 0.6, restore: 0.13, squarest: 1 } as const;
/** The two sides of one row differ at most by this share of their mean. */
const SIDES_APART = 0.12;
/** A canine's tip against the centrals' edge, in central lengths: from this far above it to this far below. */
const TIP_LEVEL = { above: 0.45, below: 0.03, unread: 0.01 } as const;
/** Two canine tips read within this share of a central's length of each other are both taken (their mean). */
const TIP_AGREE = 0.12;
/** The incisal rises of a person's level row from the centrals' edge, positions 1–7, in central lengths: what a reading is taken by (a designed lateral stands higher, `LATERAL_EDGE_STEP`). */
const INCISAL_RISE = [0, 0.045, 0.01, 0.11, 0.16, 0.19, 0.22] as const;
/** A level row's canine neck against the centrals' (as `placeRow.ts`), and how far a read one may stand from it, in central lengths. */
const NECK_LEVEL = { canine: -0.01, above: 0.5, below: 0.3 } as const;
/** A tooth is made longer to cover its own edge by at most this share of the central's length. */
const COVER_MOST = 0.2;
/**
 * A canine is made wider on its distal side, to the person's own canine's distal contact, by at most this
 * share of its width: the design covers what it replaces with its own crown,
 * and the premolar beyond that contact is the person's own and is not drawn over.
 */
const CANINE_FULLER = 1.0;
/** Whether the canine is widened to the person's own canine's contact (`CANINE_FULLER`): off, see `generalRowAnchors`. */
const CANINE_TO_OWN_CONTACT = true as boolean;
/** How far beyond the person's canine's distal contact the new one reaches, in its width (only where that contact is out). */
const CANINE_BEYOND = 0.1;
/** A canine is made longer to cover its own cusp by at most this share of the central's length. */
const CANINE_COVER_MOST = 0.3;
/**
 * The least length of a canine, zenith to cusp, in the centrals' length: a canine's crown is about as long as a
 * central's (10.0 against 10.5 mm), and a frontal photograph shows its cusp a little above the centrals' edge.
 */
const CANINE_LEAST_LENGTH = 0.88;
/** A side is made wider to reach the person's own canine by at most this factor. */
const COVER_WIDER = 1.1;

export type RowReading = {
  /** The upper teeth as the photograph measured them (contacts; neck and edge or cusp where read), the row's own pixels. */
  readonly teeth: ReadonlyMap<number, MeasuredTooth>;
  /** The contact of the central incisors, when it was read on its own. */
  readonly seam?: Point;
  /** The gum's zenith level between two columns (the same pixels), null where the gum was not read. */
  readonly gumZenith?: (x0: number, x1: number) => number | null;
  /** The level of the upper edges where no tooth of the row was read but its edges were seen (the row cut by the
   *  frame above them, `enamelAbove`), and the column it was read at. */
  readonly edgeLevel?: Point;
};

const middle = (values: readonly number[]): number | undefined => {
  const s = [...values].sort((a, b) => a - b), n = s.length;
  return n ? (n % 2 ? s[(n - 1) / 2]! : (s[n / 2 - 1]! + s[n / 2]!) / 2) : undefined;
};
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** The three places an ideal row stands on, and the centrals' length, from what was read. Null when the reading does not give them. */
export function rowPlacesFromReading(reading: RowReading): { presses: RowPresses; height: number; across: Point; canineNeck?: number } | null {
  const { teeth } = reading;
  const c11 = teeth.get(11), c21 = teeth.get(21);
  // The midline: the seam read on its own, else where the two centrals meet.
  const meet = c11 && c21 ? (c11.r.x + c21.l.x) / 2 : c11 ? c11.r.x : c21 ? c21.l.x : undefined;
  const seamX = reading.seam?.x ?? meet;
  let edges = [c11?.edge, c21?.edge].filter((p): p is Point => !!p);
  // Centrals whose edge was not read (hidden behind the lower teeth) take the level the laterals' edges give.
  const fromLaterals = !edges.length;
  if (fromLaterals) edges = [teeth.get(12)?.edge, teeth.get(22)?.edge].filter((p): p is Point => !!p);
  if (seamX === undefined || !edges.length) return null;

  // The row's direction: what the pairs agree on.
  let ax = 0, ay = 0;
  for (let pos = 1; pos <= 3; pos++) {
    const a = teeth.get(10 + pos)?.edge, b = teeth.get(20 + pos)?.edge;
    if (!a || !b || !(b.x - a.x > 4)) continue;
    // One vote per pair, longer chords counting more: their direction is the surer.
    ax += b.x - a.x; ay += b.y - a.y;
  }
  const al = Math.hypot(ax, ay);
  // A photograph is taken level within a few degrees; a steeper line is a misread edge.
  const tilt = al > 1e-6 ? clamp(Math.atan2(ay, ax), -0.21, 0.21) : 0;
  const across = { x: Math.cos(tilt), y: Math.sin(tilt) }, down = { x: -across.y, y: across.x };
  const origin = { x: seamX, y: edges.reduce((s, p) => s + p.y, 0) / edges.length };
  const local = (p: Point) => ({ x: (p.x - origin.x) * across.x + (p.y - origin.y) * across.y, y: (p.x - origin.x) * down.x + (p.y - origin.y) * down.y });
  const fromLocal = (x: number, y: number): Point => ({ x: origin.x + across.x * x + down.x * y, y: origin.y + across.y * x + down.y * y });

  // Each side's size: the middle of what its seams say.
  const unitOf = (q: 1 | 2): number | undefined => {
    const sign = q === 1 ? -1 : 1;
    const distal = (t: MeasuredTooth | undefined) => (t ? sign * local(q === 1 ? t.l : t.r).x : undefined);
    const tip = teeth.get(q * 10 + 3)?.edge;
    const said = [
      [distal(teeth.get(q * 10 + 1)), REACH.central], [distal(teeth.get(q * 10 + 2)), REACH.lateral],
      [tip ? sign * local(tip).x : undefined, REACH.tip], [distal(teeth.get(q * 10 + 3)), REACH.canine],
    ].flatMap(([d, share]) => (d !== undefined && d > 2 ? [d / share!] : []));
    return middle(said);
  };
  let right = unitOf(1), left = unitOf(2);
  if (right === undefined && left === undefined) return null;
  right ??= left!; left ??= right;
  // The row covers what it replaces: each side reaches at least as far as the person's own canine does
  // (a tenth more than its seams asked for at most: beyond that the canine was read wrong).
  const reachOf = (q: 1 | 2, unit: number): number => {
    const canine = teeth.get(q * 10 + 3);
    if (!canine) return unit;
    const far = (q === 1 ? -1 : 1) * local(q === 1 ? canine.l : canine.r).x;
    return Math.max(unit, Math.min(far / REACH.canine, unit * COVER_WIDER));
  };
  right = reachOf(1, right); left = reachOf(2, left);
  const mean = (right + left) / 2;
  right = clamp(right, mean * (1 - SIDES_APART / 2), mean * (1 + SIDES_APART / 2));
  left = clamp(left, mean * (1 - SIDES_APART / 2), mean * (1 + SIDES_APART / 2));
  if (!(mean > 4)) return null;

  // The incisal level at the midline: the lower of the two centrals' edges, so neither shows under its crown.
  const edgeY = Math.max(...edges.map((p) => local(p).y)) + (fromLaterals ? (INCISAL_RISE[1] * mean) / CENTRAL_W_TO_H.ideal : 0);
  // The centrals' length: from that edge to the gum over them (else to their measured necks), in a central's proportions.
  const necks: number[] = [];
  for (const [q, unit] of [[1, right], [2, left]] as const) {
    const sign = q === 1 ? -1 : 1;
    const a = fromLocal(sign * 0.12 * unit, 0), b = fromLocal(sign * 0.88 * unit, 0);
    const gum = reading.gumZenith?.(Math.min(a.x, b.x), Math.max(a.x, b.x));
    const neck = gum !== null && gum !== undefined ? local({ x: (a.x + b.x) / 2, y: gum }).y : (() => { const n = teeth.get(q * 10 + 1)?.neck; return n ? local(n).y : undefined; })();
    if (neck !== undefined) necks.push(neck);
  }
  // The neck is the gum's: a design follows the gum it finds. A central worn squat gets a part of its length
  // back at the edge; one that is long (a receded gum) stays as long as it is.
  const measured = necks.length ? edgeY - necks.reduce((s, v) => s + v, 0) / necks.length : undefined;
  let height = mean / CENTRAL_W_TO_H.ideal, longer = 0;
  if (measured !== undefined && measured > 0.3 * mean) {
    height = Math.min(measured, mean / CENTRAL_W_TO_H.least);
    if (mean / measured > CENTRAL_W_TO_H.most) {
      // No proposal is squatter than a square: worn that far, or a gum read inside the crown.
      height = Math.min(Math.max(measured * (1 + CENTRAL_W_TO_H.restore), mean / CENTRAL_W_TO_H.squarest), mean / CENTRAL_W_TO_H.most);
      longer = height - measured;
    }
  }

  // The canines' tips: at the level the two read agree on, within what a smile's arc allows. Two that differ
  // by more than `TIP_AGREE` were not both read right: a tip read low has mostly run into the lower teeth
  // (on the open set the reader's canine tip stands within a seventh of a canine's width of the eye's on
  // nine sides of ten, and the misses are low), so the higher one is taken. Taking the lower of the two
  // drew canines a quarter of a canine's width below the person's own on average.
  const tips = [teeth.get(13)?.edge, teeth.get(23)?.edge].flatMap((p) => (p ? [local(p).y] : []));
  const read = tips.length === 2 ? (Math.abs(tips[0]! - tips[1]!) <= TIP_AGREE * height ? (tips[0]! + tips[1]!) / 2 : Math.min(...tips)) : tips[0];
  // A tip read stays where it was read: the centrals given back the length they had worn (`longer`) do not take
  // the canines down with them (on the open set that drew canines 0.07 of a canine's width below the reading
  // on average, and up to a quarter on worn rows). Only the band a tip may stand in moves with the centrals' edge.
  const level = edgeY + longer;
  const tipY = read !== undefined ? clamp(read, level - TIP_LEVEL.above * height, level + TIP_LEVEL.below * height) : level - TIP_LEVEL.unread * height;
  // `rowAnchorsFromPresses` puts the centrals' edge on the arc through the contact and the tips, a hair above
  // the contact when the tips stand above it: the contact is put that hair lower, and the edge stands on the level read.
  const sag = Math.min(0, (tipY - level)) * (0.5 / REACH.tip) ** 2;
  const contact = fromLocal(0, edgeY - sag + longer);
  // The canines' necks against the centrals': the gum over each canine as it was read (else its measured neck).
  // A row seen from below, or one whose canines stand high, rises towards its ends at the necks as at the edges.
  const centralNeck = edgeY + longer - height;
  const rises: number[] = [];
  for (const q of [1, 2]) {
    const canine = teeth.get(q * 10 + 3);
    if (!canine) continue;
    const gum = reading.gumZenith?.(Math.min(canine.l.x, canine.r.x), Math.max(canine.l.x, canine.r.x));
    const neck = gum !== null && gum !== undefined ? local({ x: (canine.l.x + canine.r.x) / 2, y: gum }).y : canine.neck ? local(canine.neck).y : undefined;
    if (neck !== undefined) rises.push(neck - centralNeck);
  }
  const canineNeck = rises.length ? clamp(rises.reduce((s, v) => s + v, 0) / rises.length, -NECK_LEVEL.above * height, NECK_LEVEL.below * height) : undefined;
  return {
    presses: { midline: contact, right: fromLocal(-right * REACH.tip, tipY), left: fromLocal(left * REACH.tip, tipY) },
    height, across, ...(canineNeck !== undefined ? { canineNeck } : {}),
  };
}

/**
 * A central incisor's width as a share of a retracted frontal photograph's width, when nothing on it was
 * measured: such a photograph frames the teeth, canine tip to canine tip about half of it.
 */
const STANDARD_CENTRAL_SHARE = 0.11;
/** The centrals' edge, as a share of the photograph's height from its top, when nothing on it says where. */
const STANDARD_EDGE_LEVEL = 0.56;
/** A central's width from what was read stays within these shares of the photograph's width. */
const STANDARD_CENTRAL_RANGE = [0.05, 0.18] as const;
/** From the midline to the middle of each tooth 1–3, in central widths. */
const MIDDLE_OF = [RATIO[0] / 2, RATIO[0] + RATIO[1] / 2, RATIO[0] + RATIO[1] + RATIO[2] / 2] as const;

/**
 * The places of a standard row where the reading did not give the row's own (`rowPlacesFromReading` null:
 * no central's or lateral's edge, no seam): the program never answers a photograph with nothing. Each place
 * from what there is, else from how a retracted frontal photograph is framed — the size from the widths of
 * whatever front teeth were read, else a share of the photograph; the midline from the seam, else from where
 * the read teeth stand in a row of that size, else the photograph's middle; the edge from the read edges, else
 * a central's length under the gum over the middle, else a little below the photograph's middle. The person
 * moves it (Teeth › Arrange, Place the row).
 */
export function standardRowPlaces(reading: RowReading, photo: { readonly width: number; readonly height: number }): { presses: RowPresses; height: number; across: Point; canineNeck?: number } {
  const front = [...reading.teeth].filter(([fdi]) => fdi > 10 && fdi < 30 && fdi % 10 <= 3);
  const unitRead = middle(front.flatMap(([fdi, t]) => {
    const w = Math.abs(t.r.x - t.l.x);
    return w > 2 ? [w / RATIO[(fdi % 10) - 1]!] : [];
  }));
  const unit = clamp(unitRead ?? STANDARD_CENTRAL_SHARE * photo.width, STANDARD_CENTRAL_RANGE[0] * photo.width, STANDARD_CENTRAL_RANGE[1] * photo.width);
  const height = unit / CENTRAL_W_TO_H.ideal;
  const x = reading.seam?.x ?? middle(front.map(([fdi, t]) => (t.l.x + t.r.x) / 2 - (fdi < 20 ? -1 : 1) * MIDDLE_OF[(fdi % 10) - 1]! * unit)) ?? reading.edgeLevel?.x ?? photo.width / 2;
  const edges = front.flatMap(([fdi, t]) => (t.edge ? [t.edge.y + INCISAL_RISE[(fdi % 10) - 1]! * height] : []));
  const gum = reading.gumZenith?.(x - 0.9 * unit, x + 0.9 * unit);
  const y = middle(edges) ?? reading.edgeLevel?.y ?? (gum !== null && gum !== undefined ? gum + height : STANDARD_EDGE_LEVEL * photo.height);
  const tipY = y - TIP_LEVEL.unread * height;
  return {
    presses: { midline: { x, y }, right: { x: x - unit * REACH.tip, y: tipY }, left: { x: x + unit * REACH.tip, y: tipY } },
    height, across: { x: 1, y: 0 },
  };
}

/**
 * The anchors of the ideal row on what was read: [neck, edge, photo-left
 * contact, photo-right contact] per upper tooth 1–7 of both sides. Where the
 * reading does not carry a row (no central edge, no seam, no size) and the
 * photograph's size is given, a standard row at the best estimate
 * (`standardRowPlaces`); null only without it.
 */
export function generalRowAnchors(reading: RowReading, photo?: { readonly width: number; readonly height: number }): Map<number, CrownAnchors> | null {
  const places = rowPlacesFromReading(reading) ?? (photo && photo.width > 0 && photo.height > 0 ? standardRowPlaces(reading, photo) : null);
  if (!places) return null;
  const anchors = rowAnchorsFromPresses(places.presses, { height: places.height });
  if (!anchors) return null;
  const { across } = places, down = { x: -across.y, y: across.x };
  const level = (p: Point) => p.x * down.x + p.y * down.y;
  // The gingival line of the row is an arc as its incisal line is: through the centrals' necks and the
  // canines' as they were read. Each tooth's neck moves by its place on that arc; the teeth behind the
  // canines move with them.
  if (places.canineNeck !== undefined) {
    const more = places.canineNeck - NECK_LEVEL.canine * places.height;
    const mid = places.presses.midline, along = (p: Point) => (p.x - mid.x) * across.x + (p.y - mid.y) * across.y;
    for (const [fdi, a] of anchors) {
      const tip = fdi < 20 ? places.presses.right : places.presses.left;
      const share = Math.min(1, Math.abs(along(a[1]) / along(tip))) ** 2;
      const lift = more * share;
      if (fdi % 10 < 2 || Math.abs(lift) < 1e-6) continue;
      anchors.set(fdi, [{ x: a[0].x + down.x * lift, y: a[0].y + down.y * lift }, a[1], { x: a[2].x + down.x * lift / 2, y: a[2].y + down.y * lift / 2 }, { x: a[3].x + down.x * lift / 2, y: a[3].y + down.y * lift / 2 }]);
    }
  }
  // A lateral or a canine whose own edge would show under its crown: the pair is made longer by what shows (the
  // new canine covers the person's own, its tip no higher than the old tip). A lateral only so far that its edge
  // stays `LATERAL_EDGE_STEP` above the centrals': a person's long lateral taken down to the centrals' edge made a
  // row of four centrals, and the old edge showing under a shorter lateral is the person's own tooth, not a flaw.
  const centralEdge = anchors.get(11) ?? anchors.get(21);
  for (const pos of [2, 3]) {
    let shows = 0;
    const both = [1, 2].map((q) => reading.teeth.get(q * 10 + pos)?.edge);
    // Two canine tips read far apart: the lower one ran into the lower teeth (`rowPlacesFromReading`), it is not covered.
    const apart = pos === 3 && both[0] && both[1] && Math.abs(level(both[0]) - level(both[1])) > TIP_AGREE * places.height;
    for (const q of [1, 2]) {
      const own = both[q - 1], ideal = anchors.get(q * 10 + pos);
      if (apart && own && level(own) > Math.min(level(both[0]!), level(both[1]!))) continue;
      if (own && ideal) shows = Math.max(shows, level(own) - level(ideal[1]));
    }
    let more = Math.min(shows, (pos === 3 ? CANINE_COVER_MOST : COVER_MOST) * places.height);
    if (pos === 2 && centralEdge) {
      const room = Math.min(...[1, 2].flatMap((q) => { const a = anchors.get(q * 10 + 2); return a ? [level(centralEdge[1]) - LATERAL_EDGE_STEP * places.height - level(a[1])] : []; }));
      more = Math.min(more, room);
    }
    if (!(more > 0.01 * places.height)) continue;
    for (const q of [1, 2]) {
      const a = anchors.get(q * 10 + pos);
      if (!a) continue;
      const lower = (p: Point, share: number): Point => ({ x: p.x + down.x * more * share, y: p.y + down.y * more * share });
      anchors.set(q * 10 + pos, [a[0], lower(a[1], 1), lower(a[2], 0.5), lower(a[3], 0.5)]);
    }
  }
  // A canine narrower than the person's own one left its distal part showing beside the new crown, a second
  // canine behind the first. Its distal contact goes out to the one read (`CANINE_FULLER` of its width at most: a
  // contact read further is a misreading); the teeth behind it move out with it. The row's proportion is the aim
  // where the own tooth is smaller; where they disagree the old tooth is covered first.
  const along = (p: Point) => p.x * across.x + p.y * across.y;
  for (const q of (CANINE_TO_OWN_CONTACT ? [1, 2] as const : [])) {
    const own = reading.teeth.get(q * 10 + 3), a = anchors.get(q * 10 + 3);
    if (!own || !a) continue;
    const sign = q === 1 ? -1 : 1, at = q === 1 ? 2 : 3;
    const width = Math.abs(along(a[2]) - along(a[3]));
    // A little beyond the contact read: the old canine's distal shoulder stands above its contact and showed as a
    // strip beside the new one's rounded shoulder.
    const reach = sign * (along(q === 1 ? own.l : own.r) - along(a[at]));
    const out = reach > 0 ? Math.min(reach + CANINE_BEYOND * width, CANINE_FULLER * width) : 0;
    if (!(out > 0.01 * width)) continue;
    const move = (p: Point, share = 1): Point => ({ x: p.x + across.x * sign * out * share, y: p.y + across.y * sign * out * share });
    anchors.set(q * 10 + 3, at === 2 ? [move(a[0], 0.5), move(a[1], 0.5), move(a[2]), a[3]] : [move(a[0], 0.5), move(a[1], 0.5), a[2], move(a[3])]);
    for (let pos = 4; pos <= 7; pos++) {
      const b = anchors.get(q * 10 + pos);
      if (b) anchors.set(q * 10 + pos, [move(b[0]), move(b[1]), move(b[2]), move(b[3])]);
    }
  }
  // A canine's neck at the person's own gum over the canine where that was read (higher than the row's arc gives):
  // below it the old canine's neck showed as a second line over the new one.
  for (const q of [1, 2] as const) {
    const own = reading.teeth.get(q * 10 + 3), a = anchors.get(q * 10 + 3);
    if (!own || !a || !reading.gumZenith) continue;
    const gum = reading.gumZenith(Math.min(own.l.x, own.r.x), Math.max(own.l.x, own.r.x));
    if (gum === null) continue;
    const up = level(a[0]) - level({ x: a[0].x, y: gum });
    if (!(up > 0.01 * places.height) || up > 0.35 * places.height) continue;
    anchors.set(q * 10 + 3, [{ x: a[0].x - down.x * up, y: a[0].y - down.y * up }, a[1], { x: a[2].x - down.x * up / 2, y: a[2].y - down.y * up / 2 }, { x: a[3].x - down.x * up / 2, y: a[3].y - down.y * up / 2 }]);
  }
  // A canine as long as a canine is: a tip read high (or a gum read low over it) left squat canines shorter than
  // their laterals, which read as blocks. Its cusp goes down to `CANINE_LEAST_LENGTH` of the centrals' length; its
  // neck, its contacts' level and the teeth beside it stay.
  const central = anchors.get(11) ?? anchors.get(21);
  if (central) {
    // A central's ideal length by its width: a worn central given back its length does not take the canines down.
    const centralLength = Math.abs(along(central[3]) - along(central[2])) / CENTRAL_W_TO_H.ideal;
    for (const q of [1, 2]) {
      const a = anchors.get(q * 10 + 3);
      if (!a || !(centralLength > 0)) continue;
      // No lower than the centrals' edge: a canine hanging below the row is a long point, not a canine.
      const more = Math.min(CANINE_LEAST_LENGTH * centralLength - (level(a[1]) - level(a[0])), level(central[1]) - level(a[1]));
      if (!(more > 0.01 * centralLength)) continue;
      anchors.set(q * 10 + 3, [a[0], { x: a[1].x + down.x * more, y: a[1].y + down.y * more }, a[2], a[3]]);
    }
  }
  return anchors;
}
