import { measuredMmPerPx, type LineKey, type Point, type ToothDesign, type ViewPlan } from "../core/view";

export type SmileMetrics = {
  /** Average central incisor width-to-height ratio in percent (clinical target ~75–85%). */
  readonly centralWidthHeightPct: number | null;
  /** Average apparent lateral-to-central width ratio in percent (RED target ~68–76%). */
  readonly lateralToCentralPct: number | null;
  /** Average apparent canine-to-lateral width ratio in percent. */
  readonly canineToLateralPct: number | null;
  /** Signed interpupillary cant angle in degrees relative to image horizontal. */
  readonly interpupillaryCantDeg: number | null;
  /** Absolute angular divergence in degrees between interpupillary and commissural lines (vertical facial asymmetry). */
  readonly horizonDivergenceDeg: number | null;
  /** Signed central incisal edge displacement relative to the patient's observed original edge (+ lengthens downward). */
  readonly centralIncisalShift: { readonly value: number; readonly unit: "mm" | "px" } | null;
  /** Perpendicular distance between central incisor contact midpoint and facial midline. */
  readonly midlineOffset: { readonly value: number; readonly unit: "mm" | "px" } | null;
  /** Average central incisor width in mm when calibrated. */
  readonly centralWidthMm: number | null;
  /** Average central incisor width in photo px (what an uncalibrated distance is told against). */
  readonly centralWidthPx: number | null;
};

function linePoints(plan: ViewPlan, key: LineKey): readonly Point[] | null {
  const pts = plan.lines.find((line) => line.key === key)?.points;
  return pts && pts.length >= 2 ? pts : null;
}

function unitHorizontalAxis(plan: ViewPlan): Point {
  const eyes = linePoints(plan, "interpupillary");
  if (eyes) {
    const dx = eyes[eyes.length - 1]!.x - eyes[0]!.x;
    const dy = eyes[eyes.length - 1]!.y - eyes[0]!.y;
    const len = Math.hypot(dx, dy);
    if (len > 1e-6) {
      return dx >= 0 ? { x: dx / len, y: dy / len } : { x: -dx / len, y: -dy / len };
    }
  }
  const midline = linePoints(plan, "midline");
  if (midline) {
    const dx = midline[midline.length - 1]!.x - midline[0]!.x;
    const dy = midline[midline.length - 1]!.y - midline[0]!.y;
    const len = Math.hypot(dx, dy);
    if (len > 1e-6) {
      // Midline runs downward (+y), so horizontal right is (+dy, -dx)
      const hx = dy / len;
      const hy = -dx / len;
      return hx >= 0 ? { x: hx, y: hy } : { x: -hx, y: -hy };
    }
  }
  return { x: 1, y: 0 };
}

type ToothExtent = {
  readonly width: number;
  readonly height: number;
  readonly center: Point;
};

function measureTooth(tooth: ToothDesign, axisX: Point, axisY: Point): ToothExtent | null {
  if (tooth.outline.length < 3) return null;
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const p of tooth.outline) {
    const u = p.x * axisX.x + p.y * axisX.y;
    const v = p.x * axisY.x + p.y * axisY.y;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const width = maxU - minU;
  const height = maxV - minV;
  if (!(width > 1e-6 && height > 1e-6)) return null;
  const midU = (minU + maxU) / 2;
  const midV = (minV + maxV) / 2;
  return {
    width,
    height,
    center: {
      x: midU * axisX.x + midV * axisY.x,
      y: midU * axisX.y + midV * axisY.y,
    },
  };
}

function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

/**
 * Computes clinical smile-design proportions directly from the current 2D facial guides
 * and tooth outlines so the clinician has immediate live feedback during calibration and editing.
 */
export function measureSmileMetrics(plan: ViewPlan, row: "upper" | "lower" = "upper"): SmileMetrics {
  // The front row whose proportions are told: the upper one; the lower one where a window is about it
  // (a design of lower teeth alone). The person's right, then left: central, lateral, canine.
  const [right, left] = row === "upper" ? [[11, 12, 13], [21, 22, 23]] as const : [[41, 42, 43], [31, 32, 33]] as const;
  const axisX = unitHorizontalAxis(plan);
  const axisY: Point = { x: -axisX.y, y: axisX.x };

  const extents = new Map<number, ToothExtent>();
  for (const tooth of plan.teeth) {
    const extent = measureTooth(tooth, axisX, axisY);
    if (extent) extents.set(tooth.fdi, extent);
  }

  const centralRatios: number[] = [];
  const centralWidthsPx: number[] = [];
  for (const fdi of [right[0], left[0]]) {
    const ext = extents.get(fdi);
    if (ext) {
      centralRatios.push((ext.width / ext.height) * 100);
      centralWidthsPx.push(ext.width);
    }
  }

  const latCentralRatios: number[] = [];
  for (const [lat, cen] of [[right[1], right[0]], [left[1], left[0]]] as const) {
    const a = extents.get(lat);
    const b = extents.get(cen);
    if (a && b && b.width > 1e-6) latCentralRatios.push((a.width / b.width) * 100);
  }

  const canineLatRatios: number[] = [];
  for (const [can, lat] of [[right[2], right[1]], [left[2], left[1]]] as const) {
    const a = extents.get(can);
    const b = extents.get(lat);
    if (a && b && b.width > 1e-6) canineLatRatios.push((a.width / b.width) * 100);
  }

  let interpupillaryCantDeg: number | null = null;
  const eyes = linePoints(plan, "interpupillary");
  if (eyes) {
    const dx = eyes[eyes.length - 1]!.x - eyes[0]!.x;
    const dy = eyes[eyes.length - 1]!.y - eyes[0]!.y;
    if (Math.hypot(dx, dy) > 1e-6) {
      const signedDx = dx >= 0 ? dx : -dx;
      const signedDy = dx >= 0 ? dy : -dy;
      interpupillaryCantDeg = (Math.atan2(signedDy, signedDx) * 180) / Math.PI;
    }
  }

  let horizonDivergenceDeg: number | null = null;
  const corners = linePoints(plan, "commissural");
  if (interpupillaryCantDeg !== null && corners) {
    const dx = corners[corners.length - 1]!.x - corners[0]!.x;
    const dy = corners[corners.length - 1]!.y - corners[0]!.y;
    if (Math.hypot(dx, dy) > 1e-6) {
      const signedDx = dx >= 0 ? dx : -dx;
      const signedDy = dx >= 0 ? dy : -dy;
      const commissuralDeg = (Math.atan2(signedDy, signedDx) * 180) / Math.PI;
      horizonDivergenceDeg = Math.abs(interpupillaryCantDeg - commissuralDeg);
    }
  }

  // Signed 11/21 incisal edge shift relative to the patient's observed original incisal level
  // (+ lengthens downward, - shortens upward). Helps flag Calamita's >= 2 mm functional check.
  let centralIncisalShift: SmileMetrics["centralIncisalShift"] = null;
  const centralTeeth = plan.teeth.filter((t) => t.fdi === 11 || t.fdi === 21);
  if (centralTeeth.length > 0 && plan.landmarks?.length) {
    const designedEdgeV: number[] = [];
    for (const t of centralTeeth) {
      let maxV = -Infinity;
      for (const p of t.outline) {
        const v = p.x * axisY.x + p.y * axisY.y;
        if (v > maxV) maxV = v;
      }
      if (Number.isFinite(maxV)) designedEdgeV.push(maxV);
    }
    const observedEdgeV: number[] = [];
    for (const fdi of [11, 21]) {
      const mark =
        plan.landmarks.find((m) => m.id === `manual-portrait-fdi-${fdi}-incisal`) ??
        plan.landmarks.find((m) => m.id === `observed-portrait-fdi-${fdi}-incisal`) ??
        plan.landmarks.find((m) => m.id === `paired-placement-${fdi}-from-1`);
      if (mark) observedEdgeV.push(mark.point.x * axisY.x + mark.point.y * axisY.y);
    }
    if (observedEdgeV.length === 0) {
      const curvePts = plan.landmarks
        .filter((m) => m.id.startsWith("observed-upper-incisal-"))
        .sort((a, b) => Number(a.id.slice(23)) - Number(b.id.slice(23)))
        .map((m) => m.point);
      if (curvePts.length >= 2) {
        const midPt = curvePts[Math.floor(curvePts.length / 2)]!;
        observedEdgeV.push(midPt.x * axisY.x + midPt.y * axisY.y);
      }
    }
    const desMean = mean(designedEdgeV);
    const obsMean = mean(observedEdgeV);
    if (desMean !== null && obsMean !== null) {
      const deltaPx = desMean - obsMean;
      const k = measuredMmPerPx(plan);
      centralIncisalShift = k !== null
        ? { value: deltaPx * k, unit: "mm" }
        : { value: deltaPx, unit: "px" };
    }
  }

  let midlineOffset: SmileMetrics["midlineOffset"] = null;
  const midline = linePoints(plan, "midline");
  const t11 = extents.get(11);
  const t21 = extents.get(21);
  if (midline && t11 && t21) {
    const contact: Point = {
      x: (t11.center.x + t21.center.x) / 2,
      y: (t11.center.y + t21.center.y) / 2,
    };
    const p0 = midline[0]!;
    const p1 = midline[midline.length - 1]!;
    const mx = p1.x - p0.x;
    const my = p1.y - p0.y;
    const mLen = Math.hypot(mx, my);
    if (mLen > 1e-6) {
      const distPx = Math.abs((contact.x - p0.x) * my - (contact.y - p0.y) * mx) / mLen;
      // A distance in mm only where the photograph was measured: an assumed scale is no measurement.
      const k = measuredMmPerPx(plan);
      midlineOffset = k !== null
        ? { value: distPx * k, unit: "mm" }
        : { value: distPx, unit: "px" };
    }
  }

  const avgCentralPx = mean(centralWidthsPx);
  const measured = measuredMmPerPx(plan);
  const centralWidthMm = avgCentralPx !== null && measured !== null ? avgCentralPx * measured : null;

  return {
    centralWidthHeightPct: mean(centralRatios),
    lateralToCentralPct: mean(latCentralRatios),
    canineToLateralPct: mean(canineLatRatios),
    interpupillaryCantDeg,
    horizonDivergenceDeg,
    centralIncisalShift,
    midlineOffset,
    centralWidthMm,
    centralWidthPx: avgCentralPx,
  };
}
