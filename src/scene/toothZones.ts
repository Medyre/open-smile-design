/**
 * Where the hand is on the chosen tooth decides what a drag does; nothing is
 * drawn on the tooth to take. The zones, in screen pixels about its outline:
 *
 * - on the line: that piece of the outline is pulled (`toothPull.ts`);
 * - just outside a side: the width of that side; under the edge: the length
 *   at the edge; above the neck: the length at the neck; outside a corner:
 *   the tilt about the neck;
 * - inside: the tooth moves; inside with ⌘ (Ctrl): it turns about its long
 *   axis (sideways) or inclines to the lip (up and down).
 *
 * The part a drag will move is lit before the press (`zoneHighlight`).
 */
import type { Point, ToothDesign } from "../core/view";
import { curveThrough, distToPolyline, pointInPolygon, sampleCurve } from "./geometry";
import { toBoxNormal, toothBox, type ToothBox } from "./crownShape";
import { localReach, localWeights } from "./toothPull";

export type ZoneKind = "line" | "side-m" | "side-d" | "edge" | "neck" | "tilt" | "body" | "turn";
export type Zone = {
  readonly kind: ZoneKind;
  /** The outline point nearest the press, for "line". */
  readonly index?: number;
  /** Taken on the drawn line itself (the middle of the edge or the neck), not in the band beside it. */
  readonly onLine?: boolean;
};

export type PointerKind = "mouse" | "pen" | "touch";
/** Within this of the drawn line, screen px, the line itself is taken. */
export const lineReach = (pointer: PointerKind) => (pointer === "touch" ? 12 : 7);
/** Out to this from the line, screen px, the side, the edge, the neck or the corner is taken. */
export const bandReach = (pointer: PointerKind) => (pointer === "touch" ? 34 : 24);
/** Half the middle stretch of the edge and of the neck, in box units of the tooth, that a pull on the line lengthens by. */
const MIDDLE_STRETCH = 0.17;

/** The outline as it is drawn and hit: a generated outline is its own polygon, any other is smooth through its points. */
export function drawnOutline(tooth: ToothDesign): Point[] {
  return tooth.form ? [...tooth.outline] : sampleCurve(curveThrough(tooth.outline, true), 6);
}

/**
 * The zone under a point (photo px) of a tooth, or null when the point is
 * too far from it. `scale` is screen px per photo px; `pull` whether the line
 * itself can be pulled (a generated crown).
 */
export function zoneAt(tooth: ToothDesign, p: Point, scale: number, pointer: PointerKind, pull: boolean): Zone | null {
  const poly = drawnOutline(tooth);
  if (poly.length < 3) return null;
  const near = distToPolyline(p, poly, true);
  const dPx = near.d * scale;
  if (dPx <= lineReach(pointer)) {
    // The middle stretch of the incisal edge, and of the neck under the zenith, take the length (the whole edge or
    // neck is lit); the rest of the line, a corner or a side, bends that piece of the form.
    const b = toBoxNormal(toothBox(tooth), p);
    if (Math.abs(b.x) < MIDDLE_STRETCH && b.y > 0.75) return { kind: "edge", onLine: true };
    if (Math.abs(b.x) < MIDDLE_STRETCH && b.y < 0.25) return { kind: "neck", onLine: true };
    // A tooth drawn as a body (a canine, a side tooth) takes the length at its edge and neck but is not bent.
    if (pull) return { kind: "line", index: near.t < 0.5 ? near.index : (near.index + 1) % poly.length };
  }
  if (pointInPolygon(p, poly)) return { kind: "body" };
  if (dPx > bandReach(pointer)) return null;
  // Beside a side of a tooth that can be pulled nothing whole-tooth is taken: the side is shaped where the hand
  // takes it, on the line (a whole side's width was "the line for pulling half the tooth").
  const kind = outsideKind(toBoxNormal(toothBox(tooth), p));
  return pull && (kind === "side-m" || kind === "side-d") ? null : { kind };
}

/** Outside the outline: which part of the tooth a point beside it is beside (box coordinates, mesial +). */
function outsideKind(b: Point): ZoneKind {
  if (b.y < 0.2) return "neck";
  if (b.y > 0.8 && Math.abs(b.x) < 0.3) return "edge";
  if (b.y <= 0.78) return b.x > 0 ? "side-m" : "side-d";
  return "tilt";
}

/** For each point of the drawn outline, how much of a zone's drag it takes (0..1). */
export function zoneWeights(tooth: ToothDesign, zone: Zone, _sigmaPx = 0): number[] {
  const poly = drawnOutline(tooth);
  const box = toothBox(tooth);
  // A pull on the line moves only its short stretch (`localReach`), lit exactly as far as it moves.
  if (zone.kind === "line") return localWeights(poly, zone.index ?? 0, localReach(tooth));
  return poly.map((q) => (inPart(zone.kind, toBoxNormal(box, q)) ? 1 : 0));
}

function inPart(kind: ZoneKind, b: Point): boolean {
  switch (kind) {
    case "edge": return b.y > 0.8 && Math.abs(b.x) < 0.42;
    case "neck": return b.y < 0.3;
    case "side-m": return b.x > 0.2 && b.y > 0.12 && b.y < 0.92;
    case "side-d": return b.x < -0.2 && b.y > 0.12 && b.y < 0.92;
    default: return true;
  }
}

/** The pieces of the outline (photo px) a zone lights: runs of points that take at least `min` of the drag. */
export function zoneRuns(tooth: ToothDesign, zone: Zone, sigmaPx: number, min = zone.kind === "line" ? 0.5 : 0.2): Point[][] {
  const poly = drawnOutline(tooth);
  const w = zoneWeights(tooth, zone, sigmaPx);
  const runs: Point[][] = [];
  let cur: Point[] | null = null;
  // Start where the outline is not lit, so a lit run that crosses the first point stays whole.
  let start = w.findIndex((x) => x < min);
  if (start < 0) return [[...poly, poly[0]!]];
  for (let k = 0; k <= poly.length; k++) {
    const i = (start + k) % poly.length;
    if (w[i]! >= min) (cur ??= []).push(poly[i]!);
    else if (cur) { runs.push(cur); cur = null; }
  }
  if (cur) runs.push(cur);
  return runs;
}

export type { ToothBox };
