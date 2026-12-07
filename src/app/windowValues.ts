/**
 * The values the stage windows show and move, in the person's units: a
 * distance in millimetres once the photograph is measured (else in per cent
 * of a central's width), the size of the row, and the ranges the literature
 * reports for the proportions a smile is judged by.
 */
import { anteriorWidthWeights, type AestheticTargets } from "../core/aesthetics";
import { measuredMmPerPx, type Point, type ToothDesign, type ViewPlan } from "../core/view";
import { isEditLocked } from "../scene/editScope";
import { applyAestheticTargets, plannedIncisalJunction, readAestheticTargets } from "../scene/propose";
import { PATTERN_ZENITH_DROP, type GingivalPattern } from "../scene/gingivalLine";
import { editTooth } from "../scene/edit";
import { onPhotoLeft, toothFrame } from "../scene/teeth2d";

/**
 * The mean width of the designed centrals (11 and 21 where both are drawn), along their own axes, photo px; in a
 * design without them, of its lower centrals (31 and 41).
 */
export function centralWidthPx(plan: ViewPlan): number | null {
  for (const centrals of [[11, 21], [41, 31]]) {
    const frames = plan.teeth
      .filter((t) => centrals.includes(t.fdi) && t.outline.length > 2 && t.state !== "kept")
      .map((t) => toothFrame(t.outline));
    if (!frames.length) continue;
    const w = frames.reduce((s, f) => s + f.width, 0) / frames.length;
    return w > 0 ? w : null;
  }
  return null;
}

/**
 * The front row Arrange measures and lays (its proportions, the centrals' width / length): the upper one, and in a
 * design of lower teeth alone the lower one. Row size is both rows'.
 */
export function arrangedRow(plan: ViewPlan): "upper" | "lower" {
  const designed = (fdi: number) => plan.teeth.some((t) => t.fdi === fdi && t.state !== "kept" && t.outline.length > 2
    && (!plan.treatmentFdis || plan.treatmentFdis.includes(fdi as never)));
  return [11, 12, 13, 21, 22, 23].some(designed) || ![31, 32, 33, 41, 42, 43].some(designed) ? "upper" : "lower";
}

/**
 * How a distance on the photograph is told in a window: in mm where the photograph was measured (the real width of
 * 11), else in per cent of a central's width (an assumed scale would make a millimetre that measured nothing).
 * `perPx`: units per photo pixel.
 */
export function lengthUnit(plan: ViewPlan): { readonly perPx: number; readonly unit: "mm" | "%" } | null {
  const mm = measuredMmPerPx(plan);
  if (mm !== null) return { perPx: mm, unit: "mm" };
  const w = centralWidthPx(plan);
  return w !== null ? { perPx: 100 / w, unit: "%" } : null;
}

/** A range a proportion is reported in, and where it was reported. */
export type ReportedRange = { readonly low: number; readonly high: number; readonly source: string };

/**
 * Reported ranges, in per cent. Each is a range of what people or populations
 * show or prefer, not a target; the screen draws it as a band and names nothing.
 */
export const REPORTED_RANGES = {
  // Central incisor width / length preferred by lay people: 75–85 % (Witt & Flores-Mir, J Am Dent Assoc 2011,
  // review of 17 studies; PMID 21628684). Clinical crowns measure 0.85 (Sterrett 1999; Orozco-Varo 2015).
  centralWidthLength: { low: 75, high: 85, source: "Witt & Flores-Mir 2011 (PMID 21628684)" },
  // Visible lateral / central width on frontal photographs, 300 young adults, three arch forms:
  // 0.71 ± 0.04 to 0.79 ± 0.06 (Yang, Li, Li, J Prosthet Dent 2023; PMID 34973835).
  lateralToCentral: { low: 67, high: 85, source: "Yang et al. 2023 (PMID 34973835), means ± 1 SD" },
  // Visible canine / lateral width in the same sample: 0.77 to 0.86 by arch form (Yang et al. 2023).
  canineToLateral: { low: 77, high: 86, source: "Yang et al. 2023 (PMID 34973835), means by arch form" },
  // Buccal corridor as a share of the inner commissure width: the rating falls clinically from 10 % to 25 %
  // (Ioi, Nakata, Counts, Angle Orthod 2009; PMID 19537873).
  buccalCorridor: { low: 0, high: 10, source: "Ioi et al. 2009 (PMID 19537873)" },
} as const satisfies Record<string, ReportedRange>;

/**
 * Which gum-line pattern the design's front six stand in now (the zeniths of
 * the laterals and canines below the centrals', as a share of the centrals'
 * length), or null when the line is the person's own or a hand changed it.
 */
export function gingivalPatternOf(plan: ViewPlan, tolerance = 0.02): GingivalPattern | null {
  const upper = plan.teeth.filter((t) => t.fdi > 10 && t.fdi < 30 && t.outline.length > 2 && t.state !== "kept"
    && (!plan.treatmentFdis || plan.treatmentFdis.includes(t.fdi as never)));
  const frame = (fdi: number) => {
    const t = upper.find((x) => x.fdi === fdi);
    return t ? toothFrame(t.outline) : null;
  };
  const centrals = [frame(11), frame(21)].filter((f) => f !== null);
  if (!centrals.length) return null;
  const length = centrals.reduce((s, f) => s + f.length, 0) / centrals.length;
  const zenith = centrals.reduce((s, f) => s + f.zenith.y, 0) / centrals.length;
  if (!(length > 2)) return null;
  const drops: [number, number][] = [];
  for (const fdi of [12, 13, 22, 23]) {
    const f = frame(fdi);
    if (f) drops.push([fdi % 10, (f.zenith.y - zenith) / length]);
  }
  if (!drops.length) return null;
  let best: GingivalPattern | null = null;
  let bestError = tolerance;
  for (const pattern of Object.keys(PATTERN_ZENITH_DROP) as GingivalPattern[]) {
    const error = Math.max(...drops.map(([pos, drop]) => Math.abs(drop - (PATTERN_ZENITH_DROP[pattern][pos] ?? 0))));
    if (error <= bestError) { best = pattern; bestError = error; }
  }
  return best;
}

const PLACE_KEYS = ["midlineOffsetPx", "edgeOffsetPx", "cantOffsetDeg"] as const;
type PlacePatch = Partial<Pick<AestheticTargets, (typeof PLACE_KEYS)[number]>>;

/**
 * The designed row moved as it stands: across by the change of the midline,
 * down by the change of the incisal level, turned about the centrals' edge
 * contact by the change of the cant (positive: the photograph's right side
 * down). For a design whose row cannot be proposed again from facial guides
 * (a retracted photograph alone), where the targets alone would change nothing.
 * Locked and kept teeth stay; the targets are written so the window shows them.
 */
export function moveRow(plan: ViewPlan, patch: PlacePatch): ViewPlan {
  const previous = readAestheticTargets(plan);
  const dx = (patch.midlineOffsetPx ?? previous.midlineOffsetPx) - previous.midlineOffsetPx;
  const dy = (patch.edgeOffsetPx ?? previous.edgeOffsetPx) - previous.edgeOffsetPx;
  const da = (((patch.cantOffsetDeg ?? previous.cantOffsetDeg ?? 0) - (previous.cantOffsetDeg ?? 0)) * Math.PI) / 180;
  if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9 && Math.abs(da) < 1e-9) return plan;
  const moves = (t: ViewPlan["teeth"][number]) => !isEditLocked(t) && !t.pose3d
    && (!plan.treatmentFdis || plan.treatmentFdis.includes(t.fdi as never));
  const edges = plan.teeth.filter((t) => (t.fdi === 11 || t.fdi === 21) && t.outline.length > 2).map((t) => {
    const f = toothFrame(t.outline);
    return { x: f.zenith.x + f.u.x * f.length, y: f.zenith.y + f.u.y * f.length };
  });
  const moving = plan.teeth.filter(moves);
  if (!moving.length) return plan;
  const pivot = edges.length
    ? { x: edges.reduce((s, p) => s + p.x, 0) / edges.length, y: edges.reduce((s, p) => s + p.y, 0) / edges.length }
    : moving[0]!.outline[0]!;
  const c = Math.cos(da), s = Math.sin(da);
  const carry = (p: Point): Point => {
    const x = p.x - pivot.x, y = p.y - pivot.y;
    return { x: pivot.x + x * c - y * s + dx, y: pivot.y + x * s + y * c + dy };
  };
  return {
    ...plan,
    aestheticTargets: { ...previous, ...patch },
    teeth: plan.teeth.map((t) => (moves(t) ? { ...t, outline: t.outline.map(carry) } : t)),
  };
}

/** The targets applied as the program proposes them; where that changes nothing, the row is moved as it stands. */
export function applyTargetsOrMove(plan: ViewPlan, patch: Partial<AestheticTargets>): ViewPlan {
  const keys = Object.keys(patch);
  const placing = keys.length > 0 && keys.every((k) => (PLACE_KEYS as readonly string[]).includes(k));
  if (placing && !rowFromGuides(plan)) return moveRow(plan, patch as PlacePatch);
  // The proportions are laid on the row as it stands, on both ways in: the row keeps its place and its level, the
  // widths follow from the centrals' contact (a new proposal from the guides is a separate, deliberate step).
  const target = { ...readAestheticTargets(plan), ...patch };
  if (keys.length > 0 && keys.every((k) => (ROW_KEYS as readonly string[]).includes(k))) {
    return { ...layRow(plan, { weights: anteriorWidthWeights(target) }), aestheticTargets: target };
  }
  if (keys.length === 1 && patch.widthHeightRatio !== undefined) {
    return { ...setCentralRatio(plan, patch.widthHeightRatio), aestheticTargets: { ...target, useWidthHeightRatio: true } };
  }
  const proposed = applyAestheticTargets(plan, patch);
  return proposed === plan && placing ? moveRow(plan, patch as PlacePatch) : proposed;
}

/**
 * A proportion set in Arrange is the row's, not a hand on one tooth: the tooth keeps the origin it had, so a
 * later proposal from the guides (the midline, the level) still carries it with the row.
 */
const keepOrigin = (plan: ViewPlan, was: ToothDesign): ViewPlan => ({
  ...plan,
  teeth: plan.teeth.map((t) => (t.fdi === was.fdi ? { ...t, origin: was.origin } : t)),
});

/**
 * After a change of the whole row (Central length): a tooth the hand had shaped is kept as the hand left it,
 * and every other tooth keeps the origin it had, so the row's stay the row's.
 */
export function keepRowOrigins(before: ViewPlan, after: ViewPlan): ViewPlan {
  if (after === before) return after;
  const was = new Map(before.teeth.map((t) => [t.fdi, t]));
  return {
    ...after,
    teeth: after.teeth.map((t): ToothDesign => {
      const old = was.get(t.fdi);
      if (!old) return t;
      if (old.origin === "hand") return old;
      return t.origin !== old.origin ? { ...t, origin: old.origin } : t;
    }),
  };
}

const xs = (t: ToothDesign) => {
  let min = Infinity, max = -Infinity;
  for (const p of t.outline) { if (p.x < min) min = p.x; if (p.x > max) max = p.x; }
  return { min, max };
};

/**
 * The front row (`arrangedRow`) laid again in place: each central takes `centralWidthPx`
 * (default: its own width), each lateral and canine the width the proportions
 * give it from its central (`weights`, default: the proportion it has now),
 * scaled about its own axis so its length, its neck and its edge's level stay.
 * The centrals' contact stays where it is and every tooth keeps the contact (or
 * the gap or overlap) it had with its mesial neighbour. Locked and kept teeth
 * are left as they are, and so is a tooth the hand has shaped (`origin: "hand"`); the next tooth meets them
 * where they stand. A change of the row's size (`centralScale`) is laid on the lower front row of the same design as
 * well, in the proportions it has.
 */
export function layRow(plan: ViewPlan, options: {
  readonly centralWidthPx?: number;
  /** Each central times its own width (the row's size changed, each side keeping its proportions). */
  readonly centralScale?: number;
  readonly weights?: { readonly lateral: number; readonly canine: number } | null;
}): ViewPlan {
  let next = plan;
  const inScope = (fdi: number) => !plan.treatmentFdis || plan.treatmentFdis.includes(fdi as never);
  const row = arrangedRow(plan);
  // A quadrant and its mate across the midline; `own`: the row whose proportions are being set.
  const quadrants = (row === "upper" ? [[1, 2, true], [2, 1, true], ...(options.centralScale !== undefined ? [[4, 3, false], [3, 4, false]] as const : [])]
    : [[4, 3, true], [3, 4, true]]) as readonly (readonly [number, number, boolean])[];
  for (const [quadrant, mate, own] of quadrants) {
    const ids = [quadrant * 10 + 1, quadrant * 10 + 2, quadrant * 10 + 3];
    const find = (fdi: number) => next.teeth.find((t) => t.fdi === fdi && t.outline.length > 2 && inScope(fdi));
    const original = ids.map((fdi) => find(fdi));
    const central = original[0];
    if (!central) continue;
    // Which way is distal on the photograph: away from the other central (or, alone, by the photo's side).
    const other = next.teeth.find((t) => t.fdi === mate * 10 + 1 && t.outline.length > 2);
    const cx = (t: ToothDesign) => (xs(t).min + xs(t).max) / 2;
    const dir = other ? Math.sign(cx(central) - cx(other)) || 1 : onPhotoLeft(central.fdi) ? -1 : 1;
    const mesialX = (t: ToothDesign) => (dir > 0 ? xs(t).min : xs(t).max);
    const distalX = (t: ToothDesign) => (dir > 0 ? xs(t).max : xs(t).min);
    const contact = mesialX(central);
    const gaps = original.map((t, i) => {
      const before = original[i - 1];
      return i === 0 || !t || !before ? 0 : (mesialX(t) - distalX(before)) * dir;
    });
    const centralWidth = toothFrame(central.outline).width;
    const target = (own ? options.centralWidthPx : undefined) ?? centralWidth * (options.centralScale ?? 1);
    const widths = original.map((t, i) => {
      if (!t) return 0;
      if (i === 0) return target;
      const w = own && options.weights ? (i === 1 ? options.weights.lateral : options.weights.canine) : toothFrame(t.outline).width / centralWidth;
      return target * w;
    });
    let previous: ToothDesign | undefined;
    ids.forEach((fdi, i) => {
      const t = find(fdi);
      if (!t) return;
      // A tooth the hand has shaped keeps its shape and place: the next tooth meets it where it stands. When the width of
      // the centrals is set by hand, the centrals take it whatever shaped them (a library or an edge chosen also counts
      // as the hand's, and the slider did nothing after one), and a hand-shaped tooth beside them keeps its shape but
      // follows their new contact.
      const asked = options.centralWidthPx !== undefined || options.centralScale !== undefined;
      if (isEditLocked(t) || t.pose3d || (t.origin === "hand" && !asked)) { previous = t; return; }
      const k = t.origin === "hand" && i > 0 ? 1 : widths[i]! / Math.max(toothFrame(t.outline).width, 1e-6);
      if (Math.abs(k - 1) > 1e-4) next = keepOrigin(editTooth(next, fdi, { kind: "width", k, hold: "axis" }, { kind: "single" }), t);
      const scaled = next.teeth.find((x) => x.fdi === fdi)!;
      const want = i === 0 || !previous ? contact : distalX(previous) + gaps[i]! * dir;
      const dx = want - mesialX(scaled);
      const moved = Math.abs(dx) > 1e-6 ? { ...scaled, outline: scaled.outline.map((p) => ({ x: p.x + dx, y: p.y })) } : scaled;
      next = { ...next, teeth: next.teeth.map((x) => (x.fdi === fdi ? moved : x)) };
      previous = moved;
    });
  }
  return next;
}

/**
 * The row's size (Row size in Arrange) changed by `factor` as it stands: each central's width, and every lateral
 * and canine following it in the proportion it has now (`layRow`, from the centrals' contact), then each of them
 * as much longer, its neck staying on the gum; the lower front row of the design with the upper one. Locked, kept and hand-shaped teeth stay; the next tooth meets them.
 */
export function scaleRow(plan: ViewPlan, factor: number): ViewPlan {
  if (!(factor > 0) || Math.abs(factor - 1) < 1e-4) return plan;
  const wide = layRow(plan, { centralScale: factor });
  let next = wide;
  for (const fdi of [11, 12, 13, 21, 22, 23, 41, 42, 43, 31, 32, 33]) {
    const was = plan.teeth.find((t) => t.fdi === fdi);
    const t = next.teeth.find((x) => x.fdi === fdi && x.outline.length > 2);
    // Only the teeth the row's width reached (a hand-shaped tooth beside the centrals keeps its size).
    if (!was || !t || t === was || isEditLocked(t) || t.pose3d || (was.origin === "hand" && fdi % 10 !== 1)) continue;
    next = keepOrigin(editTooth(next, fdi, { kind: "length", k: factor, anchor: "cervical" }, { kind: "single" }), was);
  }
  return next;
}

/**
 * The centrals' width / length set on a design whose row has no guides to be
 * proposed from: each central's length changes at its edge (the neck stays on
 * the gum) until its width over its length is `ratio`.
 */
export function setCentralRatio(plan: ViewPlan, ratio: number): ViewPlan {
  let next = plan;
  for (const fdi of arrangedRow(plan) === "upper" ? [11, 21] : [41, 31]) {
    const t = next.teeth.find((x) => x.fdi === fdi && x.outline.length > 2);
    if (!t || isEditLocked(t) || t.origin === "hand" || !(ratio > 0)) continue;
    const f = toothFrame(t.outline);
    const k = f.width / ratio / Math.max(f.length, 1e-6);
    if (Math.abs(k - 1) > 1e-4) next = keepOrigin(editTooth(next, fdi, { kind: "length", k, anchor: "cervical" }, { kind: "single" }), t);
  }
  return next;
}

const ROW_KEYS = ["widthProfile", "lateralToCentral", "canineToLateral", "redRatio"] as const;

/** Whether the row can be proposed again from the guides (so proportions of the whole row can change). */
export const rowFromGuides = (plan: ViewPlan) => plannedIncisalJunction(plan) !== null;

export { nearestShadeStep } from "../core/shade";

/** Where a value lies on a scale from `min` to `max`, 0…1, clamped. */
export function onScale(value: number, min: number, max: number): number {
  if (!(max > min)) return 0;
  return Math.min(1, Math.max(0, (value - min) / (max - min)));
}
