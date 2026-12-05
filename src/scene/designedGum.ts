/**
 * The shape of the designed gum on a photograph: where the design's own gum must stand so that none of the
 * person's old teeth shows between the new crowns and the gum the photograph has.
 *
 * What of the old teeth would show round the new crowns is covered by the design itself — the crowns over the old teeth, the designed gum over what a gum covers — never by pixels taken
 * from the mouth's background. This module gives the gum's shape; the `colour` session paints it.
 *
 * Pure: outlines and the gum line in photo pixels in, closed polygons in the same pixels out. Two kinds:
 *
 * - `margin`: over a crown whose neck stands lower than the gum the photograph has (a gingival correction
 *   by the design, or a crown moved down by hand), the band between the photograph's gum line and the crown's
 *   top, across the columns where the crown's top is below it; none deeper than `MOST_BAND`;
 * - `papilla`: between two neighbours that touch (`toothJoints`), the gingival embrasure above their contact
 *   up to the photograph's gum line: the space between the two crowns' facing sides, which the papilla of
 *   the design fills (no dark triangle and no old enamel between the new necks).
 *
 * - `embrasure`: no gum but the design's all the same: below the contact of two neighbours (the incisal
 *   embrasure's mouth), or the whole space between two that a hand moved a little apart, under their papilla;
 *   what of the old teeth shows there is turned to the mouth's dark (`shadeEmbrasures`).
 *
 * Nothing above the photograph's gum line belongs to it but the top of a deep margin, laid a little over the
 * photograph's wet margin (`MARGIN_LIFT`): the gum there is the person's own. Without a gum
 * line read on the photograph there is no shape (an empty list): nothing is covered.
 */
import type { Point, ToothDesign } from "../core/view";
import { toothJoints } from "./joints";

export type GumRegion = {
  /** `embrasure`: no gum, the dark between two crowns below their contact (`shadeEmbrasures`). */
  readonly kind: "margin" | "papilla" | "shoulder" | "embrasure";
  /** The crown under a margin; the two neighbours, mesial first, beside a papilla. */
  readonly fdis: readonly number[];
  /** Closed polygon, photo pixels. */
  readonly outline: readonly Point[];
};

/** Over a band deeper than `from` crown lengths its top rises above the gum line by half the excess, `most` at most. */
const MARGIN_LIFT = { from: 0.08, most: 0.06 } as const;
/** A margin band thinner than this share of the crown's length is the outline's own jitter, not a correction. */
const LEAST_BAND = 0.02;
/**
 * Every margin and papilla reaches this share of the crown's length (about a millimetre) above the gum line read: a
 * line read a little low left the old tooth's neck standing over the new crown's shoulder as a pale or orange arc or
 * tab, the old gum line drawn again. Over the line only what is plainly no gum is covered, the old enamel and the
 * dark between two old teeth (`carryGumDown`), so a collar as high lies over a neck that stands on the gum too.
 */
export const OVER_LINE = 0.12;
/**
 * Two neighbours that do not touch but stand nearer than this share of the narrower one's width (a hand narrowed one,
 * or moved it) still have a papilla between them, down to where they stand nearest or a share `GAP_TIP` of their
 * length below the gum, whichever is higher.
 */
const GAP_PAPILLA = 0.3;
/** How far each side of the embrasure (a share of the narrower crown's width) the gum line is read for a papilla's top. */
const PAPILLA_REACH = 0.25;
const GAP_TIP = 0.4;
/**
 * The incisal embrasure below a contact reaches this share of the shorter crown's length down (about a millimetre):
 * further down, under the rounded corners, the lower teeth stand behind the new crowns as often as the old ones.
 * Between two crowns that do not touch, no further apart than `EMBRASURE_GAP` of the narrower one's width (about two
 * millimetres), the embrasure is the whole space between them under the papilla, down to the shorter one's end.
 */
const EMBRASURE_MOUTH = 0.12;
const EMBRASURE_GAP = 0.25;
/**
 * A crown whose top stands lower than the photograph's gum by more than this share of its length (about 3.5 mm on a
 * central) gets no designed gum over it: a band that deep can only be the photograph's gum stretched down, and read
 * as streaked, not as gum. The photograph shows there as it is. As deep as a proposal takes a neck down to the row's
 * line of zeniths (`holdZenithLine`, a third of a crown's length at most): at 0.2 a canine held on the centrals' line
 * over a receded gum had none, and its old crown stood over it, cut into pieces by the papillae beside it.
 */
const MOST_BAND = 0.36;
/**
 * The gum beside a canine's or side tooth's distal shoulder, in the crown's width and length: from this far inside its
 * distal side, out this far beyond it, down this far below its top there.
 */
const SHOULDER = { inside: 0.25, reach: 0.18, below: 0.12 } as const;
/** Columns sampled across a crown, and rows up a gingival embrasure. */
const COLUMNS = 32;
const ROWS = 48;

/** The gum line's level at x (linear between its points, held flat beyond its ends); null without a line. */
export function gumLevelAt(line: readonly Point[] | undefined, x: number): number | null {
  if (!line || line.length === 0) return null;
  const pts = [...line].sort((a, b) => a.x - b.x);
  if (x <= pts[0]!.x) return pts[0]!.y;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!, b = pts[i]!;
    if (x <= b.x) return b.x === a.x ? Math.min(a.y, b.y) : a.y + ((x - a.x) / (b.x - a.x)) * (b.y - a.y);
  }
  return pts[pts.length - 1]!.y;
}

/** Where a vertical line at x crosses an outline: [top, bottom], or null. */
function columnAt(outline: readonly Point[], x: number): [number, number] | null {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < outline.length; i++) {
    const p = outline[i]!, q = outline[(i + 1) % outline.length]!;
    if ((p.x - x) * (q.x - x) > 0 || p.x === q.x) continue;
    const y = p.y + ((x - p.x) / (q.x - p.x)) * (q.y - p.y);
    lo = Math.min(lo, y); hi = Math.max(hi, y);
  }
  return hi >= lo ? [lo, hi] : null;
}

/** Where a horizontal line at y crosses an outline: [left, right], or null. */
function rowAt(outline: readonly Point[], y: number): [number, number] | null {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < outline.length; i++) {
    const p = outline[i]!, q = outline[(i + 1) % outline.length]!;
    if ((p.y - y) * (q.y - y) > 0 || p.y === q.y) continue;
    const x = p.x + ((y - p.y) / (q.y - p.y)) * (q.x - p.x);
    lo = Math.min(lo, x); hi = Math.max(hi, x);
  }
  return hi >= lo ? [lo, hi] : null;
}

/**
 * The designed gum over the designed crowns of the upper row (`teeth`: those drawn, in photo pixels), against
 * the gum line read on the photograph (`gumLine`, `ViewPlan.gumLine`).
 */
export function designedGum(teeth: readonly ToothDesign[], gumLine: readonly Point[] | undefined): GumRegion[] {
  if (!gumLine || gumLine.length < 2) return [];
  // Asked again every frame of a drag for the same crowns but the dragged ones: those answers are kept.
  const kept = SHAPED.find((c) => c.gumLine === gumLine && c.teeth.length === teeth.length && c.teeth.every((t, i) => t === teeth[i]));
  if (kept) return kept.regions;
  const regions = designedGumAnew(teeth, gumLine);
  SHAPED.unshift({ teeth: [...teeth], gumLine, regions });
  if (SHAPED.length > 4) SHAPED.pop();
  return regions;
}
const SHAPED: { teeth: readonly ToothDesign[]; gumLine: readonly Point[]; regions: GumRegion[] }[] = [];

function designedGumAnew(teeth: readonly ToothDesign[], gumLine: readonly Point[]): GumRegion[] {
  const upper = teeth.filter((t) => t.fdi > 10 && t.fdi < 30 && t.outline.length >= 3);
  const out: GumRegion[] = [];

  // Margins: per crown, the runs of columns where its top stands below the gum. A crown moved down from the gum keeps
  // its neck (`seatNecks`), and the gum comes down to it here; one planned in the Gingiva stage likewise.
  for (const tooth of upper) {
    const xs = tooth.outline.map((p) => p.x), ys = tooth.outline.map((p) => p.y);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), length = Math.max(...ys) - Math.min(...ys);
    const least = LEAST_BAND * length;
    // How far the neck stands below the gum: the least over the crown's middle half (its rounded shoulders go lower).
    const neck = Math.min(...Array.from({ length: 9 }, (_, k) => {
      const x = x0 + (x1 - x0) * (0.25 + k / 16);
      const col = columnAt(tooth.outline, x), gum = gumLevelAt(gumLine, x);
      return col && gum !== null ? col[0] - gum : Infinity;
    }));
    if (Number.isFinite(neck) && neck > MOST_BAND * length) continue;
    let run: { x: number; gum: number; top: number }[] = [];
    const flush = () => {
      if (run.length >= 2) {
        out.push({ kind: "margin", fdis: [tooth.fdi], outline: [
          ...run.map((c) => ({ x: c.x, y: c.gum })),
          ...[...run].reverse().map((c) => ({ x: c.x, y: c.top })),
        ] });
      }
      run = [];
    };
    for (let k = 0; k <= COLUMNS; k++) {
      // Not quite to the ends: a column through the crown's outermost point crosses it once.
      const x = x0 + (x1 - x0) * (0.005 + (0.99 * k) / COLUMNS);
      const col = columnAt(tooth.outline, x), gum = gumLevelAt(gumLine, x);
      // Over a deep band the photograph's own wet margin, left at the band's top, read as the old gum line standing in
      // the new gum: the band reaches a little above it, more as it deepens.
      const lift = col && gum !== null ? Math.max(OVER_LINE * length, Math.min(MARGIN_LIFT.most * length, Math.max(0, col[0] - gum - MARGIN_LIFT.from * length) * 0.5)) : 0;
      // Over a neck that stands on the gum (or a little under it), a collar over the line all the same: the old neck,
      // narrower or higher than the new one, stood over it as a pale tab. Over the line only old enamel is covered.
      if (col && gum !== null && col[0] - gum > -lift) run.push({ x, gum: Math.min(gum, col[0]) - lift, top: Math.max(col[0], Math.min(gum, col[0]) - lift + least) });
      else flush();
    }
    flush();
  }

  // Shoulders: beside a canine's or a side tooth's distal top corner standing below the gum, the old tooth's wider neck
  // showed as a pale tab between the new crown's rounded shoulder and the gum.
  // The gum comes down there as a small triangle from the gum line to the crown's side; the crown, drawn over it, keeps
  // its own edge (the painting masks the crowns out of every gum region).
  for (const tooth of upper) {
    if (tooth.fdi % 10 < 3) continue;
    const xs = tooth.outline.map((p) => p.x), ys = tooth.outline.map((p) => p.y);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), width = x1 - x0, length = Math.max(...ys) - Math.min(...ys);
    const side = tooth.fdi < 20 ? -1 : 1, xe = side < 0 ? x0 : x1;
    // The gum over the shoulder is held at its level over the crown's distal quarter: at the side itself the line read
    // runs down into the old embrasure, and the old neck's corner stands between it and the new shoulder.
    const inner = xe - side * SHOULDER.inside * width, near = xe - side * 0.06 * width;
    const col = columnAt(tooth.outline, inner), nearCol = columnAt(tooth.outline, near), gumAt = gumLevelAt(gumLine, inner);
    if (!col || !nearCol || gumAt === null) continue;
    // Over the line read by as much as a margin (`OVER_LINE`): the old side tooth's neck stood over the region as a
    // pale arc with a straight edge under it.
    const gumIn = gumAt - OVER_LINE * length, gumEdge = gumIn, gumFar = gumAt;
    if (!(nearCol[0] - gumIn > LEAST_BAND * length)) continue;
    const far = xe + side * SHOULDER.reach * width;
    // From the gum line down past the crown's top there, to a point on its side; the far corner on the gum line.
    const low = Math.max(col[0], nearCol[0]) + SHOULDER.below * length;
    out.push({ kind: "shoulder", fdis: [tooth.fdi], outline: [
      { x: inner, y: gumIn }, { x: xe, y: Math.min(gumEdge, gumIn) }, { x: far, y: Math.min(gumFar, gumEdge + SHOULDER.below * length) },
      { x: xe, y: low }, { x: inner, y: low },
    ] });
  }

  // Papillae: between two neighbours that touch, from their contact up to the gum.
  const by = new Map(upper.map((t) => [t.fdi, t]));
  for (const joint of toothJoints(upper)) {
    const a = by.get(joint.mesial)!, b = by.get(joint.distal)!;
    const lengthOf = (t: ToothDesign) => Math.max(...t.outline.map((p) => p.y)) - Math.min(...t.outline.map((p) => p.y));
    const widthOf = (t: ToothDesign) => Math.max(...t.outline.map((p) => p.x)) - Math.min(...t.outline.map((p) => p.x));
    const meanLength = (lengthOf(a) + lengthOf(b)) / 2, narrow = Math.min(widthOf(a), widthOf(b));
    const aLeftOf = Math.min(...a.outline.map((p) => p.x)) + Math.max(...a.outline.map((p) => p.x))
      < Math.min(...b.outline.map((p) => p.x)) + Math.max(...b.outline.map((p) => p.x));
    let tip = joint.contact;
    if (!tip) {
      if (!joint.nearest || joint.gap > Math.max(GAP_PAPILLA, EMBRASURE_GAP) * narrow) continue;
      const gumThere = gumLevelAt(gumLine, joint.nearest.x)!;
      tip = { x: joint.nearest.x, y: Math.min(joint.nearest.y, gumThere + GAP_TIP * meanLength) };
    }
    // The incisal embrasure: between the two crowns' facing sides from the contact (or the papilla's tip) down.
    const shorterEnd = Math.min(Math.max(...a.outline.map((p) => p.y)), Math.max(...b.outline.map((p) => p.y)));
    const bottom = joint.contact ? Math.min(shorterEnd, tip.y + EMBRASURE_MOUTH * Math.min(lengthOf(a), lengthOf(b))) : shorterEnd;
    if ((joint.contact || joint.gap <= EMBRASURE_GAP * narrow) && bottom > tip.y + 1) {
      const left = aLeftOf ? a : b, right = aLeftOf ? b : a;
      const ls: Point[] = [], rs: Point[] = [];
      let lastL = tip.x, lastR = tip.x;
      const n = Math.min(400, Math.max(16, Math.ceil((bottom - tip.y) / 2)));
      for (let k = 0; k <= n; k++) {
        const y = tip.y + ((bottom - tip.y) * k) / n;
        const sl = rowAt(left.outline, y), sr = rowAt(right.outline, y);
        // Below a crown's end its corner's last place bounds the embrasure.
        if (sl) lastL = sl[1];
        if (sr) lastR = sr[0];
        // A couple of pixels into each crown, which keeps its own pixels over it: a slit only as wide as the gap, drawn
        // with soft edges, was never shaded whole and stayed a pale line.
        ls.push({ x: Math.min(lastL, lastR) - 2, y });
        rs.push({ x: Math.max(lastL, lastR) + 2, y });
      }
      out.push({ kind: "embrasure", fdis: [joint.mesial, joint.distal], outline: [...ls, ...[...rs].reverse()] });
    }
    if (!joint.contact && joint.gap > GAP_PAPILLA * narrow) continue;
    const aLeft = Math.min(...a.outline.map((p) => p.x)) + Math.max(...a.outline.map((p) => p.x))
      < Math.min(...b.outline.map((p) => p.x)) + Math.max(...b.outline.map((p) => p.x));
    const left = aLeft ? a : b, right = aLeft ? b : a;
    // Each crown's facing side from the contact up; above a crown's own top, its top corner on that side.
    const leftTop = Math.min(...left.outline.map((p) => p.y)), rightTop = Math.min(...right.outline.map((p) => p.y));
    // Up to the highest the gum line stands about the embrasure (a quarter of the narrower crown's width each side),
    // never higher over the lower of the two crowns' tops, nor over the higher one's: in a dark triangle between two old teeth the line read runs
    // down its side, and the papilla up to the line there left the dark standing over it; above a crown's top the
    // gum is the photograph's over that crown, and taken into the papilla it was woven over as a flat-topped block.
    let gumHigh = gumLevelAt(gumLine, tip.x)!;
    for (let k = -8; k <= 8; k++) gumHigh = Math.min(gumHigh, gumLevelAt(gumLine, tip.x + (k / 8) * PAPILLA_REACH * narrow)!);
    const top = Math.max(Math.max(gumHigh, leftTop, rightTop) - OVER_LINE * meanLength, Math.min(leftTop, rightTop));
    if (!(tip.y > top)) continue;
    const leftSide: Point[] = [], rightSide: Point[] = [];
    let lastL = tip.x, lastR = tip.x;
    // A row every two photo pixels at least: between rows further apart the polygon cut across a crown's rounded
    // shoulder and left a sliver of the old neck between it and the crown.
    const rows = Math.min(400, Math.max(ROWS, Math.ceil((tip.y - top) / 2)));
    for (let k = 0; k <= rows; k++) {
      const y = tip.y + ((top - tip.y) * k) / rows;
      const sl = y >= leftTop ? rowAt(left.outline, y) : null, sr = y >= rightTop ? rowAt(right.outline, y) : null;
      if (sl) lastL = sl[1];
      if (sr) lastR = sr[0];
      // Where the two overlap (the stretch of the contact) the embrasure has no width.
      const mid = (lastL + lastR) / 2;
      leftSide.push({ x: lastR > lastL ? lastL : mid, y });
      rightSide.push({ x: lastR > lastL ? lastR : mid, y });
    }
    // The gum line across the top between the two sides.
    const l = leftSide[leftSide.length - 1]!, r = rightSide[rightSide.length - 1]!;
    if (!(r.x - l.x > 0.5)) continue;
    const across: Point[] = [];
    for (let k = 1; k < 8; k++) {
      const x = l.x + ((r.x - l.x) * k) / 8;
      across.push({ x, y: Math.min(top, tip.y) });
    }
    // Between two crowns that do not touch, the papilla ends in a rounded tip across the gap.
    const end = joint.contact ? [] : [{ x: (leftSide[0]!.x + rightSide[0]!.x) / 2, y: tip.y + 0.5 * Math.max(0, rightSide[0]!.x - leftSide[0]!.x) }];
    out.push({ kind: "papilla", fdis: [joint.mesial, joint.distal], outline: [...end, ...leftSide, ...across, ...[...rightSide].reverse()] });
  }
  return out;
}
