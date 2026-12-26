/**
 * Estimates ambient white balance (from a neutral read on the sclera when eye
 * landmarks are available, falling back to perioral skin otherwise), portrait
 * dynamic range (black floor & highlight ceiling), key-light direction, lens
 * softness, fine noise, and mucosal color directly from the portrait. The
 * estimate of the light is then held against the photo's own teeth, which
 * must come out of it as natural enamel (`constrainTintToNaturalEnamel`).
 * Cached per image so interactive editing incurs zero per-frame sampling cost.
 */
import { lchToSrgb, srgbToLch } from "../core/shade";
import type { GingivalReference, Point } from "../core/view";
import { srgbToOklch } from "./colors";
import { bodyExposureInverse } from "./restorationOptics";

export type EyeNeutralAnchors = {
  readonly rightPupil: Point;
  readonly leftPupil: Point;
  readonly rightInnerCanthus?: Point;
  readonly leftInnerCanthus?: Point;
};

export type PhotoLighting = {
  /**
   * Linear-RGB scene illuminant multiplier normalized to unit luminance
   * (`0.2126*r + 0.7152*g + 0.0722*b ≈ 1`), read from the sclera when eyes are
   * present and from perioral skin otherwise.
   */
  readonly tint: readonly [r: number, g: number, b: number];
  /** Source used for scene white balance. */
  readonly neutralSource: "sclera" | "perioral" | "none";
  /** Portrait luminance adaptation (roughly 0.40..1.02). */
  readonly exposure: number;
  /** Portrait highlight ceiling (sRGB 0..1) so teeth sit inside the real camera exposure. */
  readonly highlightCeiling: number;
  /**
   * The level the photo's own highlights on the teeth reach (sRGB luminance
   * 0..1, never under `highlightCeiling`): the light's mirror image on a
   * designed crown is as bright as that and no brighter.
   */
  readonly specularPeak: number;
  /** Portrait oral-cavity black floor (sRGB 0..1) so shadows never crush below camera black. */
  readonly blackFloor: number;
  /** Sampled dark oral-cavity RGB (0..1) for shadow & backing harmony. */
  readonly mouthDark: readonly [r: number, g: number, b: number];
  /** Sampled median natural tooth RGB (sRGB 0..1) from the portrait's own teeth. */
  readonly toothRgb: readonly [r: number, g: number, b: number];
  /** Relative luminance (0..1) of the portrait's own teeth. */
  readonly toothLum: number;
  /** True when toothRgb was sampled from visible teeth inside the mouth opening. */
  readonly hasToothSample: boolean;
  /** True when upper gingiva/mucosa pixels were directly observed inside the mouth opening. */
  readonly hasGumSample: boolean;
  /** Estimated horizontal key-light direction (-0.60 left .. +0.60 right). */
  readonly keyX: number;
  /** Estimated optical softness (photo px) for matching camera depth-of-field. */
  readonly blurPx: number;
  /**
   * Fine noise of the photo's enamel at its own resolution: the deviation of a
   * pixel's luminance (sRGB 0..1) from the mean of its 3 × 3 neighbourhood,
   * over smooth places where it and its neighbours are enamel (without enough
   * enamel, 0.45 of the figure around the mouth). The crowns are given the same.
   */
  readonly noiseSigma: number;
  /**
   * How soft the photo's colour is, measured like `blurPx` on its red–green
   * colour difference (photo px): a JPEG keeps colour at half resolution, so
   * there the colour is softer than the lightness.
   */
  readonly chromaBlurPx: number;
  /** The photo's colour noise on its enamel (BT.601 Cb and Cr, 0..1), measured like `noiseSigma`. */
  readonly chromaNoise: number;
  /**
   * The colour enamel takes in shade in this photo (`estimateShadeColour`):
   * per linear channel, the power of the darkness by which its chromaticity
   * changes. A surface at a share `s` of the light shows its colour times
   * `s^(1 + shadeColour)`, renormalised to the luminance `s`.
   */
  readonly shadeColour: readonly [r: number, g: number, b: number];
  /**
   * On a retracted photograph whose teeth were read under the placed crowns: how much light the person's own
   * teeth have at the neck (a band 10–25 % down from the zenith) against their middle, linear (1 = none less).
   */
  readonly neckLight?: number;
  /**
   * The same: how much light their incisors' incisal band (75–90 % down) has against their middle (1 = none
   * less): the edge of a tooth before the dark of an open mouth is darker and translucent.
   */
  readonly edgeLight?: number;
  /**
   * The same: how much more saturated the person's own incisors are at the neck than in the middle (C*, the
   * neck band 10–25 % down against the middle 35–65 %).
   */
  readonly neckChroma?: number;
  /** The same: the hue of their incisors' neck band (CIELAB h, degrees, as the photo shows it). */
  readonly neckHue?: number;
  /** The same, read on their canines: the light at the canine's neck against its middle. */
  readonly canineNeckLight?: number;
  /**
   * The same photograph: the share of the person's enamel under the crowns that is highlight (brighter than
   * 1.3 times its median): a broad soft light leaves much of it, a small hard one little.
   */
  readonly highlightShare?: number;
  /** Measured location and spread of the sharp flash on the front teeth. */
  readonly flashProfile?: FlashProfile;
  /**
   * The same photograph: how the person's own canines differ from their centrals (CIELAB ΔL*, Δa*, Δb*, the
   * light divided out), read under the placed crowns; the designed canines and premolars take that step,
   * within the published one, instead of the published one alone.
   */
  readonly ownCanineStep?: readonly [number, number, number];
  /** The same photograph: the person's own enamel as a shade (CIELAB LCh, the photo's light divided out). */
  readonly ownEnamel?: { readonly l: number; readonly c: number; readonly h: number };
  /**
   * The same: the middle of the person's teeth as the photo shows them, stains and all (CIELAB LCh, the light
   * divided out). `ownEnamel` is their lighter, clearer enamel; this is what a viewer compares a crown with.
   */
  readonly ownTeeth?: { readonly l: number; readonly c: number; readonly h: number };
  /**
   * The same: the person's lower front teeth as the photo shows them below the designed row (their clearer
   * enamel, CIELAB LCh, the light divided out). They stay in the picture beside the new crowns.
   */
  readonly ownLowers?: { readonly l: number; readonly c: number; readonly h: number };
  /** Sampled lip/gingiva mucosal color in OKLCH for organic gingival blending. */
  readonly gumHue: number;
  readonly gumLightness: number;
  readonly gumChroma: number;
};

/**
 * How enamel's colour changes in shade, when the photo cannot tell: the median
 * over the photographs it was measured on (39 real smiles of the EasyPortrait
 * panel: red −0.30, green 0.10, blue 0.16, interquartile −0.33…−0.20,
 * 0.08…0.13, 0.12…0.25; the four photographs of the two paired cases agree).
 * Shaded enamel in a mouth is redder and less blue than the lit: the light
 * that reaches it has come off the lips, the gingiva and the cheeks.
 */
export const SHADE_COLOUR_DEFAULT = [-0.30, 0.10, 0.16] as const;

/**
 * How the photo's own enamel changes colour from its lit half to its shade:
 * per linear channel, β in chromaticity(shade) / chromaticity(lit) =
 * (luminance(shade) / luminance(lit))^β. Read on enamel-coloured pixels (sRGB
 * 0..1; not lip, gingiva or the dark of the mouth: those are redder than they
 * are yellow, or black): the lit half (short of the highlights) against the
 * darker quarter (short of the darkest twentieth). The answer of a photo is
 * kept within ±0.8 per channel; with too little enamel, or no shade on it, the
 * default stands. A shaded tooth then loses light, not chroma: on the
 * photographs it was measured on, the patient's own teeth in shade kept or
 * raised their CIELAB chroma.
 */
export function estimateShadeColour(pixels: readonly (readonly [number, number, number])[]): readonly [number, number, number] {
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const enamel: [number, number, number, number][] = [];
  for (const [r, g, b] of pixels) {
    const peak = Math.max(r, g, b);
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (peak >= 0.985 || lum < 0.08) continue;
    if (((r - g) - 0.85 * Math.max(0, g - b)) / peak >= 0.2) continue;
    const R = lin(r), G = lin(g), B = lin(b);
    enamel.push([R, G, B, 0.2126 * R + 0.7152 * G + 0.0722 * B]);
  }
  if (enamel.length < 40) return SHADE_COLOUR_DEFAULT;
  enamel.sort((p, q) => p[3] - q[3]);
  const n = enamel.length;
  const mean = (from: number, to: number) => {
    const m = [0, 0, 0, 0];
    for (let k = from; k < to; k++) for (let c = 0; c < 4; c++) m[c]! += enamel[k]![c]!;
    return m;
  };
  const lit = mean(n >> 1, Math.floor(n * 0.9)), shade = mean(Math.floor(n * 0.05), n >> 2);
  const litCount = Math.floor(n * 0.9) - (n >> 1), shadeCount = (n >> 2) - Math.floor(n * 0.05);
  const y = (shade[3]! / shadeCount) / Math.max(1e-6, lit[3]! / litCount);
  if (!(y > 0.05 && y < 0.8)) return SHADE_COLOUR_DEFAULT;
  // A least-squares slope drawn towards the usual one by how little the shade differs from the light: under
  // an even light (the shaded quarter at 0.8 of the lit half) a small difference of colour divided by a small
  // darkening gave the clamp itself (photo 31: −0.8, 0.3, 0.8), and the side teeth drawn on it came out salmon.
  const ly = Math.log(y), sure = (ly * ly) / (ly * ly + 0.12);
  return [0, 1, 2].map((c) => clamp(SHADE_COLOUR_DEFAULT[c]! + sure
    * (Math.log((shade[c]! / shade[3]!) / Math.max(1e-6, lit[c]! / lit[3]!)) / ly - SHADE_COLOUR_DEFAULT[c]!), -0.8, 0.8)) as [number, number, number];
}

export const NEUTRAL_LIGHTING: PhotoLighting = Object.freeze({
  tint: [1, 1, 1] as const,
  neutralSource: "none",
  exposure: 0.90,
  highlightCeiling: 0.88,
  specularPeak: 0.95,
  blackFloor: 0.06,
  mouthDark: [0.11, 0.065, 0.068] as const,
  toothRgb: [0.82, 0.80, 0.76] as const,
  toothLum: 0.80,
  hasToothSample: false,
  hasGumSample: false,
  keyX: -0.26,
  blurPx: 0.55,
  noiseSigma: 0.004,
  chromaBlurPx: 0.55,
  chromaNoise: 0,
  shadeColour: SHADE_COLOUR_DEFAULT,
  gumHue: 16,
  gumLightness: 0.58,
  gumChroma: 0.092,
});

type SampleableImage = HTMLImageElement | HTMLCanvasElement | HTMLVideoElement | ImageBitmap;

/**
 * Estimates per photo, and on a retracted photograph per place of the crowns read (rounded to a twentieth
 * of the photo, so a tooth dragged a little does not re-read the light). One per photo was kept before: on
 * a retracted photo alone the first estimate was taken under the row's placeholder, on the lip, and the
 * crowns placed afterwards kept the lip's colour for enamel (mauve, pink crowns).
 */
const cache = new WeakMap<object, Map<string, { readonly hasEyes: boolean; readonly lighting: PhotoLighting }>>();
function regionKey(points: readonly Point[], w: number, h: number): string {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
  const q = Math.max(1, Math.max(w, h) / 20);
  return [minX, minY, maxX, maxY].map((v) => Math.round(v / q)).join(",");
}
let probeCanvas: HTMLCanvasElement | null = null;
let eyeProbeCanvas: HTMLCanvasElement | null = null;
let sharpnessProbeCanvas: HTMLCanvasElement | null = null;
let enamelProbeCanvas: HTMLCanvasElement | null = null;

/**
 * The person's own enamel under the placed crowns (sRGB 0..1), or null: of the pixels inside `outlines`
 * (photo pixels; the centrals and laterals), those that are not gingiva or lip (redder than they are
 * yellow), not highlight and not shadow, the less chromatic 80 % (a worn edge's exposed dentin, a stain,
 * gum seen through a gap are more chromatic), and of these the lighter body (55th–90th percentile of
 * lightness; a narrower band at the top took the pale incisal edges and sheen, and a yellow dentition read
 * grey): the enamel as a dentist would take a shade from it. The median of that band.
 * Pure over pixels: `enamelUnderCrownsFromPixels`.
 */
/**
 * The middle of the teeth as they show: every enamel-coloured pixel (not gingiva or lip, not shadow or a blown
 * highlight), its median by lightness, sRGB 0..1; null with too few.
 */
export function teethMiddleFromPixels(pixels: readonly (readonly [number, number, number])[]): readonly [number, number, number] | null {
  const teeth = pixels.filter(([r, g, b]) => {
    const peak = Math.max(r, g, b);
    return peak >= 0.12 && peak <= 0.985 && ((r - g) - 0.85 * Math.max(0, g - b)) / peak <= 0.2;
  });
  if (teeth.length < 20) return null;
  const lum = (p: readonly [number, number, number]) => 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];
  const sorted = [...teeth].sort((p, q) => lum(p) - lum(q));
  // The middle fifth by lightness, averaged: one pixel's colour is noisy.
  const from = Math.floor(sorted.length * 0.4), to = Math.max(from + 1, Math.floor(sorted.length * 0.6));
  const m = [0, 0, 0];
  for (let k = from; k < to; k++) for (let c = 0; c < 3; c++) m[c]! += sorted[k]![c]!;
  return [m[0]! / (to - from), m[1]! / (to - from), m[2]! / (to - from)];
}

export function enamelUnderCrownsFromPixels(pixels: readonly (readonly [number, number, number])[]): readonly [number, number, number] | null {
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  const cand: { rgb: readonly [number, number, number]; l: number; c: number }[] = [];
  for (const rgb of pixels) {
    const [r, g, b] = rgb;
    const peak = Math.max(r, g, b);
    if (peak < 0.12 || peak > 0.985) continue;
    if (((r - g) - 0.85 * Math.max(0, g - b)) / peak > 0.2) continue;
    const R = lin(r), G = lin(g), B = lin(b);
    const X = (0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047, Y = 0.2126729 * R + 0.7151522 * G + 0.072175 * B;
    const Z = (0.0193339 * R + 0.119192 * G + 0.9503041 * B) / 1.08883;
    cand.push({ rgb, l: 116 * f(Y) - 16, c: Math.hypot(500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))) });
  }
  if (cand.length < 20) return null;
  const pct = (v: number[], q: number) => { const s = [...v].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]!; };
  const cMax = pct(cand.map((p) => p.c), 0.8);
  const low = cand.filter((p) => p.c <= cMax);
  const l0 = pct(low.map((p) => p.l), 0.55), l1 = pct(low.map((p) => p.l), 0.9);
  const band = low.filter((p) => p.l >= l0 && p.l <= l1);
  if (band.length < 6) return null;
  const med = (k: 0 | 1 | 2) => pct(band.map((p) => p.rgb[k]), 0.5);
  return [med(0), med(1), med(2)];
}

/**
 * The lower front teeth below the placed upper centrals and laterals: a band from 0.15 to 1.6 of their height
 * under their edges, across their width; its clearer enamel (`enamelUnderCrownsFromPixels`), or null (a
 * tongue, a lip or the dark of the mouth there).
 */
function lowerTeethBelow(image: SampleableImage, outlines: readonly (readonly Point[])[]): readonly [number, number, number] | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const o of outlines) for (const p of o) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
  const iw = "naturalWidth" in image ? image.naturalWidth : "videoWidth" in image ? image.videoWidth : image.width;
  const ih = "naturalHeight" in image ? image.naturalHeight : "videoHeight" in image ? image.videoHeight : image.height;
  const h0 = maxY - minY, y0 = maxY + 0.15 * h0, y1 = Math.min(ih, maxY + 1.6 * h0), bw = maxX - minX;
  if (!(bw > 4 && y1 - y0 > 4) || !(iw > 0)) return null;
  const k = Math.min(1, 220 / bw), w = Math.max(8, Math.round(bw * k)), h = Math.max(8, Math.round((y1 - y0) * k));
  enamelProbeCanvas ??= document.createElement("canvas");
  if (enamelProbeCanvas.width !== w || enamelProbeCanvas.height !== h) { enamelProbeCanvas.width = w; enamelProbeCanvas.height = h; }
  const ctx = enamelProbeCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(image, minX, y0, bw, y1 - y0, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  const px: [number, number, number][] = [];
  for (let i = 0; i < w * h; i++) if (data[i * 4 + 3]! >= 200) px.push([data[i * 4]! / 255, data[i * 4 + 1]! / 255, data[i * 4 + 2]! / 255]);
  // Enough of it must be teeth: a band of tongue with a few pale specks says nothing.
  const enamelLike = px.filter(([r, g, b]) => { const pk = Math.max(r, g, b); return pk > 0.35 && pk < 0.97 && ((r - g) - 0.85 * Math.max(0, g - b)) / pk < 0.2; });
  return enamelLike.length >= 0.08 * px.length ? enamelUnderCrownsFromPixels(enamelLike) : null;
}

/**
 * On a portrait: how much of the person's own centrals the light's image covers, read under the designed
 * centrals' outlines (the share of their face more than about 4 L* over its middle); null where not read.
 * One number, the light's size against the gloss: where it lies on the drawn crowns is their own form's.
 */
export function portraitSheenShare(image: SampleableImage, centrals: readonly (readonly Point[])[]): number | null {
  if (typeof document === "undefined" || !centrals.length) return null;
  return enamelUnderCrowns(image, centrals)?.sheenShare ?? null;
}

/** Fractions of a crown's length from the neck, and of its visible area. */
type FlashProfile = {
  readonly level: number;
  readonly spread: number;
  readonly area: number;
  /** Offset from the centre in crown widths, positive towards the midline. */
  readonly mesial: number;
};

/**
 * Where a small light source is mirrored on the wet enamel. Keep only
 * moments of the bright signal across the row. A moved tooth still has
 * its own reflections without projecting the old surface onto it.
 * All luminances are linear, with the upper quartile as a diffuse reference.
 */
export function readFlashProfile(
  luma: readonly number[], heights: readonly number[], upper: number, offsets?: readonly number[],
): FlashProfile | null {
  if (luma.length < 30 || upper <= 0) return null;
  const threshold = Math.max(0.25, upper * 1.22);
  let count = 0, total = 0, first = 0, second = 0, across = 0;
  for (let i = 0; i < luma.length; i++) {
    const weight = luma[i]! - threshold;
    const v = heights[i]!;
    if (!(weight > 0 && v > 0.03 && v < 0.94)) continue;
    count++;
    total += weight;
    first += v * weight;
    across += (offsets?.[i] ?? 0) * weight;
    second += v * v * weight;
  }
  if (count < 5 || total < 1e-6) return null;
  const level = first / total;
  const spread = Math.sqrt(Math.max(0, second / total - level * level));
  return { level, spread, area: count / luma.length, mesial: clamp(across / total, -0.3, 0.3) };
}

function enamelUnderCrowns(image: SampleableImage, outlines: readonly (readonly Point[])[]): { readonly rgb: readonly [number, number, number]; readonly middle: readonly [number, number, number] | null; readonly neckLight: number | null; readonly edgeLight: number | null; readonly neckChroma: number | null; readonly neckHue: number | null; readonly highlightShare: number | null; readonly sheenShare: number | null; readonly flashProfile: FlashProfile | null } | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const o of outlines) for (const p of o) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
  const bw = maxX - minX, bh = maxY - minY;
  if (!(bw > 4 && bh > 4)) return null;
  const k = Math.min(1, 220 / bw);
  const w = Math.max(8, Math.round(bw * k)), h = Math.max(8, Math.round(bh * k));
  enamelProbeCanvas ??= document.createElement("canvas");
  if (enamelProbeCanvas.width !== w || enamelProbeCanvas.height !== h) { enamelProbeCanvas.width = w; enamelProbeCanvas.height = h; }
  const ctx = enamelProbeCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(image, minX, minY, bw, bh, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  const px: [number, number, number][] = [];
  const neck: number[] = [], middle: number[] = [], edge: number[] = [], all: number[] = [], heights: number[] = [];
  const neckRgb: [number, number, number][] = [], middleRgb: [number, number, number][] = [];
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  // Height within each crown, 0 at its zenith (the top of an upper crown).
  const offsets: number[] = [];
  const boxes = outlines.map((o) => {
    const xs = o.map((p) => p.x), ys = o.map((p) => p.y);
    const x0 = Math.min(...xs), x1 = Math.max(...xs);
    const middle = (x0 + x1) / 2;
    // Only use direction if faces stand on both sides of the row.
    const sign = outlines.length < 2 ? 0 : Math.sign((minX + maxX) / 2 - middle);
    return { top: Math.min(...ys), bottom: Math.max(...ys), middle, across: sign / Math.max(1e-3, x1 - x0) };
  });
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const X = minX + ((x + 0.5) / w) * bw, Y = minY + ((y + 0.5) / h) * bh;
    const k = outlines.findIndex((o) => pointInPolygon(X, Y, o));
    if (k < 0) continue;
    const i = (y * w + x) * 4;
    if (data[i + 3]! < 200) continue;
    const rgb: [number, number, number] = [data[i]! / 255, data[i + 1]! / 255, data[i + 2]! / 255];
    px.push(rgb);
    const peak = Math.max(...rgb);
    if (((rgb[0] - rgb[1]) - 0.85 * Math.max(0, rgb[1] - rgb[2])) / Math.max(1e-3, peak) > 0.2 || peak < 0.15) continue;
    const yLin = 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
    const box = boxes[k]!;
    const t = (Y - box.top) / Math.max(1e-3, box.bottom - box.top);
    offsets.push((X - box.middle) * box.across);
    all.push(yLin);
    heights.push(t);
    // The light reads the clipped pixels too. The thirds use enamel only.
    if (peak > 0.97) continue;
    if (t >= 0.10 && t <= 0.25) { neck.push(yLin); neckRgb.push(rgb); } else if (t >= 0.35 && t <= 0.65) { middle.push(yLin); middleRgb.push(rgb); } else if (t >= 0.75 && t <= 0.90) edge.push(yLin);
  }
  const rgb = enamelUnderCrownsFromPixels(px);
  if (!rgb) return null;
  const med = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s[s.length >> 1]!; };
  const neckLight = neck.length >= 12 && middle.length >= 12 ? clamp(med(neck) / Math.max(1e-4, med(middle)), 0.4, 1) : null;
  const edgeLight = edge.length >= 12 && middle.length >= 12 ? clamp(med(edge) / Math.max(1e-4, med(middle)), 0.6, 1) : null;
  const typical = all.length >= 30 ? med(all) : 0;
  const highlightShare = all.length >= 30 ? all.filter((v) => v > typical * 1.3).length / all.length : null;
  // The share of the face more than about 4 L* over its lighter part (10 % in linear light over the 75th
  // percentile; over the median, the lip's shade and the dark at the edges counted as face and a matt row read as
  // a glossy one): how much of it the light's image covers, a broad soft light's sheen as well as a flash's spark.
  const upper = all.length >= 30 ? [...all].sort((a, b) => a - b)[Math.floor(all.length * 0.75)]! : 0;
  const sheenShare = all.length >= 30 ? all.filter((v) => v > upper * 1.10).length / all.length : null;
  const chromaOf = (v: [number, number, number][]) => { const m = (k: 0 | 1 | 2) => med(v.map((p) => p[k])); return srgbToLch([m(0), m(1), m(2)]).c; };
  const neckChroma = neckRgb.length >= 12 && middleRgb.length >= 12 ? chromaOf(neckRgb) - chromaOf(middleRgb) : null;
  const neckHue = neckRgb.length >= 12 ? (() => { const m = (k: 0 | 1 | 2) => med(neckRgb.map((p) => p[k])); return srgbToLch([m(0), m(1), m(2)]).h; })() : null;
  return { rgb, middle: teethMiddleFromPixels(px), neckLight, edgeLight, neckChroma, neckHue, highlightShare, sheenShare, flashProfile: readFlashProfile(all, heights, upper, offsets) };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function srgbToLinearChannel(v: number): number {
  const c = clamp(v, 0, 1);
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** Use paired enamel to estimate how the attached gingiva would be exposed
 * in the portrait. Scale its radiance uniformly to retain the sampled hue. */
export function withGingivalReference(lighting: PhotoLighting, reference?: GingivalReference): PhotoLighting {
  if (!reference) return lighting;
  const luminance = ([r, g, b]: GingivalReference["enamel"]) =>
    0.2126 * srgbToLinearChannel(r) + 0.7152 * srgbToLinearChannel(g) + 0.0722 * srgbToLinearChannel(b);
  const from = luminance(reference.enamel);
  if (!(from > 0.04)) return lighting;
  const gain = lighting.hasToothSample ? clamp(luminance(lighting.toothRgb) / from, 0.45, 1.3) : 1;
  const [r, g, b] = reference.gingiva.map((c) => {
    const v = srgbToLinearChannel(c) * gain;
    return clamp(v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055, 0, 1);
  }) as [number, number, number];
  const colour = srgbToOklch(r, g, b, 1);
  return { ...lighting, hasGumSample: true, gumHue: colour.h, gumChroma: colour.c, gumLightness: colour.l };
}

/** Camera exposure multiplier for a shade expressed under neutral light. */
export function photoShadeExposureGain(lighting: Pick<PhotoLighting, "highlightCeiling">): number {
  return srgbToLinearChannel(clamp(lighting.highlightCeiling * 1.03, 0.36, 0.97));
}

/**
 * The shade a colour of the photo is, under that photo's light: the inverse of
 * how a crown is drawn (`resolveCrownColors` in `crownRender.ts`). The light's
 * colour and the exposure are divided out, and a colour so light that the
 * drawing eases it under the highlights (`bodyExposure`) is taken back to the
 * shade that is drawn as it. A crown in the returned shade is drawn, in its
 * middle third, as the sampled colour.
 */
export function neutralizePhotoShade(
  rgb: readonly [number, number, number],
  lighting: PhotoLighting | undefined,
): readonly [number, number, number] {
  if (!lighting?.hasToothSample) return rgb;
  const exposure = photoShadeExposureGain(lighting);
  const reflectance = rgb.map((channel, i) => srgbToLinearChannel(channel) / (exposure * lighting.tint[i]!)) as [number, number, number];
  const whiteLum = exposure * (0.2126 * lighting.tint[0] + 0.7152 * lighting.tint[1] + 0.0722 * lighting.tint[2]);
  const drawnLum = whiteLum * (0.2126 * reflectance[0] + 0.7152 * reflectance[1] + 0.0722 * reflectance[2]);
  const limit = srgbToLinearChannel(clamp(lighting.highlightCeiling * 1.05, 0.42, 0.985));
  const unEased = drawnLum > 1e-4 ? bodyExposureInverse(Math.min(drawnLum, limit * 0.949), limit) / drawnLum : 1;
  const [r, g, b] = reflectance.map((v) => v * unEased) as [number, number, number];
  const peak = Math.max(1, r, g, b);
  const encode = (linear: number) => {
    const v = linear / peak;
    return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
  };
  return [encode(r), encode(g), encode(b)];
}

/**
 * The range natural enamel takes in CIELAB under neutral light, as measured in
 * vivo (Pop-Ciutrila et al., Clujul Med 2015;88:537–44: incisors C* 15.4 ± 3.4
 * at h 96.1°, canines C* 24.4 at 89.7°). Along yellow (b*) teeth differ a lot
 * from person to person: two standard deviations below the incisor mean up to
 * a stained canine. Along red–green (a*) they hardly differ: a* is that of the
 * incisor mean, rising towards the canine mean as the tooth gets more yellow.
 */
const ENAMEL_B_RANGE = [8, 27] as const;
const enamelAOf = (b: number) => -1.64 + 0.195 * Math.max(0, b - 15.3);

/**
 * The light estimate must leave the photo's own teeth looking like teeth.
 *
 * The sclera (or the skin) gives the colour of the light that falls on the
 * face. The teeth stand in a red cavity: lips, gingiva and tongue throw their
 * colour onto them, and a camera's rendering adds its own cast. So the photo's
 * enamel, with the estimated light divided out, is compared with what natural
 * enamel can be:
 *  - red–green: natural enamel hardly varies, so the photo's enamel sets this
 *    component of the light on the teeth outright;
 *  - yellow–blue: enamel varies between people (this is what a shade is), so
 *    the estimate stands unless it would make the photo's teeth less yellow
 *    than the whitest natural tooth or more yellow than a stained canine;
 *    then it is moved by the least amount that makes them possible.
 * A yellow dentition therefore does not yellow the design, and a design in a
 * mouth of white teeth is not drawn beige.
 *
 * `enamelRgb`: the photo's lit enamel, sRGB 0..1. `exposureGain`: the linear
 * value a white surface takes in the photo. Returns a unit-luminance tint.
 */
export function constrainTintToNaturalEnamel(
  tint: readonly [number, number, number],
  enamelRgb: readonly [number, number, number],
  exposureGain: number,
  /**
   * The enamel is the person's own, read under the placed crowns (a retracted photograph): the light is
   * given the hue the person's own teeth have in this photograph, so every shade is drawn in about that hue,
   * as a dentist compares a shade tab with the teeth beside it. Without it, the red of the gingiva and of the
   * light on a retracted photograph went into the light by the red–green rule alone, and a bleached shade came
   * out pink (h 30–45° beside teeth at 52–72°).
   */
  hueFromEnamel: boolean | number = false,
): readonly [number, number, number] {
  const lin = enamelRgb.map(srgbToLinearChannel) as [number, number, number];
  const neutral = lin.map((v, i) => v / Math.max(0.2, tint[i]!)) as [number, number, number];
  const lum = 0.2126 * neutral[0] + 0.7152 * neutral[1] + 0.0722 * neutral[2];
  if (!(lum > 0.02)) return tint;
  // Judge the chromaticity at the lightness the tooth has under this exposure.
  const y = clamp(lum / Math.max(0.05, exposureGain), 0.30, 0.86);
  const k = y / lum;
  const encode = (v: number) => { const c = clamp(v, 0, 1); return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055; };
  const seen = srgbToLch([encode(neutral[0] * k), encode(neutral[1] * k), encode(neutral[2] * k)]);
  const rad = (seen.h * Math.PI) / 180;
  const b = clamp(seen.c * Math.sin(rad), ENAMEL_B_RANGE[0], ENAMEL_B_RANGE[1]);
  const a = enamelAOf(b);
  const want = lchToSrgb({ l: seen.l, c: Math.hypot(a, b), h: ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360 })
    .map(srgbToLinearChannel) as [number, number, number];
  // Dividing the photo's enamel by the new tint gives exactly the wanted colour.
  const next = lin.map((v, i) => clamp((v * k) / Math.max(1e-3, want[i]!) , 0.62, 1.55)) as [number, number, number];
  const norm = 0.2126 * next[0] + 0.7152 * next[1] + 0.0722 * next[2] || 1;
  const tinted = [next[0] / norm, next[1] / norm, next[2] / norm] as [number, number, number];
  const weight = typeof hueFromEnamel === "number" ? clamp(hueFromEnamel, 0, 1) : hueFromEnamel ? 1 : 0;
  if (!(weight > 0)) return tinted;
  // The colour of the light, as a white surface would show it, turned to the hue of the person's enamel in the
  // photograph, no stronger than that enamel's own chroma: a white crown in that light is then a paler tooth of the
  // same hue, not a pink one, and a near-grey dentition does not tint it.
  const photoEnamel = srgbToLch(enamelRgb);
  const whiteSeen = srgbToLch(tinted.map((v) => encode(v * 0.8)) as [number, number, number]);
  const strength = Math.min(whiteSeen.c, photoEnamel.c);
  const turned = lchToSrgb({ l: whiteSeen.l, c: strength, h: photoEnamel.h }).map(srgbToLinearChannel) as [number, number, number];
  const tn = 0.2126 * turned[0] + 0.7152 * turned[1] + 0.0722 * turned[2] || 1;
  // Partly, `weight` of the way (geometrically): between the red–green rule's light and the enamel's hue.
  const mixed = turned.map((v, i) => Math.max(1e-4, tinted[i]!) ** (1 - weight) * Math.max(1e-4, v / tn) ** weight);
  const mn = 0.2126 * mixed[0]! + 0.7152 * mixed[1]! + 0.0722 * mixed[2]! || 1;
  return mixed.map((v) => clamp(v / mn, 0.62, 1.55)) as [number, number, number];
}

/**
 * A close-up can light the estimated white with the colour reflected by
 * the lips. The shade ladder already has a warm red component. Roll off a
 * strong red cast before both reading and drawing enamel so the two remain
 * inverses. The knee and shoulder are in linear RGB, chosen on a synthetic
 * pair. Pulling towards equal-energy grey keeps the measured luminance.
 */
export function temperReflectedRed(tint: PhotoLighting["tint"]): PhotoLighting["tint"] {
  const [r, g, b] = tint;
  const red = r - g;
  const knee = 0.03;
  if (red <= knee) return tint;
  const excess = red - knee;
  const keep = (knee + excess / (1 + excess / 0.065)) / red;
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return [y + (r - y) * keep, y + (g - y) * keep, y + (b - y) * keep];
}

/**
 * Fine luminance noise of a photo crop at its own resolution: the robust
 * deviation of a pixel from the mean of its 3 × 3 neighbourhood, over places
 * with no edge through them (median absolute deviation, so that edges and
 * highlights do not count as noise).
 */
export function estimateFineNoise(luma: Float32Array, w: number, h: number, only?: Uint8Array): number | null {
  if (w < 8 || h < 8 || luma.length < w * h) return null;
  const residuals: number[] = [];
  for (let y = 2; y < h - 2; y += 1) {
    for (let x = 2; x < w - 2; x += 1) {
      const i = y * w + x;
      if (only && !only[i]) continue;
      const gx = Math.abs(luma[i + 2]! - luma[i - 2]!);
      const gy = Math.abs(luma[i + 2 * w]! - luma[i - 2 * w]!);
      if (gx > 0.035 || gy > 0.035) continue;
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) sum += luma[i + dy * w + dx]!;
      residuals.push(Math.abs(luma[i]! - sum / 9));
    }
  }
  if (residuals.length < 40) return null;
  residuals.sort((p, q) => p - q);
  return 1.4826 * residuals[residuals.length >> 1]!;
}

function medianOf(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) * 0.5;
}

/**
 * Estimates camera/lens optical softness (PSF blur radius in native photo px)
 * using a contrast-invariant multi-scale gradient ratio (`g1 / g3`) across real
 * edges in a 1:1 native-resolution crop around the mouth.
 *
 * On a razor-sharp step edge `g1 / g3 ≈ 0.95` -> ~0.35 px; on a soft or
 * out-of-focus edge `g1 / g3` falls toward `1/3` -> up to ~2.4 px.
 */
export function estimateOpticalBlurPx(luma: Float32Array, w: number, h: number): number | null {
  if (w < 10 || h < 10 || luma.length < w * h) return null;
  const ratios: number[] = [];
  for (let y = 3; y < h - 3; y++) {
    const row = y * w;
    for (let x = 3; x < w - 3; x++) {
      const gx3 = Math.abs(luma[row + x + 3]! - luma[row + x - 3]!);
      const gy3 = Math.abs(luma[(y + 3) * w + x]! - luma[(y - 3) * w + x]!);
      const g3 = Math.max(gx3, gy3);
      if (g3 < 0.11) continue;
      const g1 = gx3 >= gy3
        ? Math.abs(luma[row + x + 1]! - luma[row + x - 1]!)
        : Math.abs(luma[(y + 1) * w + x]! - luma[(y - 1) * w + x]!);
      ratios.push(clamp(g1 / g3, 0.15, 1.0));
    }
  }
  if (ratios.length < 18) return null;
  ratios.sort((a, b) => a - b);
  // The lens shows in the sharpest edges: a soft gradient (a lip's border, the shading of a crown, the
  // translucent band at an incisal edge) is wider than the blur, never narrower. The 95th percentile of
  // the ratio, not the 75th: on twelve paired portraits and the two cases the 75th read 1.9–2.3 px where
  // the teeth's own incisal edges and contacts showed 0.75–1.4 px (one photo 2.2), and the crowns drawn
  // with it were softer than the teeth beside them ("as if blurred").
  const sharpest = ratios[Math.min(ratios.length - 1, Math.floor(ratios.length * 0.95))]!;
  const r = clamp(sharpest, 0.34, 0.96);
  return clamp(0.35 + ((0.96 - r) / 0.62) ** 1.35 * 2.15, 0.35, 2.40);
}

function sampleNativeOptics(
  image: SampleableImage,
  imgW: number,
  imgH: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): {
  readonly blurPx: number | null; readonly noiseSigma: number | null; readonly peak: number | null;
  readonly chromaBlurPx: number | null; readonly chromaNoise: number | null;
} | null {
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const cropW = Math.min(160, Math.max(24, Math.ceil((maxX - minX) * 1.15)), imgW);
  const cropH = Math.min(96, Math.max(24, Math.ceil((maxY - minY) * 1.35)), imgH);
  if (cropW < 12 || cropH < 12) return null;
  const sx = clamp(Math.floor(cx - cropW * 0.5), 0, imgW - cropW);
  const sy = clamp(Math.floor(cy - cropH * 0.5), 0, imgH - cropH);

  sharpnessProbeCanvas ??= document.createElement("canvas");
  if (sharpnessProbeCanvas.width !== cropW || sharpnessProbeCanvas.height !== cropH) {
    sharpnessProbeCanvas.width = cropW;
    sharpnessProbeCanvas.height = cropH;
  }
  const ctx = sharpnessProbeCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.clearRect(0, 0, cropW, cropH);
  // 1:1 native photo pixel read — zero downsampling so lens softness is preserved.
  ctx.drawImage(image, sx, sy, cropW, cropH, 0, 0, cropW, cropH);
  const data = ctx.getImageData(0, 0, cropW, cropH).data;
  const luma = new Float32Array(cropW * cropH);
  const cb = new Float32Array(cropW * cropH), cr = new Float32Array(cropW * cropH), crEdge = new Float32Array(cropW * cropH);
  // The brightest that enamel-coloured pixels get: the highlights on the teeth
  // (pink lip gloss and skin are left out).
  const enamelLuma: number[] = [];
  for (let i = 0; i < luma.length; i++) {
    const p = i * 4;
    luma[i] = (0.2126 * data[p]! + 0.7152 * data[p + 1]! + 0.0722 * data[p + 2]!) / 255;
    cb[i] = (-0.168736 * data[p]! - 0.331264 * data[p + 1]! + 0.5 * data[p + 2]!) / 255;
    cr[i] = (0.5 * data[p]! - 0.418688 * data[p + 1]! - 0.081312 * data[p + 2]!) / 255;
    // The edge between enamel and lip or gingiva is a colour edge; scaled so the blur measure sees it.
    crEdge[i] = cr[i]! * 4;
    const r = data[p]!, g = data[p + 1]!, b = data[p + 2]!;
    if (r - g - 0.85 * Math.max(0, g - b) < 16 && luma[i]! > 0.25) enamelLuma.push(luma[i]!);
  }
  enamelLuma.sort((a, b) => a - b);
  const peak = enamelLuma.length >= 60 ? enamelLuma[Math.floor((enamelLuma.length - 1) * 0.992)]! : null;
  // The noise the crowns are given is the noise of the photo's enamel: lips, skin and a beard carry texture that
  // the measure counts as noise. A place counts where it and its eight neighbours are enamel, short of highlights,
  // in the lit half of the enamel.
  const enamelAt = new Uint8Array(cropW * cropH);
  for (let i = 0; i < enamelAt.length; i++) {
    const p = i * 4, r = data[p]!, g = data[p + 1]!, b = data[p + 2]!;
    enamelAt[i] = r - g - 0.85 * Math.max(0, g - b) < 16 && luma[i]! > 0.25 && Math.max(r, g, b) < 251 ? 1 : 0;
  }
  // The lit half of it: the faces of the front teeth, where a crown's face is drawn (the darker half holds
  // the edges, the embrasures and the shaded teeth, whose structure the measure would count as noise).
  const litLevels: number[] = [];
  for (let i = 0; i < enamelAt.length; i++) if (enamelAt[i]) litLevels.push(luma[i]!);
  litLevels.sort((a, b) => a - b);
  const litFrom = litLevels.length ? litLevels[litLevels.length >> 1]! : Infinity;
  const onEnamel = new Uint8Array(cropW * cropH);
  for (let y = 1; y < cropH - 1; y++) for (let x = 1; x < cropW - 1; x++) {
    if (luma[y * cropW + x]! < litFrom) continue;
    let all = 1;
    for (let dy = -1; dy <= 1 && all; dy++) for (let dx = -1; dx <= 1; dx++) if (!enamelAt[(y + dy) * cropW + x + dx]) { all = 0; break; }
    onEnamel[y * cropW + x] = all;
  }
  const enamelNoise = estimateFineNoise(luma, cropW, cropH, onEnamel);
  const cbEnamel = estimateFineNoise(cb, cropW, cropH, onEnamel), crEnamel = estimateFineNoise(cr, cropW, cropH, onEnamel);
  const cbNoise = estimateFineNoise(cb, cropW, cropH), crNoise = estimateFineNoise(cr, cropW, cropH);
  // Without enough enamel to read, the whole crop, of which enamel showed under half on the panel of test photos.
  const ON_ENAMEL = 0.45;
  const cropNoise = estimateFineNoise(luma, cropW, cropH);
  return {
    blurPx: estimateOpticalBlurPx(luma, cropW, cropH),
    noiseSigma: enamelNoise ?? (cropNoise === null ? null : cropNoise * ON_ENAMEL),
    peak,
    chromaBlurPx: estimateOpticalBlurPx(crEdge, cropW, cropH),
    chromaNoise: cbEnamel !== null && crEnamel !== null ? 0.5 * (cbEnamel + crEnamel)
      : cbNoise !== null && crNoise !== null ? 0.5 * (cbNoise + crNoise) * ON_ENAMEL : null,
  };
}

function sourceDimensions(image: SampleableImage): { w: number; h: number } {
  if (typeof HTMLImageElement !== "undefined" && image instanceof HTMLImageElement) {
    return { w: image.naturalWidth, h: image.naturalHeight };
  }
  if (typeof HTMLVideoElement !== "undefined" && image instanceof HTMLVideoElement) {
    return { w: image.videoWidth, h: image.videoHeight };
  }
  return { w: image.width, h: image.height };
}

function pointInPolygon(x: number, y: number, poly: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    const intersect = (a.y > y) !== (b.y > y) &&
      x < ((b.x - a.x) * (y - a.y)) / ((b.y - a.y) || 1e-6) + a.x;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Pure sclera neutral white-balance estimator operating on RGBA eye patches.
 * Rejects the dark iris, pink caruncle/eyelid skin, and clipped catchlights,
 * then computes a luminance-normalized linear-RGB illuminant multiplier from
 * the brightest clean sclera pixels.
 */
export function estimateScleraTintFromSamples(
  samples: readonly { readonly r: number; readonly g: number; readonly b: number }[],
): readonly [r: number, g: number, b: number] | null {
  if (samples.length < 10) return null;
  const candidates: { r: number; g: number; b: number; lum: number }[] = [];
  const allLums: number[] = [];
  for (const s of samples) {
    const maxC = Math.max(s.r, s.g, s.b);
    const minC = Math.min(s.r, s.g, s.b);
    if (maxC > 0.985 || maxC < 0.22) continue;
    const lum = 0.2126 * s.r + 0.7152 * s.g + 0.0722 * s.b;
    allLums.push(lum);
    const sat = (maxC - minC) / Math.max(0.08, maxC);
    const pinkExcess = (s.r - s.g) - 0.85 * Math.max(0, s.g - s.b);
    const redRatio = (s.r - s.g) / Math.max(0.08, s.r);
    if (sat < 0.38 && pinkExcess < 0.078 && redRatio < 0.175) {
      candidates.push({ r: s.r, g: s.g, b: s.b, lum });
    }
  }
  if (candidates.length < 8 || allLums.length < 10) return null;
  allLums.sort((a, b) => a - b);
  const p90 = allLums[Math.min(allLums.length - 1, Math.floor(allLums.length * 0.90))]!;
  const bright = candidates
    .filter((p) => p.lum >= Math.max(0.24, p90 * 0.58))
    .sort((a, b) => b.lum - a.lum);
  const pool = bright.length >= 8 ? bright.slice(0, Math.max(8, Math.ceil(bright.length * 0.55))) : candidates;
  if (pool.length < 6) return null;

  const sR = medianOf(pool.map((p) => p.r));
  const sG = medianOf(pool.map((p) => p.g));
  const sB = medianOf(pool.map((p) => p.b));
  const lR = srgbToLinearChannel(sR);
  const lG = srgbToLinearChannel(sG);
  const lB = srgbToLinearChannel(sB);
  const lumLin = 0.2126 * lR + 0.7152 * lG + 0.0722 * lB;
  if (!(lumLin > 0.02)) return null;

  // Decompose sclera white point into Planckian warm-cool temperature (R/B) and
  // green-magenta tint (G vs sqrt(R*B)). Scene illuminants vary strongly along
  // the warm-cool axis, whereas redness in the eye slit (conjunctiva / lid
  // margin) leaks into green-magenta. Heavily damping the green-magenta axis
  // prevents pink or greenish-khaki casts while adapting faithfully to warm
  // tungsten and cool daylight/shade photos.
  const safeR = Math.max(0.005, lR);
  const safeG = Math.max(0.005, lG);
  const safeB = Math.max(0.005, lB);
  const temp = clamp(Math.log(safeR / safeB), -0.75, 0.75);
  const gm = Math.log(safeG / Math.sqrt(safeR * safeB));
  const tempStrength = 0.70;
  const gmDamped = clamp(gm * 0.15, -0.025, 0.025);
  let tR = clamp(Math.exp(0.5 * temp * tempStrength), 0.78, 1.26);
  let tB = clamp(Math.exp(-0.5 * temp * tempStrength), 0.72, 1.32);
  let tG = Math.exp(gmDamped);
  const norm = 0.2126 * tR + 0.7152 * tG + 0.0722 * tB || 1;
  tR /= norm;
  tG /= norm;
  tB /= norm;
  return [tR, tG, tB] as const;
}

function sampleScleraTint(
  image: SampleableImage,
  imgW: number,
  imgH: number,
  eyes: EyeNeutralAnchors,
): readonly [r: number, g: number, b: number] | null {
  const dx = eyes.leftPupil.x - eyes.rightPupil.x;
  const dy = eyes.leftPupil.y - eyes.rightPupil.y;
  const ipd = Math.hypot(dx, dy);
  if (!(ipd >= 18) || !Number.isFinite(ipd)) return null;
  const ux = dx / ipd;
  const uy = dy / ipd;
  const vx = -uy;
  const vy = ux;

  const pw = 36;
  const ph = 20;
  eyeProbeCanvas ??= document.createElement("canvas");
  if (eyeProbeCanvas.width !== pw || eyeProbeCanvas.height !== ph) {
    eyeProbeCanvas.width = pw;
    eyeProbeCanvas.height = ph;
  }
  const ctx = eyeProbeCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;

  const irisR = ipd * 0.098;
  const halfAlong = ipd * 0.24;
  const halfPerp = ipd * 0.062;
  const samples: { r: number; g: number; b: number }[] = [];

  const eyeSpecs = [
    { pupil: eyes.rightPupil, canthus: eyes.rightInnerCanthus, medialSign: 1 },
    { pupil: eyes.leftPupil, canthus: eyes.leftInnerCanthus, medialSign: -1 },
  ] as const;

  for (const { pupil, canthus, medialSign } of eyeSpecs) {
    const padX = Math.max(8, Math.ceil(halfAlong * 1.15));
    const padY = Math.max(6, Math.ceil(Math.max(halfPerp * 1.4, ipd * 0.09)));
    const sx = clamp(Math.floor(pupil.x - padX), 0, imgW - 2);
    const sy = clamp(Math.floor(pupil.y - padY), 0, imgH - 2);
    const sw = clamp(Math.ceil(padX * 2), 2, imgW - sx);
    const sh = clamp(Math.ceil(padY * 2), 2, imgH - sy);
    ctx.clearRect(0, 0, pw, ph);
    ctx.drawImage(image, sx, sy, sw, sh, 0, 0, pw, ph);
    const data = ctx.getImageData(0, 0, pw, ph).data;

    // Limit medial reach just short of the pink caruncle when inner canthus is known
    const medialLimit = canthus
      ? Math.max(irisR * 1.1, ((canthus.x - pupil.x) * ux + (canthus.y - pupil.y) * uy) * medialSign * 0.86)
      : halfAlong;

    for (let y = 0; y < ph; y++) {
      const py = sy + ((y + 0.5) / ph) * sh;
      for (let x = 0; x < pw; x++) {
        const px = sx + ((x + 0.5) / pw) * sw;
        const rx = px - pupil.x;
        const ry = py - pupil.y;
        const along = rx * ux + ry * uy;
        const perp = rx * vx + ry * vy;
        // Stay inside horizontal eye slit and outside the circular iris
        if (Math.abs(perp) > halfPerp) continue;
        if (along * medialSign > medialLimit) continue;
        if (along * medialSign < -halfAlong) continue;
        if (along * along + perp * perp < irisR * irisR) continue;
        const off = (y * pw + x) * 4;
        if (data[off + 3]! < 200) continue;
        samples.push({ r: data[off]! / 255, g: data[off + 1]! / 255, b: data[off + 2]! / 255 });
      }
    }
  }
  return estimateScleraTintFromSamples(samples);
}

export function estimatePhotoLighting(
  image: SampleableImage | null | undefined,
  mouthOpening: readonly Point[],
  eyeAnchors?: EyeNeutralAnchors,
  /** On a retracted photograph: the outlines of the placed centrals and laterals, whose own enamel sets the teeth's colour. */
  enamelOutlines?: readonly (readonly Point[])[],
  /** The same: the outlines of the placed canines, to read the person's own step from central to canine. */
  canineOutlines?: readonly (readonly Point[])[],
  /** The retracted photograph is the project's only one (no portrait whose shade it must agree with). */
  alone = false,
): PhotoLighting {
  if (!image || mouthOpening.length < 3 || typeof document === "undefined") return NEUTRAL_LIGHTING;
  const hasEyes = Boolean(eyeAnchors);
  const dims = sourceDimensions(image);
  // Read under placed crowns, the light is kept per place of the crowns; otherwise one estimate per photo, as
  // before (the eyedropper and the drawing must read the same light).
  const key = enamelOutlines?.length ? regionKey(mouthOpening, dims.w, dims.h) + "|" + regionKey(enamelOutlines.flat(), dims.w, dims.h) : "photo";
  let perImage = cache.get(image);
  if (!perImage) { perImage = new Map(); cache.set(image, perImage); }
  const cached = perImage.get(key);
  if (cached && (!hasEyes || cached.hasEyes)) return cached.lighting;

  try {
    const { w: imgW, h: imgH } = sourceDimensions(image);
    if (!(imgW > 8 && imgH > 8)) return NEUTRAL_LIGHTING;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of mouthOpening) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const mw = Math.max(1, maxX - minX);
    const mh = Math.max(1, maxY - minY);

    // Sample a perioral crop spanning lips, mouth cavity, and surrounding skin.
    const padX = mw * 0.52;
    const padY = mh * 0.95;
    const sx = clamp(Math.floor(minX - padX), 0, imgW - 2);
    const sy = clamp(Math.floor(minY - padY), 0, imgH - 2);
    const sw = clamp(Math.ceil(mw + padX * 2), 2, imgW - sx);
    const sh = clamp(Math.ceil(mh + padY * 2), 2, imgH - sy);

    const grid = 80;
    probeCanvas ??= document.createElement("canvas");
    if (probeCanvas.width !== grid || probeCanvas.height !== grid) {
      probeCanvas.width = grid;
      probeCanvas.height = grid;
    }
    const ctx = probeCanvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return NEUTRAL_LIGHTING;
    ctx.clearRect(0, 0, grid, grid);
    ctx.drawImage(image, sx, sy, sw, sh, 0, 0, grid, grid);
    const pixels = ctx.getImageData(0, 0, grid, grid).data;

    let leftLum = 0;
    let leftCount = 0;
    let rightLum = 0;
    let rightCount = 0;
    let wbR = 0;
    let wbG = 0;
    let wbB = 0;
    let wbCount = 0;
    const gumSamples: [number, number, number][] = [];
    const lipSamples: [number, number, number][] = [];
    let darkR = 0;
    let darkG = 0;
    let darkB = 0;
    let darkCount = 0;
    let gradSum = 0;
    let gradCount = 0;

    const allLums: number[] = [];
    const mouthPixels: { r: number; g: number; b: number; lum: number; relY: number }[] = [];

    for (let y = 0; y < grid; y++) {
      const photoY = sy + ((y + 0.5) / grid) * sh;
      for (let x = 0; x < grid; x++) {
        const i = (y * grid + x) * 4;
        if (pixels[i + 3]! < 200) continue;
        const r = pixels[i]! / 255;
        const g = pixels[i + 1]! / 255;
        const b = pixels[i + 2]! / 255;
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        allLums.push(lum);

        const photoX = sx + ((x + 0.5) / grid) * sw;
        const inMouth = pointInPolygon(photoX, photoY, mouthOpening);

        if (inMouth) {
          const relY = (photoY - minY) / mh;
          mouthPixels.push({ r, g, b, lum, relY });
          const redness = r - g;
          // Upper-half pink mucosa/gingiva pixels
          if (relY < 0.45 && redness > 0.07 && r > b + 0.04 && lum > 0.14 && lum < 0.80) {
            gumSamples.push([r, g, b]);
          }
          // Dark oral cavity pixels
          if (lum < 0.20) {
            darkR += r;
            darkG += g;
            darkB += b;
            darkCount++;
          }
        } else {
          // Sample upper/lower lip ring close to the mouth opening for mucosal fallback
          const nearMouthX = photoX >= minX && photoX <= maxX;
          const nearMouthY = (photoY >= minY - mh * 0.35 && photoY < minY)
            || (photoY > maxY && photoY <= maxY + mh * 0.35);
          if (nearMouthX && nearMouthY && r - g > 0.08 && r > b + 0.04 && lum > 0.14 && lum < 0.78) {
            lipSamples.push([r, g, b]);
          }

          // Outer cheeks for directional key light
          if (x < grid * 0.34) {
            leftLum += lum;
            leftCount++;
          } else if (x > grid * 0.66) {
            rightLum += lum;
            rightCount++;
          }
          if (lum > 0.30 && lum < 0.96) {
            wbR += r;
            wbG += g;
            wbB += b;
            wbCount++;
          }
          // Measure local softness outside the mouth
          if (x > 1 && x < grid - 2 && y > 1 && y < grid - 2) {
            const ir = (y * grid + x + 1) * 4;
            const id = ((y + 1) * grid + x) * 4;
            const gR = Math.abs(r - pixels[ir]! / 255) + Math.abs(r - pixels[id]! / 255);
            gradSum += gR;
            gradCount++;
          }
        }
      }
    }

    if (allLums.length < 32) return NEUTRAL_LIGHTING;
    allLums.sort((a, b) => a - b);
    const mouthLums = mouthPixels.map((p) => p.lum).sort((a, b) => a - b);

    const p94All = allLums[Math.min(allLums.length - 1, Math.floor(allLums.length * 0.94))]!;
    const p50All = allLums[Math.floor(allLums.length * 0.5)]!;
    const p95Mouth = mouthLums.length >= 12
      ? mouthLums[Math.min(mouthLums.length - 1, Math.floor(mouthLums.length * 0.95))]!
      : p94All;
    const p75Mouth = mouthLums.length >= 12
      ? mouthLums[Math.min(mouthLums.length - 1, Math.floor(mouthLums.length * 0.75))]!
      : p50All;
    const p06Mouth = mouthLums.length >= 12
      ? mouthLums[Math.floor(mouthLums.length * 0.06)]!
      : allLums[Math.floor(allLums.length * 0.04)]!;

    // Identify visible upper natural teeth inside the upper band of mouthOpening.
    // Using pinkExcess = (r - g) - 0.85 * max(0, g - b) separates both warm ivory/tungsten
    // teeth and cool daylight teeth from pink lips/gingiva/tongue without biasing tooth hue.
    const upperMouthPixels = mouthPixels.filter((p) => p.relY <= 0.58);
    const upperLums = upperMouthPixels.map((p) => p.lum).sort((a, b) => a - b);
    const p92Upper = upperLums.length >= 8
      ? upperLums[Math.min(upperLums.length - 1, Math.floor(upperLums.length * 0.92))]!
      : p95Mouth;
    const minToothLum = Math.max(0.10, p92Upper * 0.34);
    const toothRs: number[] = [];
    const toothGs: number[] = [];
    const toothBs: number[] = [];
    const toothLums: number[] = [];
    for (const p of upperMouthPixels) {
      const maxC = Math.max(p.r, p.g, p.b, 1e-4);
      const redness = p.r - p.g;
      const redRatio = redness / maxC;
      const pinkExcess = redness - Math.max(0, p.g - p.b) * 0.85;
      if (p.lum >= minToothLum && redRatio < 0.16 && pinkExcess < 0.065) {
        toothRs.push(p.r);
        toothGs.push(p.g);
        toothBs.push(p.b);
        toothLums.push(p.lum);
      }
    }

    // Fallback: if strict filter found very few pixels, take brightest low-pink pixels in upper 75%
    if (toothLums.length < 8 && mouthPixels.length >= 16) {
      const sortedByLum = [...mouthPixels]
        .filter((p) => p.relY <= 0.75)
        .sort((a, b) => b.lum - a.lum);
      const take = Math.max(8, Math.floor(sortedByLum.length * 0.22));
      for (let k = 0; k < Math.min(take, sortedByLum.length); k++) {
        const p = sortedByLum[k]!;
        if (p.lum < Math.max(0.09, p92Upper * 0.48)) break;
        const pinkExcess = (p.r - p.g) - Math.max(0, p.g - p.b) * 0.85;
        if (pinkExcess > 0.13 && p.lum < p95Mouth * 0.85) continue;
        toothRs.push(p.r);
        toothGs.push(p.g);
        toothBs.push(p.b);
        toothLums.push(p.lum);
      }
    }

    // Under the placed crowns of a retracted photograph the person's own enamel is read directly: the band of
    // the mouth's upper part, as on a portrait, takes gingiva for teeth where the crowns stand over gum, and
    // a worn, yellow or stained dentition for its enamel (crowns drawn the colour of the gum).
    const underRead = enamelOutlines?.length ? enamelUnderCrowns(image, enamelOutlines) : null;
    const under = underRead?.rgb ?? null;
    if (under) {
      toothRs.length = toothGs.length = toothBs.length = toothLums.length = 0;
      for (let k = 0; k < 8; k++) {
        toothRs.push(under[0]); toothGs.push(under[1]); toothBs.push(under[2]);
        toothLums.push(0.2126 * under[0] + 0.7152 * under[1] + 0.0722 * under[2]);
      }
    }
    const hasToothSample = toothLums.length >= 6;
    const hasGumSample = gumSamples.length >= 10;
    let toothRgb: readonly [number, number, number];
    let toothLum: number;
    if (hasToothSample) {
      const tr = clamp(medianOf(toothRs), 0.10, 0.95);
      const tg = clamp(medianOf(toothGs), 0.09, 0.94);
      const tb = clamp(medianOf(toothBs), 0.08, 0.92);
      toothRgb = [tr, tg, tb];
      toothLum = 0.2126 * tr + 0.7152 * tg + 0.0722 * tb;
    } else {
      const fallbackLum = clamp(Math.max(p75Mouth, p50All * 1.12), 0.28, 0.86);
      toothRgb = [
        clamp(fallbackLum * 1.03, 0.26, 0.90),
        clamp(fallbackLum * 1.00, 0.25, 0.88),
        clamp(fallbackLum * 0.95, 0.23, 0.85),
      ];
      toothLum = fallbackLum;
    }

    const refHighlight = hasToothSample
      ? Math.max(p95Mouth, toothLum * 1.18)
      : p94All;
    const highlightCeiling = clamp(refHighlight * 1.06 + 0.02, Math.max(0.28, toothLum * 1.15), 0.96);
    const exposure = clamp(0.45 + highlightCeiling * 0.55, 0.45, 0.99);
    const blackFloor = clamp(p06Mouth * 0.85, 0.025, 0.14);

    // Sampled oral cavity dark shadow color (warm deep tone matching camera black floor)
    const mouthDark: readonly [number, number, number] = darkCount >= 6
      ? [
          clamp(darkR / darkCount, blackFloor * 0.85, 0.20),
          clamp(darkG / darkCount, blackFloor * 0.60, 0.14),
          clamp(darkB / darkCount, blackFloor * 0.60, 0.15),
        ]
      : [
          clamp(blackFloor * 1.45, 0.05, 0.16),
          clamp(blackFloor * 0.95, 0.035, 0.12),
          clamp(blackFloor * 1.0, 0.04, 0.13),
        ];

    // Prefer a true neutral read from the sclera when eye anchors are available;
    // fall back to gentle perioral skin white balance only on eye-less closeups
    // (such as retracted intraoral photos). Never tint from the patient's teeth.
    const scleraTint = eyeAnchors ? sampleScleraTint(image, imgW, imgH, eyeAnchors) : null;
    let tintR = 1;
    let tintG = 1;
    let tintB = 1;
    let neutralSource: PhotoLighting["neutralSource"] = "none";
    if (scleraTint) {
      [tintR, tintG, tintB] = scleraTint;
      neutralSource = "sclera";
    } else if (wbCount > 16) {
      const avgR = wbR / wbCount;
      const avgG = wbG / wbCount;
      const avgB = wbB / wbCount;
      const neutralR = srgbToLinearChannel(avgR) * 0.82;
      const neutralG = srgbToLinearChannel(avgG) * 1.02;
      const neutralB = srgbToLinearChannel(avgB) * 1.26;
      const lumLin = 0.2126 * neutralR + 0.7152 * neutralG + 0.0722 * neutralB || 1;
      tintR = clamp(1 + (neutralR / lumLin - 1) * 0.30, 0.88, 1.12);
      tintG = clamp(1 + (neutralG / lumLin - 1) * 0.22, 0.92, 1.08);
      tintB = clamp(1 + (neutralB / lumLin - 1) * 0.30, 0.85, 1.15);
      const norm = 0.2126 * tintR + 0.7152 * tintG + 0.0722 * tintB || 1;
      tintR /= norm;
      tintG /= norm;
      tintB /= norm;
      neutralSource = "perioral";
    }
    if (hasToothSample) {
      // The lit half of the enamel: shadowed enamel takes the colour of what shades it.
      const order = toothLums.map((lum, i) => [lum, i] as const).sort((p, q) => q[0] - p[0]);
      const lit = order.slice(0, Math.max(4, order.length >> 1)).map(([, i]) => i)
        .filter((i) => Math.max(toothRs[i]!, toothGs[i]!, toothBs[i]!) < 0.985);
      if (lit.length >= 4) {
        const enamelRgb = [medianOf(lit.map((i) => toothRs[i]!)), medianOf(lit.map((i) => toothGs[i]!)),
          medianOf(lit.map((i) => toothBs[i]!))] as const;
        [tintR, tintG, tintB] = constrainTintToNaturalEnamel([tintR, tintG, tintB], enamelRgb,
          // On a retracted photograph beside a portrait, half way: the shade there is the portrait's, a tooth's
          // colour already, and the enamel's whole hue given to the light as well doubled it (the man's crowns at
          // h 85° beside his teeth at 69°); none of it left the girl's crowns blue-white (h 349° beside her 20°).
          // Where the enamel is near grey (under C* 4) the whole of it: the hue is then given only at that enamel's
          // own small chroma, and teeth that a light shows grey say that a white crown is grey-white in it too.
          // (Less of it there, the red–green rule's light stood: pair 04's retracted crowns came out blue-grey,
          // h 312°, beside its own grey teeth.) On a photograph alone, the whole of it.
          // On a portrait (eyes, no crowns placed on its teeth) the same, from the lit half of its own teeth: its
          // light came from the sclera and the red–green rule alone, and the crowns came out 10–50° pinker than
          // the portrait's own teeth on 8 of 9 paired cases (the girl's h 353° beside her 45°), where the
          // retracted pane of the same case kept within about 12°.
          photoShadeExposureGain({ highlightCeiling }), under === null && !hasEyes ? 0
            : alone ? 1 : 1 - 0.5 * clamp(srgbToLch(under ?? enamelRgb).c / 4, 0, 1));
      }
    }

    const avgLeft = leftCount > 0 ? leftLum / leftCount : p50All;
    const avgRight = rightCount > 0 ? rightLum / rightCount : p50All;
    const balance = (avgRight - avgLeft) / Math.max(0.15, avgLeft + avgRight);
    const keyX = clamp(balance * 1.7 - 0.10, -0.55, 0.55);

    const meanGrad = gradCount > 16 ? gradSum / gradCount : 0.055;
    const sharpnessRatio = clamp(meanGrad / Math.max(0.08, p94All - blackFloor), 0.02, 0.25);
    const fallbackBlurPx = clamp(1.08 - sharpnessRatio * 3.8, 0.38, 1.05);
    const optics = sampleNativeOptics(image, imgW, imgH, minX, maxX, minY, maxY);
    const blurPx = optics?.blurPx ?? fallbackBlurPx;

    const noiseSigma = clamp(optics?.noiseSigma ?? NEUTRAL_LIGHTING.noiseSigma, 0, 0.02);
    const specularPeak = clamp(Math.max(highlightCeiling, optics?.peak ?? highlightCeiling * 1.06), highlightCeiling, 0.99);

    const mucosa = hasGumSample ? gumSamples : lipSamples;
    const medianChannel = (channel: 0 | 1 | 2) => {
      const sorted = mucosa.map((rgb) => rgb[channel]).sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length / 2)]!;
    };
    const tissue = mucosa.length >= 8
      ? srgbToOklch(medianChannel(0), medianChannel(1), medianChannel(2), 1)
      : { l: NEUTRAL_LIGHTING.gumLightness, c: NEUTRAL_LIGHTING.gumChroma, h: NEUTRAL_LIGHTING.gumHue };

    const result: PhotoLighting = Object.freeze({
      tint: temperReflectedRed([tintR, tintG, tintB]),
      neutralSource,
      exposure,
      highlightCeiling,
      specularPeak,
      blackFloor,
      mouthDark,
      toothRgb,
      toothLum,
      hasToothSample,
      hasGumSample,
      keyX,
      blurPx,
      noiseSigma,
      chromaBlurPx: Math.max(blurPx, optics?.chromaBlurPx ?? blurPx),
      chromaNoise: clamp(optics?.chromaNoise ?? 0, 0, 0.02),
      shadeColour: estimateShadeColour(upperMouthPixels.map((p) => [p.r, p.g, p.b] as const)),
      ...(underRead?.neckLight != null ? { neckLight: underRead.neckLight } : {}),
      // Only on a photograph alone, where the crowns stand on the person's own teeth: beside a portrait they lie
      // over them only roughly, and the band read there drew the paired man's incisal third grey.
      ...(alone && underRead?.edgeLight != null ? { edgeLight: underRead.edgeLight } : {}),
      ...(underRead?.neckChroma != null ? { neckChroma: underRead.neckChroma } : {}),
      ...(underRead?.neckHue != null ? { neckHue: underRead.neckHue } : {}),
      ...(underRead?.flashProfile ? { flashProfile: underRead.flashProfile } : {}),
      ...(underRead?.highlightShare != null ? { highlightShare: underRead.highlightShare } : {}),
      gumHue: tissue.h,
      gumLightness: tissue.l,
      gumChroma: tissue.c,
    });
    const canineRead = under && canineOutlines?.length ? enamelUnderCrowns(image, canineOutlines) : null;
    const labOf = (rgb: readonly [number, number, number]) => {
      const { l, c, h } = srgbToLch(neutralizePhotoShade(rgb, result));
      return [l, c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)] as const;
    };
    const ownCanineStep = under && canineRead ? (() => {
      const centre = labOf(under), canine = labOf(canineRead.rgb);
      return [canine[0] - centre[0], canine[1] - centre[1], canine[2] - centre[2]] as const;
    })() : undefined;
    const middle = underRead?.middle ?? null;
    const lowers = under && enamelOutlines?.length ? lowerTeethBelow(image, enamelOutlines) : null;
    // The person's own shade is read from their upper teeth under the design, unless those are not sound
    // natural teeth: an upper row darker AND greyer than the lower front teeth beside it (on one real photo,
    // old crowns and a non-vital central: their clear enamel L* 70.3 C* 12.4 against the lowers' 75.8, 17.2;
    // on none of nine others is the upper row darker than the lowers) is a row of old work, and the lowers' enamel is the
    // person's own colour there.
    const uppersUnsound = !!(under && lowers) && (() => {
      const u = srgbToLch(under!), l = srgbToLch(lowers!);
      return u.l < l.l - 2 && u.c < l.c - 4;
    })();
    const ownFrom = uppersUnsound ? lowers! : under;
    const final = under ? Object.freeze({ ...result, ownEnamel: srgbToLch(neutralizePhotoShade(ownFrom!, result)),
      ...(middle ? { ownTeeth: srgbToLch(neutralizePhotoShade(middle, result)) } : {}),
      ...(lowers ? { ownLowers: srgbToLch(neutralizePhotoShade(lowers, result)) } : {}),
      ...(canineRead?.neckLight != null ? { canineNeckLight: canineRead.neckLight } : {}),
      ...(ownCanineStep ? { ownCanineStep } : {}) }) : result;
    if (perImage.size >= 12) perImage.delete(perImage.keys().next().value!);
    perImage.set(key, { hasEyes, lighting: final });
    return final;
  } catch {
    return NEUTRAL_LIGHTING;
  }
}
