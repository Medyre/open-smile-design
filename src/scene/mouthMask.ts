/**
 * The mouth's opening on the photograph: the inner lip as a feathered mask, so the crowns show only where the
 * lips are open; the person's own enamel above the designed necks covered in the gum's light; the colour ramps the
 * 2D teeth and the shading use. Called by `paintLayers` (`paint.ts`).
 */
import { inTreatmentScope } from "../core/view";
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

  // Keep the core of each crown opaque while guaranteeing a soft optical lip edge.
  // ACCEPTANCE C.3: within 2 px of the mouth's edge no step of more than 40 % of the local contrast,
  // so the ramp is at least 5 px (2 / 0.4) at the photo's own size: 6–8 px, from half a pixel in, as to 27 November.
  // A ramp of 1.9–4.5 px (28 November, for small portraits) stepped 0.90 of the contrast (panel median).
  const featherPx = Math.min(8.0, Math.max(6.0, mh * 0.10));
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
  const designedLengths = plan.teeth.filter((tooth) => tooth.state !== "kept" && inTreatmentScope(plan, tooth.fdi))
    .map((tooth) => toothFrame(tooth.outline).length).sort((a, b) => a - b);
  const lipReach = Math.max(2, (designedLengths[designedLengths.length >> 1] ?? mh / scale) * scale * 0.14);
  if (lighting.hasToothSample) {
    // A neck set by hand is a decision; one that was proposed or carried over is right to a pixel or two.
    const placedByHand = new Uint8Array(rw);
    for (const tooth of plan.teeth) {
      if (tooth.origin !== "hand" || tooth.state === "kept" || !inTreatmentScope(plan, tooth.fdi)) continue;
      const xs = tooth.outline.map((q) => q.x * scale + tx - rx0);
      placedByHand.fill(1, Math.max(0, Math.floor(Math.min(...xs))), Math.min(rw, Math.ceil(Math.max(...xs)) + 1));
    }
    coverEnamelAboveNecks(original, pixels, rw, rh, origColTop, origColBot, lighting.toothRgb,
      (designedLengths[designedLengths.length - 1] ?? mh / scale) * scale, placedByHand, 2.5 * Math.max(1, lighting.blurPx) * scale);
  }
  for (let y = 0; y < rh; y++) {
    const rowOff = y * rw;
    for (let x = 0; x < rw; x++) {
      const idx = rowOff + x;
      const aIdx = idx * 4 + 3;
      const a0 = pixels[aIdx]!;
      if (a0 === 0) continue;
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
        const smoothTop = origColTop[x]! + lipRefined.trimTopSmooth[x]!;
        const smoothBot = origColBot[x]! - lipRefined.trimBottomSmooth[x]!;
        const dTop = y - smoothTop + 0.5;
        const dBot = smoothBot - y + 0.5;
        if (dTop <= 0 || dBot <= 0) {
          pixels[aIdx] = 0;
          continue;
        }
        dist = Math.min(dist, dTop, dBot);
      }
      let alpha = Math.min(1, Math.max(0, (dist - dist0) / featherPx)) * (cov < 1 ? cov : 1);
      // Taper narrow commissure tips smoothly so wet mouth corners stay untouched
      const ch = colHeight[x]!;
      if (ch < 10) {
        const t = Math.max(0, (ch - 2) / 8);
        alpha *= t * t;
      }
      pixels[aIdx] = Math.round(a0 * alpha);
      if (corridor && corridorRgb && corridor[x]! < 0.995) {
        // Less light, and what there is has come off the cheek and the lip: dark and coloured, not grey.
        for (let c = 0; c < 3; c++) pixels[aIdx - 3 + c] = pixels[aIdx - 3 + c]! * corridorRgb[x * 3 + c]! ** (1 / 2.2);
      }
      // Cast from the refined upper lip only. Use the continuous sub-pixel top
      // boundary and soften occlusion on semi-transparent feather pixels to avoid
      // a dark brown stair-stepped rim along the upper lip.
      const smoothTopY = origColTop[x]! >= 0 ? origColTop[x]! + lipRefined.trimTopSmooth[x]! : colTop[x]!;
      const relativeDepth = Math.max(0, (y - smoothTopY) / Math.max(1, ch));
      const underLip = Math.max(0, y - smoothTopY) / lipReach;
      if (relativeDepth < 0.40 || underLip < 4) {
        const strength = (photoShadow.applied ? 0.085 : 0.22) * (0.25 + 0.75 * alpha);
        const occlusion = relativeDepth < 0.40 ? strength *
          (0.58 * Math.exp(-relativeDepth / 0.11) + 0.42 * Math.exp(-relativeDepth / 0.033)) : 0;
        const warm = 0.45 * (0.25 + 0.75 * alpha) * Math.exp(-underLip);
        for (let c = 0; c < 3; c++) {
          const at = aIdx - 3 + c;
          pixels[at] = pixels[at]! * (1 - warm + warm * lipShade[c]!) * (1 - occlusion) + lighting.mouthDark[c]! * 255 * occlusion;
        }
      }
      // Carry small wet-enamel highlights from the portrait onto the designed
      // surface. Reject lip, oral cavity and existing interproximal outlines.
      if (alpha >= 0.92 && lighting.hasToothSample && x > 2 && x < rw - 3 && y > 2 && y < rh - 3) {
        const pix = aIdx - 3;
        const green = original[pix + 1]!;
        const toothG = lighting.toothRgb[1] * 255;
        const neutral = green > toothG * 0.80 && original[pix]! - green < 48 && pixels[pix]! - pixels[pix + 1]! < 48;
        if (neutral && pixels[pix + 1]! > toothG * 0.70) {
          const surround = (original[pix - 8 + 1]! + original[pix + 8 + 1]! +
            original[pix - 8 * rw + 1]! + original[pix + 8 * rw + 1]!) / 4;
          const glint = Math.max(0, Math.min(18, green - Math.max(surround, toothG))) * 0.6;
          for (let c = 0; c < 3; c++) pixels[pix + c]! += glint;
        }
      }
    }
  }
  outerInOwnLight(pixels, original, rw, rh, plan.teeth.filter((tooth) => tooth.state !== "kept" && inTreatmentScope(plan, tooth.fdi)),
    scale, tx - rx0, ty - ry0);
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

/**
 * Painted gingiva never covers the patient's own enamel. The neck of a designed crown is carried over
 * from another photograph or proposed, to within a pixel or two; where it comes to lie a little below
 * the lip, the strip between the lip and the neck is the patient's tooth, and a collar of gingiva drawn
 * there is a pink band across a smile that shows no gingiva at all. In such a strip (up to 0.4 of the
 * longest crown; a taller one is a gingival margin that was designed, as is any over a tooth placed by
 * hand, `skip`) the crown goes on up over what is enamel in the photograph, and what is lip or gingiva
 * in the photograph is left as photographed. Between two crowns, below the level of their necks, the
 * painted gingiva is the papilla: it stays over the dark of an embrasure or a stained neck, and gives way
 * to enamel seen above it and to the lip or gingiva photographed in its place.
 * `pixels` is the drawn layer and `original` the photograph, both `rw` × `rh`, sRGB.
 */
export function coverEnamelAboveNecks(
  original: Uint8ClampedArray,
  pixels: Uint8ClampedArray,
  rw: number,
  rh: number,
  colTop: Int32Array,
  colBottom: Int32Array,
  toothRgb: readonly [number, number, number],
  crownLengthPx: number,
  skip: Uint8Array,
  /** The photograph's own blur at this scale, in pixels: the papilla's top is no sharper. */
  soft = 1,
): void {
  const most = Math.max(2, Math.round(0.4 * crownLengthPx));
  /** The soft edge between the collar and the crown under it, in pixels: it takes the crown's colour too. */
  const edge = Math.max(2, Math.round(0.04 * crownLengthPx));
  const toothLuma = 255 * (0.3 * toothRgb[0] + 0.6 * toothRgb[1] + 0.1 * toothRgb[2]);
  /** The layer's own gingiva: pink, where an enamel shade is neutral or yellow. */
  const gingiva = (p: number) => {
    const r = pixels[p]!, g = pixels[p + 1]!, b = pixels[p + 2]!;
    return r - g > 0.2 * r && b > 0.8 * g;
  };
  const enamel = (p: number) => {
    const r = original[p]!, g = original[p + 1]!, b = original[p + 2]!;
    return r - g < 0.16 * r && 0.3 * r + 0.6 * g + 0.1 * b > 0.55 * toothLuma;
  };
  // Where the painted collar begins and where the crown under it begins, column by column.
  const first = new Int32Array(rw).fill(-1), neck = new Int32Array(rw).fill(-1), gap = new Uint8Array(rw);
  for (let x = 0; x < rw; x++) {
    const top = colTop[x]!;
    if (top < 0 || skip[x]) continue;
    let y = top;
    while (y <= colBottom[x]! && pixels[(y * rw + x) * 4 + 3] === 0) y++;
    const from = y;
    while (y <= colBottom[x]! && pixels[(y * rw + x) * 4 + 3]! > 0 && gingiva((y * rw + x) * 4)) y++;
    if (y - from < 1 || y + 2 * edge >= rh) continue;
    // Longer than a collar: a column between two crowns, the painted gum running down to the papilla's tip.
    // Left whole it stood as a flat pink bar with straight sides over the photograph's own gum (pairs 03, 06, 07).
    if (y - from > most) gap[x] = 1;
    first[x] = from;
    neck[x] = y;
  }
  // The level of the necks about a column: a tent over the zeniths. Above it the collar lies over the
  // crowns' cervical ends; below it, between two crowns, it is the papilla.
  const shoulder = new Float32Array(rw).fill(Infinity);
  const SLOPE = 0.35;
  const atNeck = (x: number) => (neck[x]! >= 0 && !gap[x] ? neck[x]! : Infinity);
  for (let x = 0, run = Infinity; x < rw; x++) { run = Math.min(run + SLOPE, atNeck(x)); shoulder[x] = run; }
  for (let x = rw - 1, run = Infinity; x >= 0; x--) { run = Math.min(run + SLOPE, atNeck(x)); shoulder[x] = Math.min(shoulder[x]!, run); }
  /** Lip or gingiva in the photograph: pink and lit. A brown stain or the dark between two teeth is neither. */
  const pink = (p: number) => original[p]! - original[p + 1]! > 0.2 * original[p]! && original[p + 2]! > 0.85 * original[p + 1]! && original[p]! > 110;
  // Where the photograph shows enamel above the necks, the patient's teeth go on under the lip: the
  // necks, and with them the papillae, are higher than drawn, and the crowns stand there instead.
  const votes = new Float32Array(rw);
  for (let x = 0; x < rw; x++) {
    if (first[x]! < 0 || gap[x]) continue;
    const end = Math.min(neck[x]!, Math.round(shoulder[x]!));
    let seen = 0;
    for (let y = first[x]!; y < end; y++) if (enamel((y * rw + x) * 4)) seen++;
    votes[x] = end - first[x]! > 0 ? (seen >= Math.max(1, 0.1 * (end - first[x]!)) ? 1 : -1) : 0;
  }
  // Between two crowns the papilla stands below the level of the necks about it, as the collar does over the
  // crowns beside it: above that level the photograph shows, and the gum or the lip it shows lower down stays
  // too (down to where it stops being pink, a pixel's slip forgiven). (Cleared to the papilla's tip where the old
  // teeth go on above the necks, the old tooth showed in the gap, dark spots and all: pairs 03 and 06.) One edge
  // per column, smoothed across the gap, so the papilla's top is a line and not a spatter of pink islands.
  const gumDown = (x: number) => {
    let yy = first[x]!, miss = 0;
    for (; yy < neck[x]! && miss <= 1; yy++) miss = pink((yy * rw + x) * 4) ? 0 : miss + 1;
    return Math.min(neck[x]!, yy - miss);
  };
  const cut = new Float32Array(rw).fill(-1);
  const span = 2 * edge;
  for (let x = 0; x < rw; x++) {
    if (first[x]! < 0) continue;
    let vote = 0;
    for (let k = Math.max(0, x - span); k <= Math.min(rw - 1, x + span); k++) vote += votes[k]!;
    const hidden = vote > 0;
    const y = neck[x]!, level = Math.round(shoulder[x]!);
    if (gap[x]) { cut[x] = Math.max(level, gumDown(x)); continue; }
    // The crown under the strip, clear of the soft edge: its colour goes on upwards.
    const crown = [0, 0, 0];
    let n = 0;
    for (let d = edge; d <= 2 * edge; d++) {
      const p = ((y + d) * rw + x) * 4;
      if (pixels[p + 3]! < 200 || gingiva(p)) continue;
      for (let c = 0; c < 3; c++) crown[c]! += pixels[p + c]!;
      n++;
    }
    for (let yy = first[x]!; yy < (hidden && n ? y + edge : y); yy++) {
      const p = (yy * rw + x) * 4;
      if (hidden && n && (yy >= Math.min(y, level) || enamel(p))) for (let c = 0; c < 3; c++) pixels[p + c] = crown[c]! / n;
      // Above the necks the collar is drawn only over what must be hidden; between the crowns the papilla
      // gives way only to the lip or the gingiva already photographed there.
      else if (hidden || yy < level || pink(p)) pixels[p + 3] = 0;
    }
  }
  // On a smiling portrait the person's own papilla between two crowns reads as a few pixels of soft, slightly
  // darker pink under the lip line: on the pairs' own teeth it reached 0.03–0.20 of a crown's length below the
  // necks where the lip covers the gum (0.4 where a high smile shows it), its edge rising over 4.7–5.9 photo
  // pixels. The collar's papilla reached 0.22–0.37 there, flat and lit, with edges of 2–3 px: pink pointed
  // triangles. It now reaches a few pixels (a twenty-fifth of a crown) below the necks' level, or as far as the
  // photograph's own gum goes there; it is in the lip's shade (darker, a little greyer); its top is soft over the photograph's
  // own blur. Below that, where the two crowns' necks leave a slit, the crowns' own proximal colour closes it (as
  // `closeContacts` does on a retracted photograph: their edges carried, never the mouth's background).
  const reach = Math.max(2, Math.round(0.04 * crownLengthPx));
  const ramp = Math.max(1, soft);
  const slit: number[] = [];
  for (let x = 0; x < rw; x++) {
    if (cut[x]! < 0) continue;
    const near: number[] = [];
    for (let k = Math.max(0, x - 2); k <= Math.min(rw - 1, x + 2); k++) if (cut[k]! >= 0) near.push(cut[k]!);
    near.sort((a, b) => a - b);
    const at = near[near.length >> 1]!;
    for (let yy = first[x]!; yy < neck[x]!; yy++) {
      const p = (yy * rw + x) * 4;
      if (yy < at) { pixels[p + 3] = 0; continue; }
      if (pixels[p + 3] === 0) continue;
      const depth = yy - at;
      if (depth < reach || pink(p)) {
        const lum = 0.3 * pixels[p]! + 0.6 * pixels[p + 1]! + 0.1 * pixels[p + 2]!;
        for (let c = 0; c < 3; c++) pixels[p + c] = 0.92 * (0.85 * pixels[p + c]! + 0.15 * lum);
        pixels[p + 3] = Math.round(pixels[p + 3]! * Math.min(1, (depth + 0.5) / ramp));
      } else slit.push(yy * rw + x);
    }
  }
  const across = Math.max(3, Math.round(0.3 * crownLengthPx)), inset = Math.max(2, Math.round(0.05 * crownLengthPx));
  const crownAt = (i: number) => pixels[4 * i + 3]! >= 200 && !gingiva(4 * i);
  for (const i of slit) {
    const x = i % rw, row = i - x;
    let l = x - 1, r = x + 1;
    while (l >= 0 && x - l <= across && !crownAt(row + l)) l--;
    while (r < rw && r - x <= across && !crownAt(row + r)) r++;
    if (l < 0 || r >= rw || x - l > across || r - x > across) continue;
    // The colour a little inside each crown, past its own darkened rim (taken at the rim, the slit came out as
    // a dark line, pair 03).
    const t = (x - l) / (r - l), p = 4 * i;
    let il = l, ir = r;
    for (let k = 0; k < inset && il > 0 && crownAt(row + il - 1); k++) il--;
    for (let k = 0; k < inset && ir < rw - 1 && crownAt(row + ir + 1); k++) ir++;
    const pl = 4 * (row + il), pr = 4 * (row + ir);
    // A hair darker than the crowns: the proximal faces turn away from the light.
    for (let c = 0; c < 3; c++) pixels[p + c] = 0.95 * ((1 - t) * pixels[pl + c]! + t * pixels[pr + c]!);
    pixels[p + 3] = 255;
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
