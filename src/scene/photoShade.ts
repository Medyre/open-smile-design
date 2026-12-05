import { encodeLch, shadeLch, srgbToLch } from "../core/shade";
import type { Point, ToothShade, ViewPlan } from "../core/view";
import type { PhotoImage } from "./paint";
import { neutralizePhotoShade, type PhotoLighting } from "./photoLight";
import { labToLinear, linearToLab } from "./restorationOptics";

/**
 * The eyedropper takes a circle of the tooth, not a pixel: 1.5 mm in radius, about what a dentist samples on the
 * middle third of a central (some 8.5 × 3.5 mm), the same on the tooth at any zoom.
 */
export const PICK_RADIUS_MM = 1.5;

/** Width of an average upper central incisor, mm: the photograph's scale where nothing measured it. */
const CENTRAL_WIDTH_MM = 8.6;

/**
 * The eyedropper's radius in photo pixels: from the photograph's scale where it has one, else from the width of
 * a central as the design draws it (an average central's), else a share of the photograph.
 */
export function pickRadiusPx(plan: Pick<ViewPlan, "mmPerPx" | "teeth">, size: { readonly w: number; readonly h: number }): number {
  let mmPerPx = plan.mmPerPx !== null && plan.mmPerPx > 0 ? plan.mmPerPx : null;
  if (mmPerPx === null) {
    for (const fdi of [11, 21]) {
      const outline = plan.teeth.find((t) => t.fdi === fdi)?.outline;
      if (!outline || outline.length < 3) continue;
      const xs = outline.map((p) => p.x);
      const width = Math.max(...xs) - Math.min(...xs);
      if (width > 0) { mmPerPx = CENTRAL_WIDTH_MM / width; break; }
    }
  }
  const fallback = Math.min(size.w, size.h) * 0.012;
  return Math.max(2, mmPerPx !== null ? PICK_RADIUS_MM / mmPerPx : fallback);
}

/**
 * The colour of a circle of enamel, robust against what a real tooth carries in it: the wet highlights and the
 * clipped glare are left out, and so are the dark lines (a crack, an embrasure, the edge of the next tooth) and
 * any gum or lip the circle reaches. What is left is a trimmed mean in CIELAB: the pixels within a band of
 * lightness round their median (8 L* under it, 6 over it, highlights being brighter than cracks are dark), the
 * lightest and darkest tenth of those dropped. Returns sRGB 0..1, or null where too little enamel is left.
 */
export function enamelOfCircle(
  rgba: Uint8ClampedArray, width: number, height: number, centre: Point, radius: number,
): readonly [number, number, number] | null {
  const dec = (v: number) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
  const labs: [number, number, number][] = [];
  let seen = 0;
  const r2 = radius * radius;
  const x0 = Math.max(0, Math.floor(centre.x - radius)), x1 = Math.min(width - 1, Math.ceil(centre.x + radius));
  const y0 = Math.max(0, Math.floor(centre.y - radius)), y1 = Math.min(height - 1, Math.ceil(centre.y + radius));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if ((x - centre.x) ** 2 + (y - centre.y) ** 2 > r2) continue;
      const o = (y * width + x) * 4;
      if (rgba[o + 3]! < 230) continue;
      seen++;
      const r = rgba[o]!, g = rgba[o + 1]!, b = rgba[o + 2]!;
      // Clipped glare, white in every channel: the camera recorded no colour there. (One channel at its top is
      // common on a light tooth under a flash, the red as a rule, and is the tooth's colour as the photo has it.)
      if (Math.min(r, g, b) >= 248) continue;
      const lab = linearToLab([dec(r), dec(g), dec(b)]);
      const c = Math.hypot(lab[1], lab[2]);
      const h = ((Math.atan2(lab[2], lab[1]) * 180) / Math.PI + 360) % 360;
      // Gum, lip and the red of the mouth: no tooth is that red or that saturated.
      if (c > 48 || (c > 10 && (h < 50 || h > 145))) continue;
      labs.push(lab);
    }
  }
  if (labs.length < Math.max(5, 0.15 * seen)) return null;
  labs.sort((p, q) => p[0] - q[0]);
  const median = labs[labs.length >> 1]![0];
  const band = labs.filter((p) => p[0] >= median - 8 && p[0] <= median + 6);
  const trim = Math.floor(band.length * 0.1);
  const kept = band.slice(trim, band.length - trim);
  if (!kept.length) return null;
  const mean = kept.reduce((s, p) => [s[0] + p[0], s[1] + p[1], s[2] + p[2]], [0, 0, 0]).map((v) => v / kept.length);
  const enc = (v: number) => { const x = Math.max(0, Math.min(1, v)); return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055; };
  const lin = labToLinear(mean[0]!, mean[1]!, mean[2]!);
  return [enc(lin[0]), enc(lin[1]), enc(lin[2])];
}

/** The shade of a circle of enamel on the photo, its light divided out; null where it is no tooth. */
export function shadeFromPhotoPatch(
  rgba: Uint8ClampedArray, width: number, height: number, centre: Point, radius: number, lighting?: PhotoLighting,
): ToothShade | null {
  const rgb = enamelOfCircle(rgba, width, height, centre, radius);
  if (!rgb) return null;
  const sample = srgbToLch(rgb);
  // Near-neutral pixels have an unstable hue. A saturated pink or a deep
  // shadow is better resampled on the body of the tooth.
  if (sample.l < 45 || sample.c > 48 || (sample.c > 8 && (sample.h < 48 || sample.h > 145))) return null;
  const lch = srgbToLch(neutralizePhotoShade(rgb, lighting));
  return encodeLch(lch.c < 2 ? { ...lch, h: shadeLch(null).h } : lch);
}

/** The pixels round a point of the photograph (level zero, the scene's upright coordinates), and where the point is in them. */
export function readCircle(image: PhotoImage | null, point: Point, radius: number):
  { readonly rgba: Uint8ClampedArray; readonly width: number; readonly height: number; readonly centre: Point } | null {
  if (!image || !image.levels[0] || point.x < 0 || point.y < 0 || point.x >= image.w || point.y >= image.h) return null;
  const left = Math.max(0, Math.floor(point.x - radius)), top = Math.max(0, Math.floor(point.y - radius));
  const width = Math.min(image.w, Math.ceil(point.x + radius) + 1) - left;
  const height = Math.min(image.h, Math.ceil(point.y + radius) + 1) - top;
  if (width < 1 || height < 1) return null;
  circleCanvas ??= document.createElement("canvas");
  circleCanvas.width = width;
  circleCanvas.height = height;
  const context = circleCanvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(image.levels[0], left, top, width, height, 0, 0, width, height);
  return { rgba: context.getImageData(0, 0, width, height).data, width, height, centre: { x: point.x - left, y: point.y - top } };
}
let circleCanvas: HTMLCanvasElement | null = null;

/** The shade of the circle the eyedropper shows round `point` (photo pixels, radius in photo pixels), from level zero. */
export function samplePhotoShade(image: PhotoImage | null, point: Point, lighting: PhotoLighting, radius = 6): ToothShade | null {
  const circle = readCircle(image, point, radius);
  return circle ? shadeFromPhotoPatch(circle.rgba, circle.width, circle.height, circle.centre, radius, lighting) : null;
}
