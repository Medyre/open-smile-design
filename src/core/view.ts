import type { Fdi } from "./fdi";
import type { AestheticTargets } from "./aesthetics";
import type { FunctionalParameters, PlanTooth, ScanRecord } from "./plan";

/** The display plan used by the scene. 2D points are in EXIF-upright image pixels. */
export type EditScope = { readonly kind: "single" | "pair" } | { readonly kind: "group"; readonly fdis: readonly number[] };

export type Point = { readonly x: number; readonly y: number };

export type LineKey =
  | "midline"
  | "interpupillary"
  | "commissural"
  | "smileCurve"
  | "upperLip"
  | "gingival";

export type GuideOrigin = "proposed" | "detected" | "hand";
/** A shade preset id or a hand-set CIELAB colour, `lch L C H` (`./shade.ts`). */
export type ToothShade = string;
export { isShade as isToothShade } from "./shade";
export type CrownFamily = "ovoid" | "square" | "tapered";

/** Two points are a straight line; three or more, a smooth curve through them. */
export type FaceLine = { readonly key: LineKey; readonly points: readonly Point[]; readonly origin?: GuideOrigin };

export type ToothDesign = {
  /** FDI tooth number. */
  readonly fdi: number;
  /**
   * Closed outline, smooth through its points. The first point is the
   * gingival zenith; the points run down the mesial side first.
   */
  readonly outline: readonly Point[];
  readonly origin: "proposed" | "hand";
  readonly state?: "kept" | "designed";
  readonly locked?: boolean;
  readonly shade?: ToothShade;
  readonly form?: NonNullable<PlanTooth["form"]>;
  readonly pose3d?: NonNullable<PlanTooth["pose3d"]>;
};

/** Attached gingiva and enamel photographed together, in sRGB 0–1. */
export type GingivalReference = {
  readonly gingiva: readonly [number, number, number];
  readonly enamel: readonly [number, number, number];
};

export type Photo = {
  readonly url: string;
  readonly name: string;
  readonly widthPx: number;
  readonly heightPx: number;
  readonly gingivalReference?: GingivalReference;
};

export type ViewPlan = {
  readonly photo: Photo | null;
  /** Original scan anchoring source-space tooth poses or scan calibration. */
  readonly scan?: ScanRecord;
  readonly lines: readonly FaceLine[];
  readonly landmarks?: readonly { readonly id: string; readonly point: Point; readonly origin: "detected" | "hand" }[];
  /** Detected 3D head yaw in radians (+turns nose toward photo-right, 0 = straight-on). */
  readonly headYawRad?: number;
  /** The mouth opening: the new teeth are drawn inside it only. */
  readonly mouthOpening: readonly Point[];
  readonly mouthOpeningOrigin?: GuideOrigin;
  readonly teeth: readonly ToothDesign[];
  readonly crownFamily?: CrownFamily;
  readonly functionalParameters?: FunctionalParameters;
  readonly aestheticTargets?: AestheticTargets;
  readonly treatmentFdis?: readonly Fdi[];
  /**
   * Millimetres per photo pixel. Until something measured the photograph it is an assumption (a central of
   * average width, `scaleApproximate`), used for sizes the program needs (the colour picker's circle) and never
   * shown as a length.
   */
  readonly mmPerPx: number | null;
  readonly scaleApproximate: boolean;
  /**
   * The person gave the real width of their 11 (Teeth › Arrange): `mmPerPx` is then measured, and lengths are
   * shown in mm. Absent in older files, whose scale stays an assumption.
   */
  readonly scaleCalibrated?: boolean;
  /**
   * The gingival margin of the upper row read on this photograph, one line
   * across the row in its pixels. Only a plan projected onto a photograph for
   * showing carries it; it is not part of the design and is never saved.
   */
  readonly gumLine?: readonly Point[];
  /**
   * The edge of the person's upper teeth where they stand over the lower ones on this photograph (a closed mouth),
   * left to right in its pixels: a lower crown is behind them above it. Set on a plan projected for showing, like
   * `gumLine`; never saved.
   */
  readonly upperCover?: readonly Point[];
  /**
   * The lower gum line and the lower teeth's own edge as read on this photograph, left to right in its pixels: what
   * covers the person's own lower teeth round the designed lower crowns stands on them (`coverOwnLowerTeeth`). Set on a
   * plan projected for showing, like `gumLine`; never saved; absent with the gum's layer off.
   */
  readonly lowerGum?: readonly Point[];
  readonly lowerEdge?: readonly Point[];
  /**
   * The photograph shows the teeth with the lips held away (a retracted
   * photograph): the crowns are drawn on it as they are, without a mouth
   * opening. Set on a plan projected for showing, like `gumLine`.
   */
  readonly exposed?: boolean;
  /** Only for a close-up from the portrait itself. Its lip outline in the detail's
   * own pixels, derived from the current lip edits on projection and never saved. */
  readonly detailOpening?: readonly Point[];
  /** The project has this retracted photograph and no portrait (`PairedRecord.alone`); set with `exposed`. */
  readonly exposedAlone?: boolean;
};

/** How a tooth is shaped by hand in the Teeth stage: a way of working, not part of a design. */
export type ToothWay = "outline" | "points";

/** The tool that works in the scene now. "none" — the scene only looks. */
export type Tool = "none" | "lines" | "teeth" | "mouth";

/**
 * What is drawn over the photographs. A work file saved when this also held
 * `beforeContour` (the teeth as they were, now Before / Compare) still opens:
 * only the keys below are read back.
 */
export type Display = {
  /** The facial references (References at the bottom). */
  readonly lines: boolean;
  /** The contour lines of the designed teeth (Outline at the bottom). */
  readonly teeth: boolean;
  /** The "after" picture inside the mouth opening. */
  readonly after: boolean;
  /** Before / after divider, 0..1 across the photo; null — no divider. */
  readonly split: number | null;
  /** Perceptual monochrome (B&W) view for checking lightness / Value (Lasserre). */
  readonly monochrome?: boolean;
  /** Horizontally mirrored display for checking visual balance (patient side stays unchanged). */
  readonly mirror?: boolean;
  /** The design's measures on the photo (Measures at the bottom): proportions, zenith steps, tilts; they move nothing. */
  readonly measures?: boolean;
  /**
   * Layers switched off (Layers at the bottom): the photograph with its references, the designed teeth, the gum's
   * adaptation to them. Each is drawn on its own; switched off, it is not drawn. All are on when absent.
   */
  readonly hidden?: { readonly photo?: boolean; readonly teeth?: boolean; readonly gum?: boolean };
};

export type PhotoRegistration = {
  readonly onPick?: (point: Point) => void;
  readonly marks?: readonly { readonly point: Point; readonly label: string }[];
  readonly wire?: string;
};

export type SceneProps = {
  readonly contourPreview?: boolean;
  /**
   * The edits whose change is lit on the picture (Form and Colour): `key` counts them; `resting` holds while the
   * picture shows the design as committed (no slider held, no preview over it).
   */
  readonly changeFlash?: { readonly key: number; readonly resting: boolean };
  readonly exposedDentition?: boolean;
  readonly photoLabel?: string;
  readonly onPickPhotoShade?: (shade: ToothShade | null) => void;
  readonly focusPhotoShadePicker?: boolean;
  readonly onDraftChange?: (plan: ViewPlan | null) => void;
  readonly plan: ViewPlan;
  readonly tool: Tool;
  /** The Gingiva stage is open: the zenith of every designed tooth stands on the photo, to be dragged. */
  /** The photograph is put aside (not on screen): it is not painted until it is shown again. */
  readonly asleep?: boolean;
  readonly gum?: boolean;
  /** Read-only margin guides in this photograph's own pixels. */
  readonly photoGumCurves?: readonly (readonly Point[])[];
  /** The lines whose points are handles while the lines are edited (the stage's own; all of them when absent). */
  readonly lineKeys?: readonly LineKey[];
  /**
   * What the picture should show: the whole face or the mouth near. The scene
   * glides there when the word changes; without it the tool decides.
   */
  readonly framing?: "face" | "mouth";
  /** A temporary whole retracted photo for marking the places of the row. */
  readonly placingRow?: boolean;
  /** The Tooth panel for this tooth may hide a piece of the photo. */
  readonly revealTooth?: number;
  readonly display: Display;
  readonly selectedTooth: number | null;
  /** How the chosen tooth is taken by hand: its outline and the zones about it, or the points of its form. */
  readonly toothWay?: ToothWay;
  readonly editScope?: EditScope;
  readonly shapeScope?: EditScope;
  readonly registration?: PhotoRegistration;
  readonly waxupLayer?: import("../waxup/projection").WaxupLayer | null;
  /** Called once per finished gesture (on release), never per frame. */
  readonly onPlanChange: (next: ViewPlan) => void;
  readonly onSelectTooth: (fdi: number | null) => void;
  /** Several teeth chosen at once in the scene (a frame drawn with Shift, or Shift and a press on a tooth). */
  readonly onSelectTeeth?: (fdis: number[]) => void;
  readonly onDisplayChange: (next: Display) => void;
};

export const EMPTY_PLAN: ViewPlan = {
  photo: null,
  lines: [],
  mouthOpening: [],
  teeth: [],
  mmPerPx: null,
  scaleApproximate: true,
};

export const DEFAULT_DISPLAY: Display = {
  lines: true,
  teeth: true,
  after: false,
  split: null,
  monochrome: false,
  mirror: false,
};


/** Millimetres per photo pixel where the photograph was measured (a scan, or the real width of 11), else null. */
export function measuredMmPerPx(plan: Pick<ViewPlan, "mmPerPx" | "scaleApproximate" | "scaleCalibrated">): number | null {
  if (plan.mmPerPx === null || !(plan.mmPerPx > 0)) return null;
  return !plan.scaleApproximate || plan.scaleCalibrated ? plan.mmPerPx : null;
}

/** An absent treatment selection is a legacy plan with every saved crown accessible. */
export function inTreatmentScope(plan: ViewPlan, fdi: number): boolean {
  return plan.treatmentFdis?.some(id => id === fdi) ?? true;
}
