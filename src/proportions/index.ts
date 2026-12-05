import type { HorizonReference } from "../core/aesthetics";
import type { FaceLine, Point, ViewPlan } from "../core/view";
import { add, cross, curveThrough, dot, len, mul, perp, sampleCurve, sub } from "../scene/geometry";
import {
  APPARENT_LENGTH,
  APPARENT_WIDTH,
  CENTRAL_W_TO_L,
  toothClassOf,
  UPPER_FRONT,
  type ToothClass,
  type ToothPlace,
} from "../scene/teeth2d";

export type ProposedToothFrame = ToothPlace & { readonly fdi: number };

export type ProportionOptions = {
  /** An explicit apparent central-incisor width in photo pixels. */
  readonly centralWidthPx?: number;
  /** Facial horizontal reference line for the arch frame (interpupillary, commissural, bisector, or upright frame). */
  readonly horizonReference?: HorizonReference;
  /** Signed occlusal-plane tilt relative to the chosen horizon in degrees (+ tilts photo-right downward). */
  readonly cantOffsetDeg?: number;
  /** Target 11/21 contact referenced to a detected source feature in upright photo pixels. */
  readonly centerPoint?: Point;
  readonly midlineOffsetPx?: number;
  /** Signed displacement from the fitted incisal curve along the eye-frame down axis. */
  readonly edgeOffsetPx?: number;
  readonly widthHeightRatio?: number;
  /** Fraction of the available span to leave on each side, in [0, 1). */
  readonly corridorFraction?: number;
  /** Distance above the smile curve or lower aperture, in photo pixels. */
  readonly incisalClearancePx?: number;
  /** Positive apparent width weights, normalized to the central incisor. */
  readonly apparentWidth?: Readonly<Record<ToothClass, number>>;
  /**
   * Optional cap on how far below the upper inner-lip margin the incisal edge
   * can drop, expressed as a multiple of the central crown length. Prevents
   * wide-open laughing mouths from dragging the upper arch away from the maxilla.
   */
  readonly maxOpenDropRatio?: number;
  /**
   * When true, size the symmetric half-span from the full mouth opening width
   * rather than the shorter side to the midline, preventing slight yaw or
   * midline asymmetry from shrinking the arch width.
   */
  readonly fullApertureSpan?: boolean;
  /** Measured span between distal enamel columns in the eye-aligned frame. */
  readonly enamelWidthPx?: number;
  /**
   * Detected left and right distal enamel points (`enamel-left`, `enamel-right`).
   * Used to recover the shaded side's span from the lit side's bilateral mouth-fill
   * ratio under directional lighting without inflating yawed mouths.
   */
  readonly enamelSpanPoints?: readonly [Point, Point];
  /**
   * Estimated horizontal head yaw in radians (`> 0` turns nose toward photo-right `+X`).
   * Applies perspective foreshortening along the curved maxillary arch so turned faces
   * compress the receding quadrant and open the camera-facing quadrant.
   */
  readonly headYawRad?: number;
  /**
   * When true, applies natural central-dominant incisal steps (laterals stepped
   * gently above the central/canine line, buccal premolar rise) instead of laying
   * every incisal edge flat on a single curve.
   */
  readonly anatomicalSteps?: boolean;
};

const EPSILON = 1e-9;
type Segment = readonly [Point, Point];

/** Frontal maxillary arch azimuth per tooth class, radians (matches 3D crown renderer). */
const ARCH_YAW_RAD: Readonly<Record<ToothClass, number>> = {
  central: (4.5 * Math.PI) / 180,
  lateral: (16 * Math.PI) / 180,
  canine: (32 * Math.PI) / 180,
  premolar1: (48 * Math.PI) / 180,
  premolar2: (60 * Math.PI) / 180,
  molar1: (68 * Math.PI) / 180, molar2: (74 * Math.PI) / 180,
};

/** Natural incisal edge lift relative to the central incisal plane, fraction of central length. */
const INCISAL_STEP_RATIO: Readonly<Record<ToothClass, number>> = {
  central: 0,
  lateral: 0.065,
  canine: 0.015,
  premolar1: 0.045,
  premolar2: 0.075,
  molar1: 0.08, molar2: 0.08,
};

const finitePoint = (point: Point): boolean => Number.isFinite(point.x) && Number.isFinite(point.y);

function endpoints(points: readonly Point[]): Segment | null {
  const first = points[0];
  const last = points.at(-1);
  return first && last && len(sub(last, first)) > EPSILON ? [first, last] : null;
}

function unitSegmentAxis(seg: Segment, mouth?: Point, orientTowardMouth = false): Point {
  let axis = sub(seg[1], seg[0]);
  if (axis.x < 0 || (axis.x === 0 && axis.y < 0)) axis = mul(axis, -1);
  if (orientTowardMouth && mouth && dot(perp(axis), sub(mouth, seg[0])) < 0) axis = mul(axis, -1);
  return mul(axis, 1 / len(axis));
}

function rotateUnit(axis: Point, deg: number): Point {
  if (!Number.isFinite(deg) || Math.abs(deg) < 1e-6) return axis;
  const rad = (Math.max(-15, Math.min(15, deg)) * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return { x: axis.x * c - axis.y * s, y: axis.x * s + axis.y * c };
}

/**
 * Resolve the clinician-chosen facial horizontal unit vector (pointing photo-right)
 * from the detected or hand-edited facial lines, plus optional cant offset in degrees.
 * Supports Calamita/Lasserre alternatives: interpupillary, commissural, 50/50 bisector,
 * or upright photo horizon.
 */
export function resolveFacialHorizon(
  lines: readonly FaceLine[],
  reference: HorizonReference = "interpupillary",
  cantOffsetDeg = 0,
  mouth?: Point,
): Point {
  const guide = (key: FaceLine["key"]): readonly Point[] => {
    const points = lines.find((line) => line.key === key)?.points ?? [];
    return points.every(finitePoint) ? points : [];
  };
  const eyes = endpoints(guide("interpupillary"));
  const corners = endpoints(guide("commissural"));
  const midline = endpoints(guide("midline"));

  let base: Point | null = null;
  if (reference === "frame") {
    base = { x: 1, y: 0 };
  } else if (reference === "commissural") {
    const seg = corners ?? eyes;
    if (seg) base = unitSegmentAxis(seg, mouth, seg === eyes);
  } else if (reference === "bisector") {
    if (eyes && corners) {
      const a = unitSegmentAxis(eyes, mouth, true);
      let b = unitSegmentAxis(corners);
      if (dot(a, b) < 0) b = mul(b, -1);
      const sum = add(a, b);
      const sl = len(sum);
      base = sl > EPSILON ? mul(sum, 1 / sl) : a;
    } else {
      const seg = eyes ?? corners;
      if (seg) base = unitSegmentAxis(seg, mouth, seg === eyes);
    }
  } else {
    const seg = eyes ?? corners;
    if (seg) base = unitSegmentAxis(seg, mouth, seg === eyes);
  }

  if (!base && midline) {
    const down = sub(midline[1], midline[0]);
    const right = { x: down.y, y: -down.x };
    base = mul(right, (right.x < 0 ? -1 : 1) / len(right));
  }
  return rotateUnit(base ?? { x: 1, y: 0 }, cantOffsetDeg);
}

function horizontalAxis(
  eyes: Segment | null,
  midline: Segment | null,
  corners: Segment | null,
  mouth: Point,
  reference: HorizonReference = "interpupillary",
  cantOffsetDeg = 0,
): Point {
  const lines: FaceLine[] = [];
  if (eyes) lines.push({ key: "interpupillary", points: eyes });
  if (corners) lines.push({ key: "commissural", points: corners });
  if (midline) lines.push({ key: "midline", points: midline });
  return resolveFacialHorizon(lines, reference, cantOffsetDeg, mouth);
}

function xExtent(points: readonly Point[]): [number, number] {
  let left = Infinity;
  let right = -Infinity;
  for (const { x } of points) {
    left = Math.min(left, x);
    right = Math.max(right, x);
  }
  return [left, right];
}

/** Intersections of a projected vertical slice with a sampled contour. */
function levelsAt(points: readonly Point[], x: number, closed: boolean): number[] {
  const levels: number[] = [];
  for (let i = closed ? 0 : 1; i < points.length; i++) {
    const a = points[(i + points.length - 1) % points.length]!;
    const b = points[i]!;
    if (x < Math.min(a.x, b.x) || x > Math.max(a.x, b.x)) continue;
    const dx = b.x - a.x;
    if (Math.abs(dx) <= EPSILON) {
      levels.push(a.y, b.y);
    } else {
      levels.push(a.y + ((x - a.x) / dx) * (b.y - a.y));
    }
  }
  levels.sort((a, b) => a - b);
  return levels.filter((level, i) => i === 0 || level - levels[i - 1]! > EPSILON);
}

function guideLevel(points: readonly Point[], x: number): number | undefined {
  const levels = levelsAt(points, x, false);
  return levels.length === 1 ? levels[0] : undefined;
}

function guideLevelClamped(points: readonly Point[], x: number): number | undefined {
  if (points.length < 2) return undefined;
  const direct = guideLevel(points, x);
  if (direct !== undefined) return direct;
  let left = points[0]!;
  let right = points[0]!;
  for (const p of points) {
    if (p.x < left.x) left = p;
    if (p.x > right.x) right = p;
  }
  if (x <= left.x) return left.y;
  if (x >= right.x) return right.y;
  return undefined;
}

function symmetricGuideLevel(points: readonly Point[], x: number, center: number): number | undefined {
  if (points.length < 2) return undefined;
  const direct = guideLevel(points, x);
  const mirrored = guideLevel(points, 2 * center - x);
  if (direct !== undefined && mirrored !== undefined) return (direct + mirrored) / 2;
  return direct ?? mirrored ?? guideLevelClamped(points, x);
}

/**
 * Proposes symmetric apparent widths around the facial midline (or yaw-foreshortened
 * widths when `headYawRad` is provided). Incisal and gingival levels follow the opening
 * and guides on their own side. All output is in the photo frame and ordered from FDI 15
 * through 25.
 *
 * Call when creating a proposal. The returned frames do not amend the input
 * plan or its outlines. A degenerate opening or an explicit width that cannot
 * fit returns null so the caller can leave the current proposal in place.
 */
export function proposeToothFrames(
  { mouthOpening, lines }: Pick<ViewPlan, "mouthOpening" | "lines">,
  {
    centralWidthPx, horizonReference = "interpupillary", cantOffsetDeg = 0,
    centerPoint, midlineOffsetPx = 0, edgeOffsetPx = 0, widthHeightRatio,
    corridorFraction = 0,
    incisalClearancePx = 0,
    apparentWidth = APPARENT_WIDTH,
    maxOpenDropRatio,
    fullApertureSpan = false,
    enamelWidthPx,
    enamelSpanPoints,
    headYawRad = 0,
    anatomicalSteps = false,
  }: ProportionOptions = {},
): ProposedToothFrame[] | null {
  if (mouthOpening.length < 3 || !mouthOpening.every(finitePoint)) return null;
  if (!(corridorFraction >= 0 && corridorFraction < 1)) return null;
  if (!Number.isFinite(incisalClearancePx) || incisalClearancePx < 0) return null;

  const findGuide = (key: FaceLine["key"]): FaceLine | undefined => lines.find((line) => line.key === key);
  const guide = (key: FaceLine["key"]): readonly Point[] => {
    const points = findGuide(key)?.points ?? [];
    return points.every(finitePoint) ? points : [];
  };
  const eyeLine = endpoints(guide("interpupillary"));
  const midline = endpoints(guide("midline"));
  const corners = endpoints(guide("commissural"));
  const mouth = mul(mouthOpening.reduce(add), 1 / mouthOpening.length);
  const horizontal = horizontalAxis(eyeLine, midline, corners, mouth, horizonReference, cantOffsetDeg);
  const vertical = perp(horizontal);
  const toLocal = (point: Point): Point => {
    const fromMouth = sub(point, mouth);
    return { x: dot(fromMouth, horizontal), y: dot(fromMouth, vertical) };
  };
  const toPhoto = (x: number, y: number): Point => add(mouth, add(mul(horizontal, x), mul(vertical, y)));
  const sample = (points: readonly Point[], closed = false) => sampleCurve(curveThrough(points.map(toLocal), closed));

  const opening = sample(mouthOpening, true);
  let [left, right] = xExtent(opening);
  if (corners) {
    const [cornerLeft, cornerRight] = xExtent(corners.map(toLocal));
    left = Math.max(left, cornerLeft);
    right = Math.min(right, cornerRight);
  }
  let center = (left + right) / 2;
  if (midline) {
    const direction = sub(midline[1], midline[0]);
    const denominator = cross(horizontal, direction);
    if (Math.abs(denominator) > EPSILON * len(direction)) {
      center = cross(sub(midline[0], mouth), direction) / denominator;
    }
  }
  if (centerPoint) center = toLocal(centerPoint).x;
  center += midlineOffsetPx;
  if ((centerPoint || midlineOffsetPx !== 0) && (center <= left || center >= right)) return null;
  const centerSampleX = Math.max(left + 0.5, Math.min(right - 0.5, center));
  const centerLevels = levelsAt(opening, centerSampleX, true);
  if (centerLevels.length < 2) return null;
  const upperAtCenter = centerLevels[0]!;
  const lowerAtCenter = centerLevels[centerLevels.length - 1]!;

  const rawHalfSpan = fullApertureSpan
    ? 0.5 * (right - left)
    : Math.min(center - left, right - center);
  const halfSpan = rawHalfSpan * (1 - corridorFraction);
  if (!(halfSpan > EPSILON)) return null;

  // Base frontal apparent width weights normalized to the central incisor.
  const baseWidths = UPPER_FRONT.map((fdi) => apparentWidth[toothClassOf(fdi)] / apparentWidth.central);
  if (baseWidths.some((width) => !Number.isFinite(width) || width <= 0) || !(apparentWidth.central > 0)) return null;

  // Apply 3D arch-yaw perspective foreshortening when head yaw is non-zero.
  const yaw = Number.isFinite(headYawRad) ? Math.max(-Math.PI / 6, Math.min(Math.PI / 6, headYawRad)) : 0;
  let widths = baseWidths;
  if (Math.abs(yaw) > 1e-4) {
    const rawYawWidths = UPPER_FRONT.map((fdi, idx) => {
      const cls = toothClassOf(fdi);
      const side = Math.floor(fdi / 10) === 1 ? -1 : 1;
      const archAngle = ARCH_YAW_RAD[cls];
      const effAngle = Math.max(-1.25, Math.min(1.25, side * archAngle + yaw));
      const scale = Math.max(0.28, Math.cos(effAngle) / Math.cos(archAngle));
      return baseWidths[idx]! * scale;
    });
    const baseAnterior = UPPER_FRONT.reduce(
      (sum, fdi, idx) => ([13, 12, 11, 21, 22, 23].includes(fdi) ? sum + baseWidths[idx]! : sum),
      0,
    );
    const yawAnterior = UPPER_FRONT.reduce(
      (sum, fdi, idx) => ([13, 12, 11, 21, 22, 23].includes(fdi) ? sum + rawYawWidths[idx]! : sum),
      0,
    );
    const norm = yawAnterior > EPSILON ? baseAnterior / yawAnterior : 1;
    widths = rawYawWidths.map((w) => w * norm);
  }

  const totalWeight = widths.reduce((sum, width) => sum + width, 0);
  const leftWeight = UPPER_FRONT.reduce(
    (sum, fdi, idx) => (Math.floor(fdi / 10) === 1 ? sum + widths[idx]! : sum),
    0,
  );
  const anteriorWeight = UPPER_FRONT.reduce(
    (sum, fdi, idx) => ([13, 12, 11, 21, 22, 23].includes(fdi) ? sum + widths[idx]! : sum),
    0,
  );

  const widthLimit = (2 * halfSpan) / totalWeight;
  let centralWidth = centralWidthPx ?? widthLimit;
  if (centralWidthPx === undefined && fullApertureSpan && anteriorWeight > EPSILON) {
    // Size the anterior 6 teeth (13-23) directly from the measured visible enamel
    // span rather than shrinking to a fixed fraction of the mouth opening.
    const mouthSpan = right - left;
    const apertureSpan = 2 * halfSpan;
    const apertureAnterior = apertureSpan * 0.92;
    const ipdPx = eyeLine ? len(sub(eyeLine[1], eyeLine[0])) : 0;
    const anatomicalAnterior = ipdPx > EPSILON ? ipdPx * (44 / 63) : null;

    let measuredEnamel: number | null = null;
    if (enamelSpanPoints && finitePoint(enamelSpanPoints[0]) && finitePoint(enamelSpanPoints[1])) {
      const aX = toLocal(enamelSpanPoints[0]).x;
      const bX = toLocal(enamelSpanPoints[1]).x;
      const eLeft = Math.min(aX, bX);
      const eRight = Math.max(aX, bX);
      const roomL = Math.max(EPSILON, center - left);
      const roomR = Math.max(EPSILON, right - center);
      const dL = Math.max(0, center - eLeft);
      const dR = Math.max(0, eRight - center);
      if (dL + dR > EPSILON && mouthSpan > EPSILON) {
        // Recover a side-shadowed distal border from the better-lit quadrant's
        // mouth-fill ratio; when both sides fill symmetrically (even under yaw),
        // this reduces identically to `dL + dR`.
        const fill = Math.min(0.95, Math.max(Math.min(1, dL / roomL), Math.min(1, dR / roomR)));
        measuredEnamel = mouthSpan * fill;
      }
    } else if (enamelWidthPx !== undefined && Number.isFinite(enamelWidthPx) && enamelWidthPx > 0) {
      measuredEnamel = enamelWidthPx;
    }

    const clampedEnamel = measuredEnamel !== null
      ? Math.max(mouthSpan * 0.55, Math.min(mouthSpan * 0.96, measuredEnamel))
      : null;

    let anteriorWidth = apertureAnterior;
    if (clampedEnamel !== null && anatomicalAnterior !== null) {
      anteriorWidth = 0.78 * clampedEnamel + 0.12 * apertureAnterior + 0.10 * anatomicalAnterior;
    } else if (clampedEnamel !== null) {
      anteriorWidth = 0.85 * clampedEnamel + 0.15 * apertureAnterior;
    } else if (anatomicalAnterior !== null) {
      anteriorWidth = 0.80 * apertureAnterior + 0.20 * anatomicalAnterior;
    }
    centralWidth = anteriorWidth / anteriorWeight;
  }
  if (!Number.isFinite(centralWidth) || centralWidth <= EPSILON) return null;
  if (centralWidthPx !== undefined && centralWidth > widthLimit * (1 + 1e-12)) return null;

  const smileLine = findGuide("smileCurve");
  const gingivaLine = findGuide("gingival");
  const smile = sample(guide("smileCurve"));
  const gingiva = sample(guide("gingival"));
  const smileSymmetric = fullApertureSpan && smileLine?.origin !== "hand";
  const gingivaSymmetric = fullApertureSpan && gingivaLine?.origin !== "hand";
  const tilt = Math.atan2(horizontal.y, horizontal.x);
  const centralLength = centralWidth / (widthHeightRatio ?? CENTRAL_W_TO_L);
  const centerIncisal = Math.min(lowerAtCenter, guideLevel(smile, centerSampleX) ?? lowerAtCenter) - incisalClearancePx;
  if (!(centerIncisal > upperAtCenter)) return null;

  const frames: ProposedToothFrame[] = [];
  // Anchor the 11/21 interproximal contact directly on `center` even when yaw
  // makes Q1 and Q2 apparent widths asymmetric.
  let edge = center - centralWidth * leftWeight;
  for (const [i, fdi] of UPPER_FRONT.entries()) {
    const cls = toothClassOf(fdi);
    const width = centralWidth * widths[i]!;
    const x = edge + width / 2;
    edge += width;

    const sampleX = fullApertureSpan
      ? Math.max(left + 0.5, Math.min(right - 0.5, x))
      : x;
    const levels = levelsAt(opening, sampleX, true);
    if (!fullApertureSpan && levels.length !== 2) return null;
    if (levels.length < 2) return null;
    const upper = levels[0]!;
    const lower = levels[levels.length - 1]!;
    const crownLength = cls === "central" && widthHeightRatio ? width / widthHeightRatio : centralLength * APPARENT_LENGTH[cls];
    const smileAtX = smileSymmetric
      ? symmetricGuideLevel(smile, x, center)
      : fullApertureSpan
        ? guideLevelClamped(smile, sampleX)
        : guideLevel(smile, sampleX);
    let incisal = (fullApertureSpan && smileAtX !== undefined ? smileAtX : Math.min(lower, smileAtX ?? lower)) - incisalClearancePx;
    const upperRef = fullApertureSpan ? upperAtCenter : upper;
    if (maxOpenDropRatio !== undefined && maxOpenDropRatio > 0) {
      const relX = Math.min(1, Math.abs(x - center) / Math.max(EPSILON, halfSpan));
      const arcDrop = upperAtCenter + centralLength * (maxOpenDropRatio - 0.16 * relX * relX);
      const safeArcCap = Math.max(upperRef + crownLength * 0.35, arcDrop);
      incisal = Math.min(incisal, safeArcCap);
    }
    if (anatomicalSteps) {
      const stepLift = centralLength * INCISAL_STEP_RATIO[cls];
      incisal = Math.max(upperRef + Math.max(1, crownLength * 0.25), incisal - stepLift);
    }
    if (!(incisal > upperRef)) {
      if (!fullApertureSpan) return null;
      // Pinched buccal corner: keep premolar/canine aligned with the smile arc rather than aborting the whole arch
      const relX = Math.min(1, Math.abs(x - center) / Math.max(EPSILON, halfSpan));
      const stepLift = anatomicalSteps ? centralLength * INCISAL_STEP_RATIO[cls] : 0;
      incisal = Math.max(
        upperRef + Math.max(1, crownLength * 0.25),
        centerIncisal - centralLength * 0.16 * relX * relX - stepLift,
      );
    }

    incisal += edgeOffsetPx;
    const gingivalLevel = widthHeightRatio === undefined
      ? (gingivaSymmetric ? symmetricGuideLevel(gingiva, x, center) : guideLevel(gingiva, sampleX))
      : undefined;
    const zenith = gingivalLevel !== undefined && gingivalLevel < incisal - EPSILON
      ? gingivalLevel
      : incisal - crownLength;
    frames.push({ fdi, width, length: incisal - zenith, zenith: toPhoto(x, zenith), tilt });
  }
  return frames;
}
