import type { SideOcclusalLine } from "../face/sideOcclusal";
import type { OwnToothOutline } from "../face/ownTeeth";
import type { LowerRowReading } from "../face/lowerRow";
import { invertMatrix3, transformPoint2, type Matrix3 } from "../core/frames";
import { inTreatmentScope, type Photo, type Point, type ToothDesign, type ViewPlan } from "../core/view";
import { bendToPortrait, unbendFromPortrait, type PairBend } from "./pairBend";
import { seatNecks, seatNecksOnGum } from "./seatNecks";

export type PairedPhoto = {
  readonly assetId: string;
  readonly photo: Photo;
  /** Accepted transforms from EXIF-upright retracted pixels to upright portrait pixels. */
  readonly upper: Matrix3 | null;
  readonly lower: Matrix3 | null;
  /** Raw photo match, only when both photographs show the very same lips and skin. */
  readonly portraitFromDetail?: Matrix3;
  /** How far above the detected upper lip line the shadow's crease lies, portrait pixels. */
  readonly crease?: number;
  /** How much more the upper row rises towards its ends in the portrait than `upper` alone carries (`pairBend.ts`). */
  readonly bend?: PairBend | null;
  readonly observations: NonNullable<ViewPlan["landmarks"]>;
  readonly manual: NonNullable<ViewPlan["landmarks"]>;
  /** The gingival margin of the upper row on this photograph (`face/gumLine.ts`), its own pixels. */
  readonly gumLine?: readonly Point[];
  /** Where its upper side teeth end against the mouth (`face/sideOcclusal.ts`), its own pixels. */
  readonly sideOcclusal?: readonly SideOcclusalLine[];
  /** The person's own upper canines on it (`face/ownTeeth.ts`), its own pixels: the canines' first proposal (`ownCanine.ts`). */
  readonly ownCanines?: readonly OwnToothOutline[];
  /** Its lower row as read (`face/lowerRow.ts`), its own pixels: what the lower teeth's first proposal stands on (`lowerRow.ts`). */
  readonly lowerRow?: LowerRowReading;
  /** The gum's layer is off on screen: with `gumLine` taken away, nothing is laid on the lower gum either. */
  readonly gumLayerOff?: boolean;
  /**
   * The project has this retracted photograph and no portrait: the design is made on it alone,
   * and the photograph is "matched" to itself. There is no face, no lip line and no second pane.
   */
  readonly alone?: boolean;
};

export function forTooth(reference: Pick<PairedPhoto, "upper" | "lower">, fdi: number) {
  return fdi < 30 ? reference.upper : reference.lower;
}

type Matching = Pick<PairedPhoto, "upper" | "lower" | "bend">;
/** A point of the retracted photograph in the portrait, for a tooth of this jaw; null without a matching. */
export function toPortrait(pair: Matching, jaw: "upper" | "lower"): ((point: Point) => Point) | null {
  const matrix = pair[jaw];
  if (!matrix) return null;
  const bend = jaw === "upper" ? pair.bend : null;
  return (point) => bendToPortrait(transformPoint2(matrix, point), bend);
}
/** A point of the portrait in the retracted photograph: the exact inverse of `toPortrait`. */
export function toRetracted(pair: Matching, jaw: "upper" | "lower"): ((point: Point) => Point) | null {
  const matrix = pair[jaw];
  if (!matrix) return null;
  const inverse = invertMatrix3(matrix), bend = jaw === "upper" ? pair.bend : null;
  return (point) => transformPoint2(inverse, unbendFromPortrait(point, bend));
}

/** A crown is drawn when at least this share of its outline stands on the photograph. */
const SHOWN_SHARE = 0.25;

/**
 * The crowns a photograph has room for. A close-up ends before the row does: a tooth whose place the
 * photograph does not show is not drawn on it (it stays in the design), and one the photograph's edge
 * cuts is drawn up to the edge (the painter and the overlay clip there). A plan without a photograph
 * keeps every tooth.
 */
export function onPhotograph<T extends { readonly outline: readonly Point[] }>(photo: Pick<Photo, "widthPx" | "heightPx"> | null | undefined, teeth: readonly T[]): T[] {
  if (!photo || !(photo.widthPx > 0 && photo.heightPx > 0)) return [...teeth];
  return teeth.filter((tooth) => {
    if (!tooth.outline.length) return false;
    const inside = tooth.outline.filter((p) => p.x >= 0 && p.x <= photo.widthPx && p.y >= 0 && p.y <= photo.heightPx).length;
    return inside >= SHOWN_SHARE * tooth.outline.length;
  });
}

/**
 * The crowns drawn over the retracted photograph: every tooth of the design the photograph shows. A premolar the photograph
 * did not show well enough to be measured stands where the measured row puts it (`fitPairedCrowns`),
 * and is drawn like the others: an outline left empty beside filled crowns reads as a fault.
 */
export function crownsForRetractedPhoto(plan: ViewPlan): ToothDesign[] {
  const crowns = onPhotograph(plan.photo, plan.teeth.filter((tooth) => tooth.state !== "kept" && inTreatmentScope(plan, tooth.fdi)));
  // Where the design leaves the margin alone, a crown ends where this photograph's gum covers it.
  return seatNecksOnGum(crowns, plan.gumLine);
}

/** The same crowns as bodies that run under the gum, for the surface that is painted (`seatNecks`). */
export function crownBodiesForRetractedPhoto(plan: ViewPlan): ToothDesign[] {
  const crowns = onPhotograph(plan.photo, plan.teeth.filter((tooth) => tooth.state !== "kept" && inTreatmentScope(plan, tooth.fdi)));
  return seatNecks(crowns, plan.gumLine).body;
}

/** Only the display geometry changes frames; original scans, crown poses and patient records stay untouched. */
export function projectPairedDesign(portrait: ViewPlan, pair: PairedPhoto): ViewPlan {
  const upper = toRetracted(pair, "upper");
  const lower = toRetracted(pair, "lower");
  const teeth: ToothDesign[] = [];
  for (const tooth of portrait.teeth) {
    const transform = tooth.fdi < 30 ? upper : lower;
    if (transform) teeth.push({ ...tooth, outline: tooth.outline.map(transform) });
  }
  // The midline is a straight line of the face: it keeps the similarity alone.
  const orientation = (pair.upper ?? pair.lower) && invertMatrix3((pair.upper ?? pair.lower)!);
  const line = portrait.lines.find(l => l.key === "midline");
  const lines = orientation && line ? [{ ...line, points: line.points.map(p => transformPoint2(orientation, p)) }] : [];
  const scale = pair.upper ?? pair.lower;
  const crop = pair.portraitFromDetail && !pair.alone && portrait.mouthOpening.length >= 3
    ? invertMatrix3(pair.portraitFromDetail) : null;
  const opening = portrait.mouthOpening;
  const ys = opening.map(p => p.y), low = Math.min(...ys), high = Math.max(...ys);
  const crease = portrait.mouthOpeningOrigin === "detected" ? pair.crease ?? 0 : 0;
  const edge = crease ? opening.map(p => p.y < low + 0.45 * (high - low) ? { ...p, y: p.y - crease } : p) : opening;
  return {
    ...portrait, detailOpening: crop ? edge.map(p => transformPoint2(crop, p)) : undefined,
    photo: pair.photo, teeth, lines, landmarks: [...pair.observations, ...pair.manual],
    mouthOpening: [], mouthOpeningOrigin: undefined, gumLine: pair.gumLine, ...(pair.lowerRow?.cover.length ? { upperCover: pair.lowerRow.cover } : {}),
    ...(pair.lowerRow && pair.lowerRow.margin.length >= 2 && !pair.gumLayerOff ? { lowerGum: pair.lowerRow.margin, lowerEdge: pair.lowerRow.edge } : {}), exposed: true, ...(pair.alone ? { exposedAlone: true } : {}),
    mmPerPx: portrait.mmPerPx !== null && scale ? portrait.mmPerPx * Math.hypot(scale[0], scale[3]) : null,
    // The photograph is registered by 2-D landmarks. It has no independent metric calibration for both arches.
    scaleApproximate: true,
  };
}

/** Merge only edited crowns from this viewport; facial guides and history remain in the portrait convention. */
export function commitPairedCrowns(portrait: ViewPlan, before: ViewPlan, edited: ViewPlan, pair: PairedPhoto) {
  const updates = new Map<number, ToothDesign>();
  const previous = new Map(before.teeth.map(t => [t.fdi, t]));
  for (const tooth of edited.teeth) {
    const prior = previous.get(tooth.fdi);
    const transform = toPortrait(pair, tooth.fdi < 30 ? "upper" : "lower");
    if (prior && prior !== tooth && transform) {
      updates.set(tooth.fdi, { ...tooth, outline: tooth.outline.map(transform) });
    }
  }
  return updates.size ? { ...portrait, teeth: portrait.teeth.map(t => updates.get(t.fdi) ?? t) } : portrait;
}

