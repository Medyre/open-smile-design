/**
 * Front-view outlines of the upper teeth 15–25, drawn by code.
 *
 * A stand-in until the tooth forms lane (`src/teeth/`) exists, so its
 * interface is kept small: `toothOutline(fdi, place)` and `toothFrame(outline)`.
 *
 * Convention of an outline (the scene relies on it): a closed list of points
 * in the photo frame, smooth through them, that STARTS at the gingival zenith
 * (the most cervical point on the tooth's axis) and runs mesial side first.
 *
 * Sources of the numbers:
 * - Average crown dimensions of maxillary teeth (mm, length × mesiodistal
 *   width): Nelson SJ, Wheeler's Dental Anatomy, Physiology and Occlusion,
 *   10th ed., 2015, tables of chapter 1: central 10.5 × 8.5, lateral 9.0 × 6.5,
 *   canine 10.0 × 7.5, first premolar 8.5 × 7.0, second premolar 8.5 × 6.5.
 * - Width / length of an unworn central incisor ≈ 0.78: Magne P, Gallucci GO,
 *   Belser UC, J Prosthet Dent 2003;89:453–461.
 * - Apparent widths in a frontal view shrink distally with the arch. The
 *   ratios below lie between the 70 % "recurring esthetic dental" proportion
 *   (Ward DH, Dent Clin North Am 2001;45:143–154) and the natural ratios
 *   reported by Preston JD (Pract Periodontics Aesthet Dent 1993;5:15–22);
 *   the exact values are this module's choice by eye.
 */
import { toothClassOf, type ToothClass } from "../teeth/classes";
import type { Point } from "../core/view";
import { curveThrough, dot, norm, perp, polygonCentroid, sampleCurve, sub } from "./geometry";

export { CROWN_MM, toothClassOf, type ToothClass } from "../teeth/classes";

export const UPPER_FRONT: readonly number[] = [15, 14, 13, 12, 11, 21, 22, 23, 24, 25];

/** 11 ↔ 21, 12 ↔ 22 …; null for a number without a mirror twin here. */
export function counterpartOf(fdi: number): number | null {
  const q = Math.floor(fdi / 10);
  const i = fdi % 10;
  if (q === 1) return 20 + i;
  if (q === 2) return 10 + i;
  if (q === 3) return 40 + i;
  if (q === 4) return 30 + i;
  return null;
}

/** Quadrants 1 and 4 are the patient's right: the left half of a frontal photo. */
export const onPhotoLeft = (fdi: number): boolean => {
  const q = Math.floor(fdi / 10);
  return q === 1 || q === 4;
};

/**
 * On which side of a tooth's own frame its mesial side lies: +1 towards the frame's v, -1 against it. A frame's long
 * axis runs from the neck to the edge and v is that axis turned (`toothFrame`), so a lower tooth's frame is an upper
 * one's turned half round: v is the photo's right on an upper tooth and its left on a lower one. Mesial is the
 * photo's right on the person's right side (quadrants 1 and 4), which makes it +v in quadrants 1 and 3 — the sides
 * whose crowns are not mirrored (`teeth/index.ts`, `isReflected`).
 */
export const mesialSign = (fdi: number): 1 | -1 => ((onPhotoLeft(fdi) ? 1 : -1) * (fdi < 30 ? 1 : -1)) as 1 | -1;

/** Apparent width in a frontal view, as a share of the central's. */
export const APPARENT_WIDTH: Readonly<Record<ToothClass, number>> = {
  central: 1,
  lateral: 0.7,
  canine: 0.56,
  premolar1: 0.44,
  premolar2: 0.35,
  molar1: .27, molar2: .20,
};

/** Visible crown length as a share of the central's. */
export const APPARENT_LENGTH: Readonly<Record<ToothClass, number>> = {
  central: 1,
  lateral: 0.84,
  canine: 0.94,
  premolar1: 0.8,
  premolar2: 0.72,
  molar1: .68, molar2: .6,
};

/** Width / length of an unworn central incisor (Magne 2003). */
export const CENTRAL_W_TO_L = 0.78;

/**
 * The character of a class in a few numbers, in a unit frame: x across the
 * tooth from distal (−½) to mesial (+½), y from the zenith (0) to the incisal
 * edge (1).
 */
type Shape = {
  /** Width at the neck, share of the full width. */
  readonly neck: number;
  /** Roundness of the incisal corners, share of the width. */
  readonly mesialCorner: number;
  readonly distalCorner: number;
  /** Height of the contact areas from the zenith, share of the length. */
  readonly mesialContact: number;
  readonly distalContact: number;
  /** Rise of the incisal edge from the cusp tip to the corners (0: straight edge). */
  readonly cusp: number;
  /** Where the cusp tip lies across the tooth (+ is mesial). */
  readonly cuspAt: number;
  /** Convexity of a straight incisal edge. */
  readonly belly: number;
};

const SHAPES: Readonly<Record<ToothClass, Shape>> = {
  central: { neck: 0.66, mesialCorner: 0.1, distalCorner: 0.24, mesialContact: 0.82, distalContact: 0.7, cusp: 0, cuspAt: 0, belly: 0.012 },
  lateral: { neck: 0.6, mesialCorner: 0.2, distalCorner: 0.4, mesialContact: 0.76, distalContact: 0.62, cusp: 0.02, cuspAt: 0, belly: 0.02 },
  canine: { neck: 0.62, mesialCorner: 0.3, distalCorner: 0.36, mesialContact: 0.66, distalContact: 0.56, cusp: 0.13, cuspAt: 0.06, belly: 0 },
  premolar1: { neck: 0.68, mesialCorner: 0.36, distalCorner: 0.36, mesialContact: 0.6, distalContact: 0.58, cusp: 0.11, cuspAt: 0, belly: 0 },
  molar1: { neck:.78, mesialCorner:.2, distalCorner:.23, mesialContact:.60, distalContact:.57, cusp:.07, cuspAt:.14, belly:0 },
  molar2: { neck:.75, mesialCorner:.24, distalCorner:.27, mesialContact:.63, distalContact:.53, cusp:.055, cuspAt:.10, belly:0 },
  premolar2: { neck: 0.7, mesialCorner: 0.4, distalCorner: 0.4, mesialContact: 0.6, distalContact: 0.6, cusp: 0.09, cuspAt: 0, belly: 0 },
};

/** The unit outline of a class, mesial to +x, starting at the zenith. */
export function unitOutline(cls: ToothClass): Point[] {
  const s = SHAPES[cls];
  const drop = (x: number) => s.cusp * Math.min(1, Math.abs(x - s.cuspAt) / 0.5);
  const side = (sign: 1 | -1, r: number, contact: number): Point[] => {
    const cy = Math.min(contact, 1 - r * 0.9);
    const ax = 0.5 - 0.3 * r;
    const bx = 0.5 - r;
    return [
      { x: sign * 0.5 * s.neck, y: 0.05 },
      { x: sign * 0.5 * (s.neck + (1 - s.neck) * 0.8), y: 0.26 },
      { x: sign * 0.5, y: cy },
      { x: sign * ax, y: 1 - 0.3 * r - drop(sign * ax) },
      { x: sign * bx, y: 1 - drop(sign * bx) + (s.cusp === 0 ? s.belly * 0.5 : 0) },
    ];
  };
  const mesial = side(1, s.mesialCorner, s.mesialContact);
  const distal = side(-1, s.distalCorner, s.distalContact).reverse();
  const tip: Point = s.cusp > 0 ? { x: s.cuspAt, y: 1 } : { x: 0, y: 1 + s.belly };
  return [{ x: 0, y: 0 }, ...mesial, tip, ...distal];
}

/** Where and how big a tooth stands, in the photo frame. */
export type ToothPlace = {
  /** The gingival zenith, photo px. */
  readonly zenith: Point;
  /** Apparent width and length, photo px. */
  readonly width: number;
  readonly length: number;
  /** Rotation of the long axis from straight down, radians, screen sense (y down). */
  readonly tilt: number;
};

/** The outline of tooth `fdi` placed in the photo. */
export function toothOutline(fdi: number, place: ToothPlace): Point[] {
  const mirror = onPhotoLeft(fdi) ? 1 : -1;
  const c = Math.cos(place.tilt);
  const s = Math.sin(place.tilt);
  return unitOutline(toothClassOf(fdi)).map((p) => {
    const lx = p.x * mirror * place.width;
    const ly = p.y * place.length;
    return { x: place.zenith.x + lx * c - ly * s, y: place.zenith.y + lx * s + ly * c };
  });
}

/**
 * The frame of a placed outline: the zenith (its first point), the long axis
 * u (towards the incisal edge), the cross axis v (u turned to the photo's
 * right when u points down), and the extents along them.
 */
export type ToothFrame = {
  readonly zenith: Point;
  readonly centre: Point;
  readonly u: Point;
  readonly v: Point;
  /** Extent along v relative to the zenith: [vMin, vMax]. */
  readonly vMin: number;
  readonly vMax: number;
  /** Extent along u from the zenith: the length. */
  readonly length: number;
  readonly width: number;
};

export function toothFrame(outline: readonly Point[]): ToothFrame {
  const zenith = outline[0] ?? { x: 0, y: 0 };
  const curve = sampleCurve(curveThrough(outline, true), 6);
  const { c: centre } = polygonCentroid(curve);
  let u = norm(sub(centre, zenith));
  if (u.x === 0 && u.y === 0) u = { x: 0, y: 1 };
  const v = { x: -perp(u).x, y: -perp(u).y };
  let vMin = Infinity;
  let vMax = -Infinity;
  let uMax = 0;
  for (const p of curve) {
    const d = sub(p, zenith);
    const a = dot(d, v);
    const b = dot(d, u);
    if (a < vMin) vMin = a;
    if (a > vMax) vMax = a;
    if (b > uMax) uMax = b;
  }
  return { zenith, centre, u, v, vMin, vMax, length: uMax, width: vMax - vMin };
}
