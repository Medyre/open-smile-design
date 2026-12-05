import type { Point } from "../core/view";

export type UpperToothBand = {
  /** Horizontal midpoint of the visible upper teeth span in upright canvas pixels. */
  readonly midX: number;
  /** Present only when a dark 11/21 crease is resolved between two enamel flanks. */
  readonly seamX?: number;
  /** Leftmost visible upper tooth column in upright canvas pixels. */
  readonly minX: number;
  /** Rightmost visible upper tooth column in upright canvas pixels. */
  readonly maxX: number;
  /** Visible width of the upper teeth span (`maxX - minX`). */
  readonly widthPx: number;
  /** Median lower edge (incisal edge) of the central incisors in upright canvas pixels. */
  readonly centralIncisalY: number;
  /** Smooth incisal curve points (left-to-right) in upright canvas pixels. */
  readonly smileCurve: readonly Point[];
  /** Number of valid tooth columns found. */
  readonly columnCount: number;
};

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : 0.5 * (sorted[mid - 1]! + sorted[mid]!);
}

function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))));
  return sorted[idx]!;
}

/** Sub-pixel parabolic minimum refinement around index `i` of a 1D signal. */
function parabolicMinOffset(prev: number, mid: number, next: number): number {
  const denom = prev - 2 * mid + next;
  if (!(denom > 1e-6)) return 0;
  return Math.max(-0.5, Math.min(0.5, 0.5 * (prev - next) / denom));
}

/** Sample Y of a left-to-right polyline at X (returns undefined outside span). */
function polylineYAt(pts: readonly Point[], x: number): number | undefined {
  if (pts.length < 2) return undefined;
  let bestY: number | undefined;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const lo = Math.min(a.x, b.x);
    const hi = Math.max(a.x, b.x);
    if (x < lo || x > hi) continue;
    const dx = b.x - a.x;
    const y = Math.abs(dx) < 1e-6 ? 0.5 * (a.y + b.y) : a.y + ((x - a.x) / dx) * (b.y - a.y);
    bestY = bestY === undefined ? y : 0.5 * (bestY + y);
  }
  return bestY;
}

function sampleRegion(rgba: Uint8ClampedArray, roiW: number, roiH: number, originX: number, originY: number) {
  return (x: number, y: number, channel: number): number => {
    const fx = Math.max(0, Math.min(roiW - 1, x - originX));
    const fy = Math.max(0, Math.min(roiH - 1, y - originY));
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    const row = (yIndex: number) =>
      rgba[(yIndex * roiW + ix) * 4 + channel]! * (1 - (fx - ix)) +
      rgba[(yIndex * roiW + Math.min(ix + 1, roiW - 1)) * 4 + channel]! * (fx - ix);
    return (row(iy) * (1 - (fy - iy)) + row(Math.min(iy + 1, roiH - 1)) * (fy - iy)) / 255;
  };
}

/**
 * The dark buccal corridor is still visible where side lighting makes distal
 * enamel hard to distinguish from lip. Locate each corridor independently,
 * relative to the local tissue above and below the commissure.
 */
function corridorCenter(
  corner: Point, inward: number, upper: readonly Point[], lower: readonly Point[],
  sample: (x: number, y: number, channel: number) => number, pxPerMm: number,
): number {
  const candidates: { x: number; contrast: number }[] = [];
  for (let offset = -Math.round(4 * pxPerMm); offset <= 10 * pxPerMm; offset++) {
    const x = corner.x + inward * offset;
    const y = ((polylineYAt(upper, x) ?? corner.y) + (polylineYAt(lower, x) ?? corner.y)) / 2;
    const tissue = [3, 4.5].reduce((sum, dy) => sum +
      sample(x, corner.y - dy * pxPerMm, 1) + sample(x, corner.y + dy * pxPerMm, 1), 0) / 4;
    const contrasts = [-1.5, -0.5, 0, 0.5, 1.5].map((dy) => {
      const green = sample(x, y + dy * pxPerMm, 1);
      const red = sample(x, y + dy * pxPerMm, 0);
      return tissue - green + 0.4 * (red - green);
    });
    candidates.push({ x, contrast: percentile(contrasts, 0.8) });
  }
  const contrasts = candidates.map((c) => c.contrast);
  const floor = percentile(contrasts, 0.1);
  const range = Math.max(0.025, percentile(contrasts, 0.9) - floor);
  // A weighted median resists a bright tooth or a dark lip crease just beyond
  // the corner. Interpolate inside the median bin for subpixel continuity.
  const weights = candidates.map(({ x, contrast }) => {
    const distance = (x - corner.x) / (3 * pxPerMm);
    return Math.exp(-0.5 * distance ** 2 + 2.5 * Math.max(-1, Math.min(2, (contrast - floor) / range)));
  });
  let remaining = weights.reduce((a, b) => a + b, 0) / 2;
  for (const [i, weight] of weights.entries()) {
    if (remaining <= weight) return candidates[i]!.x + inward * (remaining / weight - 0.5);
    remaining -= weight;
  }
  return corner.x;
}

/**
 * Measures the visible teeth horizontal span (dental midline, B.3) and central
 * maxillary incisal edge (B.4) from continuous, local-lip-calibrated enamel-ness
 * profiles in the canonical upright mouth ROI.
 *
 * Continuous 1D horizontal and vertical profiles with sub-pixel edge crossings
 * avoid binary-threshold quantization jumps under +/-15 deg head roll (B.6).
 */
export function detectUpperToothBand(
  rgba: Uint8ClampedArray,
  roiW: number,
  roiH: number,
  originX: number,
  originY: number,
  upperLip: readonly Point[],
  lowerLip: readonly Point[],
  ipdPx: number,
  /**
   * Where the facial midline crosses the teeth, corrected for head yaw. The
   * 11/21 contact is searched near it: the dental midline lies within a few
   * millimetres of the facial one in most smiles, while the centre of the
   * visible enamel moves with yaw and asymmetric corridors.
   */
  facialMidX?: number,
  /**
   * Head yaw, radians. The facial midline is carried back to the teeth by it, and the further the head
   * is turned the less that carrying can be trusted (the depth from the lip to the teeth differs from
   * face to face): the contact is then looked for further from it.
   */
  headYawRad = 0,
): UpperToothBand | null {
  if (upperLip.length < 3 || lowerLip.length < 3 || !(ipdPx > 12)) return null;

  const upperSorted = [...upperLip].sort((a, b) => a.x - b.x);
  const lowerSorted = [...lowerLip].sort((a, b) => a.x - b.x);
  const mouthMinX = Math.max(upperSorted[0]!.x, lowerSorted[0]!.x);
  const mouthMaxX = Math.min(upperSorted[upperSorted.length - 1]!.x, lowerSorted[lowerSorted.length - 1]!.x);
  const mouthW = mouthMaxX - mouthMinX;
  if (!(mouthW >= 10)) return null;

  const lx0 = Math.max(0, Math.ceil(mouthMinX - originX));
  const lx1 = Math.min(roiW - 1, Math.floor(mouthMaxX - originX));
  if (lx1 - lx0 < 8) return null;

  const colTopLip = new Float32Array(roiW);
  const colBotLip = new Float32Array(roiW);
  const colValid = new Uint8Array(roiW);

  for (let lx = lx0; lx <= lx1; lx++) {
    const gx = originX + lx;
    const yt = polylineYAt(upperSorted, gx);
    const yb = polylineYAt(lowerSorted, gx);
    if (yt === undefined || yb === undefined || yb - yt < 2.0) continue;
    colTopLip[lx] = yt - originY;
    colBotLip[lx] = yb - originY;
    colValid[lx] = 1;
  }

  // 1. Sample per-column surrounding lip skin (2..5 px outside inner lip bounds)
  const rawLipL = new Float32Array(roiW);
  const rawLipPink = new Float32Array(roiW);
  const rawLipRed = new Float32Array(roiW);
  const rawLipHas = new Uint8Array(roiW);
  const allLipL: number[] = [];
  const allLipPinks: number[] = [];
  const allLipReds: number[] = [];

  for (let lx = lx0; lx <= lx1; lx++) {
    if (!colValid[lx]) continue;
    const yt = Math.floor(colTopLip[lx]!);
    const yb = Math.ceil(colBotLip[lx]!);
    let sumL = 0;
    let sumPink = 0;
    let sumRed = 0;
    let n = 0;
    for (const dy of [-5, -4, -3, -2, 2, 3, 4, 5]) {
      const ly = dy < 0 ? yt + dy : yb + dy;
      if (ly < 0 || ly >= roiH) continue;
      const off = (ly * roiW + lx) * 4;
      const r = rgba[off]! / 255;
      const g = rgba[off + 1]! / 255;
      const b = rgba[off + 2]! / 255;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const pink = (r - g) - 0.85 * Math.max(0, g - b);
      const redRatio = (r - g) / Math.max(0.08, r);
      sumL += lum;
      sumPink += pink;
      sumRed += redRatio;
      n++;
    }
    if (n > 0) {
      rawLipL[lx] = sumL / n;
      rawLipPink[lx] = sumPink / n;
      rawLipRed[lx] = sumRed / n;
      rawLipHas[lx] = 1;
      const relX = (originX + lx - mouthMinX) / mouthW;
      if (relX >= 0.15 && relX <= 0.85) {
        allLipL.push(rawLipL[lx]!);
        allLipPinks.push(rawLipPink[lx]!);
        allLipReds.push(rawLipRed[lx]!);
      }
    }
  }

  const globalLipL = allLipL.length >= 8 ? median(allLipL) : 0.35;
  const globalLipPink = allLipPinks.length >= 8 ? median(allLipPinks) : 0.14;
  const globalLipRed = allLipReds.length >= 8 ? median(allLipReds) : 0.26;

  // Horizontally smoothed per-column lip reference tracks directional light across the smile
  const colLipL = new Float32Array(roiW);
  const colLipPink = new Float32Array(roiW);
  const colLipRed = new Float32Array(roiW);
  for (let lx = lx0; lx <= lx1; lx++) {
    let sL = 0, sP = 0, sR = 0, cnt = 0;
    const w0 = Math.max(lx0, lx - 6);
    const w1 = Math.min(lx1, lx + 6);
    for (let k = w0; k <= w1; k++) {
      if (!rawLipHas[k]) continue;
      sL += rawLipL[k]!;
      sP += rawLipPink[k]!;
      sR += rawLipRed[k]!;
      cnt++;
    }
    colLipL[lx] = cnt > 0 ? sL / cnt : globalLipL;
    colLipPink[lx] = cnt > 0 ? sP / cnt : globalLipPink;
    colLipRed[lx] = cnt > 0 ? sR / cnt : globalLipRed;
  }

  // 2. Collect mouth-interior luminance distribution and enamel luminance ceiling
  const cLx0 = Math.max(lx0, Math.round(mouthMinX + mouthW * 0.15 - originX));
  const cLx1 = Math.min(lx1, Math.round(mouthMaxX - mouthW * 0.15 - originX));
  const maxPinkSeed = Math.min(0.105, Math.max(0.055, globalLipPink * 0.65));
  const maxRedSeed = Math.min(0.225, Math.max(0.13, globalLipRed * 0.70));
  const allLums: number[] = [];
  const enamelLums: number[] = [];
  const relaxedLums: number[] = [];

  for (let lx = lx0; lx <= lx1; lx++) {
    if (!colValid[lx]) continue;
    const yt = colTopLip[lx]!;
    const yb = colBotLip[lx]!;
    const h = yb - yt;
    const y0 = Math.max(0, Math.ceil(yt + 0.25));
    const y1 = Math.min(roiH - 1, Math.floor(yb - 0.25));
    const inCentral = lx >= cLx0 && lx <= cLx1;
    for (let ly = y0; ly <= y1; ly++) {
      const off = (ly * roiW + lx) * 4;
      const r = rgba[off]! / 255;
      const g = rgba[off + 1]! / 255;
      const b = rgba[off + 2]! / 255;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      allLums.push(lum);
      if (!inCentral) continue;
      const relY = (ly - yt) / Math.max(1, h);
      if (relY > 0.75) continue;
      const pink = (r - g) - 0.85 * Math.max(0, g - b);
      const redRatio = (r - g) / Math.max(0.08, r);
      const maxC = Math.max(r, g, b);
      const sat = (maxC - Math.min(r, g, b)) / Math.max(0.08, maxC);
      if (pink <= maxPinkSeed && redRatio <= maxRedSeed && sat <= 0.48) {
        enamelLums.push(lum);
      } else if (pink <= 0.135 && redRatio <= 0.29 && sat <= 0.58) {
        relaxedLums.push(lum);
      }
    }
  }

  const useRelaxed = enamelLums.length < 15;
  const activeEnamelLums = useRelaxed ? [...enamelLums, ...relaxedLums] : enamelLums;
  if (activeEnamelLums.length < 10 || allLums.length < 20) return null;

  const p90L = percentile(activeEnamelLums, 0.90);
  const p10AllL = percentile(allLums, 0.10);
  if (!(p90L > 0.15)) return null;

  const hasDarkCavity = p10AllL < p90L * 0.45 && p10AllL < 0.26;
  const darkFloor = hasDarkCavity ? p10AllL : Math.min(0.12, p10AllL * 0.65);

  // Continuous pixel enamel-ness score in [0, 1]
  const pixelEnamelScore = (lx: number, ly: number, mode: "horiz" | "vert"): number => {
    const off = (ly * roiW + lx) * 4;
    const r = rgba[off]! / 255;
    const g = rgba[off + 1]! / 255;
    const b = rgba[off + 2]! / 255;
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const pink = (r - g) - 0.85 * Math.max(0, g - b);
    const redRatio = (r - g) / Math.max(0.08, r);
    const maxC = Math.max(r, g, b);
    const sat = (maxC - Math.min(r, g, b)) / Math.max(0.08, maxC);

    const lipPinkRef = Math.max(colLipPink[lx]!, globalLipPink * 0.85);
    const lipRedRef = Math.max(colLipRed[lx]!, globalLipRed * 0.85);
    const pLim = useRelaxed
      ? 0.155
      : Math.max(0.068, Math.min(0.155, lipPinkRef * (mode === "horiz" ? 0.82 : 0.74)));
    const rLim = useRelaxed
      ? 0.31
      : Math.max(0.15, Math.min(0.31, lipRedRef * (mode === "horiz" ? 0.86 : 0.78)));
    const satLim = useRelaxed ? 0.62 : 0.54;

    const sPink = clamp01((pLim - pink) / Math.max(0.035, pLim * 0.65));
    const sRed = clamp01((rLim - redRatio) / Math.max(0.06, rLim * 0.55));
    const sSat = clamp01((satLim - sat) / 0.22);
    const sChroma = Math.min(sPink, sRed, sSat);
    if (sChroma <= 0) return 0;

    let sLum: number;
    if (mode === "horiz") {
      // Local lip illumination adapts automatically to left-right shadow gradients
      const localRefL = Math.max(darkFloor + 0.14, Math.min(p90L, colLipL[lx]! * 1.15));
      const lo = darkFloor + 0.025;
      const hi = Math.max(lo + 0.08, Math.min(p90L * 0.50, localRefL * 0.56));
      sLum = clamp01((lum - lo) / (hi - lo));
    } else {
      const lo = hasDarkCavity ? p10AllL + 0.06 * (p90L - p10AllL) : Math.min(0.12, p90L * 0.18);
      const hi = hasDarkCavity ? p10AllL + 0.38 * (p90L - p10AllL) : Math.max(lo + 0.10, p90L * 0.45);
      sLum = clamp01((lum - lo) / Math.max(0.07, hi - lo));
    }
    return sLum * sChroma;
  };

  // 3. Continuous horizontal tooth profile colScore[lx] -> sub-pixel [leftEdge, rightEdge] for B.3 midline
  const rawColScore = new Float32Array(roiW);
  for (let lx = lx0; lx <= lx1; lx++) {
    if (!colValid[lx]) continue;
    const yt = colTopLip[lx]!;
    const yb = colBotLip[lx]!;
    const y0 = Math.max(0, Math.floor(yt));
    const y1 = Math.min(roiH - 1, Math.ceil(yb));
    let top1 = 0;
    let top2 = 0;
    for (let ly = y0; ly <= y1; ly++) {
      const s = pixelEnamelScore(lx, ly, "horiz");
      if (s > top1) {
        top2 = top1;
        top1 = s;
      } else if (s > top2) {
        top2 = s;
      }
    }
    // Average of top 2 pixels in column rejects single-pixel lip glare while keeping narrow corner teeth
    rawColScore[lx] = 0.5 * (top1 + top2);
  }

  const colScore = new Float32Array(roiW);
  for (let lx = lx0; lx <= lx1; lx++) {
    const a = lx > lx0 ? rawColScore[lx - 1]! : rawColScore[lx]!;
    const b = rawColScore[lx]!;
    const c = lx < lx1 ? rawColScore[lx + 1]! : rawColScore[lx]!;
    colScore[lx] = 0.25 * a + 0.5 * b + 0.25 * c;
  }

  const pxPerMm = ipdPx / 63;
  const colThresh = 0.32;
  const maxGapCols = Math.max(4, Math.round(4.5 * pxPerMm));
  type Cluster = { start: number; end: number; count: number; mass: number };
  const clusters: Cluster[] = [];
  let cur: Cluster | null = null;
  for (let lx = lx0; lx <= lx1; lx++) {
    const sc = colScore[lx]!;
    if (sc >= colThresh) {
      if (!cur || lx - cur.end > maxGapCols) {
        cur = { start: lx, end: lx, count: 1, mass: sc };
        clusters.push(cur);
      } else {
        cur.end = lx;
        cur.count++;
        cur.mass += sc;
      }
    }
  }
  if (clusters.length === 0) return null;

  const mouthMidLx = 0.5 * (lx0 + lx1);
  clusters.sort((a, b) => {
    const scoreA = a.mass * (1 - 0.12 * Math.abs(0.5 * (a.start + a.end) - mouthMidLx) / Math.max(1, mouthW));
    const scoreB = b.mass * (1 - 0.12 * Math.abs(0.5 * (b.start + b.end) - mouthMidLx) / Math.max(1, mouthW));
    return scoreB - scoreA;
  });
  const best = clusters[0]!;
  if (best.count < 6 || best.end - best.start < mouthW * 0.24) return null;

  // Sub-pixel edge crossing interpolation for roll-invariant left & right tooth borders
  let leftEdgeLx = best.start;
  if (best.start > lx0) {
    const sOut = colScore[best.start - 1]!;
    const sIn = colScore[best.start]!;
    if (sIn > sOut + 1e-4) {
      leftEdgeLx = best.start - clamp01((sIn - colThresh) / (sIn - sOut));
    }
  }
  let rightEdgeLx = best.end;
  if (best.end < lx1) {
    const sIn = colScore[best.end]!;
    const sOut = colScore[best.end + 1]!;
    if (sIn > sOut + 1e-4) {
      rightEdgeLx = best.end + clamp01((sIn - colThresh) / (sIn - sOut));
    }
  }

  const minX = originX + leftEdgeLx;
  const maxX = originX + rightEdgeLx;
  const widthPx = maxX - minX;
  const pixelMidX = 0.5 * (minX + maxX);

  // Follow contiguous distal enamel shoulders down to a gentler edge threshold so
  // dim buccal canines are included in the reported span without shifting the core
  // cluster used for midline and incisal estimation.
  const distalThresh = 0.14;
  let outerStart = best.start;
  while (outerStart > lx0 && colScore[outerStart - 1]! >= distalThresh) outerStart--;
  let outerEnd = best.end;
  while (outerEnd < lx1 && colScore[outerEnd + 1]! >= distalThresh) outerEnd++;
  let outerLeftLx = outerStart;
  if (outerStart > lx0) {
    const sOut = colScore[outerStart - 1]!;
    const sIn = colScore[outerStart]!;
    if (sIn > sOut + 1e-4) outerLeftLx = outerStart - clamp01((sIn - distalThresh) / (sIn - sOut));
  }
  let outerRightLx = outerEnd;
  if (outerEnd < lx1) {
    const sIn = colScore[outerEnd]!;
    const sOut = colScore[outerEnd + 1]!;
    if (sIn > sOut + 1e-4) outerRightLx = outerEnd + clamp01((sIn - distalThresh) / (sIn - sOut));
  }
  const spanMinX = Math.min(minX, originX + outerLeftLx);
  const spanMaxX = Math.max(maxX, originX + outerRightLx);

  const sample = sampleRegion(rgba, roiW, roiH, originX, originY);
  const left = corridorCenter(upperSorted[0]!, 1, upperSorted, lowerSorted, sample, pxPerMm);
  const right = corridorCenter(upperSorted.at(-1)!, -1, upperSorted, lowerSorted, sample, pxPerMm);
  const lipLight = [[], []] as [number[], number[]];
  for (let lx = lx0; lx <= lx1; lx++) {
    const x = originX + lx;
    const position = (x - mouthMinX) / mouthW - 0.5;
    if (!colValid[lx] || Math.abs(position) < 0.075 || Math.abs(position) > 0.45) continue;
    for (const depth of [1, 2, 3.5]) {
      lipLight[position < 0 ? 0 : 1].push(sample(x, originY + colBotLip[lx]! + depth * pxPerMm, 1));
    }
  }
  // Thresholding loses the distal enamel on the shaded side first. Bound the
  // correction by a premolar's apparent width even under extreme side light.
  const lightBias = (median(lipLight[1]) - median(lipLight[0])) * 3.5 * pxPerMm;
  const mouthMid = (mouthMinX + mouthMaxX) / 2;
  const corridorMid = (left + right) / 2;
  // Each dark corridor lies between the commissure and distal enamel. Its
  // center underestimates arch asymmetry when the two gaps differ in width.
  const archMid = corridorMid + (corridorMid - mouthMid) / 2;
  const relativeOffset = (pixelMidX - mouthMid) / (2 * pxPerMm + widthPx * 0.12);
  const enamelWeight = 0.5 / (1 + relativeOffset ** 4);
  const enamelMidX = archMid + enamelWeight * (pixelMidX - 2 * lightBias - archMid);
  const coarseMidX = facialMidX !== undefined && Number.isFinite(facialMidX) && facialMidX > minX && facialMidX < maxX
    ? (Math.abs(enamelMidX - facialMidX) <= 1.5 * pxPerMm ? (enamelMidX + facialMidX) / 2 : facialMidX)
    : enamelMidX;

  // 4. Continuous central vertical enamel profile -> sub-pixel upper central incisal edge (B.4, B.6)
  const centralHalf = Math.max(3, Math.max(widthPx, mouthW * 0.65) * 0.14);
  const cCols: number[] = [];
  const cTops: number[] = [];
  const cBots: number[] = [];
  for (let lx = lx0; lx <= lx1; lx++) {
    if (!colValid[lx]) continue;
    // The incisal level is read over the middle of the visible enamel, where the
    // panel showed it steadiest; only the contact search uses the facial prior.
    if (Math.abs(originX + lx - enamelMidX) <= centralHalf) {
      cCols.push(lx);
      cTops.push(colTopLip[lx]!);
      cBots.push(colBotLip[lx]!);
    }
  }
  if (cCols.length < 3) return null;

  const medTopLy = median(cTops);
  const medBotLy = median(cBots);
  const yStartRow = Math.max(0, Math.floor(medTopLy));
  const yEndRow = Math.min(roiH - 1, Math.ceil(medBotLy));
  if (yEndRow <= yStartRow) return null;

  const rowLen = yEndRow - yStartRow + 1;
  const rowScore = new Float32Array(rowLen);
  const rowLum = new Float32Array(rowLen);
  for (let i = 0; i < rowLen; i++) {
    const ly = yStartRow + i;
    let sum = 0;
    let lumSum = 0;
    let lumCnt = 0;
    for (const lx of cCols) {
      // Pixels below a column's lower lip are lip skin (0 enamel score)
      if (ly >= colTopLip[lx]! - 0.5 && ly <= colBotLip[lx]! + 0.5) {
        sum += pixelEnamelScore(lx, ly, "vert");
        const off = (ly * roiW + lx) * 4;
        lumSum += (0.2126 * rgba[off]! + 0.7152 * rgba[off + 1]! + 0.0722 * rgba[off + 2]!) / 255;
        lumCnt++;
      }
    }
    rowScore[i] = sum / cCols.length;
    rowLum[i] = lumCnt > 0 ? lumSum / lumCnt : 0;
  }

  // Smooth vertical profiles gently [0.2, 0.6, 0.2] to eliminate single-row resampling noise
  const smoothRow = new Float32Array(rowLen);
  const smoothLum = new Float32Array(rowLen);
  for (let i = 0; i < rowLen; i++) {
    const a = i > 0 ? rowScore[i - 1]! : rowScore[i]!;
    const b = rowScore[i]!;
    const c = i + 1 < rowLen ? rowScore[i + 1]! : rowScore[i]!;
    smoothRow[i] = 0.2 * a + 0.6 * b + 0.2 * c;

    const la = i > 0 ? rowLum[i - 1]! : rowLum[i]!;
    const lb = rowLum[i]!;
    const lc = i + 1 < rowLen ? rowLum[i + 1]! : rowLum[i]!;
    smoothLum[i] = 0.2 * la + 0.6 * lb + 0.2 * lc;
  }

  // Follow the first sustained enamel band down from the maxillary lip.
  // The lower incisors can have the brighter peak on an open mouth.
  let peakVal = 0;
  let foundDrop = false;
  let incisalLocalY = medBotLy;
  for (let i = 0; i < rowLen; i++) {
    const score = smoothRow[i]!;
    if (score > peakVal) peakVal = score;
    if (i === 0 || peakVal < 0.20) continue;
    const threshold = Math.max(0.14, peakVal * 0.42);
    if (score < threshold && (smoothRow[i + 1] ?? score) < threshold) {
      const previous = smoothRow[i - 1]!;
      const fraction = clamp01((previous - threshold) / Math.max(0.0001, previous - score));
      incisalLocalY = yStartRow + i - 1 + fraction;
      foundDrop = true;
      break;
    }
  }
  if (peakVal < 0.20) return null;

  // When upper and lower incisors touch without a dark cavity gap, smoothRow
  // stays high across both arches and only drops at the lower lip (or below the
  // lower incisal edge). Locate an intra-enamel occlusal contact shadow crease
  // strictly inside the continuous enamel band above the drop, requiring BOTH
  // upper and lower flanks to be genuine enamel (never the lower lip).
  {
    const reachedLowerLip = !foundDrop || incisalLocalY >= medBotLy - 2.0;
    const dropIdx = Math.min(rowLen - 1, Math.floor(incisalLocalY - yStartRow));
    const minOcclusalY = medTopLy + 3.5 * pxPerMm;
    const maxOcclusalY = Math.min(
      reachedLowerLip ? medBotLy - 2.0 : incisalLocalY - 0.8 * pxPerMm,
      medBotLy - 2.0,
      medTopLy + 12.0 * pxPerMm,
    );
    const searchStart = Math.max(2, Math.ceil(minOcclusalY - yStartRow));
    const searchEnd = Math.min(dropIdx - 1, rowLen - 2, Math.floor(maxOcclusalY - yStartRow));
    const reboundSpan = Math.max(2, Math.round(4.0 * pxPerMm));
    const enamelFloor = Math.max(0.24, peakVal * 0.50);
    let bestValleyIdx = -1;
    let bestUsesLum = false;
    const valleys: { i: number; depth: number; lum: boolean }[] = [];

    for (let i = searchStart; i <= searchEnd; i++) {
      // Check luminance crease flanked above & below by genuine enamel peaks
      const lv = smoothLum[i]!;
      if (lv <= smoothLum[i - 1]! && lv <= smoothLum[i + 1]!) {
        let upperPeak = 0;
        let upperPeakIdx = -1;
        for (let k = Math.max(0, i - reboundSpan); k < i; k++) {
          if (smoothLum[k]! > upperPeak) {
            upperPeak = smoothLum[k]!;
            upperPeakIdx = k;
          }
        }
        let lowerPeak = 0;
        let lowerPeakIdx = -1;
        const lowerLimit = Math.min(dropIdx, rowLen - 1, i + reboundSpan);
        for (let k = i + 1; k <= lowerLimit; k++) {
          if (smoothLum[k]! > lowerPeak) {
            lowerPeak = smoothLum[k]!;
            lowerPeakIdx = k;
          }
        }
        const bothEnamel = upperPeakIdx >= 0 && lowerPeakIdx >= 0
          && smoothRow[upperPeakIdx]! >= enamelFloor
          && smoothRow[lowerPeakIdx]! >= enamelFloor;
        const flank = Math.min(upperPeak, lowerPeak);
        const depth = flank - lv;
        if (bothEnamel && upperPeak > 0.18 && lv <= upperPeak * 0.945 && lowerPeak >= lv + 0.018 && depth >= 0.018) {
          valleys.push({ i, depth, lum: true });
        }
      }
      // Also check enamel-score dip (e.g. subtle shadowed occlusal contact)
      const sv = smoothRow[i]!;
      if (sv <= smoothRow[i - 1]! && sv <= smoothRow[i + 1]!) {
        let upperPeakS = 0;
        for (let k = Math.max(0, i - reboundSpan); k < i; k++) {
          if (smoothRow[k]! > upperPeakS) upperPeakS = smoothRow[k]!;
        }
        let lowerPeakS = 0;
        const lowerLimit = Math.min(dropIdx, rowLen - 1, i + reboundSpan);
        for (let k = i + 1; k <= lowerLimit; k++) {
          if (smoothRow[k]! > lowerPeakS) lowerPeakS = smoothRow[k]!;
        }
        const depthS = (Math.min(upperPeakS, lowerPeakS) - sv) * 0.9;
        if (upperPeakS >= 0.25 && sv <= upperPeakS * 0.84 && lowerPeakS >= sv + 0.05) {
          valleys.push({ i, depth: depthS, lum: false });
        }
      }
    }
    const deepest = valleys.reduce((m, v) => Math.max(m, v.depth), 0);
    const first = valleys.find((v) => v.depth >= deepest);
    if (first) {
      bestValleyIdx = first.i;
      bestUsesLum = first.lum;
    }

    if (bestValleyIdx >= 1 && bestValleyIdx < rowLen - 1) {
      const sig = bestUsesLum ? smoothLum : smoothRow;
      const offset = parabolicMinOffset(sig[bestValleyIdx - 1]!, sig[bestValleyIdx]!, sig[bestValleyIdx + 1]!);
      incisalLocalY = yStartRow + bestValleyIdx + offset;
    } else if (reachedLowerLip && medBotLy - medTopLy > 12.2 * pxPerMm) {
      // Physiological cap: upper central display below the upper lip margin rarely exceeds 12 mm
      incisalLocalY = medTopLy + 12.0 * pxPerMm;
    }
  }

  const dropThresh = Math.max(0.14, peakVal * 0.42);
  const centralIncisalY = originY + Math.min(medBotLy, Math.max(medTopLy + 1.5, incisalLocalY));

  // 4b. Conservative 11/21 interproximal crease refinement around coarseMidX.
  // Only nudges midX when a genuine dark vertical seam sits between two brighter central lobes.
  let midX = coarseMidX;
  let seamX: number | undefined;
  const bandH = Math.max(2, incisalLocalY - medTopLy);
  const turn = Math.abs(Math.sin(Number.isFinite(headYawRad) ? headYawRad : 0));
  const searchRadiusPx = Math.max(2, Math.round((facialMidX === undefined ? 2.5 : 3.5 + 10 * turn) * pxPerMm));
  const priorSigmaMm = 2.2 + 8 * turn;
  const flankMinPx = Math.max(2, Math.round(1.4 * pxPerMm));
  const flankMaxPx = Math.max(flankMinPx + 1, Math.round(4.8 * pxPerMm));
  const coarseMidLx = Math.round(coarseMidX - originX);
  const profStart = Math.max(lx0, coarseMidLx - searchRadiusPx - flankMaxPx);
  const profEnd = Math.min(lx1, coarseMidLx + searchRadiusPx + flankMaxPx);
  if (profEnd - profStart >= 6 && bandH >= 3) {
    const profLen = profEnd - profStart + 1;
    const rawProf = new Float32Array(profLen);
    const profValid = new Uint8Array(profLen);
    for (let i = 0; i < profLen; i++) {
      const lx = profStart + i;
      if (!colValid[lx]) continue;
      const yA = Math.max(0, Math.ceil(colTopLip[lx]! + bandH * 0.22));
      const yB = Math.min(roiH - 1, Math.floor(Math.min(colBotLip[lx]!, incisalLocalY) - bandH * 0.12));
      if (yB < yA) continue;
      let lumSum = 0;
      let enamelSum = 0;
      let cnt = 0;
      for (let ly = yA; ly <= yB; ly++) {
        const off = (ly * roiW + lx) * 4;
        lumSum += (0.2126 * rgba[off]! + 0.7152 * rgba[off + 1]! + 0.0722 * rgba[off + 2]!) / 255;
        enamelSum += pixelEnamelScore(lx, ly, "horiz");
        cnt++;
      }
      if (cnt > 0 && enamelSum / cnt > 0.18) {
        rawProf[i] = lumSum / cnt;
        profValid[i] = 1;
      }
    }
    const smoothProf = new Float32Array(profLen);
    for (let i = 0; i < profLen; i++) {
      const a = i > 0 && profValid[i - 1] ? rawProf[i - 1]! : rawProf[i]!;
      const b = rawProf[i]!;
      const c = i + 1 < profLen && profValid[i + 1] ? rawProf[i + 1]! : rawProf[i]!;
      smoothProf[i] = 0.25 * a + 0.5 * b + 0.25 * c;
    }

    const s0 = Math.max(1, coarseMidLx - searchRadiusPx - profStart);
    const s1 = Math.min(profLen - 2, coarseMidLx + searchRadiusPx - profStart);
    let bestIdx = -1;
    let bestScore = 0;
    let bestContrast = 0;
    for (let i = s0; i <= s1; i++) {
      if (!profValid[i] || !profValid[i - 1] || !profValid[i + 1]) continue;
      const val = smoothProf[i]!;
      if (val > smoothProf[i - 1]! || val > smoothProf[i + 1]!) continue;
      let leftPeak = 0;
      for (let k = Math.max(0, i - flankMaxPx); k <= Math.max(0, i - flankMinPx); k++) {
        if (profValid[k] && smoothProf[k]! > leftPeak) leftPeak = smoothProf[k]!;
      }
      let rightPeak = 0;
      for (let k = Math.min(profLen - 1, i + flankMinPx); k <= Math.min(profLen - 1, i + flankMaxPx); k++) {
        if (profValid[k] && smoothProf[k]! > rightPeak) rightPeak = smoothProf[k]!;
      }
      const flankMin = Math.min(leftPeak, rightPeak);
      const contrast = flankMin - val;
      if (contrast < 0.055 || contrast < flankMin * 0.09) continue;
      const distMm = Math.abs(profStart + i - (coarseMidX - originX)) / Math.max(0.5, pxPerMm);
      const score = contrast * Math.exp(-0.5 * (distMm / priorSigmaMm) ** 2);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
        bestContrast = contrast;
      }
    }
    if (bestIdx >= 1 && bestIdx < profLen - 1) {
      const sub = parabolicMinOffset(smoothProf[bestIdx - 1]!, smoothProf[bestIdx]!, smoothProf[bestIdx + 1]!);
      const creaseX = originX + profStart + bestIdx + sub;
      seamX = creaseX;
      const blend = clamp01((bestContrast - 0.055) / 0.07) * 0.72;
      midX = coarseMidX + blend * (creaseX - coarseMidX);
    }
  }

  // Estimate gentle lateral smile-arc rise from outer thirds
  const outerDrops: number[] = [];
  for (let lx = best.start; lx <= best.end; lx++) {
    const rel = Math.abs(originX + lx - midX) / Math.max(1, 0.5 * widthPx);
    if (rel < 0.55 || rel > 0.90 || !colValid[lx]) continue;
    const yt = Math.max(0, Math.floor(colTopLip[lx]!));
    const yb = Math.min(roiH - 1, Math.ceil(colBotLip[lx]!));
    let lastGood = -1;
    for (let ly = yt; ly <= yb; ly++) {
      if (pixelEnamelScore(lx, ly, "vert") >= dropThresh) lastGood = ly;
      else if (lastGood >= 0) break;
    }
    if (lastGood >= yt + 1) outerDrops.push(originY + lastGood + 0.5);
  }
  const rawRise = outerDrops.length >= 3 ? centralIncisalY - median(outerDrops) : mouthW * 0.04;
  const arcRise = Math.max(0, Math.min(mouthW * 0.12, rawRise));

  // Build 11-point smooth maxillary incisal curve symmetric around the dental midline.
  // Do not clamp outer points upward to the lower lip corner: the mouth polygon clips rendering,
  // whereas lip-corner clamping lifts one lateral/canine when the midline is off-centre.
  const halfSpan = Math.max(1, 0.5 * mouthW);
  const arcCenterX = seamX ?? midX;
  const minIncisalY = originY + medTopLy + 1.5;
  const smileCurve: Point[] = [];
  const N = 11;
  for (let i = 0; i < N; i++) {
    const t = i / (N - 1);
    const gx = mouthMinX + t * mouthW;
    const rel = (gx - arcCenterX) / halfSpan;
    const rawY = centralIncisalY - arcRise * Math.min(1.2, rel * rel);
    smileCurve.push({ x: gx, y: Math.max(minIncisalY, rawY) });
  }

  return {
    midX,
    ...(seamX !== undefined ? { seamX } : {}),
    minX: spanMinX,
    maxX: spanMaxX,
    widthPx: spanMaxX - spanMinX,
    centralIncisalY,
    smileCurve,
    columnCount: best.count,
  };
}
