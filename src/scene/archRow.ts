/**
 * The arch (`src/arch`) applied to a designed row: the teeth from the canine back placed where the
 * arch seen by the camera puts them, turned as it turns them, behind their mesial neighbours.
 *
 * - `archCrownWidths`: the real widths of the crowns the design uses (the library's real-size
 *   crowns), for the arch to lay them by.
 * - `placeRowByArch`: a row laid anew (the proposal on a portrait).
 * - `followArch`: after an edit of a front tooth, the back teeth no hand has set follow the arch
 *   again, in the same history step as the edit.
 */
import type { ToothDesign, ViewPlan } from "../core/view";
import { placeByArch, type MeasuredTooth, type RowAnchors } from "../arch/placeRow";
import { naturalCrownForm, type NaturalSetId } from "../library";
import { isCrownFdi } from "../teeth";
import { mapCrownOutline, outlineAnchors } from "./crownLandmarkFit";
import { archTurnOf, toothBox, withArchTurn } from "./crownShape";
import { regenerateRow } from "./crownSkeleton";
import { isEditLocked } from "./editScope";
import { toothFrame } from "./teeth2d";

const UPPER = [11, 12, 13, 14, 15, 16, 17, 21, 22, 23, 24, 25, 26, 27] as const;

/** The real mesiodistal widths of the library's crowns, mm, when the design uses a library set. */
export function archCrownWidths(set: NaturalSetId | null): ReadonlyMap<number, number> | undefined {
  if (!set) return undefined;
  const widths = new Map<number, number>();
  for (const fdi of UPPER) {
    const w = isCrownFdi(fdi) ? naturalCrownForm(fdi, undefined, set)?.parameters.widthMm : undefined;
    if (w !== undefined && w > 4 && w < 12.5) widths.set(fdi, w);
  }
  return widths.size >= 6 ? widths : undefined;
}

/** A tooth the arch may place: proposed, not locked, not on a scan, not one of the person's own kept. */
const followsArch = (t: ToothDesign) => t.origin !== "hand" && !isEditLocked(t) && !t.pose3d && t.state !== "kept";

const asMeasured = (a: RowAnchors): MeasuredTooth => ({ neck: a[0], edge: a[1], l: a[2], r: a[3] });

/**
 * The teeth from the canine back of `teeth` placed by the arch: `measured` is the person's row as a
 * photograph shows it (null: the designed front stands for it, as on a portrait, where no tooth is
 * measured). Only the teeth in `only` (by default every one the arch may place) move.
 */
export function placeRowByArch(
  teeth: readonly ToothDesign[],
  measured: ReadonlyMap<number, MeasuredTooth> | null,
  options: { readonly kind?: "retracted" | "portrait"; readonly widthsMm?: ReadonlyMap<number, number>; readonly only?: ReadonlySet<number>; readonly canine?: "arch" | "designed" } = {},
): ToothDesign[] {
  const designed = new Map<number, RowAnchors>();
  for (const t of teeth) if (t.fdi < 30 && t.fdi % 10 <= 3 && t.outline.length >= 3) designed.set(t.fdi, outlineAnchors(t));
  const targets = teeth.filter((t) => t.fdi < 30 && t.fdi % 10 >= 3 && followsArch(t) && (!options.only || options.only.has(t.fdi))).map((t) => t.fdi);
  if (!targets.length) return [...teeth];
  const own = measured ?? new Map([...designed].map(([fdi, a]) => [fdi, asMeasured(a)] as const));
  const row = placeByArch(own, designed, targets, { kind: options.kind ?? "retracted", ...(options.widthsMm ? { widthsMm: options.widthsMm } : {}), ...(options.canine ? { canine: options.canine } : {}) });
  if (!row) return [...teeth];
  const moved = new Set<number>();
  const next = teeth.map((t) => {
    const place = row.places.get(t.fdi);
    if (!place) return t;
    const outline = mapCrownOutline(t.outline, outlineAnchors(t), place.anchors);
    if (!outline) return t;
    moved.add(t.fdi);
    return withArchTurn({ ...t, outline }, place.turnDeg, place.depthMm, { pxPerMm: place.pxPerMm, boxPx: Math.abs(place.anchors[3].x - place.anchors[2].x) });
  });
  if (!moved.size) return next;
  // Generating a turned crown under its box moves the box a little across (its zenith stands over the
  // face's centroid); each is moved back across to where the arch put it, so the overlap it was given stays.
  return regenerateRow(next, { only: moved, join: true }).map((t) => {
    const place = row.places.get(t.fdi);
    if (!place || !moved.has(t.fdi)) return t;
    const f = toothFrame(t.outline);
    const planned = ((place.anchors[2].x + place.anchors[3].x) / 2 - f.zenith.x) * f.v.x + ((place.anchors[2].y + place.anchors[3].y) / 2 - f.zenith.y) * f.v.y;
    const d = planned - (f.vMin + f.vMax) / 2;
    return Math.abs(d) < 1e-3 ? t : { ...t, outline: t.outline.map((p) => ({ x: p.x + f.v.x * d, y: p.y + f.v.y * d })) };
  });
}

const sameOutline = (a: ToothDesign, b: ToothDesign) =>
  a.outline === b.outline || (a.outline.length === b.outline.length && a.outline.every((p, i) => Math.abs(p.x - b.outline[i]!.x) < 1e-6 && Math.abs(p.y - b.outline[i]!.y) < 1e-6));

/**
 * After an edit: when a front tooth (11–13, 21–23) moved or changed size, the teeth behind the
 * canines that the arch placed and no hand has set since follow the arch again. A tooth set by hand,
 * locked, or touched by this very edit stays.
 */
/** The same place and size: the box of the outline (without what a hand pulled of it) within a twentieth of a pixel. */
function sameBox(a: ToothDesign, b: ToothDesign): boolean {
  if (sameOutline(a, b)) return true;
  if (a.outline.length < 3 || b.outline.length < 3) return false;
  const p = toothBox(a), q = toothBox(b), e = 0.05;
  return Math.abs(p.width - q.width) < e && Math.abs(p.length - q.length) < e
    && Math.hypot(p.centre.x - q.centre.x, p.centre.y - q.centre.y) < e
    && Math.hypot(p.zenith.x - q.zenith.x, p.zenith.y - q.zenith.y) < e;
}

export function followArch(
  before: ViewPlan,
  after: ViewPlan,
  measured: ReadonlyMap<number, MeasuredTooth> | null = null,
  options: { readonly kind?: "retracted" | "portrait"; readonly widthsMm?: ReadonlyMap<number, number> } = {},
): ViewPlan {
  if (after === before) return after;
  const old = new Map(before.teeth.map((t) => [t.fdi, t]));
  // Moved or resized, not shaped: a change of form alone (a piece of the outline pulled, a turn, an inclination,
  // a smoothed outline) keeps the tooth's box, and the teeth behind stay where they are.
  const frontMoved = after.teeth.some((t) => t.fdi < 30 && t.fdi % 10 <= 3 && (!old.has(t.fdi) || !sameBox(old.get(t.fdi)!, t)));
  if (!frontMoved) return after;
  const only = new Set(after.teeth.filter((t) => {
    const was = old.get(t.fdi);
    return t.fdi < 30 && t.fdi % 10 >= 4 && was && sameOutline(was, t) && archTurnOf(t) !== null && followsArch(t);
  }).map((t) => t.fdi));
  if (!only.size) return after;
  // The canine stays as it is: the teeth behind it start at its distal edge.
  const teeth = placeRowByArch(after.teeth, measured, { ...options, only, canine: "designed" });
  return teeth.some((t, i) => t !== after.teeth[i]) ? { ...after, teeth } : after;
}
