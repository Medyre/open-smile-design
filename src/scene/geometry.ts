/**
 * Plain 2D geometry of the scene: smooth curves through points, sampling,
 * distances, polygons. No DOM, no React; every function is pure.
 */
import type { Point } from "../core/view";

export type Vec = Point;

export const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (a: Point, k: number): Point => ({ x: a.x * k, y: a.y * k });
export const dot = (a: Point, b: Point): number => a.x * b.x + a.y * b.y;
export const cross = (a: Point, b: Point): number => a.x * b.y - a.y * b.x;
export const len = (a: Point): number => Math.hypot(a.x, a.y);
export const dist = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
export const lerp = (a: Point, b: Point, t: number): Point => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});
export const norm = (a: Point): Point => {
  const l = len(a);
  return l > 1e-12 ? { x: a.x / l, y: a.y / l } : { x: 0, y: 0 };
};
/** Rotated a quarter turn: (x, y) → (−y, x). */
export const perp = (a: Point): Point => ({ x: -a.y, y: a.x });
export const rotate = (p: Point, about: Point, angle: number): Point => {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const dx = p.x - about.x;
  const dy = p.y - about.y;
  return { x: about.x + dx * c - dy * s, y: about.y + dx * s + dy * c };
};

/** One cubic Bézier segment. */
export type Cubic = { readonly p0: Point; readonly c1: Point; readonly c2: Point; readonly p3: Point };

/**
 * A smooth curve through every point: centripetal Catmull–Rom (α = 0.5, no
 * loops or overshoot on uneven spacing), returned as cubic Béziers so that
 * SVG and canvas draw it exactly. Two points give one straight segment.
 */
export function curveThrough(points: readonly Point[], closed: boolean): Cubic[] {
  const n = points.length;
  if (n < 2) return [];
  if (n === 2 && !closed) {
    const [a, b] = points as [Point, Point];
    return [{ p0: a, c1: lerp(a, b, 1 / 3), c2: lerp(a, b, 2 / 3), p3: b }];
  }
  const at = (i: number): Point => {
    if (closed) return points[((i % n) + n) % n]!;
    if (i < 0) return sub(mul(points[0]!, 2), points[1]!);
    if (i >= n) return sub(mul(points[n - 1]!, 2), points[n - 2]!);
    return points[i]!;
  };
  const segments = closed ? n : n - 1;
  const out: Cubic[] = [];
  for (let i = 0; i < segments; i++) {
    const p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = at(i + 2);
    out.push(catmullRomSegment(p0, p1, p2, p3));
  }
  return out;
}

function catmullRomSegment(p0: Point, p1: Point, p2: Point, p3: Point): Cubic {
  const a = 0.5;
  const d1 = Math.pow(dist(p0, p1), a);
  const d2 = Math.pow(dist(p1, p2), a);
  const d3 = Math.pow(dist(p2, p3), a);
  const d1s = d1 * d1;
  const d2s = d2 * d2;
  const d3s = d3 * d3;
  let c1: Point;
  let c2: Point;
  if (d1 < 1e-9 || d2 < 1e-9) c1 = p1;
  else {
    const k = 3 * d1 * (d1 + d2);
    const m = 2 * d1s + 3 * d1 * d2 + d2s;
    c1 = { x: (d1s * p2.x - d2s * p0.x + m * p1.x) / k, y: (d1s * p2.y - d2s * p0.y + m * p1.y) / k };
  }
  if (d3 < 1e-9 || d2 < 1e-9) c2 = p2;
  else {
    const k = 3 * d3 * (d3 + d2);
    const m = 2 * d3s + 3 * d3 * d2 + d2s;
    c2 = { x: (d3s * p1.x - d2s * p3.x + m * p2.x) / k, y: (d3s * p1.y - d2s * p3.y + m * p2.y) / k };
  }
  return { p0: p1, c1, c2, p3: p2 };
}

export function cubicAt(c: Cubic, t: number): Point {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const d = 3 * u * t * t;
  const e = t * t * t;
  return {
    x: a * c.p0.x + b * c.c1.x + d * c.c2.x + e * c.p3.x,
    y: a * c.p0.y + b * c.c1.y + d * c.c2.y + e * c.p3.y,
  };
}

/** The curve as a polyline, `perSegment` steps per Bézier. */
export function sampleCurve(cubics: readonly Cubic[], perSegment = 12): Point[] {
  const out: Point[] = [];
  cubics.forEach((c, i) => {
    for (let s = i === 0 ? 0 : 1; s <= perSegment; s++) out.push(cubicAt(c, s / perSegment));
  });
  return out;
}

/** SVG path data for Béziers already in the target frame. */
export function pathData(cubics: readonly Cubic[], closed: boolean, map: (p: Point) => Point = (p) => p): string {
  if (cubics.length === 0) return "";
  const f = (p: Point) => {
    const q = map(p);
    return `${round2(q.x)} ${round2(q.y)}`;
  };
  let d = `M${f(cubics[0]!.p0)}`;
  for (const c of cubics) d += `C${f(c.c1)} ${f(c.c2)} ${f(c.p3)}`;
  return closed ? d + "Z" : d;
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/** Distance from p to the segment ab, and the parameter of the nearest point. */
export function distToSegment(p: Point, a: Point, b: Point): { d: number; t: number } {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  const t = l2 < 1e-12 ? 0 : Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2));
  return { d: dist(p, lerp(a, b, t)), t };
}

/** Distance from p to a polyline (closed: the last point joins the first). */
export function distToPolyline(p: Point, pts: readonly Point[], closed: boolean): { d: number; index: number; t: number } {
  let best = { d: Infinity, index: -1, t: 0 };
  const n = pts.length;
  const m = closed ? n : n - 1;
  for (let i = 0; i < m; i++) {
    const r = distToSegment(p, pts[i]!, pts[(i + 1) % n]!);
    if (r.d < best.d) best = { d: r.d, index: i, t: r.t };
  }
  return best;
}

/** Even–odd point-in-polygon. */
export function pointInPolygon(p: Point, poly: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Signed area (positive when clockwise in a y-down frame) and area centroid. */
export function polygonCentroid(poly: readonly Point[]): { area: number; c: Point } {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const p = poly[j]!;
    const q = poly[i]!;
    const f = p.x * q.y - q.x * p.y;
    a += f;
    cx += (p.x + q.x) * f;
    cy += (p.y + q.y) * f;
  }
  a /= 2;
  if (Math.abs(a) < 1e-9) {
    const m = poly.reduce((s, p) => add(s, p), { x: 0, y: 0 });
    return { area: 0, c: mul(m, 1 / Math.max(1, poly.length)) };
  }
  return { area: a, c: { x: cx / (6 * a), y: cy / (6 * a) } };
}

export type Rect = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };

/**
 * The infinite line through a and b clipped to a rectangle (Liang–Barsky).
 * Null when the line misses it or a = b.
 */
export function lineAcrossRect(a: Point, b: Point, r: Rect): [Point, Point] | null {
  const d = sub(b, a);
  if (len(d) < 1e-9) return null;
  let t0 = -Infinity;
  let t1 = Infinity;
  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-12) return q >= 0;
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
    return true;
  };
  if (
    !clip(-d.x, a.x - r.x) ||
    !clip(d.x, r.x + r.w - a.x) ||
    !clip(-d.y, a.y - r.y) ||
    !clip(d.y, r.y + r.h - a.y)
  )
    return null;
  if (!(t0 <= t1) || !Number.isFinite(t0) || !Number.isFinite(t1)) return null;
  return [add(a, mul(d, t0)), add(a, mul(d, t1))];
}

/** Reflection of p across the line through a and b. */
export function reflect(p: Point, a: Point, b: Point): Point {
  const u = norm(sub(b, a));
  const ap = sub(p, a);
  const along = mul(u, dot(ap, u));
  const across = sub(ap, along);
  return sub(add(a, along), across);
}

/** Reflection of a direction (no translation) across a line with direction `axis`. */
export function reflectVector(v: Point, axis: Point): Point {
  const u = norm(axis);
  const along = mul(u, dot(v, u));
  return sub(mul(along, 2), v);
}
