/**
 * Edits of the plan made by hand in the scene, as pure functions. Every edit
 * is computed from the plan as it was when the gesture began, so a gesture is
 * one edit however many frames it lasts.
 */
import type { EditScope, FaceLine, LineKey, Point, ToothDesign, ViewPlan } from "../core/view";
import { add, cross, dist, dot, mul, norm, reflectVector, rotate, sub } from "./geometry";
import { isEditLocked, resolveEditTargets } from "./editScope";
import { toothFrame, type ToothFrame } from "./teeth2d";
import { regenerateTooth } from "./crownSkeleton";
import { LAYOUT, toothBox } from "./crownShape";

export type ToothEdit =
  | { readonly kind: "move"; readonly d: Point }
  /** Width about a fixed line along the axis: the axis itself, or one side held still. */
  | { readonly kind: "width"; readonly k: number; readonly hold?: "axis" | "vMin" | "vMax" }
  | { readonly kind: "length"; readonly k: number; readonly anchor: "cervical" | "incisal" }
  | { readonly kind: "rotate"; readonly a: number }
  /** Turned about its zenith: the edge swings, the neck stays (radians, + clockwise on the photo). */
  | { readonly kind: "tilt"; readonly a: number };

/** Smallest tooth side, photo px, so a tooth can't be squashed to nothing. */
const MIN_SIDE = 3;

export function applyToothEdit(outline: readonly Point[], edit: ToothEdit, frame: ToothFrame = toothFrame(outline)): Point[] {
  const { zenith: z, u, v } = frame;
  switch (edit.kind) {
    case "move":
      return outline.map((p) => add(p, edit.d));
    case "width": {
      const k = Math.max(MIN_SIDE / Math.max(frame.width, 1e-6), edit.k);
      const c = edit.hold === "vMin" ? frame.vMin : edit.hold === "vMax" ? frame.vMax : 0;
      return outline.map((p) => {
        const d = sub(p, z);
        const a = dot(d, u);
        const b = c + (dot(d, v) - c) * k;
        return { x: z.x + u.x * a + v.x * b, y: z.y + u.y * a + v.y * b };
      });
    }
    case "length": {
      const L = frame.length;
      const k = Math.max(MIN_SIDE / Math.max(L, 1e-6), edit.k);
      return outline.map((p) => {
        const d = sub(p, z);
        const t = dot(d, u);
        const b = dot(d, v);
        const a = edit.anchor === "cervical" ? t * k : L - (L - t) * k;
        return { x: z.x + u.x * a + v.x * b, y: z.y + u.y * a + v.y * b };
      });
    }
    case "rotate":
      return outline.map((p) => rotate(p, frame.centre, edit.a));
    case "tilt":
      return outline.map((p) => rotate(p, frame.zenith, edit.a));
  }
}

/** The same change seen in a mirror whose axis has direction `axis`. */
export function mirrorToothEdit(edit: ToothEdit, axis: Point): ToothEdit {
  switch (edit.kind) {
    case "move":
      return { kind: "move", d: reflectVector(edit.d, axis) };
    case "rotate":
      return { kind: "rotate", a: -edit.a };
    case "tilt":
      return { kind: "tilt", a: -edit.a };
    case "width":
      // The twin's frame is mirrored: its held side is the other one.
      return { ...edit, hold: edit.hold === "vMin" ? "vMax" : edit.hold === "vMax" ? "vMin" : edit.hold };
    default:
      return edit;
  }
}

/** Direction of the facial midline (pointing down), or straight down without one. */
export function midlineAxis(plan: ViewPlan): Point {
  const m = plan.lines.find((l) => l.key === "midline");
  if (m && m.points.length >= 2) {
    const a = m.points[0]!;
    const b = m.points[m.points.length - 1]!;
    const d = norm(sub(b, a));
    if (d.x !== 0 || d.y !== 0) return d.y < 0 ? { x: -d.x, y: -d.y } : d;
  }
  return { x: 0, y: 1 };
}

/** Apply one gesture to the editable targets; pair changes reflect about the facial midline. */
export function editTooth(plan: ViewPlan, fdi: number, edit: ToothEdit, scope: EditScope | boolean): ViewPlan {
  const selection: EditScope = typeof scope === "boolean" ? { kind: scope ? "pair" : "single" } : scope;
  const { affected } = resolveEditTargets(plan, fdi, selection);
  if (!affected.length) return plan;
  const reflected = selection.kind === "pair" ? mirrorToothEdit(edit, midlineAxis(plan)) : null;
  const teeth = plan.teeth.map((tooth): ToothDesign => {
    if (!affected.includes(tooth.fdi)) return tooth;
    const edited: ToothDesign = { ...tooth, outline: applyToothEdit(tooth.outline, tooth.fdi !== fdi && reflected ? reflected : edit), origin: "hand" };
    // A new width is a new proportion: the crown is generated again under the
    // skeleton it carries (a canine or premolar turns along the arch rather
    // than being squeezed). Moves, lengths and turns carry the crown as it is.
    return edit.kind === "width" ? regenerateTooth(edited, { keepCorners: true }) : edited;
  });
  return { ...plan, teeth };
}

/** The neighbour on a side of a tooth in its row (mesial of a central is the other central), or null. */
export function neighbourOf(fdi: number, side: "mesial" | "distal"): number | null {
  const q = Math.floor(fdi / 10), i = fdi % 10;
  if (side === "mesial") return i === 1 ? (q % 2 === 1 ? q + 1 : q - 1) * 10 + 1 : q * 10 + i - 1;
  return i < 8 ? q * 10 + i + 1 : null;
}

/**
 * One side of a tooth moved out (+) or in (−) by `amount` photo px, the other
 * side held. The twin follows as a mirror image when the scope says so,
 * except at the midline, where the two centrals share one contact. With
 * `linked`, the neighbour on that side gives way: its touching side moves
 * with the contact, its far side stays, so the two still meet at one point.
 */
export function widenSide(plan: ViewPlan, fdi: number, side: "mesial" | "distal", amount: number, scope: EditScope | boolean, linked = true): ViewPlan {
  const tooth = plan.teeth.find((t) => t.fdi === fdi);
  if (!tooth) return plan;
  const box = toothBox(tooth);
  if (!(box.width > 1e-6)) return plan;
  // The mesial side is vMax where mesial is towards v.
  const movingMax = (side === "mesial") === (box.ms > 0);
  const k = Math.max(0.05, (box.width + amount) / box.width);
  const atMidline = side === "mesial" && fdi % 10 === 1;
  const own: EditScope | boolean = atMidline ? false : scope;
  let next = editTooth(plan, fdi, { kind: "width", k, hold: movingMax ? "vMin" : "vMax" }, own);
  if (!linked || next === plan) return next;
  const selection: EditScope = typeof own === "boolean" ? { kind: own ? "pair" : "single" } : own;
  const { affected } = resolveEditTargets(plan, fdi, selection);
  for (const id of affected) {
    const after = next.teeth.find((t) => t.fdi === id);
    if (!after) continue;
    const nf = neighbourOf(id, side);
    if (nf === null || affected.includes(nf)) continue;
    const first = next.teeth.find((t) => t.fdi === nf);
    if (!first || isEditLocked(first) || first.outline.length < 3 || !inRow(next, nf)) continue;
    const nside: "mesial" | "distal" = side === "mesial" && id % 10 === 1 ? "mesial" : side === "mesial" ? "distal" : "mesial";
    // The neighbour's touching side goes to the edited tooth's contact: the two meet at one point, without a gap
    // and without one standing over the other. Its far side stays; a regenerated side lands within a step or two.
    const target = contactPoint(after, side);
    for (let round = 0; round < 4; round++) {
      const nb = next.teeth.find((t) => t.fdi === nf)!;
      const nbox = toothBox(nb);
      const nMax = (nside === "mesial") === (nbox.ms > 0);
      const outward = mul(nbox.v, nMax ? 1 : -1);
      const amount = dot(sub(target, contactPoint(nb, nside)), outward);
      if (Math.abs(amount) < 0.05) break;
      const nk = Math.max(0.05, (nbox.width + amount) / nbox.width);
      next = editTooth(next, nf, { kind: "width", k: nk, hold: nMax ? "vMin" : "vMax" }, false);
    }
  }
  return next;
}

/** Where a tooth touches its neighbour on a side: the contact of a generated crown, else its side at the contacts' level. */
function contactPoint(tooth: ToothDesign, side: "mesial" | "distal"): Point {
  if (tooth.outline.length === LAYOUT.count) return tooth.outline[side === "mesial" ? LAYOUT.mesialContact : LAYOUT.distalContact]!;
  const b = toothBox(tooth);
  const max = (side === "mesial") === (b.ms > 0);
  return add(b.zenith, add(mul(b.v, max ? b.vMax : b.vMin), mul(b.u, b.length * 0.7)));
}

const inRow = (plan: ViewPlan, fdi: number) => (plan.treatmentFdis?.some((id) => id === fdi) ?? true);

/** Signed angle from a to b, radians. */
export const angleBetween = (a: Point, b: Point): number => Math.atan2(cross(a, b), dot(a, b));

/**
 * Tilt of a tooth's long axis against the midline, degrees; + when the incisal edge of an upper tooth leans to the
 * photo's right. A lower tooth's long axis runs the other way (its edge is up): its tilt is the same line's, and the
 * same turn of the tooth has the same sign (read whole, a lower tooth standing upright had a tilt of 180°).
 */
export function toothTiltDeg(frame: ToothFrame, axis: Point): number {
  const deg = (-angleBetween(axis, frame.u) * 180) / Math.PI;
  return deg > 90 ? deg - 180 : deg < -90 ? deg + 180 : deg;
}

// Lines ---------------------------------------------------------------------

export function moveLinePoint(plan: ViewPlan, key: LineKey, index: number, to: Point): ViewPlan {
  return {
    ...plan,
    lines: plan.lines.map((l): FaceLine => (l.key === key ? { ...l, origin: "hand", points: l.points.map((p, i) => (i === index ? to : p)) } : l)),
  };
}

export function moveLine(plan: ViewPlan, key: LineKey, d: Point): ViewPlan {
  return {
    ...plan,
    lines: plan.lines.map((l): FaceLine => (l.key === key ? { ...l, origin: "hand", points: l.points.map((p) => add(p, d)) } : l)),
  };
}

// Mouth opening -------------------------------------------------------------

export function moveMouthPoint(plan: ViewPlan, index: number, to: Point): ViewPlan {
  return { ...plan, mouthOpeningOrigin: "hand", mouthOpening: plan.mouthOpening.map((p, i) => (i === index ? to : p)) };
}

/** Insert a point after `index` (on the edge from `index` to the next). */
export function insertMouthPoint(plan: ViewPlan, index: number, at: Point): ViewPlan {
  const pts = [...plan.mouthOpening];
  pts.splice(index + 1, 0, at);
  return { ...plan, mouthOpeningOrigin: "hand", mouthOpening: pts };
}

/** Remove a point; the opening never goes below three. */
export function removeMouthPoint(plan: ViewPlan, index: number): ViewPlan {
  if (plan.mouthOpening.length <= 3) return plan;
  return { ...plan, mouthOpeningOrigin: "hand", mouthOpening: plan.mouthOpening.filter((_, i) => i !== index) };
}

export const moved = (a: Point, b: Point): number => dist(a, b);

/** Scale the incisal length of every designed tooth anchored at its gingival zenith. */
export function scaleArchLength(plan: ViewPlan, factor: number): ViewPlan {
  if (!(factor > 0.5 && factor < 1.8) || factor === 1) return plan;
  const teeth = plan.teeth.map((tooth): ToothDesign => {
    if (isEditLocked(tooth)) return tooth;
    const outline = applyToothEdit(tooth.outline, { kind: "length", k: factor, anchor: "cervical" });
    const form = tooth.form
      ? {
          ...tooth.form,
          params: {
            ...tooth.form.params,
            ...(tooth.form.params.lengthMm ? { lengthMm: Number((tooth.form.params.lengthMm * factor).toFixed(2)) } : {}),
          },
        }
      : undefined;
    return { ...tooth, outline, ...(form ? { form } : {}), origin: "hand" };
  });
  return { ...plan, teeth };
}
