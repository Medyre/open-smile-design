/**
 * Several teeth chosen together are scaled as one: a frame about them, squared to the facial midline, with a
 * handle at each corner and at the middle of each side. A corner scales the whole group, its sizes and the spaces
 * between the teeth, keeping the proportions; a side scales it across (width) or along the teeth (length). The
 * side or corner opposite the handle stays where it is; across the row, with both centrals chosen, the midline
 * between them stays instead, and both sides go out or in together. Where the program reads the size of the
 * teeth wrongly, tooth by tooth they could not be brought to the right size.
 */
import type { EditScope, Point, Tool, ToothDesign, ViewPlan } from "../core/view";
import { regenerateTooth } from "./crownSkeleton";
import { midlineAxis } from "./edit";
import { isEditLocked } from "./editScope";
import { curveThrough, sampleCurve } from "./geometry";
import { seatNecksOnGum, withGumPlanned } from "./seatNecks";
import { toothFrame } from "./teeth2d";

/** n: the gum side, s: the edge side, w / e: the sides across the row (photo left / right). */
export type GroupHandleRole = "n" | "s" | "w" | "e" | "nw" | "ne" | "sw" | "se";
export const GROUP_HANDLE_ROLES: readonly GroupHandleRole[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

export type GroupBox = {
  /** Where the facial midline crosses the frame (across the row) when both centrals are in it: a scale across keeps it. */
  readonly midB?: number;
  /** Along the teeth, towards their edges (the midline's direction, pointing down). */
  readonly u: Point;
  /** Across the row. */
  readonly v: Point;
  readonly aMin: number; readonly aMax: number;
  readonly bMin: number; readonly bMax: number;
};

const K_MIN = 0.4, K_MAX = 2.5;

/** The teeth chosen together in the Teeth stage, when more than one. */
export function groupOf(props: { readonly shapeScope?: EditScope; readonly tool: Tool }): readonly number[] | undefined {
  const scope = props.shapeScope;
  return props.tool === "teeth" && scope?.kind === "group" && scope.fdis.length > 1 ? scope.fdis : undefined;
}

/** The teeth of a group that a scale changes: designed, unlocked, drawn on the photograph (not placed from a scan). */
export function scalableTeeth(plan: ViewPlan, fdis: readonly number[]): ToothDesign[] {
  const ids = new Set(fdis);
  return plan.teeth.filter((t) => ids.has(t.fdi) && t.state !== "kept" && !isEditLocked(t) && !t.pose3d && t.outline.length >= 3);
}

/** The frame about the teeth as they are seen (necks on the photograph's gum). */
export function groupBox(plan: ViewPlan, fdis: readonly number[]): GroupBox | null {
  const teeth = scalableTeeth(plan, fdis);
  if (teeth.length < 2) return null;
  const seen = plan.gumLine ? seatNecksOnGum(teeth, plan.gumLine) : teeth;
  const u = midlineAxis(plan), v = { x: u.y, y: -u.x };
  let aMin = Infinity, aMax = -Infinity, bMin = Infinity, bMax = -Infinity;
  for (const t of seen) {
    for (const p of sampleCurve(curveThrough(t.outline, true), 6)) {
      const a = p.x * u.x + p.y * u.y, b = p.x * v.x + p.y * v.y;
      aMin = Math.min(aMin, a); aMax = Math.max(aMax, a); bMin = Math.min(bMin, b); bMax = Math.max(bMax, b);
    }
  }
  if (!Number.isFinite(aMin)) return null;
  // With both centrals chosen the row is scaled across from the contact between them: the midline does not move.
  const c11 = teeth.find((t) => t.fdi === 11), c21 = teeth.find((t) => t.fdi === 21);
  const across = (t: ToothDesign) => { const c = toothFrame(t.outline).centre; return c.x * v.x + c.y * v.y; };
  const midB = c11 && c21 ? (across(c11) + across(c21)) / 2 : undefined;
  return { u, v, aMin, aMax, bMin, bMax, ...(midB !== undefined && midB > bMin && midB < bMax ? { midB } : {}) };
}

export const boxPoint = (box: GroupBox, a: number, b: number): Point => ({ x: box.u.x * a + box.v.x * b, y: box.u.y * a + box.v.y * b });

/** The four corners in order round the frame. */
export const boxCorners = (box: GroupBox): Point[] =>
  [[box.aMin, box.bMin], [box.aMin, box.bMax], [box.aMax, box.bMax], [box.aMax, box.bMin]].map(([a, b]) => boxPoint(box, a!, b!));

/** Where a handle stands (a, b), and where the part that stays is. */
function handleAndAnchor(box: GroupBox, role: GroupHandleRole) {
  const aMid = (box.aMin + box.aMax) / 2, bMid = (box.bMin + box.bMax) / 2;
  const a = role.includes("n") ? box.aMin : role.includes("s") ? box.aMax : aMid;
  const b = role.includes("w") ? box.bMin : role.includes("e") ? box.bMax : bMid;
  const anchorA = role.includes("n") ? box.aMax : role.includes("s") ? box.aMin : aMid;
  const anchorB = box.midB ?? (role.includes("w") ? box.bMax : role.includes("e") ? box.bMin : bMid);
  return { a, b, anchorA, anchorB };
}

/** The handles in photo px, each with the direction it pulls. */
export function groupHandles(box: GroupBox): { role: GroupHandleRole; at: Point; dir: Point }[] {
  return GROUP_HANDLE_ROLES.map((role) => {
    const { a, b, anchorA, anchorB } = handleAndAnchor(box, role);
    const da = a - anchorA, db = b - anchorB, l = Math.hypot(da, db) || 1;
    const dir = boxPoint(box, da / l, db / l);
    return { role, at: boxPoint(box, a, b), dir };
  });
}

const clampK = (k: number) => Math.max(K_MIN, Math.min(K_MAX, Number.isFinite(k) ? k : 1));

/** The factors a drag `d` (photo px) of a handle asks for: along the teeth (ka) and across the row (kb). */
export function groupFactors(box: GroupBox, role: GroupHandleRole, d: Point): { ka: number; kb: number } {
  const { a, b, anchorA, anchorB } = handleAndAnchor(box, role);
  const dA = d.x * box.u.x + d.y * box.u.y, dB = d.x * box.v.x + d.y * box.v.y;
  const ha = a - anchorA, hb = b - anchorB;
  if (role.length === 2) {
    // A corner keeps the proportions: the hand projected on the diagonal from the corner that stays.
    const k = clampK(((ha + dA) * ha + (hb + dB) * hb) / (ha * ha + hb * hb));
    return { ka: k, kb: k };
  }
  if (role === "n" || role === "s") return { ka: clampK((ha + dA) / ha), kb: 1 };
  return { ka: 1, kb: clampK((hb + dB) / hb) };
}

/**
 * The group scaled by a handle dragged by `d` (photo px). Each tooth's outline is mapped point by point, so the
 * spaces between the teeth scale with them. A change of proportion (a side) generates each crown again under its
 * new box, as a width drag of one tooth does; a corner carries the crowns as they are.
 */
export function scaleGroup(plan: ViewPlan, fdis: readonly number[], role: GroupHandleRole, d: Point): { plan: ViewPlan; ka: number; kb: number } {
  const box = groupBox(plan, fdis);
  if (!box) return { plan, ka: 1, kb: 1 };
  const { ka, kb } = groupFactors(box, role, d);
  if (ka === 1 && kb === 1) return { plan, ka, kb };
  const { anchorA, anchorB } = handleAndAnchor(box, role);
  const { u, v } = box;
  const map = (p: Point): Point => {
    const a = p.x * u.x + p.y * u.y, b = p.x * v.x + p.y * v.y;
    return boxPoint(box, anchorA + (a - anchorA) * ka, anchorB + (b - anchorB) * kb);
  };
  const ids = new Set(scalableTeeth(plan, fdis).map((t) => t.fdi));
  // The gum side taken by the hand: the necks stand where the hand put them, not on the photograph's gum.
  const neckMoved = role.includes("n");
  const reshaped = Math.abs(ka - kb) > 1e-6;
  const teeth = plan.teeth.map((t): ToothDesign => {
    if (!ids.has(t.fdi)) return t;
    let next: ToothDesign = { ...t, outline: t.outline.map(map), origin: "hand" };
    if (t.form) {
      // The sizes the crown's form carries go with its outline.
      const params: Record<string, number> = { ...t.form.params };
      if (params.widthMm! > 0) params.widthMm = Number((params.widthMm! * kb).toFixed(2));
      if (params.lengthMm! > 0) params.lengthMm = Number((params.lengthMm! * ka).toFixed(2));
      next = { ...next, form: { ...t.form, params } };
    }
    if (reshaped) next = regenerateTooth(next, { keepCorners: true });
    return neckMoved ? withGumPlanned(next, true) : next;
  });
  return { plan: { ...plan, teeth }, ka, kb };
}
