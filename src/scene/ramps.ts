/**
 * Colour ramps made once and kept: canvases of 256 steps the 2D teeth and the shading of the mouth draw from.
 */
import { oklchToRgb, type Oklch } from "./colors";

export const RAMP = 256;

export const ramps = new Map<string, HTMLCanvasElement>();

/**
 * A 1 × 256 image of colour stops interpolated here, in straight alpha;
 * drawn stretched with bilinear filtering it has no visible steps.
 */
export function ramp(stops: readonly (readonly [number, Oklch, number])[]): HTMLCanvasElement | null {
  const key = JSON.stringify(stops);
  const hit = ramps.get(key);
  if (hit) return hit;
  const c = document.createElement("canvas");
  c.width = 1;
  c.height = RAMP;
  const t = c.getContext("2d");
  if (!t) return null;
  const img = t.createImageData(1, RAMP);
  const rgb = stops.map(([, o]) => oklchToRgb(o));
  for (let y = 0; y < RAMP; y++) {
    const at = y / (RAMP - 1);
    let i = 0;
    while (i < stops.length - 2 && at > stops[i + 1]![0]) i++;
    const [t0, , a0] = stops[i]!;
    const [t1, , a1] = stops[i + 1]!;
    const k = t1 > t0 ? Math.max(0, Math.min(1, (at - t0) / (t1 - t0))) : 0;
    const c0 = rgb[i]!;
    const c1 = rgb[i + 1]!;
    const w0 = a0 * (1 - k);
    const w1 = a1 * k;
    const w = w0 + w1 || 1;
    img.data[y * 4] = Math.round((c0.r * w0 + c1.r * w1) / w);
    img.data[y * 4 + 1] = Math.round((c0.g * w0 + c1.g * w1) / w);
    img.data[y * 4 + 2] = Math.round((c0.b * w0 + c1.b * w1) / w);
    img.data[y * 4 + 3] = Math.round((a0 + (a1 - a0) * k) * 255);
  }
  t.putImageData(img, 0, 0);
  if (ramps.size > 64) ramps.clear();
  ramps.set(key, c);
  return c;
}
