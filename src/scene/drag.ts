/**
 * What a drag of one target does to the plan, as a pure function of where the
 * gesture began and where the hand is now (both in the photo frame). Arrow
 * keys use the same function with a small step.
 */
import { measuredMmPerPx, type EditScope, type Point, type ViewPlan } from "../core/view";
import { dot, sub } from "./geometry";
import { angleBetween, editTooth, midlineAxis, moveLine, moveLinePoint, moveMouthPoint, toothTiltDeg, widenSide, type ToothEdit } from "./edit";
import { handPoseOf, HAND_POSE_LIMITS, toothBox } from "./crownShape";
import { morphSingleTooth } from "./designCrowns";
import { applyScopedEdit } from "./editScope";
import { canPull, outwardNormals, pullAtBox, pullLineBox, pullPointBox, toToothBox } from "./toothPull";
import { POINT_INDEX, type ToothPointName } from "./toothPoints";
import { dragGingivalZenith } from "./fitGingivalMargins";
import { scaleGroup } from "./groupScale";

/** Screen px of the reach of a pulled piece of outline (its gaussian's sigma): nearer picture, finer piece. */
export const PULL_REACH_PX = 26;
import { toothFrame } from "./teeth2d";
import type { Target } from "./targets";
import { gumPlanned, seatNecksOnGum, withGumPlanned } from "./seatNecks";

/** The teeth whose neck a drag moved have their gum planned by hand: their neck stands where the hand put it, not on the photograph's gum (`seatNecks`). */
function planGum(before: ViewPlan, r: DragResult): DragResult {
  if (r.plan === before) return r;
  const was = new Map(before.teeth.map((t) => [t.fdi, t]));
  return { ...r, plan: { ...r.plan, teeth: r.plan.teeth.map((t) => (was.get(t.fdi) !== t ? withGumPlanned(t, true) : t)) } };
}

/**
 * The plan with a tooth and its twin as they are seen, their necks on the gum (`seatNecks`), where the gum over them
 * was not planned yet: a neck taken by the hand starts where it is seen, not where the design last left it.
 */
function seenNecks(plan: ViewPlan, fdi: number): ViewPlan {
  if (!plan.gumLine) return plan;
  const ids = new Set([fdi, mirrorFdiOf(fdi)]);
  if (!plan.teeth.some((t) => ids.has(t.fdi) && !gumPlanned(t))) return plan;
  const seen = new Map(seatNecksOnGum(plan.teeth, plan.gumLine).map((t) => [t.fdi, t] as const));
  return { ...plan, teeth: plan.teeth.map((t) => (ids.has(t.fdi) && !gumPlanned(t) ? seen.get(t.fdi) ?? t : t)) };
}

export type DragStart = {
  readonly target: Target;
  readonly plan: ViewPlan;
  /** Where the hand took the target, photo px. */
  readonly start: Point;
  /** Screen px per photo px at the press (degrees per pixel of the hand, the reach of a pull). */
  readonly scale?: number;
  /** What a gesture decides once and keeps: the direction a turn locked to. */
  readonly memo?: { axis?: "x" | "y" };
};

export type DragResult = {
  readonly plan: ViewPlan;
  /** The length to show beside the drag, or null. */
  readonly measure: { readonly at: Point; readonly text: string } | null;
};

/**
 * A length beside a drag. Until the photograph is measured (the real width of 11) its scale is an assumption, and
 * the length is said to be one: «≈ 0.8 mm».
 */
export const formatMm = (px: number, plan: Pick<ViewPlan, "mmPerPx" | "scaleApproximate" | "scaleCalibrated">): string | null =>
  plan.mmPerPx === null ? null : `${measuredMmPerPx(plan) === null ? "≈ " : ""}${(Math.abs(px) * plan.mmPerPx).toFixed(1)} mm`;

export const formatDeg = (deg: number): string => `${deg.toFixed(1)}°`;

export function dragResult(s: DragStart, cur: Point, mirrored: EditScope | boolean): DragResult {
  const { target: t, plan } = s;
  const d = sub(cur, s.start);
  const shift = Math.hypot(d.x, d.y);
  if (shift === 0) return { plan, measure: null };
  const withMm = (at: Point, px: number) => {
    const text = formatMm(px, plan);
    return text ? { at, text } : null;
  };

  switch (t.kind) {
    case "line-point": {
      const line = plan.lines.find((l) => l.key === t.key);
      const from = line?.points[t.index];
      if (!from) return { plan, measure: null };
      const to = { x: from.x + d.x, y: from.y + d.y };
      return { plan: moveLinePoint(plan, t.key, t.index, to), measure: withMm(to, shift) };
    }
    case "line-body":
      return { plan: moveLine(plan, t.key, d), measure: withMm(cur, shift) };
    case "mouth-point": {
      const from = plan.mouthOpening[t.index];
      if (!from) return { plan, measure: null };
      const to = { x: from.x + d.x, y: from.y + d.y };
      return { plan: moveMouthPoint(plan, t.index, to), measure: withMm(to, shift) };
    }
    case "tooth":
      return { plan: editTooth(plan, t.fdi, { kind: "move", d }, mirrored), measure: withMm(cur, shift) };
    case "tooth-zone":
      return zoneDrag(s, t.fdi, t.zone.kind, cur, d, mirrored);
    case "group-handle": {
      const r = scaleGroup(plan, t.fdis, t.role, d);
      const k = t.role.length === 2 || t.role === "n" || t.role === "s" ? r.ka : r.kb;
      return { plan: r.plan, measure: { at: cur, text: `${Math.round(k * 100)} %` } };
    }
    case "tooth-point":
      // A gum zenith moves its own margin only, where the hand takes it (up, down and sideways over the crown), no twin.
      if (t.gum) {
        if (plan.teeth.find((tooth) => tooth.fdi === t.fdi)?.pose3d) return zoneDrag(s, t.fdi, "neck", cur, d, false);
        const next = dragGingivalZenith(plan, t.fdi, d);
        return { plan: next, measure: next === plan ? null : withMm(cur, shift) };
      }
      return pointDrag(s, t.fdi, t.name, cur, d, mirrored, t.dir);
    case "tooth-handle": {
      const tooth = plan.teeth.find((x) => x.fdi === t.fdi);
      if (!tooth) return { plan, measure: null };
      const f = toothFrame(tooth.outline);
      let edit: ToothEdit;
      let size: number;
      switch (t.role) {
        case "width+":
        case "width-": {
          // The taken side follows the hand; the other side stays where it is.
          const plus = t.role === "width+";
          const k = f.width > 1e-6 ? Math.max(0.05, (f.width + (plus ? 1 : -1) * dot(d, f.v)) / f.width) : 1;
          edit = { kind: "width", k, hold: plus ? "vMin" : "vMax" };
          size = f.width * k;
          break;
        }
        case "incisal": {
          const k = Math.max(0.05, (f.length + dot(d, f.u)) / f.length);
          edit = { kind: "length", k, anchor: "cervical" };
          size = f.length * k;
          break;
        }
        case "cervical": {
          const k = Math.max(0.05, (f.length - dot(d, f.u)) / f.length);
          edit = { kind: "length", k, anchor: "incisal" };
          size = f.length * k;
          break;
        }
        case "rotate": {
          const a = angleBetween(sub(s.start, f.centre), sub(cur, f.centre));
          edit = { kind: "rotate", a };
          const next = editTooth(plan, t.fdi, edit, mirrored);
          const nt = next.teeth.find((x) => x.fdi === t.fdi)!;
          const tilt = toothTiltDeg(toothFrame(nt.outline), midlineAxis(plan));
          return { plan: next, measure: { at: cur, text: formatDeg(tilt) } };
        }
      }
      const r: DragResult = { plan: editTooth(plan, t.fdi, edit, mirrored), measure: withMm(cur, size) };
      return t.role === "cervical" ? planGum(plan, r) : r;
    }
    default:
      return { plan, measure: null };
  }
}

const mirrorFdiOf = (fdi: number) => (Math.floor(fdi / 10) % 2 === 1 ? fdi + 10 : fdi - 10);

/** How far along the outline a point of the form takes its neighbours, box widths (`toothPoints.ts`). */
const POINT_REACH: Readonly<Partial<Record<ToothPointName, number>>> = {
  zenith: 0.28, mContact: 0.12, dContact: 0.12, mCorner: 0.11, dCorner: 0.11, edge: 0.16, mHalf: 0.1, dHalf: 0.1, mLine: 0.24, dLine: 0.24, mRound: 0.045, dRound: 0.045,
};

/**
 * A point of the form or a grip dragged (the Points way). The bigger points do
 * what the zones of the Outline way do — the neck, the width of a side with its
 * neighbour, the length at the edge, the tilt, the turn — and what is left of
 * their movement, and every fine point, pulls the outline there.
 */
function pointDrag(s: DragStart, fdi: number, name: ToothPointName, cur: Point, d: Point, scope: EditScope | boolean, dir?: Point): DragResult {
  const { plan } = s;
  const tooth = plan.teeth.find((x) => x.fdi === fdi);
  if (!tooth) return { plan, measure: null };
  if (name === "cusp") return zoneDrag(s, fdi, "edge", cur, d, scope);
  if (name === "tilt" || name === "turn") return zoneDrag(s, fdi, name, cur, d, scope);
  // A point on the outline goes where the hand goes, as the outline taken between points does (`pullAtBox`): one
  // rule for every point, no point that widens, lengthens or bends along a normal instead.
  const at = POINT_INDEX[name];
  if (at !== undefined && name !== "zenith") {
    if (!canPull(tooth)) return { plan, measure: null };
    const box = toToothBox(tooth, d);
    const selection: EditScope = typeof scope === "boolean" ? { kind: scope ? "pair" : "single" } : scope;
    const next = applyScopedEdit(plan, fdi, selection, (w, id) => ({ ...w, teeth: w.teeth.map((t) => (t.fdi === id ? pullAtBox(t, at, box) : t)) }));
    const text = formatMm(Math.hypot(d.x, d.y), plan);
    return { plan: next, measure: text ? { at: cur, text } : null };
  }
  const f = toothFrame(tooth.outline);
  const along = dot(d, f.u), across = dot(d, f.v);
  const dU = { x: f.u.x * along, y: f.u.y * along }, dV = { x: f.v.x * across, y: f.v.y * across };
  const selection: EditScope = typeof scope === "boolean" ? { kind: scope ? "pair" : "single" } : scope;
  const i = POINT_INDEX[name === "mRound" ? "mCorner" : name === "dRound" ? "dCorner" : name] ?? 0;
  const reach = POINT_REACH[name] ?? 0.1;
  // The rest of a movement, as a pull of the point on every member of the scope (box units mirror for the twin).
  const pullRest = (working: ViewPlan, photoD: Point): ViewPlan => {
    // A tooth drawn as a body is not bent: only the part of a movement the zone takes (its length) applies.
    if (Math.hypot(photoD.x, photoD.y) < 1e-9 || !canPull(tooth)) return working;
    const box = toToothBox(tooth, photoD);
    return applyScopedEdit(working, fdi, selection, (w, id) => ({ ...w, teeth: w.teeth.map((t) => (t.fdi === id ? pullPointBox(t, i, box, reach) : t)) }));
  };
  const withMm = (px: number, signed = false) => {
    const text = formatMm(px, plan);
    return text ? { at: cur, text: signed ? text.replace(/^(≈ )?/, `$1${px >= 0 ? "+" : "−"}`) : text } : null;
  };
  switch (name) {
    case "zenith": {
      const r = zoneDrag(s, fdi, "neck", cur, dU, scope);
      return planGum(plan, { plan: pullRest(r.plan, dV), measure: r.measure });
    }
    case "edge": {
      const r = zoneDrag(s, fdi, "edge", cur, dU, scope);
      return { plan: pullRest(r.plan, dV), measure: r.measure };
    }
    case "mContact":
    case "dContact": {
      const r = zoneDrag(s, fdi, name === "mContact" ? "side-m" : "side-d", cur, dV, scope);
      return { plan: pullRest(r.plan, dU), measure: r.measure };
    }
    case "mCorner":
    case "dCorner":
      return { plan: pullRest(plan, d), measure: withMm(Math.hypot(d.x, d.y)) };
    case "mHalf":
    case "dHalf":
      return { plan: pullRest(plan, dU), measure: withMm(along, true) };
    case "mLine":
    case "dLine": {
      const normal = outwardNormals(tooth.outline)[i];
      if (!normal) return { plan, measure: null };
      const amount = dot(d, normal);
      const next = applyScopedEdit(plan, fdi, selection, (w, id) => ({
        ...w, teeth: w.teeth.map((t) => (t.fdi === id ? pullLineBox(t, i, amount / Math.max(1e-9, f.width), reach) : t)),
      }));
      return { plan: next, measure: withMm(amount, true) };
    }
    case "mRound":
    case "dRound": {
      // In along the corner's bisector: a rounder corner (the bisector as seen on the screen).
      const k = s.scale ?? 1;
      const inward = dir ? (d.x * k * dir.x + d.y * k * dir.y) / k : 0;
      const centre = f.centre, corner = tooth.outline[i]!;
      const toward = Math.hypot(centre.x - corner.x, centre.y - corner.y) || 1;
      const photoD = { x: ((centre.x - corner.x) / toward) * inward, y: ((centre.y - corner.y) / toward) * inward };
      return { plan: pullRest(plan, photoD), measure: withMm(inward, true) };
    }
  }
  return { plan, measure: null };
}

/** Degrees of turn per screen px of the hand sideways, and of inclination per px up or down. */
const TURN_PER_PX = 0.25, TORQUE_PER_PX = 0.15;

function zoneDrag(s: DragStart, fdi: number, kind: string, cur: Point, d: Point, scope: EditScope | boolean): DragResult {
  const { plan } = s;
  const tooth = plan.teeth.find((x) => x.fdi === fdi);
  if (!tooth) return { plan, measure: null };
  const f = toothFrame(tooth.outline);
  const withMm = (px: number) => { const text = formatMm(px, plan); return text ? { at: cur, text } : null; };
  switch (kind) {
    case "line": {
      // The outline taken where the hand took it goes where the hand goes; on either side it follows smoothly
      // (`pullAtBox`), on the twin mirrored. No piece of it is drawn apart to be taken (// "just dumb that there is a line here; pull by the outline, or by points").
      const i = (s.target.kind === "tooth-zone" ? s.target.zone.index : 0) ?? 0;
      if (!canPull(tooth)) return { plan, measure: null };
      const box = toToothBox(tooth, d);
      const selection: EditScope = typeof scope === "boolean" ? { kind: scope ? "pair" : "single" } : scope;
      const next = applyScopedEdit(plan, fdi, selection, (working, id) => ({
        ...working,
        teeth: working.teeth.map((t) => (t.fdi === id ? pullAtBox(t, i, box) : t)),
      }));
      return { plan: next, measure: withMm(Math.hypot(d.x, d.y)) };
    }
    case "body": {
      // The two centrals of a pair move together sideways (the midline goes with them) and mirror up and down.
      const pairOfCentrals = fdi % 10 === 1 && (scope === true || (typeof scope === "object" && scope.kind === "pair"));
      const next = pairOfCentrals
        ? editTooth(editTooth(plan, fdi, { kind: "move", d }, false), mirrorFdiOf(fdi), { kind: "move", d }, false)
        : editTooth(plan, fdi, { kind: "move", d }, scope);
      return { plan: next, measure: withMm(Math.hypot(d.x, d.y)) };
    }
    case "side-m":
    case "side-d": {
      const box = toothBox(tooth);
      const mesial = kind === "side-m";
      // Out is towards the side taken: mesial is +v where mesial is the photo's right.
      const out = (mesial ? 1 : -1) * box.ms;
      const amount = out * dot(d, f.v);
      return { plan: widenSide(plan, fdi, mesial ? "mesial" : "distal", amount, scope), measure: withMm(f.width + amount) };
    }
    case "edge": {
      const k = Math.max(0.05, (f.length + dot(d, f.u)) / f.length);
      return { plan: editTooth(plan, fdi, { kind: "length", k, anchor: "cervical" }, scope), measure: withMm(f.length * k) };
    }
    case "neck": {
      // From the neck as it is seen (on the gum), and from then on the gum over it is planned.
      const base = seenNecks(plan, fdi);
      const g = toothFrame(base.teeth.find((x) => x.fdi === fdi)!.outline);
      const k = Math.max(0.05, (g.length - dot(d, g.u)) / g.length);
      return planGum(base, { plan: editTooth(base, fdi, { kind: "length", k, anchor: "incisal" }, scope), measure: withMm(g.length * k) });
    }
    case "tilt": {
      const a = angleBetween(sub(s.start, f.zenith), sub(cur, f.zenith));
      const next = editTooth(plan, fdi, { kind: "tilt", a }, scope);
      const nt = next.teeth.find((x) => x.fdi === fdi)!;
      return { plan: next, measure: { at: cur, text: formatDeg(toothTiltDeg(toothFrame(nt.outline), midlineAxis(plan))) } };
    }
    case "turn": {
      const k = s.scale ?? 1;
      const dx = d.x * k, dy = d.y * k;
      const memo = s.memo ?? {};
      if (!memo.axis && Math.hypot(dx, dy) > 6) memo.axis = Math.abs(dx) >= Math.abs(dy) ? "x" : "y";
      if (!memo.axis) return { plan, measure: null };
      const box = toothBox(tooth);
      // Sideways towards distal turns the distal side back (as the arch does); up leans the crown to the lip.
      const delta = memo.axis === "x" ? -box.ms * dot({ x: dx, y: dy }, f.v) * TURN_PER_PX : -dy * TORQUE_PER_PX;
      const field = memo.axis === "x" ? "turnDeg" : "torqueDeg";
      const selection: EditScope = typeof scope === "boolean" ? { kind: scope ? "pair" : "single" } : scope;
      const next = applyScopedEdit(plan, fdi, selection, (working, id) => {
        const t = working.teeth.find((x) => x.fdi === id);
        if (!t) return working;
        const limit = HAND_POSE_LIMITS[field];
        const value = Math.max(-limit, Math.min(limit, handPoseOf(t)[field] + delta));
        return morphSingleTooth(working, id, { [field]: value });
      });
      const shown = handPoseOf(next.teeth.find((x) => x.fdi === fdi) ?? tooth)[field];
      return { plan: next, measure: { at: cur, text: `${shown > 0 ? "+" : ""}${shown}°` } };
    }
  }
  return { plan, measure: null };
}
