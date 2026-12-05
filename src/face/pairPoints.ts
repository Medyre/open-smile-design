import type { Point2 } from "../core/frames";

/**
 * Two frontal photographs of the same teeth differ by size, turn and place.
 * p ↦ [a −b; b a]·p + (x, y).
 */
export type Similarity = { readonly a: number; readonly b: number; readonly x: number; readonly y: number };
export type Link = { readonly from: Point2; readonly to: Point2 };

/** Least squares over two or more links; null when the points coincide. */
export function fitSimilarity(links: readonly Link[]): Similarity | null {
  const n = links.length;
  if (n < 2) return null;
  let fx = 0,
    fy = 0,
    tx = 0,
    ty = 0;
  for (const { from, to } of links) {
    fx += from.x / n;
    fy += from.y / n;
    tx += to.x / n;
    ty += to.y / n;
  }
  let variance = 0,
    dot = 0,
    cross = 0;
  for (const { from, to } of links) {
    const x = from.x - fx,
      y = from.y - fy,
      u = to.x - tx,
      v = to.y - ty;
    variance += x * x + y * y;
    dot += x * u + y * v;
    cross += x * v - y * u;
  }
  if (!(variance > 1e-9)) return null;
  const a = dot / variance,
    b = cross / variance;
  if (!(a * a + b * b > 1e-12)) return null;
  return { a, b, x: tx - a * fx + b * fy, y: ty - b * fx - a * fy };
}

export function applySimilarity(t: Similarity, p: Point2): Point2 {
  return { x: t.a * p.x - t.b * p.y + t.x, y: t.b * p.x + t.a * p.y + t.y };
}

export function invertSimilarity(t: Similarity): Similarity {
  const d = t.a * t.a + t.b * t.b,
    a = t.a / d,
    b = -t.b / d;
  return { a, b, x: -(a * t.x - b * t.y), y: -(b * t.x + a * t.y) };
}

/** Row-major 3×3 of the same map, and back. */
export function similarityOfMatrix(m: readonly number[]): Similarity {
  return { a: m[0]!, b: m[3]!, x: m[2]!, y: m[5]! };
}

/**
 * The one link the others contradict, or null. It is the link whose removal
 * leaves the rest in agreement while it stays far from where they put it.
 */
export function oddLink(links: readonly Link[]): number | null {
  if (links.length < 4) return null;
  const error = (t: Similarity, link: Link) => {
    const p = applySimilarity(t, link.from);
    return Math.hypot(p.x - link.to.x, p.y - link.to.y);
  };
  const all = fitSimilarity(links);
  if (!all) return null;
  const n = links.length;
  const cx = links.reduce((s, l) => s + l.to.x, 0) / n,
    cy = links.reduce((s, l) => s + l.to.y, 0) / n;
  const spread = Math.sqrt(links.reduce((s, l) => s + (l.to.x - cx) ** 2 + (l.to.y - cy) ** 2, 0) / n);
  let worst = -1,
    worstError = 0,
    restOfWorst = 0;
  for (let i = 0; i < n; i++) {
    const rest = links.filter((_, j) => j !== i);
    const t = fitSimilarity(rest);
    if (!t) continue;
    const own = error(t, links[i]!);
    if (own > worstError) {
      worst = i;
      worstError = own;
      restOfWorst = Math.max(...rest.map((link) => error(t, link)));
    }
  }
  // Two photographs taken from different heights never agree to the last pixel across the arch. A point is odd
  // when it is off by about a third of a central incisor (on five points across the front teeth) and the rest agree.
  return worst !== -1 && worstError > Math.max(2, 0.22 * spread) && worstError > 3 * restOfWorst ? worst : null;
}

/** A few of many: the ends first, then whichever lies farthest from those already taken. */
export function spreadSubset<T>(items: readonly T[], at: (item: T) => Point2, count: number): T[] {
  if (items.length <= count) return [...items];
  const points = items.map(at);
  const taken: number[] = [];
  const take = (pick: (i: number) => number) => {
    let best = -1,
      bestValue = -Infinity;
    for (let i = 0; i < points.length; i++) {
      if (taken.includes(i)) continue;
      const value = pick(i);
      if (value > bestValue) {
        best = i;
        bestValue = value;
      }
    }
    if (best !== -1) taken.push(best);
  };
  take((i) => -points[i]!.x);
  take((i) => points[i]!.x);
  while (taken.length < count)
    take((i) => Math.min(...taken.map((j) => Math.hypot(points[i]!.x - points[j]!.x, points[i]!.y - points[j]!.y))));
  return taken.sort((a, b) => points[a]!.x - points[b]!.x).map((i) => items[i]!);
}

/** Brightness of a photograph on its own sample grid; `scale` is samples per photo pixel. */
export type Luma = {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly data: Float32Array;
};

export function lumaOf(rgba: Uint8ClampedArray, width: number, height: number, scale = 1): Luma {
  const data = new Float32Array(width * height);
  for (let i = 0, k = 0; i < data.length; i++, k += 4)
    data[i] = 0.3 * rgba[k]! + 0.6 * rgba[k + 1]! + 0.1 * rgba[k + 2]!;
  return { width, height, scale, data };
}

/** Brightness at a photo point, averaged over `reach` photo pixels each way; NaN outside the picture. */
function lumaAt(image: Luma, p: Point2, reach: number): number {
  const taps = reach * image.scale > 0.75 ? 3 : 1;
  let sum = 0;
  for (let j = 0; j < taps; j++)
    for (let i = 0; i < taps; i++) {
      const x = (p.x + (taps === 1 ? 0 : ((i - 1) * reach * 2) / 3)) * image.scale - 0.5,
        y = (p.y + (taps === 1 ? 0 : ((j - 1) * reach * 2) / 3)) * image.scale - 0.5;
      const x0 = Math.floor(x),
        y0 = Math.floor(y);
      if (x0 < 0 || y0 < 0 || x0 + 1 >= image.width || y0 + 1 >= image.height) return NaN;
      const tx = x - x0,
        ty = y - y0,
        k = y0 * image.width + x0;
      sum +=
        (image.data[k]! * (1 - tx) + image.data[k + 1]! * tx) * (1 - ty) +
        (image.data[k + image.width]! * (1 - tx) + image.data[k + image.width + 1]! * tx) * ty;
    }
  return sum / (taps * taps);
}

const GRID = 8; // 17 × 17 samples

/**
 * Where the detail around `point` of one photograph lies in the other, near
 * where `toFromFrom` already puts it: the surroundings are compared at shifts
 * of up to `reach` (pixels of the second photograph), each over `radius`.
 * Returns null where the two photographs show nothing in common there.
 */
export function refineMatch(
  from: Luma,
  to: Luma,
  toFromFrom: Similarity,
  point: Point2,
  radius: number,
  reach: number,
): { point: Point2; score: number } | null {
  const centre = applySimilarity(toFromFrom, point);
  const back = invertSimilarity(toFromFrom);
  const magnification = Math.hypot(back.a, back.b); // first-photo pixels per second-photo pixel
  const step = radius / GRID;
  if (!(step > 0) || !(reach >= 0)) return null;
  const size = 2 * GRID + 1,
    patch = new Float32Array(size * size);
  let mean = 0;
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const v = lumaAt(
        from,
        applySimilarity(back, { x: centre.x + (i - GRID) * step, y: centre.y + (j - GRID) * step }),
        (step * magnification) / 2,
      );
      if (Number.isNaN(v)) return null;
      patch[j * size + i] = v;
      mean += v / patch.length;
    }
  let energy = 0;
  for (let k = 0; k < patch.length; k++) {
    patch[k] = patch[k]! - mean;
    energy += patch[k]! ** 2;
  }
  // A flat surface says nothing about where it is.
  if (energy < patch.length * 9) return null;
  const move = Math.max(0.5, Math.min(step, 1 / to.scale));
  const steps = Math.min(24, Math.ceil(reach / move));
  const other = new Float32Array(patch.length);
  let best = { dx: 0, dy: 0, score: -1, merit: -Infinity };
  let unmoved = -1;
  for (let sy = -steps; sy <= steps; sy++)
    for (let sx = -steps; sx <= steps; sx++) {
      const dx = sx * move,
        dy = sy * move;
      if (dx * dx + dy * dy > reach * reach + 1e-9) continue;
      let sum = 0,
        outside = false;
      for (let j = 0; j < size && !outside; j++)
        for (let i = 0; i < size; i++) {
          const v = lumaAt(to, { x: centre.x + dx + (i - GRID) * step, y: centre.y + dy + (j - GRID) * step }, step / 2);
          if (Number.isNaN(v)) {
            outside = true;
            break;
          }
          other[j * size + i] = v;
          sum += v;
        }
      if (outside) continue;
      const avg = sum / other.length;
      let dot = 0,
        mag = 0;
      for (let k = 0; k < other.length; k++) {
        const v = other[k]! - avg;
        dot += patch[k]! * v;
        mag += v * v;
      }
      const score = mag > 0 ? dot / Math.sqrt(energy * mag) : -1;
      if (sx === 0 && sy === 0) unmoved = score;
      // Among equals the nearer place is the likelier one.
      const merit = score - 0.08 * ((dx * dx + dy * dy) / Math.max(reach * reach, 1e-9));
      if (merit > best.merit) best = { dx, dy, score, merit };
    }
  if (best.score < 0.6 || best.score < unmoved + 0.03) {
    return unmoved >= 0.6 ? { point: centre, score: unmoved } : null;
  }
  return { point: { x: centre.x + best.dx, y: centre.y + best.dy }, score: best.score };
}
