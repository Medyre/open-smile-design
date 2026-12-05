import { inTreatmentScope, type Point, type ToothDesign, type ViewPlan } from "../core/view";
import { ARCH_TIP_DEG } from "../teeth";
import { mapCrownOutline, outlineAnchors, type CrownAnchors } from "./crownLandmarkFit";
import { regenerateRow } from "./crownSkeleton";
import { makeSeed } from "./fitPairedCrowns";
import { EXPECTED_WIDTH_RATIO } from "./rowProportions";
import { add, dot, mul, sub } from "./geometry";
import { toPortrait, toRetracted, type PairedPhoto } from "./pairedDesign";
import { holdZenithLine, settleNecksOnGum } from "./seatNecks";
import { toothClassOf } from "./teeth2d";

/**
 * The upper row laid by hand from three places a dentist can press on a retracted photograph: the
 * contact of the central incisors at their edge, and the tip of each canine. For when the program
 * read no teeth on the photograph, or read them wrong.
 *
 * - the midline and the incisal level stand at the contact;
 * - the row's direction is the line through the two canine tips, its size their distance from the
 *   midline (each side its own, so a turned head keeps both tips where they were pressed);
 * - the canines' tips stand on the pressed points; the centrals' edges meet the contact; the
 *   laterals' edges lie on the arc of the smile through the contact and the two tips;
 * - widths, the zeniths and the premolars follow the proportions the program uses for a row it did
 *   not measure on a retracted photograph (`fitPairedCrowns`): the widths a frontal photograph shows
 *   (`EXPECTED_WIDTH_RATIO`), a central of width / length 0.80, the gingival and incisal steps below.
 */
export type RowPresses = {
  /** The contact of 11 and 21 at the incisal edge. */
  readonly midline: Point;
  /** The tip of 13 (the person's right: the left of a frontal photograph). */
  readonly right: Point;
  /** The tip of 23. */
  readonly left: Point;
};

/**
 * How far a designed lateral's edge stands above the centrals', in the centrals' length: about 0.7 mm. A lateral is
 * shorter than a central at both ends (its zenith lower, its edge higher); at 0.045, the step a person's own row is
 * read with, the new laterals stood level with the centrals and the front read as four centrals.
 */
export const LATERAL_EDGE_STEP = 0.07;
/** Upper gingival zenith steps from the centrals' and incisal rises from their edge, by position 1–7, as shares of the central's length (as `fitPairedCrowns`; the lateral's edge `LATERAL_EDGE_STEP`). */
const ZENITH_DROP = [0, 0.08, -0.01, 0.12, 0.18, 0.22, 0.24] as const;
const INCISAL_RISE = [0, LATERAL_EDGE_STEP, 0.01, 0.11, 0.16, 0.19, 0.22] as const;
/** Central width / length. */
const CENTRAL_W_TO_H = 0.8;
const RATIO = EXPECTED_WIDTH_RATIO.upper;
/** From the midline to the canine's tip, in central widths: the central, the lateral, half the canine. */
const TO_CANINE_TIP = RATIO[0] + RATIO[1] + RATIO[2] / 2;

/**
 * How far a canine or a tooth behind it leans in a frontal photograph, degrees (the cusp towards the midline):
 * the person's own canines on 63 sides of retracted photographs, zenith to cusp, lean 1° in the middle
 * (2 December 2026). The angulation an arch's canine has along the arch (`ARCH_TIP_DEG`, 6.5°) is seen
 * from the front on a tooth turned half away, and what the picture shows of it is a tooth standing upright.
 */
export const SEEN_LEAN_DEG = 1;

/** Tells the canine tips apart by side: the one left of the contact on the photograph is the person's right. */
export function rowPresses(points: readonly Point[]): RowPresses | null {
  if (points.length !== 3) return null;
  const [midline, a, b] = points as [Point, Point, Point];
  const [right, left] = a.x <= b.x ? [a, b] : [b, a];
  if (!(right.x < midline.x && left.x > midline.x)) return null;
  return { midline, right, left };
}

/**
 * The anchors of each upper tooth, positions 1–7 on both sides: [neck, edge, contact on the photo's
 * left, contact on its right], in the pixels the points were pressed in. Null when the three places
 * cannot be a row (the contact not between the tips, or far off their line).
 */
export function rowAnchorsFromPresses({ midline, right, left }: RowPresses, options: { /** The centrals' length, when something says it (the gum over them); otherwise a central of width / length 0.80. */ readonly height?: number } = {}): Map<number, CrownAnchors> | null {
  const chord = sub(left, right);
  const span = Math.hypot(chord.x, chord.y);
  if (!(span > 8)) return null;
  const across = { x: chord.x / span, y: chord.y / span };
  if (across.x <= 0) return null;
  const down = { x: -across.y, y: across.x };
  const local = (p: Point) => ({ x: dot(sub(p, midline), across), y: dot(sub(p, midline), down) });
  const fromLocal = (x: number, y: number) => add(midline, add(mul(across, x), mul(down, y)));
  const r = local(right), l = local(left);
  if (!(r.x < -2 && l.x > 2) || Math.abs(r.y) > span / 2) return null;
  const tipY = (r.y + l.y) / 2;
  const unit = { right: -r.x / TO_CANINE_TIP, left: l.x / TO_CANINE_TIP };
  const height = options.height ?? ((unit.right + unit.left) / 2) / CENTRAL_W_TO_H;
  // The edges of the front teeth on one arc through the contact and the two tips.
  const arc = (x: number, side: "right" | "left") => tipY * (x / (side === "right" ? -r.x : l.x)) ** 2;
  const centralEdge = Math.min(arc(unit.right / 2, "right"), arc(unit.left / 2, "left"));
  const centralNeck = centralEdge - height;
  const anchors = new Map<number, CrownAnchors>();
  for (const side of ["right", "left"] as const) {
    const sign = side === "right" ? -1 : 1, quadrant = side === "right" ? 1 : 2, w0 = unit[side];
    let start = 0;
    for (let pos = 1; pos <= 7; pos++) {
      const w = RATIO[pos - 1]! * w0, mid = start + w / 2, end = start + w;
      // A lateral's edge a little above the centrals' even where the arc is flat (canine tips level with their edge):
      // level with them it read as a fourth central.
      const edge = pos === 1 ? centralEdge : pos === 2 ? Math.min(arc(mid, side), centralEdge - INCISAL_RISE[1] * height)
        : pos === 3 ? arc(mid, side) : tipY - (INCISAL_RISE[pos - 1]! - INCISAL_RISE[2]) * height;
      const neck = centralNeck + ZENITH_DROP[pos - 1]! * height;
      const fdi = quadrant * 10 + pos;
      // The long axis leans as the arch's teeth do (`ARCH_TIP_DEG`): the edge stays where it is put
      // (a canine's tip on the pressed point), the neck stands a little distal of it.
      const tip = Math.min(w * 0.16, 0.5 * (edge - neck) * Math.sin(((pos >= 3 ? SEEN_LEAN_DEG : ARCH_TIP_DEG[toothClassOf(fdi)]) * Math.PI) / 180));
      const x = sign * mid;
      const contacts = [fromLocal(sign * start, (neck + edge) / 2), fromLocal(sign * end, (neck + edge) / 2)].sort((p, q) => p.x - q.x);
      anchors.set(fdi, [fromLocal(x + sign * 2 * tip, neck), fromLocal(x, edge), contacts[0]!, contacts[1]!]);
      start = end;
    }
  }
  return anchors;
}

const placementPrefix = (fdi: number) => `paired-placement-${fdi}-`;
const heldByHand = (t: ToothDesign) => t.origin === "hand" || !!t.locked || !!t.pose3d || t.state === "kept";

/**
 * The plan with its upper teeth of the chosen extent laid on the pressed places (retracted photograph's
 * pixels; carried into the plan's own frame through the pair's matching). Teeth set by hand, locked or
 * kept stay. The crowns are generated under one joined row, as a proposed row is. Null when the places
 * do not make a row; the plan itself when no tooth could be laid.
 */
export function placeRowByPresses(plan: ViewPlan, pair: PairedPhoto, points: readonly Point[], context: ViewPlan = plan): { plan: ViewPlan; placed: ReadonlySet<number> } | null {
  const presses = rowPresses(points);
  const anchors = presses && rowAnchorsFromPresses(presses);
  const back = toPortrait(pair, "upper");
  if (!anchors || !back) return null;
  const byFdi = new Map(plan.teeth.map((t) => [t.fdi, t]));
  const scope = [...new Set(plan.treatmentFdis ?? plan.teeth.map((t) => t.fdi))]
    .filter((fdi) => fdi < 30 && fdi % 10 >= 1 && fdi % 10 <= 7 && inTreatmentScope(plan, fdi));
  const generated = new Map<number, ToothDesign>();
  const marks: NonNullable<ViewPlan["landmarks"]>[number][] = [];
  for (const fdi of scope) {
    const tooth = byFdi.get(fdi);
    if (tooth && heldByHand(tooth)) continue;
    const to = anchors.get(fdi)!.map(back) as unknown as CrownAnchors;
    const base = tooth ?? makeSeed(context, fdi);
    if (!base) continue;
    const from = outlineAnchors(base);
    const outline = mapCrownOutline(base.outline, from, to);
    if (!outline) continue;
    generated.set(fdi, { ...base, outline, origin: "proposed" });
    // The same marks as a row laid from the photograph's own reading, so that reading does not lay it again.
    if (!tooth) marks.push({ id: placementPrefix(fdi) + "seed", point: to[0], origin: "hand" });
    for (const [side, set] of [["from", tooth ? from : to], ["to", to]] as const) {
      set.forEach((p, i) => marks.push({ id: placementPrefix(fdi) + side + "-" + i, point: p, origin: "hand" }));
    }
  }
  if (!generated.size) return { plan, placed: new Set<number>() };
  let teeth = plan.teeth.map((t) => generated.get(t.fdi) ?? t);
  for (const [fdi, tooth] of generated) if (!byFdi.has(fdi)) teeth.push(tooth);
  teeth = regenerateRow(teeth, { only: new Set(generated.keys()), join: true });
  const kept = (plan.landmarks ?? []).filter((m) => ![...generated.keys()].some((fdi) => m.id.startsWith(placementPrefix(fdi))));
  return { plan: { ...plan, teeth, landmarks: [...kept, ...marks] }, placed: new Set(generated.keys()) };
}

/**
 * Settles the necks of the placed crowns onto a gum line read on the retracted photograph (its pixels),
 * as the end of `fitPairedCrowns` does. The plan itself when nothing moves.
 */
export function settlePlacedNecks(plan: ViewPlan, pair: PairedPhoto, gumLine: readonly Point[] | undefined, placed: ReadonlySet<number>): ViewPlan {
  const there = toRetractedOf(pair), back = toPortrait(pair, "upper");
  if (!gumLine || !there || !back) return plan;
  const upper = plan.teeth.filter((t) => t.fdi < 30 && placed.has(t.fdi));
  // Necks whose zenith the row left near the gum read under it are settled on it, as a proposed row's are
  // (`settleNecksOnGum`); a neck far from it stays where the row put it: brought there by force, a crown
  // followed every step of a line read wrong (tried on eight photographs, 1 December).
  // Above the row's line of zeniths a receded gum is not followed (`holdZenithLine`).
  const settled = holdZenithLine(settleNecksOnGum(upper.map((t) => ({ ...t, outline: t.outline.map(there) })), gumLine), placed);
  const moved = new Map<number, ToothDesign>();
  settled.forEach((t, i) => {
    if (t.outline.some((p, j) => Math.abs(p.y - there(upper[i]!.outline[j]!).y) > 1e-6)) moved.set(t.fdi, { ...upper[i]!, outline: t.outline.map(back) });
  });
  return moved.size ? { ...plan, teeth: plan.teeth.map((t) => moved.get(t.fdi) ?? t) } : plan;
}

const toRetractedOf = (pair: PairedPhoto) => toRetracted(pair, "upper");

/** Per placed upper crown, what the gum reader starts from: its columns, its neck and its length (photograph pixels). */
export function gumSeedsOf(teeth: readonly ToothDesign[]): { x: number; left: number; right: number; neckY: number; crownHeight: number }[] {
  return teeth.filter((t) => t.fdi < 30 && t.outline.length > 2).map((t) => {
    const xs = t.outline.map((p) => p.x), ys = t.outline.map((p) => p.y);
    const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
    return { x: (left + right) / 2, left, right, neckY: top, crownHeight: bottom - top };
  }).sort((a, b) => a.x - b.x);
}
