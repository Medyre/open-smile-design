/**
 * Photo-grounded optical compositing helpers for portrait smile design:
 *  1. Pixel-accurate inner-lip vermilion refinement (`computeRefinedLipBounds`)
 *     so crowns tuck cleanly behind the real wet lip edge even when the face
 *     mesh mouth spline slightly overlaps pink vermilion skin.
 *  2. Smooth 2D photo illumination & upper-lip cast shadow transfer
 *     (`applyPhotoIlluminationTransfer`) normalized to 1.0 at the central
 *     mid-crown so the patient's real cast upper-lip shadow and directional
 *     light falloff transfer onto the designed crowns in linear RGB without
 *     altering the chosen shade's target lightness or hue.
 */
import { edt1d } from "./distanceTransform";

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function srgbToLin(v: number): number {
  const c = clamp(v, 0, 1);
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function linToSrgb(v: number): number {
  const c = clamp(v, 0, 1);
  return c <= 0.0031308 ? 12.92 * c : 1.055 * (c ** (1 / 2.4)) - 0.055;
}

function medianOf(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) * 0.5;
}

export type RefinedLipBounds = {
  /** Number of pixels to trim inward from `colTop[x]` per column. */
  readonly trimTop: Int32Array;
  /** Number of pixels to trim inward from `colBottom[x]` per column. */
  readonly trimBottom: Int32Array;
  /** Continuous horizontally smoothed upper trim depth for sub-pixel lip feathering. */
  readonly trimTopSmooth: Float32Array;
  /** Continuous horizontally smoothed lower trim depth for sub-pixel lip feathering. */
  readonly trimBottomSmooth: Float32Array;
  /** Total pixels trimmed across upper and lower lip borders. */
  readonly trimmedPixels: number;
};

/**
 * Inspects original photo pixels just outside and just inside the geometric
 * `mouthOpening` polygon to detect contiguous pink vermilion lip overlap at
 * each column. Returns horizontally smoothed inward trim depths so the
 * subsequent Euclidean distance transform starts cleanly at the real wet lip
 * margin without jagged edges or pinholes.
 */
/** The most of the opening's height that one lip may be found to cover inside the contour. */
const LIP_TRIM_SHARE = 0.2;

export function computeRefinedLipBounds(
  original: Uint8ClampedArray,
  inside: Uint8Array,
  colTop: Int32Array,
  colBottom: Int32Array,
  rw: number,
  rh: number,
  toothRgb: readonly [number, number, number],
  hasToothSample: boolean,
): RefinedLipBounds {
  const trimTop = new Int32Array(rw);
  const trimBottom = new Int32Array(rw);
  const trimTopSmooth = new Float32Array(rw);
  const trimBottomSmooth = new Float32Array(rw);
  if (!hasToothSample || rw < 8 || rh < 10) {
    return { trimTop, trimBottom, trimTopSmooth, trimBottomSmooth, trimmedPixels: 0 };
  }

  const toothPinkExcess = (toothRgb[0] - toothRgb[1]) - 0.85 * Math.max(0, toothRgb[1] - toothRgb[2]);

  // Sample adjacent outside-mouth lip vermilion color per column (top & bottom).
  const topR = new Float32Array(rw);
  const topG = new Float32Array(rw);
  const topB = new Float32Array(rw);
  const topW = new Float32Array(rw);

  const botR = new Float32Array(rw);
  const botG = new Float32Array(rw);
  const botB = new Float32Array(rw);
  const botW = new Float32Array(rw);

  for (let x = 0; x < rw; x++) {
    const top = colTop[x]!;
    const bot = colBottom[x]!;
    if (top < 0 || bot - top + 1 < 14) continue;

    // Sample 1..6 px above colTop[x] (outside inside[])
    for (let dy = 1; dy <= 6; dy++) {
      const y = top - dy;
      if (y < 0) break;
      const idx = y * rw + x;
      if (inside[idx]) continue;
      const p = idx * 4;
      if (original[p + 3]! < 200) continue;
      const r = original[p]! / 255;
      const g = original[p + 1]! / 255;
      const b = original[p + 2]! / 255;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const pink = (r - g) - 0.85 * Math.max(0, g - b);
      if (pink > 0.045 && r - g > 0.055 && lum > 0.11 && lum < 0.84) {
        topR[x]! += r;
        topG[x]! += g;
        topB[x]! += b;
        topW[x]! += 1;
      }
    }

    // Sample 1..6 px below colBottom[x] (outside inside[])
    for (let dy = 1; dy <= 6; dy++) {
      const y = bot + dy;
      if (y >= rh) break;
      const idx = y * rw + x;
      if (inside[idx]) continue;
      const p = idx * 4;
      if (original[p + 3]! < 200) continue;
      const r = original[p]! / 255;
      const g = original[p + 1]! / 255;
      const b = original[p + 2]! / 255;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const pink = (r - g) - 0.85 * Math.max(0, g - b);
      if (pink > 0.045 && r - g > 0.055 && lum > 0.11 && lum < 0.84) {
        botR[x]! += r;
        botG[x]! += g;
        botB[x]! += b;
        botW[x]! += 1;
      }
    }
  }

  // Smooth outside lip color horizontally (±6 px) so lip specular specks never drop columns.
  const smoothLipColor = (
    srcR: Float32Array,
    srcG: Float32Array,
    srcB: Float32Array,
    srcW: Float32Array,
  ) => {
    const outR = new Float32Array(rw);
    const outG = new Float32Array(rw);
    const outB = new Float32Array(rw);
    const valid = new Uint8Array(rw);
    for (let x = 0; x < rw; x++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sw = 0;
      const x0 = Math.max(0, x - 6);
      const x1 = Math.min(rw - 1, x + 6);
      for (let nx = x0; nx <= x1; nx++) {
        const w = srcW[nx]!;
        if (w <= 0) continue;
        const k = 7 - Math.abs(nx - x);
        sr += srcR[nx]! * k;
        sg += srcG[nx]! * k;
        sb += srcB[nx]! * k;
        sw += w * k;
      }
      if (sw >= 4) {
        outR[x] = sr / sw;
        outG[x] = sg / sw;
        outB[x] = sb / sw;
        valid[x] = 1;
      }
    }
    return { r: outR, g: outG, b: outB, valid };
  };

  const uLip = smoothLipColor(topR, topG, topB, topW);
  const lLip = smoothLipColor(botR, botG, botB, botW);

  const rawTop = new Float32Array(rw);
  const rawBot = new Float32Array(rw);

  const isLipPixel = (
    idx: number,
    lipR: number,
    lipG: number,
    lipB: number,
  ): boolean => {
    const p = idx * 4;
    if (original[p + 3]! < 200) return false;
    const r = original[p]! / 255;
    const g = original[p + 1]! / 255;
    const b = original[p + 2]! / 255;
    const maxC = Math.max(r, g, b, 1e-4);
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (lum < 0.11 || lum > 0.84) return false;
    const pink = (r - g) - 0.85 * Math.max(0, g - b);
    const redRatio = (r - g) / maxC;
    if (pink < Math.max(0.068, toothPinkExcess + 0.055)) return false;
    if (redRatio < 0.15) return false;
    const lipLum = 0.2126 * lipR + 0.7152 * lipG + 0.0722 * lipB;
    if (lum > lipLum * 1.16 + 0.03) return false;
    const colorDiff = Math.abs(r - lipR) + Math.abs(g - lipG) + Math.abs(b - lipB);
    return colorDiff < 0.28;
  };

  for (let x = 0; x < rw; x++) {
    const top = colTop[x]!;
    const bot = colBottom[x]!;
    if (top < 0) continue;
    const h = bot - top + 1;
    if (h < 14) continue;
    // A share of the opening, not a number of screen pixels: the lip overlaps the contour by the same
    // part of the mouth at any zoom, and a fixed few pixels left it painted over on a small portrait.
    const maxDepth = Math.floor(h * LIP_TRIM_SHARE);

    if (uLip.valid[x]) {
      let depth = 0;
      for (let d = 0; d < maxDepth; d++) {
        const y = top + d;
        const idx = y * rw + x;
        if (!inside[idx]) break;
        if (!isLipPixel(idx, uLip.r[x]!, uLip.g[x]!, uLip.b[x]!)) break;
        depth++;
      }
      rawTop[x] = depth;
    }

    if (lLip.valid[x]) {
      let depth = 0;
      for (let d = 0; d < maxDepth; d++) {
        const y = bot - d;
        const idx = y * rw + x;
        if (!inside[idx]) break;
        if (!isLipPixel(idx, lLip.r[x]!, lLip.g[x]!, lLip.b[x]!)) break;
        depth++;
      }
      rawBot[x] = depth;
    }
  }

  // Reject narrow single-tooth pink-gingiva spikes along the upper lip margin:
  // a real upper lip vermilion border is a smooth wide curve across the mouth,
  // whereas exposed attached gingiva above one short/recessed tooth creates a
  // localized spike while neighboring columns stay near 0. Cap each column's
  // upper trim against a wide-neighborhood lower quantile baseline.
  let activeMinX = rw;
  let activeMaxX = -1;
  for (let x = 0; x < rw; x++) {
    if (colTop[x]! >= 0 && colBottom[x]! - colTop[x]! + 1 >= 14) {
      if (x < activeMinX) activeMinX = x;
      if (x > activeMaxX) activeMaxX = x;
    }
  }
  const activeSpan = activeMaxX >= activeMinX ? activeMaxX - activeMinX + 1 : 0;
  if (activeSpan >= 16) {
    const winR = Math.max(10, Math.round(activeSpan * 0.16));
    const cappedTop = new Float32Array(rawTop);
    const neigh: number[] = [];
    for (let x = activeMinX; x <= activeMaxX; x++) {
      if (colTop[x]! < 0 || rawTop[x]! <= 0) continue;
      neigh.length = 0;
      const x0 = Math.max(activeMinX, x - winR);
      const x1 = Math.min(activeMaxX, x + winR);
      for (let nx = x0; nx <= x1; nx++) {
        if (colTop[nx]! >= 0 && colBottom[nx]! - colTop[nx]! + 1 >= 14) {
          neigh.push(rawTop[nx]!);
        }
      }
      if (neigh.length >= 6) {
        neigh.sort((a, b) => a - b);
        const q30 = neigh[Math.floor((neigh.length - 1) * 0.30)]!;
        cappedTop[x] = Math.min(rawTop[x]!, q30 + 1.5);
      }
    }
    rawTop.set(cappedTop);
  }

  // Smooth trim depths horizontally across a wider arch span so the refined lip
  // boundary forms a silky-smooth curve with zero integer pixel stair-steps.
  const smoothR = Math.max(5, Math.min(14, Math.round(activeSpan * 0.06)));
  let trimmedPixels = 0;
  for (let x = 0; x < rw; x++) {
    const top = colTop[x]!;
    const bot = colBottom[x]!;
    if (top < 0) continue;
    const h = bot - top + 1;
    if (h < 14) continue;
    let st = 0;
    let sb = 0;
    let sw = 0;
    const x0 = Math.max(0, x - smoothR);
    const x1 = Math.min(rw - 1, x + smoothR);
    for (let nx = x0; nx <= x1; nx++) {
      if (colTop[nx]! < 0) continue;
      const w = smoothR + 1 - Math.abs(nx - x);
      st += rawTop[nx]! * w;
      sb += rawBot[nx]! * w;
      sw += w;
    }
    if (sw <= 0) continue;
    const maxPerSide = Math.floor(h * LIP_TRIM_SHARE);
    let fTop = Math.min(maxPerSide, st / sw);
    let fBot = Math.min(maxPerSide, sb / sw);
    // Never pinch the mouth opening below 65% of its original height.
    const maxSum = Math.floor(h * 0.30);
    if (fTop + fBot > maxSum && fTop + fBot > 0) {
      const scale = maxSum / (fTop + fBot);
      fTop *= scale;
      fBot *= scale;
    }
    trimTopSmooth[x] = fTop;
    trimBottomSmooth[x] = fBot;
    const tTop = Math.round(fTop);
    const tBot = Math.round(fBot);
    trimTop[x] = tTop;
    trimBottom[x] = tBot;
    trimmedPixels += tTop + tBot;
  }

  return { trimTop, trimBottom, trimTopSmooth, trimBottomSmooth, trimmedPixels };
}

export type IlluminationTransferResult = {
  readonly applied: boolean;
  readonly sampleCount: number;
  readonly anchorLumLin: number;
  readonly minGain: number;
  readonly maxGain: number;
  readonly meanCenterGain: number;
};

/**
 * Extracts a smooth, lip-contour-aligned 2D relative illumination field from
 * the patient's visible natural upper dentition in `original` and applies it
 * multiplicatively in linear RGB onto the rendered crown layer `pixels`.
 *
 * Normalized so the median gain over the central mid-crown equals 1.0,
 * preserving the chosen tooth shade lightness (CIELAB L*) and shade-ladder ΔE
 * while faithfully transferring real upper-lip cast shadows and left-to-right
 * directional light falloff.
 */
export function applyPhotoIlluminationTransfer(
  original: Uint8ClampedArray,
  pixels: Uint8ClampedArray,
  inside: Uint8Array,
  colTop: Int32Array,
  colBottom: Int32Array,
  rw: number,
  rh: number,
  toothRgb: readonly [number, number, number],
  hasToothSample: boolean,
): IlluminationTransferResult {
  if (!hasToothSample || rw < 12 || rh < 8) {
    return { applied: false, sampleCount: 0, anchorLumLin: 0, minGain: 1, maxGain: 1, meanCenterGain: 1 };
  }

  const toothLin =
    0.2126 * srgbToLin(toothRgb[0]) +
    0.7152 * srgbToLin(toothRgb[1]) +
    0.0722 * srgbToLin(toothRgb[2]);
  if (!(toothLin > 0.015)) {
    return { applied: false, sampleCount: 0, anchorLumLin: 0, minGain: 1, maxGain: 1, meanCenterGain: 1 };
  }

  // Find active horizontal mouth span so grid columns cover the mouth tightly.
  let minX = rw;
  let maxX = -1;
  for (let x = 0; x < rw; x++) {
    if (colTop[x]! >= 0 && colBottom[x]! - colTop[x]! >= 4) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
    }
  }
  const spanX = maxX - minX + 1;
  if (spanX < 10) {
    return { applied: false, sampleCount: 0, anchorLumLin: 0, minGain: 1, maxGain: 1, meanCenterGain: 1 };
  }

  const GW = 20;
  const GH = 10;
  const sumLum = new Float32Array(GW * GH);
  const sumW = new Float32Array(GW * GH);
  let sampleCount = 0;

  // Reject oral-cavity voids (< 14% of reference tooth linear lum) and clipped
  // specular blowouts (> 195%), while retaining real shadowed enamel under the lip.
  const minSampleLin = toothLin * 0.14;
  const maxSampleLin = Math.min(0.97, toothLin * 1.95);

  for (let x = minX; x <= maxX; x++) {
    const top = colTop[x]!;
    const bot = colBottom[x]!;
    if (top < 0) continue;
    const h = bot - top + 1;
    if (h < 6) continue;
    const u = (x - minX + 0.5) / spanX;
    const gx = Math.min(GW - 1, Math.max(0, Math.floor(u * GW)));
    const yStart = top + 1;
    const yEnd = Math.min(bot, top + Math.ceil(h * 0.88));

    for (let y = yStart; y <= yEnd; y++) {
      const idx = y * rw + x;
      if (!inside[idx]) continue;
      const p = idx * 4;
      // Only sample where the designed crown layer exists so lower lip/cavity
      // below the upper arch never contaminates the upper illumination field.
      if (pixels[p + 3]! < 160) continue;
      if (original[p + 3]! < 200) continue;

      const r = original[p]! / 255;
      const g = original[p + 1]! / 255;
      const b = original[p + 2]! / 255;
      const maxC = Math.max(r, g, b, 1e-4);
      if (maxC > 0.985) continue;
      const pink = (r - g) - 0.85 * Math.max(0, g - b);
      const redRatio = (r - g) / maxC;
      if (pink > 0.088 || redRatio > 0.19) continue;

      const lumLin = 0.2126 * srgbToLin(r) + 0.7152 * srgbToLin(g) + 0.0722 * srgbToLin(b);
      if (lumLin < minSampleLin || lumLin > maxSampleLin) continue;

      const v = clamp((y - top + 0.5) / h, 0, 0.999);
      const gy = Math.min(GH - 1, Math.floor(v * GH));
      const w = clamp(1 - Math.max(0, pink - 0.03) / 0.07, 0.18, 1.0);
      const cell = gy * GW + gx;
      sumLum[cell]! += lumLin * w;
      sumW[cell]! += w;
      sampleCount++;
    }
  }

  if (sampleCount < 24) {
    return { applied: false, sampleCount, anchorLumLin: 0, minGain: 1, maxGain: 1, meanCenterGain: 1 };
  }

  // Normalized convolution: separable 3-tap blur on both sumLum and sumW (2 passes)
  // produces a smooth low-frequency illumination field completely free of old tooth gaps.
  const blur2d = (buf: Float32Array) => {
    const tmp = new Float32Array(GW * GH);
    for (let pass = 0; pass < 2; pass++) {
      for (let gy = 0; gy < GH; gy++) {
        const row = gy * GW;
        for (let gx = 0; gx < GW; gx++) {
          const l = buf[row + Math.max(0, gx - 1)]!;
          const c = buf[row + gx]!;
          const r = buf[row + Math.min(GW - 1, gx + 1)]!;
          tmp[row + gx] = 0.25 * l + 0.50 * c + 0.25 * r;
        }
      }
      for (let gy = 0; gy < GH; gy++) {
        const row = gy * GW;
        const up = Math.max(0, gy - 1) * GW;
        const dn = Math.min(GH - 1, gy + 1) * GW;
        for (let gx = 0; gx < GW; gx++) {
          buf[row + gx] = 0.25 * tmp[up + gx]! + 0.50 * tmp[row + gx]! + 0.25 * tmp[dn + gx]!;
        }
      }
    }
  };

  blur2d(sumLum);
  blur2d(sumW);

  const field = new Float32Array(GW * GH);
  const valid = new Uint8Array(GW * GH);
  const minCellW = 0.35;
  for (let i = 0; i < GW * GH; i++) {
    if (sumW[i]! >= minCellW) {
      field[i] = sumLum[i]! / sumW[i]!;
      valid[i] = 1;
    }
  }

  // Diffuse valid cells into empty cells (e.g. narrow corners or wide diastemas).
  for (let iter = 0; iter < 5; iter++) {
    const nextField = new Float32Array(field);
    const nextValid = new Uint8Array(valid);
    for (let gy = 0; gy < GH; gy++) {
      for (let gx = 0; gx < GW; gx++) {
        const i = gy * GW + gx;
        if (valid[i]) continue;
        let acc = 0;
        let cnt = 0;
        if (gx > 0 && valid[i - 1]) { acc += field[i - 1]!; cnt++; }
        if (gx + 1 < GW && valid[i + 1]) { acc += field[i + 1]!; cnt++; }
        if (gy > 0 && valid[i - GW]) { acc += field[i - GW]!; cnt++; }
        if (gy + 1 < GH && valid[i + GW]) { acc += field[i + GW]!; cnt++; }
        if (cnt > 0) {
          nextField[i] = acc / cnt;
          nextValid[i] = 1;
        }
      }
    }
    field.set(nextField);
    valid.set(nextValid);
  }

  // Anchor = median illumination over the central mid-crown zone (u 0.25..0.75, v 0.30..0.75)
  // so the chosen shade lightness & ΔE ladder stay anchored at 1.0x.
  const centerSamples: number[] = [];
  for (let gy = Math.floor(GH * 0.30); gy <= Math.min(GH - 1, Math.floor(GH * 0.75)); gy++) {
    for (let gx = Math.floor(GW * 0.25); gx <= Math.min(GW - 1, Math.floor(GW * 0.75)); gx++) {
      const i = gy * GW + gx;
      if (valid[i] && sumW[i]! >= minCellW) centerSamples.push(field[i]!);
    }
  }
  const anchorLumLin = centerSamples.length >= 4 ? medianOf(centerSamples) : toothLin;
  if (!(anchorLumLin > 0.015)) {
    return { applied: false, sampleCount, anchorLumLin: 0, minGain: 1, maxGain: 1, meanCenterGain: 1 };
  }

  const light = archLight(field, valid, sumW, GW, GH, anchorLumLin, minCellW);

  // Convert to gentle linear RGB gain field, blending low-confidence cells softly toward 1.0.
  const gainGrid = new Float32Array(GW * GH);
  let minGain = Infinity;
  let maxGain = -Infinity;
  let centerGainSum = 0;
  let centerGainCnt = 0;

  for (let gy = 0; gy < GH; gy++) {
    const vNorm = (gy + 0.5) / GH;
    // Allow authentic upper-lip cast shadow near the top margin (v < 0.30).
    for (let gx = 0; gx < GW; gx++) {
      const i = gy * GW + gx;
      // Light falls off evenly from the middle of an arch towards its ends; a
      // tooth much darker than that beside a light one is a dark tooth, not a
      // shaded one, and its darkness is not the design's. So the fall that is
      // carried over is held to what light does: little at the laterals, more
      // at the canines, most in the corridor behind them.
      const fromMiddle = Math.abs((gx + 0.5) / GW - 0.5);
      const t = clamp((fromMiddle - 0.12) / 0.34, 0, 1);
      const floorGain = (0.94 - 0.32 * t * t * (3 - 2 * t)) * (vNorm < 0.30 ? 0.74 : 1);
      const rawRatio = valid[i] ? (light ? light[i]! : field[i]! / anchorLumLin) : 1.0;
      const conf = clamp(sumW[i]! / (minCellW * 3.5), 0.25, 1.0);
      const blendedRatio = 1.0 + (rawRatio - 1.0) * conf;
      // Gentle exponent (0.58) transfers real upper-lip shadow & directional key
      // falloff naturally without transferring pre-op canine staining/darkness.
      const gain = clamp(Math.max(0.20, blendedRatio) ** 0.58, floorGain, 1.12);
      gainGrid[i] = gain;
      if (gain < minGain) minGain = gain;
      if (gain > maxGain) maxGain = gain;
      if (gx >= Math.floor(GW * 0.25) && gx <= Math.floor(GW * 0.75) &&
          gy >= Math.floor(GH * 0.30) && gy <= Math.floor(GH * 0.75)) {
        centerGainSum += gain;
        centerGainCnt++;
      }
    }
  }

  // Bilinearly apply gain in linear RGB (strictly hue-preserving).
  for (let x = minX; x <= maxX; x++) {
    const top = colTop[x]!;
    const bot = colBottom[x]!;
    if (top < 0) continue;
    const h = Math.max(1, bot - top + 1);
    const fx = clamp(((x - minX + 0.5) / spanX) * GW - 0.5, 0, GW - 1.0001);
    const gx0 = Math.floor(fx);
    const gx1 = Math.min(GW - 1, gx0 + 1);
    const tx = fx - gx0;

    for (let y = top; y <= bot; y++) {
      const idx = y * rw + x;
      if (!inside[idx]) continue;
      const p = idx * 4;
      if (pixels[p + 3]! === 0) continue;

      const fy = clamp(((y - top + 0.5) / h) * GH - 0.5, 0, GH - 1.0001);
      const gy0 = Math.floor(fy);
      const gy1 = Math.min(GH - 1, gy0 + 1);
      const ty = fy - gy0;

      const g00 = gainGrid[gy0 * GW + gx0]!;
      const g10 = gainGrid[gy0 * GW + gx1]!;
      const g01 = gainGrid[gy1 * GW + gx0]!;
      const g11 = gainGrid[gy1 * GW + gx1]!;
      const gain =
        (g00 * (1 - tx) + g10 * tx) * (1 - ty) +
        (g01 * (1 - tx) + g11 * tx) * ty;

      let rL = srgbToLin(pixels[p]! / 255) * gain;
      let gL = srgbToLin(pixels[p + 1]! / 255) * gain;
      let bL = srgbToLin(pixels[p + 2]! / 255) * gain;
      // Hue-preserving peak clamp so boosted highlights never clip one channel first.
      const peak = Math.max(rL, gL, bL);
      if (peak > 0.985) {
        const s = 0.985 / peak;
        rL *= s;
        gL *= s;
        bL *= s;
      }
      pixels[p] = Math.round(linToSrgb(rL) * 255);
      pixels[p + 1] = Math.round(linToSrgb(gL) * 255);
      pixels[p + 2] = Math.round(linToSrgb(bL) * 255);
    }
  }

  return {
    applied: true,
    sampleCount,
    anchorLumLin,
    minGain,
    maxGain,
    meanCenterGain: centerGainCnt > 0 ? centerGainSum / centerGainCnt : 1,
  };
}

/**
 * The light on the arch, apart from the colour of the teeth it falls on.
 *
 * The photo's teeth give brightness cell by cell, but a cell is dark for two
 * reasons: less light reaches it, or the tooth there is darker (stained, an
 * old filling, a canine). Light changes evenly along an arch and from the lip
 * downwards; teeth change from one to the next. So the brightness is fitted
 * with what light can do — a level, a slope and a curve along the arch, and
 * one value for each height below the lip — and the rest, which is the teeth
 * themselves, is left out of what is carried onto the design.
 *
 * Returns the fitted brightness of every cell relative to `anchor`, or null
 * when too little of the arch is seen to fit it.
 */
export function archLight(
  field: Float32Array,
  valid: Uint8Array,
  weight: Float32Array,
  gw: number,
  gh: number,
  anchor: number,
  fullWeight: number,
): Float32Array | null {
  const z = new Float32Array(gw * gh);
  const w = new Float32Array(gw * gh);
  const columns = new Set<number>();
  for (let i = 0; i < gw * gh; i++) {
    if (!valid[i] || !(field[i]! > 0)) continue;
    z[i] = Math.log(Math.max(0.05, field[i]! / anchor));
    w[i] = clamp(weight[i]! / (fullWeight * 3.5), 0.05, 1);
    if (weight[i]! >= fullWeight) columns.add(i % gw);
  }
  if (columns.size < 6) return null;
  const row = new Float32Array(gh);
  const along = [0, 0, 0];
  const rows = (subtract: (x: number) => number) => {
    for (let gy = 0; gy < gh; gy++) {
      let sum = 0, total = 0;
      for (let gx = 0; gx < gw; gx++) {
        const i = gy * gw + gx;
        if (!w[i]) continue;
        sum += w[i]! * (z[i]! - subtract((gx + 0.5) / gw - 0.5));
        total += w[i]!;
      }
      row[gy] = total > 0 ? sum / total : NaN;
    }
    // A height with no enamel takes its neighbours'; then a light smoothing.
    for (let gy = 0; gy < gh; gy++) if (Number.isNaN(row[gy]!)) {
      let near = 0, d = 1;
      for (; d < gh; d++) {
        const up = row[gy - d], down = row[gy + d];
        if (up !== undefined && !Number.isNaN(up)) { near = up; break; }
        if (down !== undefined && !Number.isNaN(down)) { near = down; break; }
      }
      row[gy] = near;
    }
    const copy = Float32Array.from(row);
    for (let gy = 0; gy < gh; gy++) row[gy] = 0.25 * copy[Math.max(0, gy - 1)]! + 0.5 * copy[gy]! + 0.25 * copy[Math.min(gh - 1, gy + 1)]!;
  };
  const curve = (x: number) => along[0]! + along[1]! * x + along[2]! * x * x;
  rows(() => 0);
  for (let round = 0; round < 3; round++) {
    // Weighted least squares for level, slope and curve; a cell far off the fit (a dark tooth) counts for less.
    // The curve is held to what a frontal light does over an arch (about a fifth less at the canines).
    const m = [0, 0, 0, 0, 0], v = [0, 0, 0];
    for (let i = 0; i < gw * gh; i++) {
      if (!w[i]) continue;
      const x = ((i % gw) + 0.5) / gw - 0.5;
      const y = z[i]! - row[Math.floor(i / gw)]!;
      const off = round ? y - curve(x) : 0;
      const k = w[i]! / (1 + (off / 0.2) ** 2);
      let p = k;
      for (let n = 0; n < 5; n++) { m[n]! += p; if (n < 3) v[n]! += p * y; p *= x; }
    }
    const [s0, s1, s2, s3, s4] = m as [number, number, number, number, number];
    const det = s0 * (s2 * s4 - s3 * s3) - s1 * (s1 * s4 - s2 * s3) + s2 * (s1 * s3 - s2 * s2);
    if (!(Math.abs(det) > 1e-9)) return null;
    along[0] = (v[0]! * (s2 * s4 - s3 * s3) - s1 * (v[1]! * s4 - s3 * v[2]!) + s2 * (v[1]! * s3 - s2 * v[2]!)) / det;
    along[1] = clamp((s0 * (v[1]! * s4 - s3 * v[2]!) - v[0]! * (s1 * s4 - s2 * s3) + s2 * (s1 * v[2]! - v[1]! * s2)) / det, -2, 2);
    along[2] = clamp((s0 * (s2 * v[2]! - v[1]! * s3) - s1 * (s1 * v[2]! - v[1]! * s2) + v[0]! * (s1 * s3 - s2 * s2)) / det, -2.5, 0.6);
    rows(curve);
  }
  // One at the middle of the arch, mid-crown: the chosen shade stands there as chosen.
  let centre = 0, count = 0;
  for (let gy = Math.floor(gh * 0.30); gy <= Math.min(gh - 1, Math.floor(gh * 0.75)); gy++) { centre += row[gy]!; count++; }
  const level = curve(0) + centre / Math.max(1, count);
  const out = new Float32Array(gw * gh);
  for (let i = 0; i < gw * gh; i++) out[i] = Math.exp(curve(((i % gw) + 0.5) / gw - 0.5) + row[Math.floor(i / gw)]! - level);
  return out;
}

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => srgbToLin(i / 255));

/**
 * The dark at the ends of a smile. Behind the canines the cheeks shut the
 * light out, and in the photo the last teeth sink into that dark; a crown
 * drawn there fully lit is the brightest thing in the corner and reads as
 * pasted on. So towards each end of the mouth the design takes the
 * brightness the photo has in that column (its lighter quarter, against the
 * photo's lit enamel): where the photo still shows lit teeth nothing changes,
 * where it has gone dark the crowns go into the dark with it. The middle of
 * the arch is left alone, so a gap or a missing tooth there never darkens
 * the design.
 *
 * `depthMm`, per column, says how far behind the incisors the designed tooth there stands (NaN where
 * none was placed by the arch): the shade then follows the depth of the tooth, not the column's
 * place, so a premolar seen far round the arch on a narrow photograph goes as deep into it as one on
 * a wide one.
 *
 * Returns, per column, the factor on linear light (1 = unchanged).
 */
export function corridorShade(
  original: Uint8ClampedArray,
  inside: Uint8Array,
  colTop: Int32Array,
  colBottom: Int32Array,
  rw: number,
  toothRgb: readonly [number, number, number],
  depthMm?: Float32Array,
  /** The darkest a column is read (a share of the lit enamel): 0.2 on a portrait. */
  floor = 0.2,
  /** Which of a column's enamel is read, from the darkest (0) to the lightest (1). */
  share = 0.75,
  /** Over how many mm behind the incisors the reading comes in fully: a guess of how deep the cheek's shade is. */
  depthSpan = 12,
): Float32Array {
  const shade = new Float32Array(rw).fill(1);
  // How deep in the corridor a column stands: by the depth of the designed tooth in it behind the
  // incisors (the arch, `src/arch`), where there is one; by its place towards a corner otherwise.
  const DEPTH_FROM = 7, DEPTH_SPAN = depthSpan;
  const depthAt = (x: number) => { const d = depthMm?.[x]; return d !== undefined && Number.isFinite(d) ? d : null; };
  let minX = rw, maxX = -1;
  for (let x = 0; x < rw; x++) if (colTop[x]! >= 0 && colBottom[x]! > colTop[x]!) { if (x < minX) minX = x; maxX = x; }
  const span = maxX - minX + 1;
  if (span < 16) return shade;
  const toothLin = 0.2126 * srgbToLin(toothRgb[0]) + 0.7152 * srgbToLin(toothRgb[1]) + 0.0722 * srgbToLin(toothRgb[2]);
  if (!(toothLin > 0.015)) return shade;
  const raw = new Float32Array(rw).fill(1);
  const column: number[] = [];
  for (let x = minX; x <= maxX; x++) {
    const end = Math.abs((x - minX + 0.5) / span - 0.5) * 2; // 0 in the middle, 1 at a corner of the mouth
    const d = depthAt(x);
    if (d === null ? end < 0.52 : d < DEPTH_FROM) continue;
    column.length = 0;
    for (let y = colTop[x]!; y <= colBottom[x]!; y++) {
      const i = y * rw + x;
      if (!inside[i]) continue;
      const p = i * 4;
      column.push(0.2126 * LINEAR[original[p]!]! + 0.7152 * LINEAR[original[p + 1]!]! + 0.0722 * LINEAR[original[p + 2]!]!);
    }
    if (column.length < 3) continue;
    column.sort((a, b) => a - b);
    raw[x] = clamp(column[Math.floor((column.length - 1) * share)]! / toothLin, floor, 1);
  }
  const radius = Math.max(2, Math.round(span * 0.03));
  for (let x = minX; x <= maxX; x++) {
    const end = Math.abs((x - minX + 0.5) / span - 0.5) * 2;
    const d = depthAt(x);
    const t = d === null ? clamp((end - 0.56) / 0.30, 0, 1) : clamp((d - DEPTH_FROM) / DEPTH_SPAN, 0, 1);
    if (t <= 0) continue;
    let sum = 0, count = 0;
    for (let nx = Math.max(minX, x - radius); nx <= Math.min(maxX, x + radius); nx++) { sum += raw[nx]!; count++; }
    shade[x] = 1 + (sum / count - 1) * t * t * (3 - 2 * t);
  }
  return shade;
}

/**
 * The colour of the light in the dark at the ends of a smile, per column, as
 * a factor on each linear channel against the lit front teeth: what
 * `corridorShade` gives as one number, split into red, green and blue.
 *
 * What light reaches a tooth behind the canines has come off the cheeks, the
 * lips and the gingiva, so a tooth there is darker and keeps its colour, often
 * more of it: on the photographs it was checked on, the patient's own
 * premolars keep or raise their CIELAB chroma (C* 25–28 at L* 21–56, against
 * 10–11 on the lit centrals) and turn towards red. Dimming the three channels
 * alike, or taking the blue away alone, gives a crown there that loses its
 * chroma and turns olive: it reads grey beside the patient's own teeth. So the
 * colour is read from those teeth: the lighter half of the enamel-coloured
 * pixels of each column (not lip, not gingiva: those are redder than they are
 * yellow), their chromaticity (each channel over the luminance) against the
 * lit enamel's. Where a column holds too little enamel the colour of a near
 * column that has some is taken; where none near has any, `fallback` (a
 * fixed warm tint for each darkness) stands.
 *
 * Returns per column the three factors (rw × 3), whose luminance is `shade`.
 */
export function corridorColour(
  original: Uint8ClampedArray,
  inside: Uint8Array,
  colTop: Int32Array,
  colBottom: Int32Array,
  rw: number,
  toothRgb: readonly [number, number, number],
  shade: Float32Array,
  fallback: (deep: number) => readonly [number, number, number],
): Float32Array {
  const out = new Float32Array(rw * 3);
  const toothLinRgb = toothRgb.map((v) => srgbToLin(v)) as [number, number, number];
  const toothLum = 0.2126 * toothLinRgb[0] + 0.7152 * toothLinRgb[1] + 0.0722 * toothLinRgb[2];
  const toothChrom = toothLinRgb.map((v) => v / Math.max(1e-4, toothLum));
  // Chromaticity ratio per column (log), and how dark those teeth are against the lit enamel (log); NaN where unknown.
  const ratio = new Float32Array(rw * 4).fill(NaN);
  const px: { lum: number; r: number; g: number; b: number }[] = [];
  for (let x = 0; x < rw; x++) {
    if (!(shade[x]! < 0.995) || colTop[x]! < 0) continue;
    // Read over a few neighbouring columns: one column of a small photo holds few pixels.
    px.length = 0;
    for (let nx = Math.max(0, x - 2); nx <= Math.min(rw - 1, x + 2); nx++) {
      if (colTop[nx]! < 0) continue;
      for (let y = colTop[nx]!; y <= colBottom[nx]!; y++) {
        const i = y * rw + nx;
        if (!inside[i]) continue;
        const p = i * 4;
        const r = original[p]! / 255, g = original[p + 1]! / 255, b = original[p + 2]! / 255;
        const peak = Math.max(r, g, b);
        if (peak < 0.04) continue;
        // Enamel is at least as yellow as it is red; lip and gingiva are redder than yellow.
        const pink = ((r - g) - 0.85 * Math.max(0, g - b)) / peak;
        if (pink > 0.2) continue;
        const R = LINEAR[original[p]!]!, G = LINEAR[original[p + 1]!]!, B = LINEAR[original[p + 2]!]!;
        px.push({ lum: 0.2126 * R + 0.7152 * G + 0.0722 * B, r: R, g: G, b: B });
      }
    }
    if (px.length < 6) continue;
    px.sort((p, q) => p.lum - q.lum);
    let r = 0, g = 0, b = 0, lum = 0;
    // The lighter half, short of the brightest tenth (a highlight is the light's colour, not the tooth's).
    const from = Math.floor(px.length * 0.5), to = Math.max(from + 1, Math.floor(px.length * 0.9));
    for (let k = from; k < to; k++) { r += px[k]!.r; g += px[k]!.g; b += px[k]!.b; lum += px[k]!.lum; }
    if (!(lum > 1e-4)) continue;
    const seen = [r / lum, g / lum, b / lum];
    for (let c = 0; c < 3; c++) ratio[x * 4 + c] = Math.log(clamp(seen[c]! / Math.max(1e-4, toothChrom[c]!), 0.5, 2));
    ratio[x * 4 + 3] = Math.log(clamp(lum / (to - from) / Math.max(1e-4, toothLum), 0.01, 0.98));
  }
  // Columns without enamel take the nearest known one; then a light smoothing along the row.
  const filled = Float32Array.from(ratio);
  let any = false;
  for (let x = 0; x < rw; x++) if (!Number.isNaN(ratio[x * 4]!)) { any = true; break; }
  for (let x = 0; x < rw; x++) {
    if (!(shade[x]! < 0.995) || !Number.isNaN(ratio[x * 4]!) || !any) continue;
    for (let d = 1; d <= Math.max(4, Math.round(rw * 0.05)); d++) {
      const l = x - d, rr = x + d;
      const j = l >= 0 && !Number.isNaN(ratio[l * 4]!) ? l : rr < rw && !Number.isNaN(ratio[rr * 4]!) ? rr : -1;
      if (j >= 0) { for (let c = 0; c < 4; c++) filled[x * 4 + c] = ratio[j * 4 + c]!; break; }
    }
  }
  for (let x = 0; x < rw; x++) {
    const s = shade[x]!;
    const deep = 1 - s;
    if (!(s < 0.995) || Number.isNaN(filled[x * 4]!)) {
      const tint = s < 0.995 ? fallback(deep) : [1, 1, 1];
      for (let c = 0; c < 3; c++) out[x * 3 + c] = s * tint[c]!;
      continue;
    }
    const m = [0, 0, 0, 0];
    let n = 0;
    for (let nx = Math.max(0, x - 3); nx <= Math.min(rw - 1, x + 3); nx++) {
      if (Number.isNaN(filled[nx * 4]!)) continue;
      for (let c = 0; c < 4; c++) m[c]! += filled[nx * 4 + c]!;
      n++;
    }
    // The photo's teeth there are darker than the crown is drawn (the design stays a little lighter): the
    // colour of the light is taken in the same measure as its darkness, along the photo's own way from
    // its lit enamel to its teeth in shade (a power of the chromaticity ratio, log-linear in the darkness).
    const k = m[3]! / n < -1e-3 ? clamp(Math.log(Math.max(1e-3, s)) / (m[3]! / n), 0, 1) : 0;
    const tint = [m[0]!, m[1]!, m[2]!].map((v) => Math.exp((v / n) * k));
    // Keep the luminance the corridor asks for.
    const y = 0.2126 * tint[0]! + 0.7152 * tint[1]! + 0.0722 * tint[2]!;
    for (let c = 0; c < 3; c++) out[x * 3 + c] = (s * tint[c]!) / Math.max(1e-4, y);
  }
  return out;
}

function computeEdt2d(grid: Float32Array, w: number, h: number): void {
  const maxDim = Math.max(w, h);
  const fBuf = new Float32Array(maxDim);
  const outBuf = new Float32Array(maxDim);
  const vBuf = new Int32Array(maxDim);
  const zBuf = new Float32Array(maxDim + 1);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) fBuf[y] = grid[y * w + x]!;
    edt1d(fBuf, h, outBuf, vBuf, zBuf);
    for (let y = 0; y < h; y++) grid[y * w + x] = outBuf[y]!;
  }
  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    for (let x = 0; x < w; x++) fBuf[x] = grid[rowOff + x]!;
    edt1d(fBuf, w, outBuf, vBuf, zBuf);
    for (let x = 0; x < w; x++) grid[rowOff + x] = outBuf[x]!;
  }
}

export type CervicalToothSpan = {
  /** Crown bounding box in ROI pixel coordinates. */
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
  /** True for maxillary teeth (cervical at top / y0); false for mandibular (cervical at bottom / y1). */
  readonly upper: boolean;
  readonly shadow?: readonly { readonly x: number; readonly y: number }[];
  /**
   * False for a designed premolar or molar: the old teeth's light and relief are not carried onto it. A premolar
   * stands over the old canine's distal part and the corridor's dark, and carried it came out grey (no grey
   * premolar: darker towards the corridor by its shade alone).
   */
  readonly carry?: boolean;
};

export type RetractedCervicalResult = {
  readonly applied: boolean;
  readonly cervicalPixelsBlended: number;
  readonly sulcusShadowPixels: number;
};

/**
 * The broad light across the row, as the photograph's own enamel shows it: per column, the lighter body of
 * the enamel (its 80th percentile, the old highlights and the dark of gaps and edges both left out) over a
 * band three teeth wide, then smoothed over a tooth's width: a single dark (non-vital, stained) old tooth is
 * its own colour, not the light, and over a band a tooth wide it darkened the crown drawn over it. Only that: the crowns are an ideal row, not a tracing
 * of the old teeth, and an old tooth's own relief, its edge or a gap behind a crown, carried pixel by pixel,
 * came out as grey glassy patches and sharp darker areas inside the crowns (laterals and canines of crowded
 * teeth). A crown's own shading comes from its own form (crownRender.ts).
 */
function retractedEnamelLight(original: Uint8ClampedArray, width: number, height: number, toothWidth: number) {
  const linear = Array.from({ length: 256 }, (_, i) => srgbToLin(i / 255));
  const isEnamel = (p: number) => {
    const r = original[p]!, g = original[p + 1]!, b = original[p + 2]!;
    return original[p + 3]! >= 230 && g >= 70 && r - g < Math.max(24, g * 0.28) && b > g * 0.58;
  };
  const half = Math.max(2, Math.round(toothWidth * 0.5)), wide = Math.max(3, Math.round(toothWidth * 1.5));
  // Per column: its enamel's 80th percentile and how much enamel it holds. Over three teeth's width, the
  // count-weighted 80th percentile of those (a sliding window over the raw pixels sorted ~10^8 values on a
  // large photo and held the page for minutes).
  const colLight = new Float32Array(width).fill(NaN), colCount = new Int32Array(width);
  const column: number[] = [];
  for (let x = 0; x < width; x++) {
    column.length = 0;
    for (let y = 0; y < height; y++) {
      const p = 4 * (y * width + x);
      if (isEnamel(p)) column.push(0.2126 * linear[original[p]!]! + 0.7152 * linear[original[p + 1]!]! + 0.0722 * linear[original[p + 2]!]!);
    }
    if (column.length < 3) continue;
    column.sort((a, b) => a - b);
    colLight[x] = column[Math.floor(column.length * 0.8)]!;
    colCount[x] = column.length;
  }
  const field = new Float32Array(width).fill(NaN);
  const band: [number, number][] = [];
  for (let x = 0; x < width; x++) {
    band.length = 0;
    let total = 0;
    for (let k = Math.max(0, x - wide); k <= Math.min(width - 1, x + wide); k++) if (colCount[k]! > 0) { band.push([colLight[k]!, colCount[k]!]); total += colCount[k]!; }
    if (total < 12) continue;
    band.sort((a, b) => a[0] - b[0]);
    let acc = 0;
    for (const [v, n] of band) { acc += n; if (acc >= 0.8 * total) { field[x] = v; break; } }
  }
  // Columns without enamel take the nearest known one; then smoothed over a tooth's width.
  let last = NaN;
  for (let x = 0; x < width; x++) if (Number.isNaN(field[x]!)) field[x] = last; else last = field[x]!;
  last = NaN;
  for (let x = width - 1; x >= 0; x--) if (Number.isNaN(field[x]!)) field[x] = last; else last = field[x]!;
  const smooth = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    let sum = 0, n = 0;
    for (let k = Math.max(0, x - half); k <= Math.min(width - 1, x + half); k++) if (!Number.isNaN(field[k]!)) { sum += field[k]!; n++; }
    smooth[x] = n ? sum / n : NaN;
  }
  return (x: number, _y: number, reference: number) => {
    const v = smooth[x]!;
    if (!(v > 0)) return 1;
    // The light only falls off from where the white was measured (the lit enamel): a crown is never lit
    // above its shade here.
    return 1 + 0.42 * (clamp(v / reference, 0.42, 1) - 1);
  };
}

/**
 * Adapts rendered crowns to the real gingival margin on retracted photos:
 *  1. Samples the local pink gingival tissue just apical to each column's
 *     cervical border (instead of one flat global gum color).
 *  2. Softly feathers the cervical emergence (2–3.5 px) and adds subtle
 *     local mucosal subsurface bounce + free-gingival sulcus darkening inside
 *     the cervical collar (top ~18% of crown height) in linear RGB.
 *  3. Casts a soft 2.5–3.5 px free-gingival sulcus AO shadow onto real pink
 *     gingiva immediately outside the cervical margin so the gum hugs the
 *     crown neck in 3D instead of looking like a pasted sticker.
 */
export function applyRetractedCervicalAdaptation(
  original: Uint8ClampedArray,
  pixels: Uint8ClampedArray,
  rw: number,
  rh: number,
  spans: readonly CervicalToothSpan[],
  toothRgb?: readonly [number, number, number],
  pxPerPhotoPx = 1,
): RetractedCervicalResult {
  if (rw < 12 || rh < 12 || spans.length === 0) {
    return { applied: false, cervicalPixelsBlended: 0, sulcusShadowPixels: 0 };
  }

  const INF = 1e12;
  const n = rw * rh;
  const inside = new Uint8Array(n);
  const distIn = new Float32Array(n);
  const distOut = new Float32Array(n);

  let crownPx = 0;
  for (let y = 0; y < rh; y++) {
    const row = y * rw;
    for (let x = 0; x < rw; x++) {
      const idx = row + x;
      if (pixels[idx * 4 + 3]! >= 128) {
        inside[idx] = 1;
        distIn[idx] = INF;
        distOut[idx] = 0;
        crownPx++;
      } else {
        distIn[idx] = 0;
        distOut[idx] = INF;
      }
    }
  }
  if (crownPx < 32) {
    return { applied: false, cervicalPixelsBlended: 0, sulcusShadowPixels: 0 };
  }

  computeEdt2d(distIn, rw, rh);
  computeEdt2d(distOut, rw, rh);

  // Average crown height drives scale-aware cervical feather & sulcus AO reach.
  const avgH =
    spans.reduce((s, sp) => s + Math.max(8, sp.y1 - sp.y0), 0) / spans.length;
  const cervicalFeatherPx = clamp(avgH * 0.041, Math.max(1.6, pxPerPhotoPx * 1.4), Math.max(2.5, pxPerPhotoPx * 3.6));
  const sulcusReachPx = clamp(avgH * 0.035, 2.2, Math.max(2.2, pxPerPhotoPx * 3.2));
  const incisalFeatherPx = clamp(avgH * 0.012, 0.8, 1.6);
  const reference = toothRgb ? 0.2126 * srgbToLin(toothRgb[0]) + 0.7152 * srgbToLin(toothRgb[1]) +
    0.0722 * srgbToLin(toothRgb[2]) : 0;
  const toothWidth = spans.length ? spans.reduce((sum, sp) => sum + Math.max(4, sp.x1 - sp.x0), 0) / spans.length : avgH * 0.8;
  const enamelLight = reference > 0.05 ? retractedEnamelLight(original, rw, rh, toothWidth) : undefined;

  // A column can cross two opposing crowns. Keep the collar, samples and
  // shadows for their two gingival margins independent.
  const toothColumns = 2 * rw;
  const edgeByColumn = new Int32Array(toothColumns).fill(-1);
  const colLen = new Float32Array(toothColumns);
  // The neck's level of the crown each column belongs to (its top for an upper crown).
  const spanNeck = new Float32Array(toothColumns);
  const spanCarry = new Uint8Array(toothColumns).fill(1);
  const originalShadow = new Uint8Array(toothColumns);
  const split = new Float32Array(rw).fill(Infinity);
  for (let column = 0; column < toothColumns; column++) {
    const upper = column < rw;
    const x = column % rw;
    let bestSpan: CervicalToothSpan | null = null;
    let bestDist = Infinity;
    for (const sp of spans) {
      if (sp.upper === upper && x >= sp.x0 - 2 && x <= sp.x1 + 2) {
        const cx = (sp.x0 + sp.x1) * 0.5;
        const d = Math.abs(x - cx);
        if (d < bestDist) {
          bestDist = d;
          bestSpan = sp;
        }
      }
    }
    if (!bestSpan) continue;
    const step = upper ? 1 : -1;
    const top = Math.max(0, Math.floor(bestSpan.y0) - 2);
    const bottom = Math.min(rh - 1, Math.ceil(bestSpan.y1) + 2);
    for (let y = upper ? top : bottom; y >= top && y <= bottom; y += step) {
      if (inside[y * rw + x]) { edgeByColumn[column] = y; break; }
    }
    const edge = edgeByColumn[column]!;
    if (edge < 0) continue;
    colLen[column] = Math.max(8, bestSpan.y1 - bestSpan.y0);
    spanNeck[column] = upper ? bestSpan.y0 : bestSpan.y1;
    if (bestSpan.carry === false) spanCarry[column] = 0;
    if (upper) split[x] = bestSpan.y1;
    else split[x] = edgeByColumn[x]! < 0 ? -Infinity : (split[x]! + bestSpan.y0) * 0.5;
    const lateralTolerance = Math.max(1, (bestSpan.x1 - bestSpan.x0) * 0.035);
    if (bestSpan.shadow?.some((point) =>
      Math.abs(point.x - x) <= lateralTolerance && Math.abs(point.y - edge) <= sulcusReachPx
    )) originalShadow[column] = 1;
  }
  for (let x = 0; x < rw; x++) if (edgeByColumn[x + rw]! < 0) split[x] = Infinity;

  // Sample real local pink gingiva color just apical to each column's cervical contour.
  const gumR = new Float32Array(toothColumns);
  const gumG = new Float32Array(toothColumns);
  const gumB = new Float32Array(toothColumns);
  const gumW = new Float32Array(toothColumns);

  const gumConfidence = (r: number, g: number, b: number): number => {
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const pink = (r - g) - 0.75 * Math.max(0, g - b);
    const maxC = Math.max(r, g, b, 1e-4);
    const redRatio = (r - g) / maxC;
    return clamp((lum - 0.06) / 0.06, 0, 1) * clamp((0.91 - lum) / 0.10, 0, 1) *
      clamp((pink - 0.027) / 0.060, 0, 1) * clamp((redRatio - 0.085) / 0.09, 0, 1);
  };

  for (let column = 0; column < toothColumns; column++) {
    const x = column % rw;
    const edgeY = edgeByColumn[column]!;
    if (edgeY < 0) continue;
    const upper = column < rw;
    const dir = upper ? -1 : 1;
    const sampleStep = Math.max(1, Math.round(pxPerPhotoPx));
    for (let step = sampleStep; step <= 7 * sampleStep; step += sampleStep) {
      const sy = edgeY + dir * step;
      if (sy < 0 || sy >= rh) break;
      const idx = sy * rw + x;
      if (inside[idx]) continue;
      const p = idx * 4;
      if (original[p + 3]! < 200) continue;
      const r = original[p]! / 255;
      const g = original[p + 1]! / 255;
      const b = original[p + 2]! / 255;
      const w = gumConfidence(r, g, b);
      gumR[column]! += r * w;
      gumG[column]! += g * w;
      gumB[column]! += b * w;
      gumW[column]! += w;
    }
  }

  // Smooth local gum color horizontally so specular wet highlights on the gum don't create streaks.
  const smoothGumR = new Float32Array(toothColumns);
  const smoothGumG = new Float32Array(toothColumns);
  const smoothGumB = new Float32Array(toothColumns);
  const hasGum = new Uint8Array(toothColumns);
  const gRad = Math.max(6, Math.round(avgH * 0.14));
  for (let column = 0; column < toothColumns; column++) {
    if (edgeByColumn[column]! < 0) continue;
    let sr = 0, sg = 0, sb = 0, sw = 0;
    const jawOffset = column < rw ? 0 : rw;
    const x0 = Math.max(jawOffset, column - gRad);
    const x1 = Math.min(jawOffset + rw - 1, column + gRad);
    for (let nx = x0; nx <= x1; nx++) {
      const w = gumW[nx]!;
      if (w <= 0) continue;
      const k = gRad + 1 - Math.abs(nx - column);
      sr += gumR[nx]! * k;
      sg += gumG[nx]! * k;
      sb += gumB[nx]! * k;
      sw += w * k;
    }
    if (sw >= 2) {
      smoothGumR[column] = sr / sw;
      smoothGumG[column] = sg / sw;
      smoothGumB[column] = sb / sw;
      hasGum[column] = 1;
    }
  }

  let cervicalPixelsBlended = 0;
  let sulcusShadowPixels = 0;

  for (let y = 0; y < rh; y++) {
    const row = y * rw;
    for (let x = 0; x < rw; x++) {
      const idx = row + x;
      const p = idx * 4;
      const upper = y <= split[x]!;
      const column = x + (upper ? 0 : rw);
      const len = colLen[column]!;
      if (!(len > 0)) continue;
      const edgeY = edgeByColumn[column]!;
      const vCol = clamp((upper ? y - edgeY : edgeY - y) / len, 0, 1);
      const a0 = pixels[p + 3]!;

      if (inside[idx] || (a0 > 0 && vCol < 0.24)) {
        // Feather the anti-aliased fringe too. Leaving partial-alpha samples
        // untouched at the cervical rim draws a detached bright outline.
        const dIn = inside[idx] ? Math.sqrt(distIn[idx]!) - 1 + a0 / 255 : a0 / 255;
        if (enamelLight && spanCarry[column]) {
          // Carry over flash and surface relief in the crown body. Fade near
          // the designed contour so an old edge or contact cannot reappear.
          const weight = clamp(dIn / (len * 0.08) - 0.2, 0, 1) * clamp((vCol - 0.08) / 0.20, 0, 1);
          const gain = 1 + (enamelLight(x, y, reference) - 1) * weight;
          if (Math.abs(gain - 1) >= 0.006) {
            const peak = srgbToLin(Math.max(pixels[p]!, pixels[p + 1]!, pixels[p + 2]!) / 255);
            const safeGain = Math.min(gain, 1 / Math.max(peak, 0.01));
            for (let channel = p; channel < p + 3; channel++)
              pixels[channel] = Math.round(linToSrgb(srgbToLin(pixels[channel]! / 255) * safeGain) * 255);
          }
        }

        // 1. Cervical emergence feather + local gingival subsurface bounce & sulcus shadow
        if (vCol < 0.24) {
          const cervZone = 1 - vCol / 0.24; // 1 at margin, 0 at v=0.24
          const tissue = gumConfidence(original[p]! / 255, original[p + 1]! / 255, original[p + 2]! / 255);
          const localFeather = incisalFeatherPx + (cervicalFeatherPx - incisalFeatherPx) * cervZone * (1 + 0.36 * tissue);
          const t = clamp(dIn / localFeather, 0, 1);
          const alphaMul = t * t * (3 - 2 * t);

          // Blend local mucosal warmth & delicate free-gingival sulcus darkening in linear RGB
          const collar = clamp(1 - vCol / 0.16, 0, 1);
          const collarSq = collar * collar;
          let rL = srgbToLin(pixels[p]! / 255);
          let gL = srgbToLin(pixels[p + 1]! / 255);
          let bL = srgbToLin(pixels[p + 2]! / 255);

          // (The gum's light in the neck is the crown's own, from the marginal gum over each tooth: crownRender.ts.)
          // Subtle free-gingival sulcus ambient darkening right at the emergence line
          const sulcusDim = 1 - collarSq * (originalShadow[column] ? 0.025 : 0.075);
          rL *= sulcusDim;
          gL *= sulcusDim;
          bL *= sulcusDim;

          pixels[p] = Math.round(linToSrgb(rL) * 255);
          pixels[p + 1] = Math.round(linToSrgb(gL) * 255);
          pixels[p + 2] = Math.round(linToSrgb(bL) * 255);
          pixels[p + 3] = Math.round(a0 * alphaMul);
          cervicalPixelsBlended++;
        } else if (dIn < incisalFeatherPx) {
          // Crisp yet optical anti-aliased edge on mid/incisal borders
          const t = clamp(dIn / incisalFeatherPx, 0, 1);
          pixels[p + 3] = Math.round(a0 * (t * (2 - t)));
        }
      } else {
        // 2. Outside the crown along the cervical arc: cast a delicate free-gingival
        // sulcus AO shadow onto genuine pink gingiva so the gum visually hugs the crown neck.
        if (originalShadow[column]) continue;
        const dOut = Math.sqrt(distOut[idx]!);
        if (dOut <= 0 || dOut > sulcusReachPx) continue;
        // Only apical to the cervical border (or wrapping the cervical shoulders)
        const apicalDist = upper ? edgeY - y : y - edgeY;
        if (apicalDist < -len * 0.20 || apicalDist > sulcusReachPx + 2) continue;
        if (original[p + 3]! < 200) continue;
        const or = original[p]! / 255;
        const og = original[p + 1]! / 255;
        const ob = original[p + 2]! / 255;
        const tissue = gumConfidence(or, og, ob);
        if (tissue < 0.02) continue;

        const falloff = 1 - clamp(dOut / sulcusReachPx, 0, 1);
        const w = falloff * falloff * tissue;
        const ao = 1 - 0.10 * w;
        const rL = srgbToLin(or) * ao;
        const gL = srgbToLin(og) * ao * (1 - 0.04 * w); // slightly warmer mulberry sulcus shadow
        const bL = srgbToLin(ob) * ao * (1 - 0.02 * w);
        pixels[p] = Math.round(linToSrgb(rL) * 255);
        pixels[p + 1] = Math.round(linToSrgb(gL) * 255);
        pixels[p + 2] = Math.round(linToSrgb(bL) * 255);
        pixels[p + 3] = Math.round(255 * clamp(w * 0.88, 0, 0.88));
        sulcusShadowPixels++;
      }
    }
  }

  // The person's own gingival margin is a thin dark-red line in a retracted photograph (the sulcus and the
  // free gingiva's edge). Where a crown's neck or side sits off where the old tooth's did, that old line stays
  // on the gum beside the new crown, a red hairline along it. Within about 1.5 mm of a crown's cervical half,
  // a pixel of the gum darker than the gum further up over that column (1.5–3 mm above its neck) is brought
  // back to it, as far as it is darker; the new neck keeps its own soft shadow (above).
  const bandPx = Math.max(3, Math.round(avgH * 0.15));
  const refGum = new Float32Array(toothColumns * 4).fill(NaN);
  for (let column = 0; column < toothColumns; column++) {
    const edgeY = edgeByColumn[column]!;
    if (edgeY < 0) continue;
    const x = column % rw, dir = column < rw ? -1 : 1;
    const ref: [number, number, number, number][] = [];
    for (let nx = Math.max(0, x - 2); nx <= Math.min(rw - 1, x + 2); nx++) {
      for (let step = bandPx; step <= 2 * bandPx; step++) {
        const sy = edgeY + dir * step;
        if (sy < 0 || sy >= rh) break;
        const q = (sy * rw + nx) * 4;
        if (inside[sy * rw + nx] || original[q + 3]! < 200) continue;
        const r = original[q]! / 255, g = original[q + 1]! / 255, b = original[q + 2]! / 255;
        if (gumConfidence(r, g, b) < 0.3) continue;
        ref.push([srgbToLin(r), srgbToLin(g), srgbToLin(b), 0.2126 * srgbToLin(r) + 0.7152 * srgbToLin(g) + 0.0722 * srgbToLin(b)]);
      }
    }
    if (ref.length < 6) continue;
    ref.sort((p1, p2) => p1[3] - p2[3]);
    const from = Math.floor(ref.length * 0.4), to = Math.max(from + 1, Math.floor(ref.length * 0.85));
    for (let c = 0; c < 4; c++) { let sum = 0; for (let k = from; k < to; k++) sum += ref[k]![c]!; refGum[column * 4 + c] = sum / (to - from); }
  }
  // Smoothed along the row (as the gum colour above): a reference that jumps from one column to the next drew
  // a light streak down the gum beside a crown.
  const refSmooth = new Float32Array(toothColumns * 4).fill(NaN);
  for (let column = 0; column < toothColumns; column++) {
    const jaw = column < rw ? 0 : rw;
    const sum = [0, 0, 0, 0]; let n = 0;
    for (let k = Math.max(jaw, column - gRad); k <= Math.min(jaw + rw - 1, column + gRad); k++) {
      if (Number.isNaN(refGum[k * 4]!)) continue;
      for (let c = 0; c < 4; c++) sum[c]! += refGum[k * 4 + c]!;
      n++;
    }
    if (n >= 3) for (let c = 0; c < 4; c++) refSmooth[column * 4 + c] = sum[c]! / n;
  }
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) {
      const idx = y * rw + x;
      if (inside[idx]) continue;
      const dOut = Math.sqrt(distOut[idx]!);
      // Not the crown's own anti-aliased fringe (made opaque, it came out as a light streak down its side).
      if (!(dOut >= 1.5 && dOut <= bandPx)) continue;
      const upper = y <= split[x]!;
      // Under the lower row the gum is left as the photograph has it: the gum there darkens and reddens away from
      // the necks by itself (the mucosa under the attached gum), and taken for an old margin's line it was
      // lightened in a block under every lower crown. The lower gum is not adapted at all.
      if (!upper) continue;
      const column = x + (upper ? 0 : rw);
      const edgeY = edgeByColumn[column]!, len = colLen[column]!;
      if (edgeY < 0 || !(len > 0)) continue;
      // Beside the cervical third of the crown or beyond its neck, not along the rest; and not in a column
      // whose crown begins far down (a slit or an embrasure between two crowns): there the gum "further up"
      // was the papilla's light pink, and the line drawn from it hung as a pale tick under the contact.
      if ((upper ? y - spanNeck[column]! : spanNeck[column]! - y) > len * 0.3) continue;
      if ((upper ? edgeY - spanNeck[column]! : spanNeck[column]! - edgeY) > len * 0.3) continue;
      const gumLum = refSmooth[column * 4 + 3]!;
      if (!(gumLum > 0.01)) continue;
      const p = idx * 4;
      if (original[p + 3]! < 200) continue;
      const or = original[p]! / 255, og = original[p + 1]! / 255, ob = original[p + 2]! / 255;
      if (gumConfidence(or, og, ob) < 0.05) continue;
      const lum = 0.2126 * srgbToLin(or) + 0.7152 * srgbToLin(og) + 0.0722 * srgbToLin(ob);
      // The line is darker and redder than the gum: a shadow alone (a papilla turned from the light) is left.
      const refR = refSmooth[column * 4]!, refG = refSmooth[column * 4 + 1]!;
      const redder = (srgbToLin(or) / Math.max(1e-4, srgbToLin(og))) / Math.max(1e-4, refR / Math.max(1e-4, refG));
      const darker = clamp((1 - lum / gumLum - 0.08) / 0.25, 0, 1) * clamp((redder - 1.05) / 0.25, 0, 1)
        * (1 - clamp((dOut / bandPx - 0.7) / 0.3, 0, 1));
      if (darker < 0.02) continue;
      // What is seen there now: the layer over the photo; the new neck's own shadow is kept as a ratio.
      const a = pixels[p + 3]! / 255;
      for (let c = 0; c < 3; c++) {
        const photo = srgbToLin(original[p + c]! / 255);
        const seen = srgbToLin(pixels[p + c]! / 255) * a + photo * (1 - a);
        const target = Math.min(refSmooth[column * 4 + c]!, refSmooth[column * 4 + c]! * (seen / Math.max(1e-4, photo)));
        pixels[p + c] = Math.round(linToSrgb(clamp(seen + (target - seen) * darker, 0, 1)) * 255);
      }
      pixels[p + 3] = 255;
    }
  }

  return { applied: true, cervicalPixelsBlended, sulcusShadowPixels };
}

const GRAIN = 64;
/**
 * The fine noise a drawn crown already has, measured like the photo's
 * (`estimateFineNoise`, sRGB 0..1) at the photo's own size with nothing
 * added: the shader's dither and the roundings to 8 bits. Read on the export
 * of a paired case, 0.53 and 0.25 of an 8-bit step in lightness and colour.
 */
const DRAWN_LUMA_NOISE = 0.53 / 255;
const DRAWN_CHROMA_NOISE = 0.25 / 255;
let grainField: Float32Array | null = null;

/**
 * A fixed 64 × 64 field of noise with the grain of a photograph: neighbouring
 * pixels are a little alike, as they are after a camera's demosaicing and
 * compression. Scaled so that the measure `estimateFineNoise` takes of it
 * (a pixel against the mean of its 3 × 3) is exactly one.
 */
export function photoGrainField(): Float32Array {
  if (grainField) return grainField;
  const white = new Float32Array(GRAIN * GRAIN);
  let seed = 0x2f1d2b;
  for (let i = 0; i < white.length; i++) {
    let sum = 0;
    for (let k = 0; k < 4; k++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      sum += seed / 0xffffffff;
    }
    white[i] = sum - 2;
  }
  const at = (src: Float32Array, x: number, y: number) => src[((y + GRAIN) % GRAIN) * GRAIN + ((x + GRAIN) % GRAIN)]!;
  const soft = new Float32Array(white.length);
  for (let y = 0; y < GRAIN; y++) for (let x = 0; x < GRAIN; x++) {
    soft[y * GRAIN + x] = 0.52 * at(white, x, y)
      + 0.09 * (at(white, x - 1, y) + at(white, x + 1, y) + at(white, x, y - 1) + at(white, x, y + 1))
      + 0.03 * (at(white, x - 1, y - 1) + at(white, x + 1, y - 1) + at(white, x - 1, y + 1) + at(white, x + 1, y + 1));
  }
  const residual: number[] = [];
  for (let y = 0; y < GRAIN; y++) for (let x = 0; x < GRAIN; x++) {
    let mean = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) mean += at(soft, x + dx, y + dy);
    residual.push(Math.abs(at(soft, x, y) - mean / 9));
  }
  residual.sort((a, b) => a - b);
  const unit = 1.4826 * residual[residual.length >> 1]!;
  for (let i = 0; i < soft.length; i++) soft[i]! /= unit;
  grainField = soft;
  return soft;
}

/**
 * Gives the drawn crowns the photo's own fine noise, so that they are not the
 * one clean thing in a noisy picture nor a grainy thing in a clean one. The
 * noise is fixed to the photo's pixels (it does not crawl when the picture is
 * moved, and the export has the grain the screen showed), has no mean (it
 * neither darkens nor lightens), and falls away where several photo pixels
 * share one screen pixel.
 *
 * `sigma`: the photo's noise as `estimateFineNoise` measures it (sRGB 0..1).
 * `scale`, `originX`, `originY`: where a photo pixel is on the layer
 * (layer = photo × scale + origin, the origin already less the region's corner).
 */
export function addPhotoGrain(
  pixels: Uint8ClampedArray,
  rw: number,
  rh: number,
  sigma: number,
  scale: number,
  originX: number,
  originY: number,
): void {
  if (!(sigma > 0.0004) || !(scale > 0)) return;
  const field = photoGrainField();
  // `sigma` is measured on the photo's own enamel (`PhotoLighting.noiseSigma`); the field measures one.
  // The drawing has some fine noise of its own (its dither and two roundings to 8 bits), which adds to the grain.
  const own = DRAWN_LUMA_NOISE / Math.max(1, scale);
  const amplitude = Math.sqrt(Math.max(0, sigma * sigma - own * own)) * 255 * Math.min(1, scale);
  if (!(amplitude > 0.1)) return;
  const step = 1 / scale;
  for (let y = 0; y < rh; y++) {
    const py = (y + 0.5 - originY) * step - 0.5;
    const y0 = Math.floor(py), fy = py - y0;
    const rowA = (((y0 % GRAIN) + GRAIN) % GRAIN) * GRAIN, rowB = ((((y0 + 1) % GRAIN) + GRAIN) % GRAIN) * GRAIN;
    for (let x = 0; x < rw; x++) {
      const p = (y * rw + x) * 4;
      if (pixels[p + 3]! === 0) continue;
      const px = (x + 0.5 - originX) * step - 0.5;
      const x0 = Math.floor(px), fx = px - x0;
      const colA = ((x0 % GRAIN) + GRAIN) % GRAIN, colB = (((x0 + 1) % GRAIN) + GRAIN) % GRAIN;
      // Nearest photo pixel when the picture is at its own size or smaller; blended when it is magnified.
      const n = scale <= 1.05
        ? field[(fy < 0.5 ? rowA : rowB) + (fx < 0.5 ? colA : colB)]!
        : (field[rowA + colA]! * (1 - fx) + field[rowA + colB]! * fx) * (1 - fy) + (field[rowB + colA]! * (1 - fx) + field[rowB + colB]! * fx) * fy;
      const d = n * amplitude;
      pixels[p] = pixels[p]! + d;
      pixels[p + 1] = pixels[p + 1]! + d;
      pixels[p + 2] = pixels[p + 2]! + d;
    }
  }
}

/** Separable Gaussian blur of `planes` (each width × height) in place; `sigma` in pixels. */
function gaussianPlanes(planes: Float32Array[], width: number, height: number, sigma: number): void {
  if (!(sigma > 0.15)) return;
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const kernel = new Float32Array(2 * radius + 1);
  let total = 0;
  for (let i = -radius; i <= radius; i++) total += kernel[i + radius] = Math.exp(-(i * i) / (2 * sigma * sigma));
  for (let i = 0; i < kernel.length; i++) kernel[i]! /= total;
  const line = new Float32Array(Math.max(width, height));
  for (const plane of planes) {
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        let acc = 0;
        for (let k = -radius; k <= radius; k++) acc += plane[row + Math.min(width - 1, Math.max(0, x + k))]! * kernel[k + radius]!;
        line[x] = acc;
      }
      plane.set(line.subarray(0, width), row);
    }
    for (let x = 0; x < width; x++) {
      for (let y = 0; y < height; y++) {
        let acc = 0;
        for (let k = -radius; k <= radius; k++) acc += plane[Math.min(height - 1, Math.max(0, y + k)) * width + x]! * kernel[k + radius]!;
        line[y] = acc;
      }
      for (let y = 0; y < height; y++) plane[y * width + x] = line[y]!;
    }
  }
}

export type PhotoDegradation = {
  /** The photo's own lens softness on the layer (a Gaussian's sigma, layer px), beyond what the drawing already has. */
  readonly lumaSigma: number;
  /** How much softer the photo's colour is than its lightness (JPEG keeps colour at half resolution), layer px. */
  readonly chromaSigma: number;
  /** The photo's colour noise (Cb and Cr, 0..1), laid per photo pixel. */
  readonly chromaNoise: number;
  /** Where a photo pixel is on the layer: layer = photo × scale + origin. */
  readonly scale: number;
  readonly originX: number;
  readonly originY: number;
};

/**
 * The drawn crowns take the photo's own losses, the way the camera put them on
 * the teeth around them: its lens blur in linear light (Gaussian, on colour
 * premultiplied by coverage, so the edge of a crown softens into what is
 * behind it as the photo's edges do), its coarser colour (a JPEG stores colour
 * at half resolution, ITU-T T.81 / JFIF 4:2:0, which the photo's measured
 * colour softness carries), and its colour noise. The luminance noise is
 * `addPhotoGrain`. RGBA in sRGB, straight alpha, changed in place.
 */
export function degradeLikePhoto(pixels: Uint8ClampedArray, width: number, height: number, d: PhotoDegradation): void {
  const n = width * height;
  if (n === 0) return;
  const lin = new Float32Array(256);
  for (let i = 0; i < 256; i++) lin[i] = srgbToLin(i / 255);
  const encode = (v: number) => {
    const c = Math.max(0, Math.min(1, v));
    return 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
  };
  if (d.lumaSigma > 0.15) {
    const planes = [new Float32Array(n), new Float32Array(n), new Float32Array(n), new Float32Array(n)];
    for (let i = 0; i < n; i++) {
      const a = pixels[i * 4 + 3]! / 255;
      planes[0]![i] = lin[pixels[i * 4]!]! * a;
      planes[1]![i] = lin[pixels[i * 4 + 1]!]! * a;
      planes[2]![i] = lin[pixels[i * 4 + 2]!]! * a;
      planes[3]![i] = a;
    }
    gaussianPlanes(planes, width, height, d.lumaSigma);
    for (let i = 0; i < n; i++) {
      const a = planes[3]![i]!;
      if (a < 1 / 512) { pixels[i * 4 + 3] = 0; continue; }
      pixels[i * 4] = encode(planes[0]![i]! / a);
      pixels[i * 4 + 1] = encode(planes[1]![i]! / a);
      pixels[i * 4 + 2] = encode(planes[2]![i]! / a);
      pixels[i * 4 + 3] = Math.round(a * 255);
    }
  }
  const chroma = d.chromaSigma > 0.15;
  const ownChroma = DRAWN_CHROMA_NOISE / Math.max(1, d.scale);
  const chromaNoise = Math.sqrt(Math.max(0, d.chromaNoise * d.chromaNoise - ownChroma * ownChroma));
  const noisy = chromaNoise > 0.0005 && d.scale > 0;
  if (!chroma && !noisy) return;
  // BT.601 YCbCr on the encoded values, as JPEG has it.
  const cb = new Float32Array(n), cr = new Float32Array(n), w = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = pixels[i * 4]! / 255, g = pixels[i * 4 + 1]! / 255, b = pixels[i * 4 + 2]! / 255, a = pixels[i * 4 + 3]! / 255;
    cb[i] = (-0.168736 * r - 0.331264 * g + 0.5 * b) * a;
    cr[i] = (0.5 * r - 0.418688 * g - 0.081312 * b) * a;
    w[i] = a;
  }
  if (chroma) gaussianPlanes([cb, cr, w], width, height, d.chromaSigma);
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    if (pixels[p + 3]! === 0 || !(w[i]! > 1e-3)) continue;
    const r = pixels[p]! / 255, g = pixels[p + 1]! / 255, b = pixels[p + 2]! / 255;
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    let u = cb[i]! / w[i]!, v = cr[i]! / w[i]!;
    if (noisy) {
      const x = i % width, row = (i / width) | 0;
      const px = Math.floor((x + 0.5 - d.originX) / d.scale), py = Math.floor((row + 0.5 - d.originY) / d.scale);
      // White noise of deviation σ measures 0.943 σ against the mean of its 3 × 3 (`estimateFineNoise`).
      u += gaussianHash(px, py, 17) * chromaNoise / WHITE_NOISE_MEASURE;
      v += gaussianHash(px, py, 71) * chromaNoise / WHITE_NOISE_MEASURE;
    }
    pixels[p] = 255 * (y + 1.402 * v);
    pixels[p + 1] = 255 * (y - 0.344136 * u - 0.714136 * v);
    pixels[p + 2] = 255 * (y + 1.772 * u);
  }
}

/** What `estimateFineNoise` reads on white noise of unit deviation: √(1 − 2/9 + 1/9) = √(72/81). */
const WHITE_NOISE_MEASURE = Math.sqrt(72 / 81);

/** A fixed standard normal number per photo pixel (two hashed uniforms, Box–Muller). */
function gaussianHash(x: number, y: number, seed: number): number {
  const h = (a: number) => {
    let t = Math.imul(x * 73856093 ^ y * 19349663 ^ (seed + a) * 83492791, 0x27d4eb2d);
    t ^= t >>> 15;
    return ((t >>> 0) % 1000003 + 0.5) / 1000003;
  };
  return Math.sqrt(-2 * Math.log(h(1))) * Math.cos(2 * Math.PI * h(2));
}

/**
 * Neighbouring crowns of a retracted photograph meet at a contact: where their drawn outlines leave a narrow
 * slit between them along the stretch where they touch, the photo behind showed through it as a bright or pink
 * line, a piece of the old tooth or the dark of the mouth. A real contact there is the two proximal surfaces
 * touching, the nearer crown over the edge of the further one. Row by row within that stretch only (`span`:
 * from the gingival embrasure's corner down to the contact's incisal end, `toothJoints`), where the two
 * crowns' facing edges are no further apart than `gapMaxPx` and nothing else lies between them, the slit is
 * drawn as the nearer crown's own edge continued across it, turning into shade towards the further crown (to
 * 0.85 of its light). Never below the contact, never past either crown's silhouette, never in a row whose slit
 * is wider: a fill by distance alone reached under the cusps and into the embrasures as light blocks and
 * ticks. Faded in and out over the stretch's ends. `ids` holds per pixel the index of the crown drawn there
 * (+1; 0 none).
 */
export function closeContacts(
  pixels: Uint8ClampedArray,
  ids: Uint8Array,
  rw: number,
  rh: number,
  pairs: readonly { readonly near: number; readonly far: number; readonly span: readonly [number, number] }[],
  gapMaxPx: number,
): number {
  let filled = 0;
  for (const { near, far, span } of pairs) {
    const yLo = Math.max(0, Math.ceil(span[0])), yHi = Math.min(rh - 1, Math.floor(span[1]));
    const fadeRows = Math.max(1, 0.15 * (yHi - yLo));
    const rows: { y: number; xa: number; xb: number; nearLeft: boolean; fill: number[] }[] = [];
    for (let y = yLo; y <= yHi; y++) {
      // The two crowns in this row: their extents.
      let nLo = rw, nHi = -1, fLo = rw, fHi = -1;
      for (let x = 0; x < rw; x++) {
        const id = ids[y * rw + x];
        if (id === near) { if (x < nLo) nLo = x; nHi = x; } else if (id === far) { if (x < fLo) fLo = x; fHi = x; }
      }
      if (nHi < 0 || fHi < 0) continue;
      const nearLeft = nLo < fLo;
      const xa = nearLeft ? nHi : fHi, xb = nearLeft ? fLo : nLo;
      const width = xb - xa - 1;
      if (width <= 0 || width > gapMaxPx) continue;
      let clear = true;
      for (let x = xa + 1; x < xb; x++) if (ids[y * rw + x] !== 0) { clear = false; break; }
      if (!clear) continue;
      const pa = (y * rw + (nearLeft ? xa : xb)) * 4;
      rows.push({ y, xa, xb, nearLeft, fill: [0, 1, 2].map((c) => srgbToLin(pixels[pa + c]! / 255)) });
    }
    // One stretch, from the contact up: where the slit opened and closed again from row to row (its width about the
    // most that is closed, or another crown's pixel in it), every other row filled with the crown's colour drew
    // horizontal stripes across it. Above the first row left open the slit stays as it is.
    let from = rows.length - 1;
    while (from > 0 && rows[from - 1]!.y === rows[from]!.y - 1) from--;
    rows.splice(0, Math.max(0, from));
    // The near crown's edge colour, evened over five rows: taken row by row, its edge's antialiasing and the light on it
    // ran across the slit as horizontal stripes (a canine and its premolar on a real photograph).
    const even = rows.map((row, k) => {
      const acc = [0, 0, 0];
      let n = 0;
      // Weighted 1 2 2 2 1: a row-by-row alternation evens out whole.
      for (let m = Math.max(0, k - 2); m <= Math.min(rows.length - 1, k + 2); m++) {
        if (Math.abs(rows[m]!.y - row.y) > 2) continue;
        const w = Math.abs(m - k) === 2 ? 1 : 2;
        for (let c = 0; c < 3; c++) acc[c]! += rows[m]!.fill[c]! * w;
        n += w;
      }
      return acc.map((v) => v / n);
    });
    rows.forEach(({ y, xa, xb, nearLeft }, k) => {
      const width = xb - xa - 1;
      const keep = Math.min(1, (y - yLo + 1) / fadeRows, (yHi - y + 1) / fadeRows);
      for (let x = xa + 1; x < xb; x++) {
        const p = (y * rw + x) * 4;
        const t = (nearLeft ? x - xa : xb - x) / (width + 1);
        const shade = 1 - 0.15 * t;
        const a0 = pixels[p + 3]! / 255;
        for (let c = 0; c < 3; c++) {
          const fill = even[k]![c]! * shade, was = srgbToLin(pixels[p + c]! / 255);
          pixels[p + c] = Math.round(linToSrgb(clamp(a0 > 0 ? was + (fill - was) * keep : fill, 0, 1)) * 255);
        }
        pixels[p + 3] = Math.round(255 * Math.max(a0, keep));
        filled++;
      }
    });
  }
  return filled;
}

/** A 0..1 mask softened in place by a separable box blur of `radius` pixels (three passes, about a Gaussian). */
export function softenMask(mask: Float32Array, w: number, h: number, radius: number): void {
  const r = Math.max(1, Math.round(radius));
  const line = new Float32Array(Math.max(w, h));
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < h; y++) {
      let acc = 0;
      for (let k = -r; k <= r; k++) acc += mask[y * w + Math.min(w - 1, Math.max(0, k))]!;
      for (let x = 0; x < w; x++) {
        line[x] = acc / (2 * r + 1);
        acc += mask[y * w + Math.min(w - 1, x + r + 1)]! - mask[y * w + Math.max(0, x - r)]!;
      }
      for (let x = 0; x < w; x++) mask[y * w + x] = line[x]!;
    }
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let k = -r; k <= r; k++) acc += mask[Math.min(h - 1, Math.max(0, k)) * w + x]!;
      for (let y = 0; y < h; y++) {
        line[y] = acc / (2 * r + 1);
        acc += mask[Math.min(h - 1, y + r + 1) * w + x]! - mask[Math.max(0, y - r) * w + x]!;
      }
      for (let y = 0; y < h; y++) mask[y * w + x] = line[y]!;
    }
  }
}

/** How much a pixel of the photograph is gum (pink tissue), 0..1 (sRGB 0..1). */
export function gumLikeness(r: number, g: number, b: number): number {
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const pink = (r - g) - 0.75 * Math.max(0, g - b);
  const maxC = Math.max(r, g, b, 1e-4);
  const redRatio = (r - g) / maxC;
  return clamp((lum - 0.06) / 0.06, 0, 1) * clamp((0.91 - lum) / 0.10, 0, 1) *
    clamp((pink - 0.027) / 0.060, 0, 1) * clamp((redRatio - 0.085) / 0.09, 0, 1);
}

export type JointInLayer = {
  /** Index (+1) of the crown nearer the camera, and of the further one, in `ids`. */
  readonly near: number;
  readonly far: number;
  /** The contact's incisal end and the gingival embrasure's top (the lower of the two gingival corners' y). */
  readonly contact: { readonly x: number; readonly y: number };
  readonly gingivalY: number | null;
  /** Each crown's incisal-embrasure corner's y (where they have drawn apart), near's and far's. */
  readonly incisalY: { readonly near: number; readonly far: number } | null;
  /** How much further back the further crown stands, mm (0 for two level centrals). */
  readonly depthStepMm: number;
};

/**
 * Where two neighbouring crowns of a retracted photograph meet, from their geometry (`toothJoints`, the row's
 * depth), drawn as the person's own teeth show it:
 * - the contact's shadow, cast by the nearer crown on the further one: its depth and width grow with how far
 *   behind the further crown stands — a hair of shade between two level centrals, more where the canine
 *   stands behind the lateral (on real photographs the person's own contacts are 16 L* deep and 0.77 mm wide
 *   at mid-height between the front four; ours were 20–21 and 1.16 with a fixed shade on both crowns);
 * - below the contact the incisal embrasure: what the photograph shows there stays (the mouth's dark or the
 *   lower teeth), and each crown's corner rounds into it with a thin darker, more saturated rim;
 * - above the contact the papilla: within the designed papilla between the two crowns (`designedGum`, from
 *   the contact up to the gum line between their facing sides; `papilla`, soft-edged, 0..1 per pixel), where
 *   the photograph shows gum over a crown's cervical-proximal corner, the gum stays in front (the crown goes
 *   under it), a little shaded by the neck; where the photograph shows anything else, nothing is drawn.
 * `pixels` the drawn layer (RGBA, sRGB), `original` the photograph, `ids` the crown index per pixel (+1).
 */
export function shapeJoints(
  pixels: Uint8ClampedArray,
  original: Uint8ClampedArray,
  ids: Uint8Array,
  rw: number,
  rh: number,
  joints: readonly JointInLayer[],
  mmPx: number,
  papilla?: Float32Array,
): void {
  const lin = (v: number) => srgbToLin(v / 255);
  const put = (p: number, f: readonly number[]) => { for (let c = 0; c < 3; c++) pixels[p + c] = Math.round(linToSrgb(clamp(f[c]!, 0, 1)) * 255); };
  // A pixel's colour times `k`, its chromaticity raised to `s` with its luminance kept.
  const shade = (p: number, k: number, s: number) => {
    const v = [lin(pixels[p]!), lin(pixels[p + 1]!), lin(pixels[p + 2]!)];
    const lum = 0.2126 * v[0]! + 0.7152 * v[1]! + 0.0722 * v[2]!;
    let out = v;
    if (s !== 0 && lum > 1e-4) {
      const sat = v.map((x) => x * Math.max(1e-3, x / lum) ** s);
      const l2 = 0.2126 * sat[0]! + 0.7152 * sat[1]! + 0.0722 * sat[2]!;
      out = sat.map((x) => (x * lum) / Math.max(1e-5, l2));
    }
    put(p, out.map((x) => x * k));
  };
  for (const j of joints) {
    const step = Math.max(0, j.depthStepMm);
    const dark = clamp(0.05 + 0.025 * step, 0.05, 0.22);
    const width = mmPx * clamp(0.12 + 0.06 * step, 0.12, 0.6);
    const yTop = Math.max(0, Math.floor(j.gingivalY ?? j.contact.y - 3 * mmPx));
    const yContact = Math.min(rh - 1, Math.round(j.contact.y));
    // In each row, a crown's edge facing the other crown, searched from the contact's x outward.
    const facingEdge = (y: number, id: number, towardsRight: boolean) => {
      const row = y * rw, x0 = Math.round(j.contact.x), reach = Math.round(3 * mmPx);
      if (towardsRight) { for (let x = x0 - reach; x <= x0 + reach; x++) if (x >= 0 && x < rw && ids[row + x] === id) return x; }
      else { for (let x = x0 + reach; x >= x0 - reach; x--) if (x >= 0 && x < rw && ids[row + x] === id) return x; }
      return -1;
    };
    // Which side the far crown is on: from the row at the contact.
    const nearLeftOf = (() => {
      let sn = 0, sf = 0, nn = 0, nf = 0;
      for (let x = Math.max(0, Math.round(j.contact.x - 3 * mmPx)); x <= Math.min(rw - 1, Math.round(j.contact.x + 3 * mmPx)); x++) {
        const id = ids[yContact * rw + x];
        if (id === j.near) { sn += x; nn++; } else if (id === j.far) { sf += x; nf++; }
      }
      return nn && nf ? sn / nn < sf / nf : null;
    })();
    if (nearLeftOf === null) continue;
    // (a) The contact's shadow on the further crown, from the gingival corner down to just past the contact.
    for (let y = yTop; y <= Math.min(rh - 1, yContact + Math.round(0.3 * mmPx)); y++) {
      const xEdge = facingEdge(y, j.near, !nearLeftOf);
      if (xEdge < 0) continue;
      const fade = y > yContact ? 1 - (y - yContact) / Math.max(1, 0.3 * mmPx) : 1;
      for (let d = 0; d <= Math.round(3 * width); d++) {
        const x = nearLeftOf ? xEdge + 1 + d : xEdge - 1 - d;
        if (x < 0 || x >= rw) break;
        const i = y * rw + x;
        if (ids[i] !== j.far) continue;
        const k = 1 - dark * Math.exp(-d / Math.max(0.5, width)) * fade;
        shade(i * 4, k, 0.15 * (1 - k) / Math.max(1e-3, dark));
      }
    }
    // (b) Below the contact: each crown's corner rounds into the incisal embrasure with a thin darker, more
    // saturated rim (about 0.12 mm).
    if (j.incisalY) {
      const rim = Math.max(1, 0.12 * mmPx);
      for (const [id, yEnd, faceRight] of [[j.near, j.incisalY.near, nearLeftOf], [j.far, j.incisalY.far, !nearLeftOf]] as const) {
        for (let y = yContact + 1; y <= Math.min(rh - 1, Math.round(yEnd + 0.5 * mmPx)); y++) {
          // The crown's edge facing the embrasure in this row.
          let edge = -1;
          const row = y * rw, x0 = Math.round(j.contact.x), reach = Math.round(3 * mmPx);
          if (faceRight) { for (let x = x0 + reach; x >= x0 - reach; x--) if (x >= 0 && x < rw && ids[row + x] === id) { edge = x; break; } }
          else { for (let x = x0 - reach; x <= x0 + reach; x++) if (x >= 0 && x < rw && ids[row + x] === id) { edge = x; break; } }
          if (edge < 0) continue;
          for (let d = 0; d <= Math.ceil(2 * rim); d++) {
            const x = faceRight ? edge - d : edge + d;
            if (x < 0 || x >= rw || ids[row + x] !== id) break;
            const w = Math.exp(-d / rim);
            shade((row + x) * 4, 1 - 0.12 * w, 0.25 * w);
          }
        }
      }
    }
  }
  // (c) The person's own papilla in front of the crowns' cervical-proximal corners, within the designed papilla.
  if (papilla) {
    for (let i = 0; i < rw * rh; i++) {
      const m = papilla[i]!;
      if (m <= 0.01 || ids[i] === 0) continue;
      const p = i * 4;
      const gum = gumLikeness(original[p]! / 255, original[p + 1]! / 255, original[p + 2]! / 255);
      const keep = m * clamp(gum * 1.4, 0, 1);
      if (keep <= 0.01) continue;
      for (let c = 0; c < 3; c++) {
        const was = lin(pixels[p + c]!), gumC = lin(original[p + c]!) * 0.94;
        pixels[p + c] = Math.round(linToSrgb(clamp(was + (gumC - was) * keep, 0, 1)) * 255);
      }
    }
  }
}

/** The share of its own light the old tooth keeps where it shows in a designed embrasure: about the mouth's dark. */
export const EMBRASURE_DARK = 0.03;

/**
 * Below two neighbours' contact (the mouth of the incisal embrasure) and down a space a hand opened between them, a
 * real row shows the dark of the mouth. On the photograph the old teeth stand there, longer or squarer than the new
 * crowns, and showed as white splinters in the embrasures. Within `region` (the designed embrasures, `designedGum`,
 * 0..1 per pixel) where the photograph has the old enamel (light, not gum), it is turned to the embrasure's shade:
 * its own pixels darkened, nothing taken from beside them. Only above `ownEdge` (the old upper teeth's edge, layer
 * rows; below it the lower teeth stay), faded in over a third of a millimetre from the region's edges, and evened
 * over a tenth (taken pixel by pixel from how light the photograph is, it fell in and out over the grain of a
 * textured old tooth as a chequer). `ids` holds the crown index per pixel (+1; 0 none): the crowns keep their own.
 */
export function shadeEmbrasures(
  pixels: Uint8ClampedArray,
  original: Uint8ClampedArray,
  ids: Uint8Array,
  rw: number,
  rh: number,
  region: Float32Array,
  mmPx: number,
  ownEdge?: (x: number) => number | null,
): number {
  const fade = Math.max(1, 0.33 * mmPx);
  // Faded inwards up and down only: across, the region ends at the crowns, and softened across, a slit between two
  // crowns a hand moved apart, a few pixels wide, was hardly shaded at all.
  const inner = new Float32Array(rw * rh), r = Math.max(1, Math.round(fade / 2)), column = new Float32Array(rh);
  for (let x = 0; x < rw; x++) {
    for (let y = 0; y < rh; y++) column[y] = region[y * rw + x]!;
    for (let pass = 0; pass < 2; pass++) {
      const next = new Float32Array(rh);
      for (let y = 0; y < rh; y++) {
        let acc = 0;
        for (let k = -r; k <= r; k++) acc += column[Math.min(rh - 1, Math.max(0, y + k))]!;
        next[y] = acc / (2 * r + 1);
      }
      column.set(next);
    }
    for (let y = 0; y < rh; y++) inner[y * rw + x] = column[y]!;
  }
  const weight = new Float32Array(rw * rh);
  let any = false;
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) {
      const i = y * rw + x;
      if (region[i]! <= 0.01) continue;
      const edge = ownEdge?.(x);
      const above = edge === null || edge === undefined ? 1 : clamp((edge - y) / (2 * fade), 0, 1);
      if (above <= 0) continue;
      const p = 4 * i, r = original[p]! / 255, g = original[p + 1]! / 255, b = original[p + 2]! / 255;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const enamel = clamp((lum - 0.3) / 0.2, 0, 1) * (1 - clamp(gumLikeness(r, g, b) / 0.3, 0, 1));
      // Inwards from the region's edge: the shade fades in, and is whole a third of a millimetre in.
      const w = region[i]! * clamp(2 * inner[i]! - 0.5, 0, 1) * enamel * above;
      if (w > 0.01) { weight[i] = w; any = true; }
    }
  }
  if (!any) return 0;
  const hard = weight.slice();
  softenMask(weight, rw, rh, Math.max(1, 0.1 * mmPx));
  const tint = [1, 0.82, 0.86];
  let shaded = 0;
  for (let i = 0; i < rw * rh; i++) {
    // Never beyond the region: the softening only evens it inside.
    const w = hard[i]! > 0 ? Math.max(weight[i]!, 0.5 * hard[i]!) : 0;
    if (w <= 0.01 || ids[i]) continue;
    const p = 4 * i, a = pixels[p + 3]! / 255;
    for (let c = 0; c < 3; c++) {
      const photo = srgbToLin(original[p + c]! / 255), seen = srgbToLin(pixels[p + c]! / 255) * a + photo * (1 - a);
      const dark = photo * EMBRASURE_DARK * tint[c]!;
      pixels[p + c] = Math.round(linToSrgb(clamp(seen + (dark - seen) * w, 0, 1)) * 255);
    }
    pixels[p + 3] = 255;
    shaded++;
  }
  return shaded;
}
