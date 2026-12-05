/**
 * The scale of the photo. Until the person gives the real width of their 11 it is an assumption (a central of
 * average width), used where the program needs a size and never shown as a length; once given, lengths are
 * measured, to the accuracy the photograph's perspective allows.
 */
import type { Point, ViewPlan } from "../core/view";
import type { PairedPhoto } from "../scene/pairedDesign";

/** Average width of a maxillary central incisor, mm. */
export const DEFAULT_INCISOR_WIDTH_MM = 8.6;
/** The real widths of an 11 the calibration takes, mm. */
export const INCISOR_WIDTH_RANGE_MM = { min: 5, max: 12 } as const;

/** Horizontal extent of a tooth outline in photo pixels, or null if absent. */
export function toothWidthPx(plan: ViewPlan, fdi: number): number | null {
  const tooth = plan.teeth.find((t) => t.fdi === fdi);
  if (!tooth || tooth.outline.length < 2) return null;
  let min = Infinity;
  let max = -Infinity;
  for (const p of tooth.outline) {
    if (p.x < min) min = p.x;
    if (p.x > max) max = p.x;
  }
  const w = max - min;
  return w > 0 ? w : null;
}

/** The plan with the assumed scale: tooth 11 (else 21) a central of `incisorWidthMm`; unchanged without one. */
export function withIncisorScale(plan: ViewPlan, incisorWidthMm: number): ViewPlan {
  const px = toothWidthPx(plan, 11) ?? toothWidthPx(plan, 21);
  if (px === null) return plan;
  const { scaleCalibrated: _measured, ...rest } = plan;
  return { ...rest, mmPerPx: incisorWidthMm / px, scaleApproximate: true };
}

/** The person's own tooth as the reading of the retracted photograph has it: between its two contacts, photo px. */
function ownWidthPx(marks: readonly { readonly id: string; readonly point: Point }[], fdi: number): number | null {
  const at = (side: string) => marks.find((m) => m.id === `observed-retracted-fdi-${fdi}-${side}`)?.point;
  const a = at("left"), b = at("right");
  const w = a && b ? Math.abs(b.x - a.x) : 0;
  return w > 4 ? w : null;
}

/** The two sides of the person's 11 as the hand pressed them on the photograph (plan's frame, photo px). */
export const INCISOR_SIDE_IDS = ["hand-11-side-left", "hand-11-side-right"] as const;

/** The person's 11 between the sides the hand pressed, photo px of the plan's photograph. */
function markedWidthPx(plan: ViewPlan): number | null {
  const [a, b] = INCISOR_SIDE_IDS.map((id) => plan.landmarks?.find((m) => m.id === id)?.point);
  const w = a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0;
  return w > 4 ? w : null;
}

/**
 * What the real width of 11 is laid on: the person's own 11 on the photograph, as the hand marked its sides, else as
 * the reading of the retracted photograph has it (`k`: how many of the design's photo pixels one of its pixels is,
 * the match's scale). Null when neither knows it: the 11 of the design is no measure of the person's, since its
 * width is whatever the design made it.
 */
function incisorReference(plan: ViewPlan, pair?: PairedPhoto): { readonly px: number; readonly k: number } | null {
  const marked = markedWidthPx(plan);
  if (marked !== null) return { px: marked, k: 1 };
  const own = pair ? ownWidthPx(pair.observations, 11) : null;
  const m = pair?.upper;
  if (own === null || !m) return null;
  const k = Math.hypot(m[0], m[3]);
  return k > 0 ? { px: own, k } : null;
}

/** Whether the person's own 11 is known on the photograph, so that its real width can measure it. */
export function knowsOwnIncisor(plan: ViewPlan, pair?: PairedPhoto): boolean {
  return incisorReference(plan, pair) !== null;
}

/** The plan measured: the real width of the person's 11, mm, laid on their 11 on the photograph; unchanged without it. */
export function calibrateIncisorWidth(plan: ViewPlan, mm: number, pair?: PairedPhoto): ViewPlan {
  const ref = incisorReference(plan, pair);
  if (!ref || !(mm > 0)) return plan;
  return { ...plan, mmPerPx: mm / (ref.px * ref.k), scaleCalibrated: true };
}

/** The real width of 11 the plan was calibrated with, mm, or null while its scale is assumed. */
export function calibratedIncisorWidth(plan: ViewPlan, pair?: PairedPhoto): number | null {
  if (!plan.scaleCalibrated || plan.mmPerPx === null) return null;
  const ref = incisorReference(plan, pair);
  return ref ? Math.round(plan.mmPerPx * ref.px * ref.k * 10) / 10 : null;
}

/**
 * The sides of the person's 11 pressed by hand (plan's frame): from now on its real width is laid between them. A
 * width already given stays the same width, laid on the new sides.
 */
export function markIncisorSides(plan: ViewPlan, points: readonly Point[], pair?: PairedPhoto): ViewPlan {
  if (points.length !== 2) return plan;
  const [a, b] = [...points].sort((p, q) => p.x - q.x) as [Point, Point];
  const kept = (plan.landmarks ?? []).filter((m) => !(INCISOR_SIDE_IDS as readonly string[]).includes(m.id));
  const next: ViewPlan = { ...plan, landmarks: [...kept,
    { id: INCISOR_SIDE_IDS[0], point: a, origin: "hand" }, { id: INCISOR_SIDE_IDS[1], point: b, origin: "hand" }] };
  if (!plan.scaleCalibrated) return next;
  const mm = calibratedIncisorWidth(plan, pair);
  return mm !== null ? calibrateIncisorWidth(next, mm, pair) : uncalibrated(next);
}

/** The calibration taken back: the scale is the assumption again. */
export function uncalibrated(plan: ViewPlan): ViewPlan {
  return plan.scaleCalibrated ? withIncisorScale(plan, DEFAULT_INCISOR_WIDTH_MM) : plan;
}
