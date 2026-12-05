/** Relative visible widths in the frontal photo; distinct from the ratio of one crown's width to its height. */
export type WidthProfile = "current" | "red" | "golden" | "two-thirds" | "quarters" | "custom" | "measured";

/** Older files named two profiles after their authors; they are read under the names of what they are. */
const LEGACY_PROFILES: Readonly<Record<string, WidthProfile>> = { preston: "two-thirds", snow: "quarters" };
export const widthProfileOf = (stored: string): WidthProfile => LEGACY_PROFILES[stored] ?? (stored as WidthProfile);
/** Facial horizontal reference line for the designed occlusal plane (Calamita / Lasserre). */
export type HorizonReference = "interpupillary" | "commissural" | "bisector" | "frame";
export type AestheticTargets = {
  readonly frame: "upright-eye-axes";
  readonly horizonReference?: HorizonReference;
  /** Signed occlusal-plane cant adjustment relative to the chosen horizon, degrees (+ tilts right side down). */
  readonly cantOffsetDeg?: number;
  readonly midlineSource: "facial" | "dental";
  readonly midlineOffsetPx: number;
  readonly edgeOffsetPx: number;
  readonly widthHeightRatio: number;
  /** False until the clinician explicitly overrides a case's gingival guide with a crown ratio. */
  readonly useWidthHeightRatio?: boolean;
  readonly widthProfile: WidthProfile;
  readonly redRatio: number;
  readonly lateralToCentral: number;
  readonly canineToLateral: number;
  readonly measuredWidthsPx?: { readonly central: number; readonly lateral: number; readonly canine: number };
  /**
   * The size of the row against what the guides propose (Row size in Teeth › Arrange), 1 when absent: a new
   * proposal from the guides keeps it, so the row's size is not lost to a later move of its midline or level.
   */
  readonly rowScale?: number;
};

export const DEFAULT_AESTHETIC_TARGETS: AestheticTargets = {
  frame: "upright-eye-axes", horizonReference: "interpupillary", cantOffsetDeg: 0,
  midlineSource: "facial", midlineOffsetPx: 0, edgeOffsetPx: 0,
  widthHeightRatio: 0.78, useWidthHeightRatio: false, widthProfile: "current", redRatio: 0.7, lateralToCentral: 0.72, canineToLateral: 0.58 / 0.72,
};

const GOLDEN = (Math.sqrt(5) - 1) / 2;

/** Return apparent widths as fractions of a central. Snow is 25/15/10% of the six-tooth span per side. */
export function anteriorWidthWeights(target: AestheticTargets): { lateral: number; canine: number } | null {
  switch (widthProfileOf(target.widthProfile)) {
    case "current": return { lateral: 0.72, canine: 0.58 };
    case "red": return { lateral: target.redRatio, canine: target.redRatio ** 2 };
    // Each visible width 0.618 of the one in front of it.
    case "golden": return { lateral: GOLDEN, canine: GOLDEN ** 2 };
    case "two-thirds": return { lateral: 0.66, canine: 0.66 * 0.85 };
    case "quarters": return { lateral: 15 / 25, canine: 10 / 25 };
    case "custom": return { lateral: target.lateralToCentral, canine: target.lateralToCentral * target.canineToLateral };
    case "measured": {
      const widths = target.measuredWidthsPx;
      return widths ? { lateral: widths.lateral / widths.central, canine: widths.canine / widths.central } : null;
    }
  }
}
