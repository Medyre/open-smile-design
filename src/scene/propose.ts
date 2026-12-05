/**
 * A stand-in first proposal until face detection (lane B) and proportions
 * (lane C) exist: everything is laid out by proportions of a frontal,
 * face-aligned portrait (as in FFHQ-style crops: eyes near 46 % of the height,
 * the mouth near 73 %). On such crops it lands near the real mouth; on any
 * other photo it is simply a starting point for the hand.
 */
import { anteriorWidthWeights, DEFAULT_AESTHETIC_TARGETS, widthProfileOf, type AestheticTargets } from "../core/aesthetics";
import { validAestheticTargets } from "../core/plan-schema";
import type { FaceLine, Photo, Point, ToothDesign, ViewPlan } from "../core/view";
import { isNaturalCrownFormId, isNaturalLibraryReady, isUserCrownFormId, naturalCrownForm } from "../library";
import { userCrownPreview } from "../library/runtimeCatalogue";
import { createCrownFormFromRecord, isCrownFdi } from "../teeth";
import { proposeToothFrames } from "../proportions";
import { isEditLocked } from "./editScope";
import { createNaturalContour } from "./designCrowns";
import { regenerateRow } from "./crownSkeleton";
import { placeRowByArch } from "./archRow";
import {
  APPARENT_LENGTH,
  APPARENT_WIDTH,
  CENTRAL_W_TO_L,
  onPhotoLeft,
  toothFrame,
  toothClassOf,
  toothOutline,
  UPPER_FRONT,
  type ToothClass,
} from "./teeth2d";

/*
 * Face-box units: the face square is 1 × 1, x from the midline, y from its
 * top. Measured by eye on eight smiling SFHQ faces (synthetic, aligned like
 * FFHQ): upper lip border 0.71–0.74 (mean 0.727), incisal edges of the
 * centrals 0.75–0.79 (0.766), commissures ±0.12–0.135 at 0.72–0.74, central
 * incisors 0.035–0.04 wide, eyes at 0.47.
 */
const EYE_Y = 0.47;
const EYE_HALF = 0.115;
/** Interpupillary distance taken as 63 mm (adult mean): the scale for small offsets. */
const MM = (2 * EYE_HALF) / 63;
const CENTRAL_W = 0.036; // apparent width of a central from the front
const CENTRAL_L = CENTRAL_W / CENTRAL_W_TO_L;

const INCISAL_Y = 0.766; // incisal edge of the centrals
const COMMISSURE = { x: 0.126, y: 0.728 };
/** How far the incisal edges rise from the centrals to the commissures (the smile arc). */
const ARC_RISE = 0.026;
const LOWER_LIP_Y = 0.773;
const LOWER_LIP_RISE = 0.045;

/** Mesial crown tip of each class, degrees. */
const TIP_DEG: Readonly<Record<ToothClass, number>> = {
  central: 2,
  lateral: 4,
  canine: 5,
  premolar1: 3,
  premolar2: 3,
  molar1: 0, molar2: 0,
};
/** Laterals stand a little below the gingival line of centrals and canines. */
const ZENITH_DROP: Readonly<Record<ToothClass, number>> = {
  central: 0,
  lateral: 0.5 * MM,
  canine: 0,
  premolar1: 0.4 * MM,
  premolar2: 0.8 * MM,
  molar1: MM, molar2: MM,
};

const arcY = (x: number) => INCISAL_Y - ARC_RISE * Math.min(1, (x / COMMISSURE.x) ** 2);
const lowerLipY = (x: number) => LOWER_LIP_Y - LOWER_LIP_RISE * Math.min(1, (x / COMMISSURE.x) ** 2);

export function proposeDemoPlan(photo: Photo): ViewPlan {
  const W = photo.widthPx;
  const H = photo.heightPx;
  const S = Math.min(W, H);
  const x0 = (W - S) / 2;
  const y0 = (H - S) / 2;
  const P = (x: number, y: number): Point => ({ x: x0 + S * (0.5 + x), y: y0 + S * y });

  // Teeth, from the midline outwards on each side.
  const useNatural = isNaturalLibraryReady();
  const teeth: ToothDesign[] = [];
  const zeniths = new Map<number, Point>();
  for (const side of [-1, 1] as const) {
    let edge = 0;
    const order = side < 0 ? [11, 12, 13, 14, 15] : [21, 22, 23, 24, 25];
    for (const fdi of order) {
      const cls = toothClassOf(fdi);
      const w = CENTRAL_W * APPARENT_WIDTH[cls];
      const l = CENTRAL_L * APPARENT_LENGTH[cls];
      const cx = side * (edge + w / 2);
      edge += w;
      const incisal = arcY(cx);
      const zenith = P(cx, incisal - l + ZENITH_DROP[cls]);
      const tip = (TIP_DEG[cls] * Math.PI) / 180;
      const outline = toothOutline(fdi, {
        zenith,
        width: w * S,
        length: (l - ZENITH_DROP[cls]) * S,
        tilt: onPhotoLeft(fdi) ? -tip : tip,
      });
      zeniths.set(fdi, zenith);
      const baseTooth: ToothDesign = { fdi, outline, origin: "proposed" };
      teeth.push(useNatural ? createNaturalContour(baseTooth) : baseTooth);
    }
  }
  teeth.sort((a, b) => UPPER_FRONT.indexOf(a.fdi) - UPPER_FRONT.indexOf(b.fdi));
  teeth.splice(0, teeth.length, ...regenerateRow(teeth, { join: true }));

  const upperLip: Point[] = [
    P(-COMMISSURE.x, COMMISSURE.y),
    P(-0.094, 0.722),
    P(-0.044, 0.72),
    P(0, 0.724),
    P(0.044, 0.72),
    P(0.094, 0.722),
    P(COMMISSURE.x, COMMISSURE.y),
  ];
  const lowerLip: Point[] = [0.094, 0.048, 0, -0.048, -0.094].map((x) => P(x, lowerLipY(x)));

  const lines: FaceLine[] = [
    { key: "midline", points: [P(0, 0.2), P(0, 0.92)] },
    { key: "interpupillary", points: [P(-EYE_HALF, EYE_Y), P(EYE_HALF, EYE_Y)] },
    { key: "commissural", points: [P(-COMMISSURE.x, COMMISSURE.y), P(COMMISSURE.x, COMMISSURE.y)] },
    { key: "smileCurve", points: [-0.11, -0.055, 0, 0.055, 0.11].map((x) => P(x, lowerLipY(x))) },
    { key: "upperLip", points: [P(-0.11, 0.724), P(-0.055, 0.72), P(0, 0.724), P(0.055, 0.72), P(0.11, 0.724)] },
    { key: "gingival", points: [13, 11, 21, 23].map((f) => zeniths.get(f)!) },
  ];

  return {
    photo,
    lines: lines.map((line) => ({ ...line, origin: "proposed" })),
    mouthOpening: [...upperLip, ...lowerLip],
    mouthOpeningOrigin: "proposed",
    teeth,
    mmPerPx: null,
    scaleApproximate: true,
  };
}

type DetectedGuides = {
  readonly lines: readonly FaceLine[];
  readonly mouthOpening: readonly Point[];
  readonly landmarks: readonly { readonly id: string; readonly point: Point }[];
  readonly headYawRad?: number;
};

/**
 * Frontal projected apparent width weights accounting for maxillary arch curvature:
 * row 13-23 is sized directly to the anterior smile span, while premolars retain
 * realistic buccal foreshortening as the arch curves posteriorly.
 */
const FRONTAL_APPARENT_WIDTH: Readonly<Record<ToothClass, number>> = {
  central: 1,
  lateral: 0.72,
  canine: 0.58,
  premolar1: 0.38,
  premolar2: 0.26,
  molar1: 0.20, molar2: 0.15,
};

type ObservedLandmarks = { readonly landmarks?: readonly { readonly id: string; readonly point: Point }[] };

/** Immutable source observations. Earlier projects without detector evidence return empty features. */
export function readAestheticObservations(plan: ObservedLandmarks) {
  const marks = plan.landmarks ?? [];
  const series = (prefix: string) => marks.filter(p => p.id.startsWith(prefix))
    .sort((a, b) => Number(a.id.slice(prefix.length)) - Number(b.id.slice(prefix.length)))
    .map(p => p.point);
  return {
    facialMidline: series("observed-facial-midline-"),
    dentalSeam: marks.find(p => p.id === "observed-upper-seam")?.point ?? null,
    /** The facial midline carried back to the teeth for head yaw (detector), when there is one. */
    facialAtTeeth: marks.find(p => p.id === "facial-midline-at-teeth")?.point ?? null,
    incisalCurve: series("observed-upper-incisal-"),
  };
}

export function readAestheticTargets(plan: ObservedLandmarks & Pick<ViewPlan, "aestheticTargets">): AestheticTargets {
  // Profiles once stored under their authors' names are read under the names of what they are.
  if (plan.aestheticTargets) return { ...plan.aestheticTargets, widthProfile: widthProfileOf(plan.aestheticTargets.widthProfile) };
  return { ...DEFAULT_AESTHETIC_TARGETS, midlineSource: readAestheticObservations(plan).dentalSeam ? "dental" : "facial" };
}

function framesFromGuides(guides: Pick<DetectedGuides, "lines" | "mouthOpening"> & {
  readonly landmarks?: DetectedGuides["landmarks"];
  readonly mouthOpeningOrigin?: ViewPlan["mouthOpeningOrigin"];
  readonly headYawRad?: number;
  readonly aestheticTargets?: AestheticTargets;
}) {
  const left = guides.landmarks?.find((point) => point.id === "enamel-left")?.point;
  const right = guides.landmarks?.find((point) => point.id === "enamel-right")?.point;
  const enamelSpanPoints: readonly [Point, Point] | undefined = left && right && guides.mouthOpeningOrigin !== "hand"
    ? [left, right] : undefined;
  const enamelWidthPx = enamelSpanPoints
    ? Math.hypot(enamelSpanPoints[1].x - enamelSpanPoints[0].x, enamelSpanPoints[1].y - enamelSpanPoints[0].y) : undefined;
  const target = readAestheticTargets(guides);
  const widths = anteriorWidthWeights(target);
  if (!widths) return null;
  const observations = readAestheticObservations(guides);
  if (target.midlineSource === "dental" && !observations.dentalSeam) return null;
  const frames = proposeToothFrames(guides, {
    horizonReference: target.horizonReference,
    cantOffsetDeg: target.cantOffsetDeg,
    centerPoint: target.midlineSource === "dental" ? observations.dentalSeam ?? undefined : observations.facialAtTeeth ?? undefined,
    midlineOffsetPx: target.midlineOffsetPx, edgeOffsetPx: target.edgeOffsetPx,
    widthHeightRatio: guides.aestheticTargets && target.useWidthHeightRatio !== false ? target.widthHeightRatio : undefined,
    enamelWidthPx,
    enamelSpanPoints,
    corridorFraction: 0.04,
    incisalClearancePx: 0,
    apparentWidth: { ...FRONTAL_APPARENT_WIDTH, ...widths },
    maxOpenDropRatio: 1.45,
    fullApertureSpan: true,
    // Contralateral teeth of a pair share the same proposed width, mirrored about
    // the midline; head yaw is still kept on the plan for midline projection and 3D depth.
    headYawRad: 0,
    anatomicalSteps: true,
  });
  return frames && withRowScale(frames, target.rowScale ?? 1);
}

/**
 * The proposed row at the size Row size gave it: every width and length times `k` and the zeniths spread from the
 * centrals' contact across the row as much, their level kept (the necks stay on the gum, the edges follow), as the
 * row laid by hand is (`scaleRow`).
 */
function withRowScale<F extends { readonly fdi: number; readonly zenith: Point; readonly width: number; readonly length: number; readonly tilt: number }>(frames: readonly F[], k: number): F[] {
  const right = frames.find((f) => f.fdi === 11), left = frames.find((f) => f.fdi === 21);
  if (!right || !left || Math.abs(k - 1) < 1e-6) return [...frames];
  const across = { x: Math.cos(right.tilt), y: Math.sin(right.tilt) };
  const mid = { x: (right.zenith.x + left.zenith.x) / 2, y: (right.zenith.y + left.zenith.y) / 2 };
  return frames.map((f) => {
    const a = (f.zenith.x - mid.x) * across.x + (f.zenith.y - mid.y) * across.y;
    return { ...f, zenith: { x: f.zenith.x + across.x * a * (k - 1), y: f.zenith.y + across.y * a * (k - 1) }, width: f.width * k, length: f.length * k };
  });
}

/** Planned 11/21 incisal junction in the same upright-photo frame as a clinician's click. */
export function plannedIncisalJunction(plan: ViewPlan) {
  const frames = framesFromGuides(plan);
  const right = frames?.find(frame => frame.fdi === 11);
  const left = frames?.find(frame => frame.fdi === 21);
  if (!right || !left) return null;
  const across = { x: Math.cos(right.tilt), y: Math.sin(right.tilt) };
  const down = { x: -across.y, y: across.x };
  const zenithDifference = (left.zenith.x - right.zenith.x) * down.x + (left.zenith.y - right.zenith.y) * down.y;
  const incisalLevel = (right.length + left.length + zenithDifference) / 2;
  return { across, down, point: {
    x: right.zenith.x + across.x * right.width / 2 + down.x * incisalLevel,
    y: right.zenith.y + across.y * right.width / 2 + down.y * incisalLevel,
  }};
}

/** Re-evaluate the smile arc at the new transverse position before applying the vertical correction. */
export function useIncisalJunction(plan: ViewPlan, point: Point): ViewPlan | null {
  const current = plannedIncisalJunction(plan);
  if (!current) return null;
  const target = readAestheticTargets(plan);
  const deltaX = (point.x - current.point.x) * current.across.x + (point.y - current.point.y) * current.across.y;
  const midlineOffsetPx = target.midlineOffsetPx + deltaX;
  const moved = plannedIncisalJunction({ ...plan, aestheticTargets: { ...target, midlineOffsetPx } });
  if (!moved) return null;
  const deltaY = (point.x - moved.point.x) * moved.down.x + (point.y - moved.point.y) * moved.down.y;
  const updated = applyAestheticTargets(plan, { midlineOffsetPx, edgeOffsetPx: target.edgeOffsetPx + deltaY });
  const result = plannedIncisalJunction(updated);
  return result && Math.hypot(result.point.x - point.x, result.point.y - point.y) < 0.01 ? updated : null;
}

export function proposeFromLandmarks(photo: Photo, guides: DetectedGuides): ViewPlan | null {
  const observedEdge = readAestheticObservations(guides).incisalCurve;
  const lines = guides.lines.map(line => line.key === "smileCurve" && observedEdge.length >= 2
    ? { ...line, points: observedEdge } : line);
  const frames = framesFromGuides({ ...guides, lines });
  if (!frames) return null;
  const useNatural = isNaturalLibraryReady();
  // Behind the canines the row stands on the arch the designed front gives, seen from a portrait's distance;
  // the canines keep the widths the chosen proportion gives them and take the arch's turn.
  const teeth: ToothDesign[] = placeRowByArch(regenerateRow(frames.map((frame) => {
    const baseTooth: ToothDesign = {
      fdi: frame.fdi,
      outline: toothOutline(frame.fdi, frame),
      origin: "proposed",
    };
    return useNatural ? createNaturalContour(baseTooth) : baseTooth;
  }), { join: true }), null, { kind: "portrait", canine: "designed" });
  // The visible inner lip comes from the model. Proposed cervical positions
  // come from the shape fit and remain separately editable.
  const gingival: FaceLine = {
    key: "gingival",
    points: frames.filter(({ fdi }) => [13, 11, 21, 23].includes(fdi)).map(({ zenith }) => zenith),
    origin: "proposed",
  };
  return {
    photo,
    lines: [...lines.map((line): FaceLine => ({ ...line, origin: "detected" })), gingival],
    landmarks: guides.landmarks.map((landmark) => ({ ...landmark, origin: "detected" })),
    mouthOpening: guides.mouthOpening,
    mouthOpeningOrigin: "detected",
    teeth,
    mmPerPx: null,
    scaleApproximate: true,
    ...(guides.headYawRad !== undefined ? { headYawRad: guides.headYawRad } : {}),
  };
}

/** Refit generated contours to the current guides, keeping hand edits intact. */
export function reproposeFromGuides(plan: ViewPlan): ViewPlan {
  if (!plan.photo) return plan;
  const frames = framesFromGuides(plan);
  if (!frames) return plan;

  const byFdi = new Map(frames.map((frame) => [frame.fdi, frame]));
  const scope = plan.treatmentFdis ? new Set<number>(plan.treatmentFdis) : undefined;
  const teeth = plan.teeth.map((tooth) => {
    const frame = byFdi.get(tooth.fdi);
    if (!frame || (scope && !scope.has(tooth.fdi)) || tooth.origin === "hand" || isEditLocked(tooth) || tooth.pose3d) return tooth;
    let outline = toothOutline(tooth.fdi, frame);
    if (tooth.form) {
      // Fit from the immutable local form so repeated updates cannot accumulate spline drift.
      if (!isCrownFdi(tooth.fdi)) return tooth;
      const local = isNaturalCrownFormId(tooth.form.id) ? naturalCrownForm(tooth.fdi, tooth.form)
        : isUserCrownFormId(tooth.form.id) ? userCrownPreview(tooth.fdi, tooth.form)
        : createCrownFormFromRecord(tooth.fdi, tooth.form);
      if (!local) return tooth;
      const source = toothFrame(local.outline);
      if (!(source.width > 0 && source.length > 0)) return tooth;
      const c = Math.cos(frame.tilt), s = Math.sin(frame.tilt);
      outline = local.outline.map(p => {
        const dx = p.x - source.zenith.x, dy = p.y - source.zenith.y;
        const x = (dx * source.v.x + dy * source.v.y) * frame.width / source.width;
        const y = (dx * source.u.x + dy * source.u.y) * frame.length / source.length;
        return { x: frame.zenith.x + x * c - y * s, y: frame.zenith.y + x * s + y * c };
      });
    }
    const sameOutline = outline.length === tooth.outline.length && outline.every((point, index) => {
      const existing = tooth.outline[index];
      return !!existing && Math.hypot(point.x - existing.x, point.y - existing.y) < 1e-5;
    });
    return sameOutline ? tooth : { ...tooth, outline };
  });
  const moved = new Set(teeth.filter((tooth, index) => tooth !== plan.teeth[index]).map((tooth) => tooth.fdi));
  const regenerated = moved.size ? regenerateRow(teeth, { only: moved }) : teeth;
  // The canines and the teeth behind them that moved stand on the arch again (as in the proposal).
  const back = new Set([...moved].filter((fdi) => fdi < 30 && fdi % 10 >= 3));
  const arched = back.size ? placeRowByArch(regenerated, null, { kind: "portrait", only: back, canine: "designed" }) : regenerated;
  // A tooth whose generated outline comes out where it already was keeps its object (no endless refits).
  const generated = arched.map((tooth, index) => {
    const before = plan.teeth[index]!;
    return tooth.outline.length === before.outline.length && tooth.outline.every((p, i) =>
      Math.hypot(p.x - before.outline[i]!.x, p.y - before.outline[i]!.y) < 1e-4) && tooth.form === before.form ? before : tooth;
  });
  return generated.some((tooth, index) => tooth !== plan.teeth[index]) ? { ...plan, teeth: generated } : plan;
}

/** Fit editable generated upper crowns. Local tooth edits and measured source landmarks remain intact. */
export function applyAestheticTargets(plan: ViewPlan, patch: Partial<AestheticTargets>): ViewPlan {
  if (!plan.photo) return plan;
  const previous = readAestheticTargets(plan);
  const target = { ...previous, ...patch, ...(patch.widthHeightRatio !== undefined ? { useWidthHeightRatio: true } : {}) };
  if (!validAestheticTargets(target) || !framesFromGuides({ ...plan, aestheticTargets: target })) return plan;
  if (plan.aestheticTargets && previous.useWidthHeightRatio === target.useWidthHeightRatio && Object.keys(patch).every(k => previous[k as keyof AestheticTargets] === target[k as keyof AestheticTargets])) return plan;
  // A row fitted to a second photograph has the size that photograph measured. A target that
  // says where the row stands and how it lies (the horizon, the cant, the midline, the edge)
  // moves that row as it is; a row proposed anew from the guides alone would take the size of
  // the mouth's opening instead, a third larger on real cases. A target of size or
  // proportion is a new proposal, as it was.
  const fittedToPair = plan.landmarks?.some((mark) => mark.id.startsWith("paired-placement-")) ?? false;
  if (fittedToPair && Object.keys(patch).every((key) => PLACE_TARGETS.has(key))) {
    const from = plannedIncisalJunction({ ...plan, aestheticTargets: plan.aestheticTargets ? previous : undefined });
    const to = plannedIncisalJunction({ ...plan, aestheticTargets: target });
    if (from && to) {
      const turn = Math.atan2(to.across.y, to.across.x) - Math.atan2(from.across.y, from.across.x);
      const c = Math.cos(turn), s = Math.sin(turn);
      const carry = (p: Point): Point => {
        const dx = p.x - from.point.x, dy = p.y - from.point.y;
        return { x: to.point.x + dx * c - dy * s, y: to.point.y + dx * s + dy * c };
      };
      const scope = plan.treatmentFdis ? new Set<number>(plan.treatmentFdis) : undefined;
      const teeth = plan.teeth.map((tooth) => ((scope && !scope.has(tooth.fdi)) || tooth.origin === "hand" || isEditLocked(tooth) || tooth.pose3d
        ? tooth : { ...tooth, outline: tooth.outline.map(carry) }));
      return { ...plan, aestheticTargets: target, teeth };
    }
  }
  return reproposeFromGuides({ ...plan, aestheticTargets: target });
}

/** The targets that place the row without changing a tooth's size or proportion. */
const PLACE_TARGETS: ReadonlySet<string> = new Set(["horizonReference", "cantOffsetDeg", "midlineSource", "midlineOffsetPx", "edgeOffsetPx"]);
