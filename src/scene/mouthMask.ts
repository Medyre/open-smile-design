/**
 * The mouth's opening on the photograph: the inner lip as a feathered mask, so the crowns show only where the
 * lips are open; the person's own enamel above the designed necks covered in the gum's light; the colour ramps the
 * 2D teeth and the shading use. Called by `paintLayers` (`paint.ts`).
 */
import { inTreatmentScope } from "../core/view";
import { contiguousCrownRows } from "./archRows";
import { gumPlanned } from "./seatNecks";
import { quantiseLikePhoto, type JpegQuantisation } from "./jpegTables";
import type { ToothDesign, ViewPlan } from "../core/view";
import type { Camera } from "./camera";
import { oklchToRgb } from "./colors";
import { curveThrough, sampleCurve } from "./geometry";
import {
  addPhotoGrain,
  applyPhotoIlluminationTransfer,
  computeRefinedLipBounds,
  corridorColour,
  corridorShade,
} from "./photoComposite";
import { type PhotoLighting } from "./photoLight";

import { toothFrame } from "./teeth2d";
import { bezierPath, toothOutlinePath } from "./outlinePath";
import { edt1d } from "./distanceTransform";

/** The scratch canvas the mouth's outline is filled on, kept between paintings. */
let lipCanvas: HTMLCanvasElement | null = null;

/**
 * Exact inward Euclidean distance-transform inner-lip matte strictly inside
 * `plan.mouthOpening`. Guarantees 0 alpha outside the opening (C.1) and a
 * smooth linear ramp across the lip boundary (C.3) identically in Chromium and WebKit.
 */
export function applyFeatheredMouthMask(
  g: CanvasRenderingContext2D,
  photo: CanvasRenderingContext2D,
  plan: ViewPlan,
  cam: Camera,
  dpr: number,
  W: number,
  H: number,
  lighting: PhotoLighting,
  jpeg?: JpegQuantisation,
): void {
  const scale = cam.s * dpr;
  const tx = cam.x * dpr;
  const ty = cam.y * dpr;

  const mouthCurve = curveThrough(plan.mouthOpening, true);
  const ring = sampleCurve(mouthCurve, 8);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const q of ring) {
    const cx = q.x * scale + tx;
    const cy = q.y * scale + ty;
    if (cx < minX) minX = cx;
    if (cx > maxX) maxX = cx;
    if (cy < minY) minY = cy;
    if (cy > maxY) maxY = cy;
  }
  const mh = maxY - minY;
  if (!(mh > 2)) return;

  const rx0 = Math.max(0, Math.floor(minX) - 8);
  const ry0 = Math.max(0, Math.floor(minY) - 8);
  const rx1 = Math.min(W, Math.ceil(maxX) + 8);
  const ry1 = Math.min(H, Math.ceil(maxY) + 8);
  const rw = rx1 - rx0;
  const rh = ry1 - ry0;
  if (!(rw > 2 && rh > 2)) return;

  lipCanvas ??= document.createElement("canvas");
  if (lipCanvas.width !== rw || lipCanvas.height !== rh) {
    lipCanvas.width = rw;
    lipCanvas.height = rh;
  }
  const m = lipCanvas.getContext("2d", { willReadFrequently: true });
  if (!m) return;
  m.setTransform(1, 0, 0, 1, 0, 0);
  m.clearRect(0, 0, rw, rh);
  m.save();
  m.setTransform(scale, 0, 0, scale, tx - rx0, ty - ry0);
  m.fillStyle = "#fff";
  m.fill(bezierPath(mouthCurve, true));
  m.restore();

  const maskData = m.getImageData(0, 0, rw, rh).data;
  const INF = 1e12;
  const inside = new Uint8Array(rw * rh);
  const maskCov = new Float32Array(rw * rh);
  const colHeight = new Int32Array(rw);
  const colTop = new Int32Array(rw).fill(-1);
  const colBottom = new Int32Array(rw);
  const grid = new Float32Array(rw * rh);

  for (let y = 0; y < rh; y++) {
    const rowOff = y * rw;
    for (let x = 0; x < rw; x++) {
      const idx = rowOff + x;
      const cov = maskData[idx * 4 + 3]! / 255;
      maskCov[idx] = cov;
      if (maskData[idx * 4 + 3]! >= 128) {
        inside[idx] = 1;
        colHeight[x]!++;
        if (colTop[x] === -1) colTop[x] = y;
        colBottom[x] = y;
        grid[idx] = INF;
      } else {
        grid[idx] = 0;
      }
    }
  }

  const original = photo.getImageData(rx0, ry0, rw, rh).data;

  // Pixel-level inner-lip vermilion refinement strictly inside mouthOpening:
  // trims contiguous pink lip overlap for illumination sampling while using
  // continuous sub-pixel top/bottom offsets for the feathered lip matte so the
  // curved lip margins never stair-step.
  const origColTop = new Int32Array(colTop);
  const origColBot = new Int32Array(colBottom);
  const lipRefined = computeRefinedLipBounds(
    original,
    inside,
    colTop,
    colBottom,
    rw,
    rh,
    lighting.toothRgb,
    lighting.hasToothSample,
  );
  const sampleInside = new Uint8Array(inside);
  if (lipRefined.trimmedPixels > 0) {
    for (let x = 0; x < rw; x++) {
      const top = colTop[x]!;
      const bot = colBottom[x]!;
      if (top < 0) continue;
      const tTop = lipRefined.trimTop[x]!;
      const tBot = lipRefined.trimBottom[x]!;
      if (tTop === 0 && tBot === 0) continue;
      for (let y = top; y < top + tTop; y++) {
        const idx = y * rw + x;
        if (sampleInside[idx]) {
          sampleInside[idx] = 0;
          colHeight[x]!--;
        }
      }
      for (let y = bot; y > bot - tBot; y--) {
        const idx = y * rw + x;
        if (sampleInside[idx]) {
          sampleInside[idx] = 0;
          colHeight[x]!--;
        }
      }
      let newTop = -1;
      let newBot = 0;
      for (let y = top + tTop; y <= bot - tBot; y++) {
        if (sampleInside[y * rw + x]) {
          if (newTop === -1) newTop = y;
          newBot = y;
        }
      }
      colTop[x] = newTop;
      colBottom[x] = newBot;
    }
  }

  // Exact 2D Euclidean distance transform over the smooth un-quantized mouthOpening
  const maxDim = Math.max(rw, rh);
  const fBuf = new Float32Array(maxDim);
  const outBuf = new Float32Array(maxDim);
  const vBuf = new Int32Array(maxDim);
  const zBuf = new Float32Array(maxDim + 1);

  for (let x = 0; x < rw; x++) {
    for (let y = 0; y < rh; y++) fBuf[y] = grid[y * rw + x]!;
    edt1d(fBuf, rh, outBuf, vBuf, zBuf);
    for (let y = 0; y < rh; y++) grid[y * rw + x] = outBuf[y]!;
  }
  for (let y = 0; y < rh; y++) {
    const rowOff = y * rw;
    for (let x = 0; x < rw; x++) fBuf[x] = grid[rowOff + x]!;
    edt1d(fBuf, rw, outBuf, vBuf, zBuf);
    for (let x = 0; x < rw; x++) grid[rowOff + x] = outBuf[x]!;
  }

  // Track the continuous boundary of each opening, not its first and last
  // opaque row. Reusing the integer bounds for the lip matte quantised a
  // shallow slope into a row of dark ticks along a smiling lower lip.
  const lipTop = new Float32Array(rw), lipBottom = new Float32Array(rw);
  for (let x = 0; x < rw; x++) {
    const t = origColTop[x]!, b = origColBot[x]!;
    if (t < 0) continue;
    const i = t * rw + x, j = b * rw + x;
    lipTop[x] = t + 1 - maskCov[i]! - (t ? maskCov[i - rw]! : 0) + (plan.detailOpening ? 0 : lipRefined.trimTopSmooth[x]!);
    lipBottom[x] = b + maskCov[j]! + (b + 1 < rh ? maskCov[j + rw]! : 0) - lipRefined.trimBottomSmooth[x]!;
  }

  // Keep the core of each crown opaque while guaranteeing a soft optical lip edge.
  // ACCEPTANCE C.3: within 2 px of the mouth's edge no step of more than 40 % of the local contrast,
  // so the ramp is at least 5 px (2 / 0.4) at the photo's own size: 6–8 px, from half a pixel in, as to 27 November.
  // A ramp of 1.9–4.5 px (28 November, for small portraits) stepped 0.90 of the contrast (panel median).
  const featherPx = Math.min(8.0 * Math.max(1, scale), Math.max(6.0, mh * 0.08));
  const dist0 = 0.5;
  const layerImg = g.getImageData(rx0, ry0, rw, rh);
  const pixels = layerImg.data;
  // If a new incisal edge is shorter than the photographed one, the old
  // enamel remains visible below it. Work only along the measured upper
  // enamel boundary, behind the new crowns and inside the lip aperture.
  const observed = plan.lines.find((line) => line.key === "smileCurve" && line.origin === "detected");
  const eyes = plan.lines.find((line) => line.key === "interpupillary")?.points;
  if (observed && eyes?.length === 2 && lighting.hasToothSample &&
      plan.landmarks?.some((point) => point.id === "enamel-left")) {
    const ipd = Math.hypot(eyes[1]!.x - eyes[0]!.x, eyes[1]!.y - eyes[0]!.y);
    m.setTransform(1, 0, 0, 1, 0, 0);
    m.clearRect(0, 0, rw, rh);
    m.setTransform(scale, 0, 0, scale, tx - rx0, ty - ry0);
    m.strokeStyle = "#fff";
    m.lineWidth = 3 * ipd / 63;
    m.stroke(bezierPath(curveThrough(observed.points, false), false));
    const band = m.getImageData(0, 0, rw, rh).data;
    const enamel = lighting.toothRgb;
    const eyeDx = (eyes[1]!.x - eyes[0]!.x) / ipd;
    const eyeDy = (eyes[1]!.y - eyes[0]!.y) / ipd;
    const step = Math.max(1, ipd * scale / 63);
    for (let i = 0; i < inside.length; i++) {
      const pix = 4 * i;
      if (!inside[i] || !band[pix + 3]) continue;
      const a = pixels[pix + 3]! / 255;
      // Only reconstruct exposed cavity strictly below shortened crowns — never
      // contaminate the anti-aliased optical edge of an existing crown.
      if (a >= 0.45) continue;
      const edgeFade = 1 - a / 0.45;
      const red = original[pix]! / 255, green = original[pix + 1]! / 255;
      const colorDistance = Math.abs((red - green) - (enamel[0] - enamel[1]));
      const neutral = Math.max(0, 1 - colorDistance / 0.12);
      const lit = Math.max(0, Math.min(1, (green / Math.max(0.06, enamel[1]) - 0.53) / 0.35));
      const backing = edgeFade * (1 - a) * neutral * lit * band[pix + 3]! / 255;
      if (backing <= 0) continue;
      // Only reconstruct a gap visible in this photograph. Average a small local
      // neighborhood around the cavity sample so single dark pixels never speckle.
      let cavityWeight = 0;
      let cavR = 0, cavG = 0, cavB = 0;
      const x = i % rw, y = Math.floor(i / rw);
      const darkLimit = enamel[1] * 255 * 0.55;
      for (const distance of [1, 2, 3]) {
        const sx = Math.round(x - distance * step * eyeDy);
        const sy = Math.round(y + distance * step * eyeDx);
        if (sx < 0 || sx >= rw || sy < 0 || sy >= rh) break;
        const j = sy * rw + sx;
        if (!inside[j]) break;
        const gVal = original[4 * j + 1]!;
        if (gVal < darkLimit) {
          const w = Math.min(1, (darkLimit - gVal) / Math.max(8, darkLimit * 0.25));
          let sr = 0, sg = 0, sb = 0, sc = 0;
          for (let ox = -1; ox <= 1; ox++) {
            const nx = sx + ox;
            if (nx < 0 || nx >= rw) continue;
            const nj = sy * rw + nx;
            if (!inside[nj]) continue;
            sr += original[4 * nj]!;
            sg += original[4 * nj + 1]!;
            sb += original[4 * nj + 2]!;
            sc++;
          }
          if (sc > 0) {
            cavR = sr / sc;
            cavG = sg / sc;
            cavB = sb / sc;
            cavityWeight = w;
          }
          break;
        }
      }
      if (cavityWeight <= 0) continue;
      const effBacking = backing * cavityWeight;
      const cavRgb = [cavR, cavG, cavB] as const;
      for (let c = 0; c < 3; c++) {
        const bounce = cavRgb[c]! * 0.8 + enamel[c]! * 255 * 0.2;
        pixels[pix + c] = (a * pixels[pix + c]! + effBacking * bounce) / (a + effBacking);
      }
      pixels[pix + 3] = (a + effBacking) * 255;
    }
  }
  // Transfer the portrait's real 2D upper-lip cast shadow and directional arch
  // illumination onto the rendered crowns in linear RGB (anchored at 1.0x over
  // the central mid-crown so the chosen shade L* and ΔE ladder stay intact).
  const photoShadow = applyPhotoIlluminationTransfer(
    original,
    pixels,
    sampleInside,
    colTop,
    colBottom,
    rw,
    rh,
    lighting.toothRgb,
    lighting.hasToothSample,
  );
  // The ends of the arch go into the dark of the corridor as the photo's own teeth do.
  const corridor = lighting.hasToothSample
    ? corridorShade(original, inside, origColTop, origColBot, rw, lighting.toothRgb) : null;

  // Under the upper lip a tooth is in the lip's shade, and what light reaches
  // it there has come off the lip and the gingiva: the shade is warm, not grey.
  const lipShade = lipShadeFactors(lighting);
  // In the corridor the shade takes the colour the photo's own teeth take there; without enamel to read, the photo's shade colour.
  const corridorRgb = corridor ? corridorColour(original, inside, origColTop, origColBot, rw, lighting.toothRgb, corridor,
    (deep) => shadeWarmth(lighting, 1 - deep)) : null;
  // Its reach is a part of a crown's length (about a millimetre and a half), whatever the mouth's opening.
  const designed = plan.teeth.filter((tooth) => tooth.state !== "kept" && inTreatmentScope(plan, tooth.fdi));
  const designedLengths = designed.map((tooth) => toothFrame(tooth.outline).length).sort((a, b) => a - b);
  const length = (designedLengths[designedLengths.length >> 1] ?? mh / scale) * scale;
  const lipReach = Math.max(2, length * 0.14);
  // Measure the same fine reflections on an enlarged view as in the export.
  // A constant two screen pixels samples the inside of a highlight at zoom.
  const spot = Math.max(1, Math.round(length * 0.055));
  const toothG = lighting.toothRgb[1] * 255;
  const subdued = designed.filter(t => (t.form?.params?.highlightStrength ?? 1) < 1);
  let dim: Uint8ClampedArray | undefined;
  if (subdued.length) {
    m.resetTransform();
    m.clearRect(0, 0, rw, rh);
    m.setTransform(scale, 0, 0, scale, tx - rx0, ty - ry0);
    for (const t of subdued) {
      m.fillStyle = `rgba(0,0,0,${1 - (t.form?.params?.highlightStrength ?? 1)})`;
      m.fill(toothOutlinePath(t));
    }
    dim = m.getImageData(0, 0, rw, rh).data;
  }
  for (let y = 0; y < rh; y++) {
    const rowOff = y * rw;
    for (let x = 0; x < rw; x++) {
      const idx = rowOff + x;
      const aIdx = idx * 4 + 3;
      const a0 = pixels[aIdx]!;
      const cov = maskCov[idx]!;
      if (cov <= 0) {
        pixels[aIdx] = 0;
        continue;
      }
      // Continuous sub-pixel inward distance: combine anti-aliased mouth polygon
      // coverage (`cov`) with EDT and smooth per-column lip trim so curved corners
      // and upper/lower lip borders never show 1-pixel binary stair-steps.
      let dist = inside[idx] ? Math.max(0, Math.sqrt(grid[idx]!) - 0.5 + cov * 0.5) : cov * 0.5;
      if (origColTop[x]! >= 0) {
        const smoothTop = lipTop[x]!;
        const smoothBot = lipBottom[x]!;
        const dTop = y - smoothTop + 0.5;
        const dBot = smoothBot - y - 0.5;
        if (dTop <= 0 || dBot <= 0) {
          pixels[aIdx] = 0;
          maskCov[idx] = 0;
          continue;
        }
        dist = Math.min(dist + 0.5, dTop, dBot);
      }
      // On a measured detail the crease was already located at the dark
      // line above the neck. Reducing the aperture again colours the neck
      // with the lip. Keep the full fade at the lower lip over the cusps.
      const ramp = plan.detailOpening && y < (lipBottom[x]! + lipTop[x]!) / 2 ? 6 : featherPx;
      let alpha = Math.min(1, Math.max(0, (dist - dist0) / ramp)) * cov;
      // Taper narrow commissure tips smoothly so wet mouth corners stay untouched
      const ch = colHeight[x]!;
      if (ch < 10) {
        const t = Math.max(0, (ch - 2) / 8);
        alpha *= t * t;
      }
      // Reuse the lip matte for the tissue behind a translucent edge.
      maskCov[idx] = alpha;
      if (a0 === 0) continue;
      pixels[aIdx] = Math.round(a0 * alpha);
      if (corridor && corridorRgb && corridor[x]! < 0.995) {
        // Less light, and what there is has come off the cheek and the lip: dark and coloured, not grey.
        for (let c = 0; c < 3; c++) pixels[aIdx - 3 + c] = pixels[aIdx - 3 + c]! * corridorRgb[x * 3 + c]! ** (1 / 2.2);
      }
      // Cast from the refined upper lip only. Use the continuous sub-pixel top
      // boundary and soften occlusion on semi-transparent feather pixels to avoid
      // a dark brown stair-stepped rim along the upper lip.
      const smoothTopY = origColTop[x]! >= 0 ? lipTop[x]! : colTop[x]!;
      const relativeDepth = Math.max(0, (y - smoothTopY) / Math.max(1, ch));
      const underLip = Math.max(0, y - smoothTopY) / lipReach;
      if (relativeDepth < 0.40 || underLip < 4) {
        const strength = (photoShadow.applied ? 0.085 : 0.22) * (0.25 + 0.75 * alpha);
        const occlusion = relativeDepth < 0.40 ? strength *
          (0.58 * Math.exp(-relativeDepth / 0.11) + 0.42 * Math.exp(-relativeDepth / 0.033)) : 0;
        // A detail's measured neck already carries the reflected colour.
        const warm = plan.detailOpening ? 0 : 0.45 * (0.25 + 0.75 * alpha) * Math.exp(-underLip);
        for (let c = 0; c < 3; c++) {
          const at = aIdx - 3 + c;
          pixels[at] = pixels[at]! * (1 - warm + warm * lipShade[c]!) * (1 - occlusion) + lighting.mouthDark[c]! * 255 * occlusion;
        }
      }
      // Carry small wet-enamel highlights from the portrait onto the designed
      // surface. Reject lip, oral cavity and existing interproximal outlines.
      if (pixels[aIdx]! >= 245 && lighting.hasToothSample && x >= spot && x + spot < rw && y >= spot && y + spot < rh) {
        const p = aIdx - 3, green = original[p + 1]!;
        if (green > 0.85 * toothG && original[p]! - green < 43 && pixels[p + 1]! > 0.72 * toothG) {
          const glint = reflectedLight(original, p, rw, spot, toothG) * (1 - (dim?.[aIdx] ?? 0) / 255);
          for (let c = 0; c < 3; c++) pixels[p + c]! += glint;
        }
      }
    }
  }
  outerInOwnLight(pixels, original, rw, rh, designed, scale, tx - rx0, ty - ry0);
  if (lighting.hasToothSample) {
    seatPortraitNecks(original, pixels, rw, origColTop, origColBot, designed, scale, tx - rx0, ty - ry0, lighting, maskCov);
  }
  addPhotoGrain(pixels, rw, rh, lighting.noiseSigma, scale, tx - rx0, ty - ry0);
  // A crown in a JPEG goes through the file's own quantisation, on its own blocks.
  if (jpeg) quantiseLikePhoto(pixels, original, rw, rh, jpeg, scale, tx - rx0, ty - ry0);
  g.putImageData(layerImg, rx0, ry0);
}

/**
 * On a portrait the last designed tooth of each side (a canine or further back) stands in the light the person's
 * own tooth has at that place: it differs from the person's own tooth there as the drawn centrals differ from
 * theirs, channel by channel in linear light (the design's own change of shade carried, nothing else). Drawn
 * with the canine's class step and the corridor's shade over a portrait whose own canine already carries both,
 * the canines came out 4–6 L* darker than that, a yellow or grey block beside the lateral (pairs 01, 03, 07, 10),
 * or as much lighter on 06 (its own canine in deep shade). One gain per tooth, from medians: no colour is carried
 * from place to place, and the drawn tooth keeps all its own shading.
 */
export function outerInOwnLight(pixels: Uint8ClampedArray, original: Uint8ClampedArray, rw: number, rh: number,
  teeth: readonly ToothDesign[], scale: number, ox: number, oy: number): void {
  const upper = teeth.filter((tooth) => tooth.fdi > 10 && tooth.fdi < 30 && tooth.outline.length >= 3);
  const centrals = upper.filter((tooth) => tooth.fdi % 10 === 1);
  const outer: ToothDesign[] = [];
  for (const quadrant of [1, 2]) {
    const side = upper.filter((tooth) => Math.floor(tooth.fdi / 10) === quadrant);
    const last = side.reduce<ToothDesign | null>((a, t) => (!a || t.fdi % 10 > a.fdi % 10 ? t : a), null);
    if (last && last.fdi % 10 >= 3) outer.push(last);
  }
  if (!centrals.length || !outer.length) return;
  const canvas = document.createElement("canvas");
  canvas.width = rw; canvas.height = rh;
  const cg = canvas.getContext("2d", { willReadFrequently: true });
  if (!cg) return;
  const lin = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const enc = (v: number) => { const c = Math.max(0, Math.min(1, v)); return 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055); };
  const maskOf = (tooth: ToothDesign) => {
    cg.setTransform(1, 0, 0, 1, 0, 0); cg.clearRect(0, 0, rw, rh);
    cg.setTransform(scale, 0, 0, scale, ox, oy); cg.fillStyle = "#fff"; cg.fill(toothOutlinePath(tooth));
    return cg.getImageData(0, 0, rw, rh).data;
  };
  const median = (v: number[]) => { if (v.length < 12) return NaN; v.sort((a, b) => a - b); return v[v.length >> 1]!; };
  /** Median linear RGB of the drawn layer and of the photograph's own enamel inside a tooth's outline. */
  const read = (tooth: ToothDesign) => {
    const m = maskOf(tooth);
    const drawn: number[][] = [[], [], []], own: number[][] = [[], [], []];
    for (let i = 0; i < rw * rh; i++) {
      if (m[4 * i + 3]! < 250) continue;
      const p = 4 * i;
      if (pixels[p + 3]! >= 230) for (let c = 0; c < 3; c++) drawn[c]!.push(lin(pixels[p + c]!));
      const r = original[p]!, g = original[p + 1]!;
      if (r - g < 0.2 * r && g > 60) for (let c = 0; c < 3; c++) own[c]!.push(lin(original[p + c]!));
    }
    return { m, drawn: drawn.map(median), own: own.map(median) };
  };
  const cen = centrals.map(read);
  const shift = [0, 1, 2].map((c) => {
    const d = cen.map((x) => x.drawn[c]!).filter(Number.isFinite), o = cen.map((x) => x.own[c]!).filter(Number.isFinite);
    return d.length && o.length ? d.reduce((a, b) => a + b, 0) / d.length / Math.max(1e-4, o.reduce((a, b) => a + b, 0) / o.length) : NaN;
  });
  if (!shift.every(Number.isFinite)) return;
  for (const tooth of outer) {
    const { m, drawn, own } = read(tooth);
    if (![...drawn, ...own].every(Number.isFinite)) continue;
    const gain = [0, 1, 2].map((c) => Math.max(0.8, Math.min(1.25, (own[c]! * shift[c]!) / Math.max(1e-4, drawn[c]!))));
    for (let i = 0; i < rw * rh; i++) {
      const a = m[4 * i + 3]! / 255;
      if (a <= 0) continue;
      const p = 4 * i;
      if (pixels[p + 3] === 0) continue;
      for (let c = 0; c < 3; c++) pixels[p + c] = enc(lin(pixels[p + c]!) * (1 + a * (gain[c]! - 1)));
    }
  }
}

/** A specular peak falls away on *both* sides. A tooth beside a dark
 * contact falls away on one side only and must not draw the old outline.
 * The green channel separates enamel from pink tissue. Preserve the light
 * alone, so the photograph cannot overwrite the colour a hand set. */
export function reflectedLight(source: Uint8ClampedArray, p: number, width: number, radius: number, toothG: number): number {
  const dx = radius * 4, dy = dx * width;
  const g = source[p + 1]!;
  const x = Math.max(source[p + 1 - dx]!, source[p + 1 + dx]!);
  const y = Math.max(source[p + 1 - dy]!, source[p + 1 + dy]!);
  const peak = g - Math.max(toothG * 0.88, Math.min(x, y));
  const white = g - source[p + 2]!;
  return Math.max(0, Math.min(22, peak - 1)) * (1 - ease(20, 35, white));
}

/** Ease a transfer over an interval, with no step at either end. */
function ease(from: number, to: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

/**
 * Seat an upper row seen through the lips. At this point the layer contains
 * crowns with their actual optical coverage. Lay the papillae *behind* that
 * coverage. Recovering the outline from the redness of a flattened image
 * instead cut through a warm neck and left steps at the contact.
 *
 * Each contiguous row has its own footprint. Read the soft light over its
 * necks from the photograph's gum. Where the lip hides it, use the two
 * proximal faces instead. Their colour comes only from the original rendered
 * layer, never from a neighbour already filled in this pass.
 */
export function seatPortraitNecks(
  original: Uint8ClampedArray, pixels: Uint8ClampedArray, width: number,
  top: Int32Array, bottom: Int32Array, teeth: readonly ToothDesign[],
  scale: number, ox: number, oy: number, lighting: PhotoLighting, matte: Float32Array,
): void {
  const upper = teeth.filter(t => t.fdi < 30 && t.outline.length >= 3);
  if (!upper.length) return;
  const gum = oklchToRgb({ l: lighting.gumLightness, c: lighting.gumChroma, h: lighting.gumHue, a: 1 });
  const drawn = pixels.slice();
  const pink = (p: number) => {
    const r = original[p]!, g = original[p + 1]!, b = original[p + 2]!;
    return ease(26, 46, r - g - 0.75 * Math.max(0, g - b)) * ease(65, 130, r);
  };
  for (const row of contiguousCrownRows(upper)) {
    const forms = row.map(t => {
      const f = toothFrame(t.outline);
      return { x: f.zenith.x * scale + ox, y: f.zenith.y * scale + oy, w: f.width * scale, h: f.length * scale,
        planned: t.origin === "hand" || gumPlanned(t) };
    }).filter(f => f.w >= 2 && f.h >= 3).sort((a, b) => a.x - b.x);
    if (!forms.length) continue;
    const first = forms[0]!, last = forms[forms.length - 1]!;
    // Do not extend a collar over the next tooth or bridge a space a hand opened.
    const left = Math.max(0, Math.floor(first.x - 0.46 * first.w));
    const right = Math.min(width - 1, Math.ceil(last.x + 0.46 * last.w));
    const columns = [];
    for (let x = left, k = 0; x <= right; x++) {
      while (k < forms.length && forms[k]!.x < x + 0.5) k++;
      const a = forms[k - 1] ?? first, b = forms[k] ?? last;
      const t = a === b ? 0 : (x + 0.5 - a.x) / (b.x - a.x);
      const z = a.y + (b.y - a.y) * t, length = a.h + (b.h - a.h) * t;
      const w = Math.min(a.w, b.w), space = b.x - a.x - (a.w + b.w) / 2;
      const reach = Math.min(Math.abs(x + 0.5 - a.x) / a.w, Math.abs(x + 0.5 - b.x) / b.w);
      const side = 1 - ease(0.31, 0.46, reach);
      const cover = a === b ? side : Math.max(side, 1 - ease(0.10, 0.27, space / w));
      const hi = Math.max(top[x]!, Math.ceil(z - 0.48 * length));
      const lo = Math.min(bottom[x]!, Math.floor(z + 0.53 * length));
      // The part seen over a local neck is more useful than pink lip
      // several teeth away. A shine on the gum contributes little.
      let r = 0, g = 0, blue = 0, n = 0;
      if (top[x]! >= 0) for (let y = hi; y <= Math.min(lo, z + 0.20 * length); y++) {
        const p = (y * width + x) * 4;
        const weight = pink(p) * (1 - ease(0.20, 0.75, drawn[p + 3]! / 255));
        r += original[p]! * weight; g += original[p + 1]! * weight; blue += original[p + 2]! * weight; n += weight;
      }
      columns.push({ z, length, w, cover, hi, lo, r, g, blue, n,
        planned: (1 - t) * Number(a.planned) + t * Number(b.planned) });
    }
    for (let x = left; x <= right; x++) {
      const { z, length, w, cover, hi, lo, planned } = columns[x - left]!;
      if (top[x]! < 0 || !cover || hi > lo) continue;
      const radius = Math.max(2, Math.ceil(w * 0.56));
      let r = 0, g = 0, blue = 0, n = 0;
      for (let j = Math.max(left, x - radius); j <= Math.min(right, x + radius); j++) {
        const s = columns[j - left]!, weight = 1 - Math.abs(j - x) / (radius + 1);
        r += s.r * weight; g += s.g * weight; blue += s.blue * weight; n += s.n * weight;
      }
      // A small prior prevents an isolated red sample colouring a whole strip.
      const prior = Math.max(1, 0.009 * radius * length);
      const colour = [(r + prior * gum.r) / (n + prior), (g + prior * gum.g) / (n + prior),
        (blue + prior * gum.b) / (n + prior)];
      const visible = Math.max(planned, ease(0.001, 0.012, n / (radius * length)));
      const inset = Math.max(1, Math.round(0.08 * w));
      for (let y = hi; y <= lo; y++) {
        const p = (y * width + x) * 4;
        const a = drawn[p + 3]! / 255;
        if (a >= 1) continue;
        const depth = (y + 0.5 - z) / length;
        // A photographed margin is a transition, not a pure gum colour.
        // Where several neighbouring columns support a gum sample, reduce
        // the old enamel's influence in that transitional band.
        const tissueEvidence = pink(p);
        const local = visible * (1 - ease(0.08, 0.26, depth));
        const keepOriginal = tissueEvidence * (1 - 0.85 * local * (1 - tissueEvidence));
        const weight = cover * ease(-0.47, -0.23, depth) * (1 - ease(0.32, 0.53, depth))
          * (1 - keepOriginal) * ease(0.21, 0.48, original[p + 1]! / (255 * lighting.toothRgb[1]));
        if (weight <= 0.005) continue;
        // A small papilla narrows into the natural shaded meeting of two
        // faces, rather than ending on a horizontal stripe across the slit.
        const tissue = visible * (1 - ease(0.16, 0.38, depth));
        const l = 4 * (y * width + Math.max(left, x - inset));
        const h = 4 * (y * width + Math.min(right, x + inset));
        const wl = drawn[l + 3]! / 255, wh = drawn[h + 3]! / 255;
        const under = (matte[p >> 2]! - a) * weight;
        if (under <= 0) continue;
        for (let c = 0; c < 3; c++) {
          const proximal = (drawn[l + c]! * wl + drawn[h + c]! * wh + 0.5 * 255 * lighting.toothRgb[c]!) / (wl + wh + 0.5);
          const back = colour[c]! * tissue + (1 - tissue) * proximal * (0.91 - 0.09 * ease(0, 0.30, depth));
          pixels[p + c] = (drawn[p + c]! * a + back * under) / (a + under);
        }
        pixels[p + 3] = 255 * (a + under);
      }
    }
  }
}

/**
 * What full shade under the lip does to an sRGB value, per channel: less
 * light, and that light the colour of the mouth (the mean of the sampled
 * gingiva and of the dark of the mouth, at equal luminance).
 */
/** The tint (linear, luminance 1 on the photo's tooth colour) of enamel at a share `s` of the light: `PhotoLighting.shadeColour`. */
export function shadeWarmth(lighting: PhotoLighting, s: number): [number, number, number] {
  const share = Math.max(0.05, Math.min(1, s));
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const tooth = lighting.toothRgb.map(lin);
  const t = lighting.shadeColour.map((b) => share ** b);
  const y = (0.2126 * tooth[0]! * t[0]! + 0.7152 * tooth[1]! * t[1]! + 0.0722 * tooth[2]! * t[2]!) /
    Math.max(1e-4, 0.2126 * tooth[0]! + 0.7152 * tooth[1]! + 0.0722 * tooth[2]!);
  return t.map((v) => v / Math.max(1e-4, y)) as [number, number, number];
}

export function lipShadeFactors(lighting: PhotoLighting): readonly [number, number, number] {
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const gum = oklchToRgb({ l: lighting.gumLightness, c: lighting.gumChroma, h: lighting.gumHue, a: 1 });
  const gumLin = [lin(gum.r / 255), lin(gum.g / 255), lin(gum.b / 255)];
  const darkLin = lighting.mouthDark.map(lin);
  const unit = (rgb: readonly number[]) => {
    const y = Math.max(1e-4, 0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!);
    return rgb.map((v) => v / y);
  };
  const a = unit(gumLin), b = unit(darkLin);
  return [0, 1, 2].map((c) => (0.72 * Math.max(0.8, Math.min(1.3, 0.5 * (a[c]! + b[c]!)))) ** (1 / 2.2)) as [number, number, number];
}
