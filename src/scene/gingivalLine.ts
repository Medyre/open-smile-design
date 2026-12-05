/**
 * Gingival architecture presets (Calamita step, Lasserre W / V, distal zenith
 * shift) and clinical smile exposure / buccal corridor measurements (Tjan).
 */
import { inTreatmentScope, type FaceLine, type Point, type ToothDesign, type ViewPlan } from "../core/view";
import { resolveFacialHorizon } from "../proportions";
import { isEditLocked } from "./editScope";
import { add, dot, mul, sub } from "./geometry";
import { onPhotoLeft, toothClassOf, toothFrame } from "./teeth2d";
import { withGumPlanned } from "./seatNecks";

export type GingivalPattern = "calamita" | "w" | "v";

/** Target cervical zenith drop below the central incisor zenith, as a fraction of central crown height. */
export const PATTERN_ZENITH_DROP: Readonly<Record<GingivalPattern, Readonly<Record<number, number>>>> = {
  // Calamita: centrals & canines level, laterals ~0.5–1.0 mm coronal (~8% of central height)
  calamita: { 1: 0, 2: 0.08, 3: 0.015, 4: 0.13, 5: 0.19, 6: 0.22, 7: 0.24 },
  // Lasserre W: distinctly more coronal lateral zeniths creating a pronounced scalloped W line
  w: { 1: 0, 2: 0.135, 3: 0.01, 4: 0.15, 5: 0.21, 6: 0.24, 7: 0.26 },
  // Lasserre V: centrals, laterals, and canines closely aligned along a smooth continuous sweep
  v: { 1: 0, 2: 0.025, 3: 0.01, 4: 0.09, 5: 0.15, 6: 0.19, 7: 0.22 },
};

/**
 * Apply a clinical gingival zenith architecture (`calamita`, `w`, `v`) or subtle
 * distal zenith shift to editable upper crowns while locking every tooth's incisal
 * edge in place. Keeps the `gingival` reference line synchronized with [13, 11, 21, 23].
 */
export function applyGingivalArchitecture(
  plan: ViewPlan,
  options: { readonly pattern?: GingivalPattern; readonly distalZenithShift?: boolean },
): ViewPlan {
  const upperTeeth = plan.teeth.filter((t) => t.fdi < 30 && t.state !== "kept" && inTreatmentScope(plan, t.fdi));
  const c11 = upperTeeth.find((t) => t.fdi === 11);
  const c21 = upperTeeth.find((t) => t.fdi === 21);
  const refCentral = c11 ?? c21;
  if (!refCentral) return plan;

  const across = resolveFacialHorizon(
    plan.lines,
    plan.aestheticTargets?.horizonReference ?? "interpupillary",
    plan.aestheticTargets?.cantOffsetDeg ?? 0,
  );
  const down: Point = { x: -across.y, y: across.x };

  const f11 = c11 ? toothFrame(c11.outline) : null;
  const f21 = c21 ? toothFrame(c21.outline) : null;
  const centralLen = f11 && f21 ? (f11.length + f21.length) * 0.5 : toothFrame(refCentral.outline).length;
  if (!(centralLen > 2)) return plan;

  const centralZenithY = f11 && f21
    ? (dot(f11.zenith, down) + dot(f21.zenith, down)) * 0.5
    : dot(toothFrame(refCentral.outline).zenith, down);

  let changed = false;
  const zeniths = new Map<number, Point>();
  const teeth: ToothDesign[] = plan.teeth.map((tooth) => {
    if (tooth.fdi >= 30 || tooth.state === "kept" || !inTreatmentScope(plan, tooth.fdi) || isEditLocked(tooth)) {
      if (tooth.fdi < 30) zeniths.set(tooth.fdi, toothFrame(tooth.outline).zenith);
      return tooth;
    }
    const frame = toothFrame(tooth.outline);
    if (!(frame.length > 2 && frame.width > 1)) {
      zeniths.set(tooth.fdi, frame.zenith);
      return tooth;
    }

    const pos = tooth.fdi % 10;
    let deltaDown = 0;
    // A tooth whose neck stands further from the pattern's level than this is not stretched to it: it stands somewhere
    // else, and is carried there whole. (Stretched by a capped step at each press, a lateral standing below lifted
    // centrals grew longer at every press of the same pattern.)
    let carry = 0;
    if (options.pattern) {
      const targetY = centralZenithY + (PATTERN_ZENITH_DROP[options.pattern][pos] ?? 0.2) * centralLen;
      const curY = dot(frame.zenith, down);
      // The whole way at once: the same pattern pressed again changes nothing.
      if (Math.abs(targetY - curY) <= centralLen * 0.22) deltaDown = targetY - curY;
      else carry = targetY - curY;
    }
    if (Math.abs(carry) >= 0.05) {
      changed = true;
      const moved = tooth.outline.map((pt) => add(pt, mul(down, carry)));
      zeniths.set(tooth.fdi, toothFrame(moved).zenith);
      return withGumPlanned({ ...tooth, outline: moved, origin: "hand" }, true);
    }

    // Calamita p. 106 / Lasserre p. 129: distal zenith offset on centrals (~8% width) & laterals (~5% width)
    let deltaDistal = 0;
    if (options.distalZenithShift) {
      const cls = toothClassOf(tooth.fdi);
      const frac = cls === "central" ? 0.08 : cls === "lateral" ? 0.05 : 0;
      if (frac > 0) {
        const distalSign = onPhotoLeft(tooth.fdi) ? -1 : 1;
        deltaDistal = distalSign * frame.width * frac;
      }
    }

    if (Math.abs(deltaDown) < 0.05 && Math.abs(deltaDistal) < 0.05) {
      zeniths.set(tooth.fdi, frame.zenith);
      return tooth;
    }

    changed = true;
    const outline = tooth.outline.map((pt) => {
      const v = Math.max(0, Math.min(1, dot(sub(pt, frame.zenith), frame.u) / frame.length));
      // Smooth cervical weight: 1 at gingival zenith (v=0), 0 at incisal edge (v=1)
      const wY = (1 - v) * (1 - v);
      const wX = Math.max(0, 1 - v / 0.45);
      const shift = add(mul(down, deltaDown * wY), mul(across, deltaDistal * wX * wX));
      return add(pt, shift);
    });
    // The gum over this crown is planned now: its neck stands where the pattern puts it, not on the photograph's gum.
    const updated: ToothDesign = withGumPlanned({ ...tooth, outline, origin: "hand" }, true);
    zeniths.set(tooth.fdi, toothFrame(outline).zenith);
    return updated;
  });

  if (!changed) return plan;

  const gingivalPts = [13, 11, 21, 23].map((fdi) => zeniths.get(fdi)).filter((p): p is Point => !!p);
  let lines: readonly FaceLine[] = plan.lines;
  if (gingivalPts.length >= 2) {
    const hasGingival = plan.lines.some((l) => l.key === "gingival");
    lines = hasGingival
      ? plan.lines.map((l) => (l.key === "gingival" ? { ...l, points: gingivalPts, origin: "hand" as const } : l))
      : [...plan.lines, { key: "gingival", points: gingivalPts, origin: "hand" as const }];
  }
  return { ...plan, teeth, lines };
}

export type TjanCategory = "low" | "average" | "high";

export type SmileExposureMetrics = {
  /** Visible central crown height under the upper lip as a percent of full central crown length (>100% = gingival show). */
  readonly centralExposurePct: number | null;
  /** Tjan 3-category smile line classification: low (<75%), average (75–100%), high (>100%). */
  readonly tjanCategory: TjanCategory | null;
  /** Photo-left (patient right) buccal corridor width as percent of total smile opening width. */
  readonly leftCorridorPct: number | null;
  /** Photo-right (patient left) buccal corridor width as percent of total smile opening width. */
  readonly rightCorridorPct: number | null;
};

/**
 * Measure central incisor exposure (Tjan low / average / high) and bilateral
 * buccal corridors relative to the portrait's mouth opening (Calamita / Lasserre).
 */
export function measureSmileExposure(plan: ViewPlan): SmileExposureMetrics {
  const empty: SmileExposureMetrics = {
    centralExposurePct: null,
    tjanCategory: null,
    leftCorridorPct: null,
    rightCorridorPct: null,
  };
  if (plan.mouthOpening.length < 3) return empty;

  const across = resolveFacialHorizon(
    plan.lines,
    plan.aestheticTargets?.horizonReference ?? "interpupillary",
    plan.aestheticTargets?.cantOffsetDeg ?? 0,
  );
  const down: Point = { x: -across.y, y: across.x };

  const mouthXs = plan.mouthOpening.map((p) => dot(p, across));
  const mouthMinX = Math.min(...mouthXs);
  const mouthMaxX = Math.max(...mouthXs);
  const mouthWidth = mouthMaxX - mouthMinX;
  if (!(mouthWidth > 4)) return empty;

  const upperTeeth = plan.teeth.filter((t) => t.fdi < 30 && t.state !== "kept" && inTreatmentScope(plan, t.fdi));
  if (!upperTeeth.length) return empty;

  // Buccal corridors: space from distal-most visible upper crown to each mouth corner
  let archMinX = Infinity;
  let archMaxX = -Infinity;
  for (const t of upperTeeth) {
    for (const p of t.outline) {
      const x = dot(p, across);
      if (x < archMinX) archMinX = x;
      if (x > archMaxX) archMaxX = x;
    }
  }
  const leftCorridorPct = Math.max(0, Math.min(40, ((archMinX - mouthMinX) / mouthWidth) * 100));
  const rightCorridorPct = Math.max(0, Math.min(40, ((mouthMaxX - archMaxX) / mouthWidth) * 100));

  // Upper lip border height near the central midline (lowest-Y mouthOpening points near arch center)
  const centrals = upperTeeth.filter((t) => t.fdi === 11 || t.fdi === 21);
  if (!centrals.length) {
    return { centralExposurePct: null, tjanCategory: null, leftCorridorPct, rightCorridorPct };
  }
  let cMinX = Infinity, cMaxX = -Infinity, cZenithY = 0, cEdgeY = 0, cLen = 0;
  for (const c of centrals) {
    const f = toothFrame(c.outline);
    cZenithY += dot(f.zenith, down);
    cEdgeY += dot(f.zenith, down) + f.length;
    cLen += f.length;
    for (const p of c.outline) {
      const x = dot(p, across);
      if (x < cMinX) cMinX = x;
      if (x > cMaxX) cMaxX = x;
    }
  }
  cZenithY /= centrals.length;
  cEdgeY /= centrals.length;
  cLen /= centrals.length;

  const midX = (cMinX + cMaxX) * 0.5;
  const bandHalf = Math.max(mouthWidth * 0.16, (cMaxX - cMinX) * 0.65);
  let upperLipY = Infinity;
  for (const p of plan.mouthOpening) {
    if (Math.abs(dot(p, across) - midX) <= bandHalf) {
      const y = dot(p, down);
      if (y < upperLipY) upperLipY = y;
    }
  }
  if (!Number.isFinite(upperLipY) || !(cLen > 2)) {
    return { centralExposurePct: null, tjanCategory: null, leftCorridorPct, rightCorridorPct };
  }

  // Exposure % = visible distance from upper lip margin down to incisal edge, divided by central crown length
  const exposedHeight = cEdgeY - upperLipY;
  const centralExposurePct = Math.max(0, Math.min(180, (exposedHeight / cLen) * 100));
  const tjanCategory: TjanCategory = centralExposurePct < 75 ? "low" : centralExposurePct <= 102 ? "average" : "high";

  return { centralExposurePct, tjanCategory, leftCorridorPct, rightCorridorPct };
}
