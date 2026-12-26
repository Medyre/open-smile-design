import type { Matrix3 } from "../core/frames";
import type { Photo, Point } from "../core/view";

/**
 * Can the lip outline be shared? Require the *entire* neighbourhood, including
 * both lips and the skin at the corners, to agree in colour after registration.
 * Matching just the teeth says nothing about whether the lips are held away.
 * Reject flat backgrounds and insufficient overlap.
 */
export function sameMouthWindow(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
  if (a.length !== b.length || a.length < 4 * 512) return false;
  let n = 0, sum = 0, squares = 0, error = 0, different = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i + 3]! < 250 || b[i + 3]! < 250) continue;
    const g = a[i + 1]!;
    const d = Math.abs(a[i]! - b[i]!) + Math.abs(g - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!);
    sum += g; squares += g * g;
    error += d;
    if (d > 48) different++;
    n++;
  }
  return n >= 0.85 * (a.length / 4) && squares / n - (sum / n) ** 2 > 16 ** 2
    && error / (3 * n) < 5 && different / n < 0.04;
}

/** Two local photographs, already matched. Compare a small window in portrait
 * pixels once on opening. Return the shift of the upper crease in portrait
 * pixels (zero if the line stays) or null for a different photograph. */
export async function measurePortraitDetail(
  portrait: Photo, detail: Photo, upper: Matrix3, opening: readonly Point[], signal: AbortSignal,
): Promise<number | null> {
  if (opening.length < 3) return null;
  const xs = opening.map(p => p.x), ys = opening.map(p => p.y);
  const span = Math.max(...xs) - Math.min(...xs), height = Math.max(...ys) - Math.min(...ys);
  if (!(span >= 30 && height > 3 && height < span)) return null;
  // Inspect the opening and the bands immediately outside it. A large
  // area of unrelated cheek or chin can fall outside a tightly framed
  // close-up even when both lips are present.
  const padX = 0.06 * span, padY = 0.12 * span;
  const x = Math.min(...xs) - padX, y = Math.min(...ys) - padY;
  const k = Math.min(1, 160 / span);
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(k * (span + 2 * padX));
  canvas.height = Math.ceil(k * (height + 2 * padY));
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) return null;
  const sample = async (photo: Photo, transform?: Matrix3) => {
    const image = new Image();
    image.src = photo.url;
    await image.decode();
    signal.throwIfAborted();
    g.resetTransform();
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.setTransform(k, 0, 0, k, -x * k, -y * k);
    if (transform) g.transform(transform[0], transform[3], transform[1], transform[4], transform[2], transform[5]);
    g.drawImage(image, 0, 0);
    return g.getImageData(0, 0, canvas.width, canvas.height).data;
  };
  try {
    const full = await sample(portrait), close = await sample(detail, upper);
    return sameMouthWindow(full, close) ? upperCrease(close, canvas.width, x, y, k, opening) : null;
  } catch {
    signal.throwIfAborted();
    return null;
  } finally {
    canvas.width = canvas.height = 0;
  }
}

/**
 * The portrait's detector can trace the lower edge of the shadow cast by
 * the upper lip instead of the crease itself. On a matching close-up look
 * for that crease in the photograph, within a tenth of the opening. Require
 * several columns to agree. This is only for the detected outline.
 */
function upperCrease(pixels: Uint8ClampedArray, width: number, originX: number, originY: number,
  k: number, opening: readonly Point[]): number {
  const xs = opening.map(p => p.x), ys = opening.map(p => p.y);
  const left = Math.min(...xs), top = Math.min(...ys);
  const span = Math.max(...xs) - left, height = Math.max(...ys) - top;
  const radius = Math.floor(k * span * 0.03);
  const above = Math.floor(k * height * 0.11);
  if (above < 2 || !radius) return 0;
  const shifts: number[] = [];
  for (const pt of opening) {
    if (pt.y > top + 0.45 * height || Math.abs((pt.x - left) / span - 0.5) > 0.4) continue;
    const x = Math.floor(k * (pt.x - originX)), y = Math.floor(k * (pt.y - originY));
    if (y < above + 2 || x < radius || x + radius >= width) continue;
    const green = (row: number) => {
      let g = 0;
      for (let col = x - radius; col <= x + radius; col++) g += pixels[4 * (row * width + col) + 1]!;
      return g / (2 * radius + 1);
    };
    const start = green(y);
    let best = start, shift = 0;
    for (let d = 1; d <= above; d++) {
      const value = green(y - d);
      if (value < best) { best = value; shift = d; }
    }
    if (start - best > 8 && green(y - shift - 2) > best) shifts.push(shift);
  }
  if (shifts.length < 3) return 0;
  return shifts.sort((a, b) => a - b)[shifts.length >> 1]! / k;
}
