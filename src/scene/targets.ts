import { inTreatmentScope } from "../core/view";
/**
 * What the hand can take in the scene, in screen pixels: handles, bodies,
 * edges. The overlay draws from the same list the pointer tests against, so
 * what is seen is what is hit.
 */
import type { LineKey, Point, Tool, ToothDesign, ToothWay, ViewPlan } from "../core/view";
import { toothPoints, type ToothPointName } from "./toothPoints";
import { isEditLocked } from "./editScope";
import type { Camera } from "./camera";
import { toScreen } from "./camera";
import { add, curveThrough, distToPolyline, distToSegment, mul, pointInPolygon, sampleCurve, sub, norm } from "./geometry";
import { toothFrame, type ToothFrame } from "./teeth2d";
import { toPhoto } from "./camera";
import { zoneAt, type Zone } from "./toothZones";
import { canPull, PULL_COUNT } from "./toothPull";
import { seatNecksOnGum } from "./seatNecks";
import { groupBox, groupHandles, type GroupHandleRole } from "./groupScale";

export type ToothHandleRole = "width+" | "width-" | "incisal" | "cervical" | "rotate";

export type Target =
  | { readonly kind: "divider"; readonly id: "divider"; readonly fraction: number; readonly x: number; readonly y0: number; readonly y1: number; readonly knob: Point }
  | { readonly kind: "line-point"; readonly id: string; readonly key: LineKey; readonly index: number; readonly at: Point }
  | { readonly kind: "line-body"; readonly id: string; readonly key: LineKey; readonly a: Point; readonly b: Point }
  | { readonly kind: "tooth-handle"; readonly id: string; readonly fdi: number; readonly role: ToothHandleRole; readonly at: Point; readonly dir: Point }
  /** The chosen tooth: where the hand is on or about it decides what a drag does (`toothZones.ts`). */
  | { readonly kind: "tooth-zones"; readonly id: string; readonly fdi: number; readonly tooth: ToothDesign; readonly cam: Camera; readonly pull: boolean; readonly bodyOnly?: boolean; readonly lineOnly?: boolean }
  /** A point of the chosen tooth's form, or a grip on its axis (Points). */
  | { readonly kind: "tooth-point"; readonly id: string; readonly fdi: number; readonly name: ToothPointName; readonly at: Point; readonly dir?: Point;
      /** A zenith of the Gingiva stage: it moves its own margin only, up and down, by the distance dragged. */
      readonly gum?: boolean }
  /** A zone of the chosen tooth under the hand. */
  | { readonly kind: "tooth-zone"; readonly id: string; readonly fdi: number; readonly zone: Zone; readonly at: Point }
  | { readonly kind: "tooth"; readonly id: string; readonly fdi: number; readonly poly: readonly Point[] }
  /** A handle of the frame about several chosen teeth: it scales them together (`groupScale.ts`). */
  | { readonly kind: "group-handle"; readonly id: string; readonly role: GroupHandleRole; readonly fdis: readonly number[]; readonly at: Point; readonly dir: Point }
  | { readonly kind: "mouth-point"; readonly id: string; readonly index: number; readonly at: Point }
  | { readonly kind: "mouth-edge"; readonly id: string; readonly index: number; readonly poly: readonly Point[] };

export type TargetInput = {
  readonly plan: ViewPlan;
  readonly tool: Tool;
  readonly cam: Camera;
  readonly selectedTooth: number | null;
  readonly split: number | null;
  /** The visible part of the view, screen px, for placing the divider knob. */
  readonly view: { readonly w: number; readonly h: number };
  /** How the chosen tooth is taken: zones about its outline, or the points of its form. */
  readonly way?: ToothWay;
  /** The pointer is over the chosen tooth: its fine points show (Points). */
  readonly near?: boolean;
  /** The Gingiva stage: the zenith of every designed tooth is a handle (up and down the neck, sideways along the gum). */
  readonly gum?: boolean;
  /** While the lines are edited, the ones that take the hand (the stage's own); all when absent. */
  readonly lineKeys?: readonly LineKey[];
  /** Several teeth chosen together: a frame about them scales them as one. */
  readonly group?: readonly number[];
};

/** Distance of the length handle below the incisal edge, screen px. */
export const EDGE_OFFSET = 26;
/** Distance of the rotate handle beyond the zenith, screen px. */
export const ROTATE_OFFSET = 30;

export function toothHandles(frame: ToothFrame, cam: Camera): { role: ToothHandleRole; at: Point; dir: Point }[] {
  const { zenith: z, u, v, vMin, vMax, length: L } = frame;
  const mid = (vMin + vMax) / 2;
  const P = (a: number, b: number) => toScreen(cam, add(z, add(mul(u, a), mul(v, b))));
  const zen = toScreen(cam, z);
  return [
    // The sides are taken above the contacts and the edge a little below itself: the contacts,
    // the corners and the tip of the crown's form have their own points on the outline.
    { role: "width-", at: P(L * 0.36, vMin), dir: v },
    { role: "width+", at: P(L * 0.36, vMax), dir: v },
    { role: "incisal", at: add(P(L, mid), mul(norm(u), EDGE_OFFSET)), dir: u },
    { role: "cervical", at: zen, dir: u },
    { role: "rotate", at: sub(zen, mul(norm(u), ROTATE_OFFSET)), dir: v },
  ];
}

export function buildTargets(input: TargetInput): Target[] {
  const { plan, tool, cam, selectedTooth, split } = input;
  const out: Target[] = [];
  const S = (p: Point) => toScreen(cam, p);
  const photo = plan.photo;

  if (split !== null && photo) {
    const x = S({ x: split * photo.widthPx, y: 0 }).x;
    const y0 = Math.max(0, cam.y);
    const y1 = Math.min(input.view.h, cam.y + photo.heightPx * cam.s);
    // The knob sits low, over the chin rather than across the eyes or the mouth, and whole within the scene: near, the
    // divider may stand at the edge or beyond it, where a half knob was hard to take.
    const knobX = Math.min(input.view.w - 24, Math.max(24, x));
    out.push({ kind: "divider", id: "divider", fraction: split, x, y0, y1, knob: { x: knobX, y: y0 + (y1 - y0) * 0.86 } });
  }

  if (tool === "lines") {
    for (const l of plan.lines) {
      if (input.lineKeys && !input.lineKeys.includes(l.key)) continue;
      l.points.forEach((p, i) => out.push({ kind: "line-point", id: `line:${l.key}:${i}`, key: l.key, index: i, at: S(p) }));
      if (l.points.length === 2) out.push({ kind: "line-body", id: `line-body:${l.key}`, key: l.key, a: S(l.points[0]!), b: S(l.points[1]!) });
    }
  }

  // On a photograph that shows the gum a crown is seen with its neck on the gum (`seatNecks`): what is hit is what is seen.
  const seen = plan.gumLine ? new Map(seatNecksOnGum(plan.teeth, plan.gumLine).map((x) => [x.fdi, x] as const)) : null;
  const shownOf = (x: ToothDesign): ToothDesign => seen?.get(x.fdi) ?? x;
  if (tool === "teeth") {
    const box = input.group && input.group.length > 1 ? groupBox(plan, input.group) : null;
    if (box) {
      for (const h of groupHandles(box)) {
        const at = S(h.at), tip = S({ x: h.at.x + h.dir.x, y: h.at.y + h.dir.y });
        out.push({ kind: "group-handle", id: `group:${h.role}`, role: h.role, fdis: input.group!, at, dir: norm(sub(tip, at)) });
      }
    }
    const chosen = selectedTooth === null ? undefined : plan.teeth.find((x) => x.fdi === selectedTooth);
    const t = chosen && shownOf(chosen);
    if (t && inTreatmentScope(plan, t.fdi) && !isEditLocked(t)) {
      // One way: the outline is taken anywhere (`toothZones.ts`) and the points on it are taken where they stand.
      out.push({ kind: "tooth-zones", id: `tooth:${t.fdi}:zones`, fdi: t.fdi, tooth: t, cam, pull: canPull(t) });
      for (const pt of toothPoints(t, cam, !!input.near)) out.push({ kind: "tooth-point", id: `tooth:${t.fdi}:pt:${pt.name}`, fdi: t.fdi, ...pt });
    }
    // Any other designed tooth is pulled by its outline at once: the press chooses it and the pull shapes it.
    for (const each of plan.teeth) {
      const o = shownOf(each);
      if (o.fdi === t?.fdi || !inTreatmentScope(plan, o.fdi) || isEditLocked(o)) continue;
      // A body (a canine, a side tooth) is not bent, but its edge and neck still take the length.
      out.push({ kind: "tooth-zones", id: `tooth:${o.fdi}:zones`, fdi: o.fdi, tooth: o, cam, pull: canPull(o), lineOnly: true });
    }
  }

  if (input.gum) {
    for (const t of plan.teeth) {
      if (!inTreatmentScope(plan, t.fdi) || t.state === "kept" || isEditLocked(t)) continue;
      // A tooth drawn as a body has no points of its form: its zenith is the top of its frame.
      const zenith = t.outline.length === PULL_COUNT ? { name: "zenith" as const, at: toScreen(cam, shownOf(t).outline[0]!) }
        : (t.outline.length > 2 ? { name: "zenith" as const, at: toScreen(cam, toothFrame(t.outline).zenith) } : undefined);
      if (zenith) out.push({ kind: "tooth-point", id: `tooth:${t.fdi}:pt:zenith`, fdi: t.fdi, ...zenith, gum: true });
    }
  }

  if (tool === "mouth" && plan.mouthOpening.length >= 3) {
    plan.mouthOpening.forEach((p, i) => out.push({ kind: "mouth-point", id: `mouth:${i}`, index: i, at: S(p) }));
    const cubics = curveThrough(plan.mouthOpening, true);
    cubics.forEach((c, i) => out.push({ kind: "mouth-edge", id: `mouth-edge:${i}`, index: i, poly: sampleCurve([c], 10).map(S) }));
  }

  if (tool === "none" || tool === "teeth") {
    for (const t of inDrawingOrder(plan.teeth)) {
      if (!inTreatmentScope(plan, t.fdi)) continue;
      const seenT = shownOf(t);
      out.push({ kind: "tooth", id: `tooth:${t.fdi}`, fdi: t.fdi, poly: (seenT.form ? seenT.outline : sampleCurve(curveThrough(seenT.outline, true), 6)).map(S) });
    }
  }
  return out;
}

/**
 * Back teeth first, centrals last: the front tooth lies on top where they overlap. The lower row before the upper
 * one: in a closed mouth the upper teeth stand in front of the lower ones.
 */
export function inDrawingOrder<T extends { readonly fdi: number }>(teeth: readonly T[]): T[] {
  const upper = (fdi: number) => (fdi < 30 ? 1 : 0);
  return [...teeth].sort((a, b) => upper(a.fdi) - upper(b.fdi) || (b.fdi % 10) - (a.fdi % 10) || a.fdi - b.fdi);
}

export type Pointer = "mouse" | "pen" | "touch";

/** Hit radii, screen px: the drawn handle is small, the target is not. */
export const hitRadius = (pointer: Pointer) => (pointer === "touch" ? 22 : 12);
const edgeRadius = (pointer: Pointer) => (pointer === "touch" ? 14 : 7);

/**
 * The target under p. Handles win over edges, edges over bodies; among
 * handles the nearest wins; among teeth the one drawn on top (the later).
 */
export function hitTest(targets: readonly Target[], p: Point, pointer: Pointer = "mouse"): Target | null {
  const R = hitRadius(pointer);
  const E = edgeRadius(pointer);
  let best: Target | null = null;
  let bestD = Infinity;

  for (const t of targets) {
    let d = Infinity;
    if (t.kind === "divider") d = Math.hypot(p.x - t.knob.x, p.y - t.knob.y) <= 20 ? 0 : Infinity;
    else if (t.kind === "line-point" || t.kind === "mouth-point" || t.kind === "tooth-handle" || t.kind === "tooth-point" || t.kind === "group-handle") d = Math.hypot(p.x - t.at.x, p.y - t.at.y);
    // A gum zenith is taken without aiming: half as far again round it.
    if (t.kind === "tooth-point" && t.gum) d /= 1.5;
    // A fine point is taken a little closer than a main one, so that a main point beside it still wins.
    if (t.kind === "tooth-point" && FINE.has(t.name)) d += 3;
    if (d <= R && d < bestD) {
      best = t;
      bestD = d;
    }
  }
  if (best) return best;
  for (const t of targets) {
    if (t.kind !== "tooth-zones") continue;
    const zone = zoneAt(t.tooth, toPhoto(t.cam, p), t.cam.s, pointer, t.pull);
    if (zone && (!t.bodyOnly || zone.kind === "body") && (!t.lineOnly || zone.kind === "line" || !!zone.onLine)) return { kind: "tooth-zone", id: zoneId(t.fdi, zone), fdi: t.fdi, zone, at: p };
  }

  for (const t of targets) {
    if (t.kind === "mouth-edge" && distToPolyline(p, t.poly, false).d <= E) return t;
  }
  for (const t of targets) {
    if (t.kind === "divider" && Math.abs(p.x - t.x) <= E && p.y >= t.y0 && p.y <= t.y1) return t;
  }
  let lineBest: Target | null = null;
  let lineD = Infinity;
  for (const t of targets) {
    if (t.kind !== "line-body") continue;
    // The body of a straight line is the whole line across the photo.
    const d = distToInfiniteLine(p, t.a, t.b);
    if (d <= E && d < lineD) {
      lineBest = t;
      lineD = d;
    }
  }
  if (lineBest) return lineBest;
  for (let i = targets.length - 1; i >= 0; i--) {
    const t = targets[i]!;
    if (t.kind === "tooth" && pointInPolygon(p, t.poly)) return t;
  }
  return null;
}

const FINE: ReadonlySet<string> = new Set(["mHalf", "dHalf", "mRound", "dRound"]);

/** `tooth:<fdi>:<zone>`, and the outline point for the line: `tooth:11:line:57`. */
export const zoneId = (fdi: number, zone: Zone): string => `tooth:${fdi}:${zone.kind}${zone.kind === "line" ? `:${zone.index ?? 0}` : ""}`;

/** The zone a target id names (`zoneId`), or null. */
export function parseZoneId(id: string | null | undefined): { fdi: number; zone: Zone } | null {
  const m = /^tooth:(\d+):(line|side-m|side-d|edge|neck|tilt|body|turn)(?::(\d+))?$/.exec(id ?? "");
  if (!m) return null;
  return { fdi: Number(m[1]), zone: { kind: m[2] as Zone["kind"], ...(m[3] !== undefined ? { index: Number(m[3]) } : {}) } };
}

function distToInfiniteLine(p: Point, a: Point, b: Point): number {
  const d = sub(b, a);
  const l = Math.hypot(d.x, d.y);
  if (l < 1e-9) return distToSegment(p, a, b).d;
  return Math.abs((p.x - a.x) * d.y - (p.y - a.y) * d.x) / l;
}
