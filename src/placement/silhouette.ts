import type { Point2 } from "../core/frames";
import { cross, dist, dot, lerp, mul, norm, sub } from "../scene/geometry";

const EPSILON = 1e-10;

type Bounds = { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number };
type Edge = { readonly a: Point2; readonly b: Point2; readonly direction: Point2 };
type Triangle = Bounds & { readonly edges: readonly Edge[] };
type ContourEdge = Bounds & Edge & { readonly index: number; paired: boolean };
type Segment = { readonly a: Point2; readonly b: Point2 };
type Interval = { readonly start: number; readonly end: number };

function boundsOf(points: readonly Point2[]): Bounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const { x, y } of points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return { minX, minY, maxX, maxY };
}

function edge(a: Point2, b: Point2): Edge {
  return { a, b, direction: norm(sub(b, a)) };
}

function overlap(a: Bounds, b: Bounds): boolean {
  return a.minX <= b.maxX + EPSILON && a.maxX >= b.minX - EPSILON &&
    a.minY <= b.maxY + EPSILON && a.maxY >= b.minY - EPSILON;
}

/** The interval along a contour segment with triangle coverage on its exterior side. */
function coveredInterval(segment: Edge, triangle: Triangle): Interval | undefined {
  let start = 0;
  let end = 1;
  for (const boundary of triangle.edges) {
    const from = cross(boundary.direction, sub(segment.a, boundary.a));
    const to = cross(boundary.direction, sub(segment.b, boundary.a));
    if (Math.abs(from) <= EPSILON && Math.abs(to) <= EPSILON) {
      if (dot(boundary.direction, segment.direction) > 0) return;
      continue;
    }
    if (from <= 0 && to <= 0) return;
    if (from < 0) start = Math.max(start, from / (from - to));
    if (to < 0) end = Math.min(end, from / (from - to));
    if (end <= start) return;
  }
  return { start, end };
}

function visibleSegments(contour: ContourEdge, triangles: readonly Triangle[]): Segment[] {
  const intervals: Interval[] = [];
  for (const [index, triangle] of triangles.entries()) {
    if (index === contour.index || !overlap(contour, triangle)) continue;
    const interval = coveredInterval(contour, triangle);
    if (interval) intervals.push(interval);
  }
  intervals.sort((a, b) => a.start - b.start);
  const distance = dist(contour.a, contour.b);
  if (distance <= EPSILON) return [];
  const tolerance = EPSILON / distance;
  const segments: Segment[] = [];
  let start = 0;
  for (const interval of intervals) {
    if (interval.start > start + tolerance) {
      segments.push({ a: lerp(contour.a, contour.b, start), b: lerp(contour.a, contour.b, interval.start) });
    }
    start = Math.max(start, interval.end);
  }
  if (start < 1 - tolerance) segments.push({ a: lerp(contour.a, contour.b, start), b: contour.b });
  return segments;
}

function joinSegments(segments: readonly Segment[]): Point2[][] {
  // Collinear projections can produce duplicate segments or a vertex in
  // the middle of another segment. Split at those endpoints before joining.
  const endpoints = segments.flatMap(({ a, b }) => [a, b]);
  const points: Point2[] = [];
  const pointIndex = (point: Point2) => {
    const index = points.findIndex((candidate) => dist(candidate, point) <= EPSILON);
    return index < 0 ? points.push(point) - 1 : index;
  };
  const outgoing = new Map<number, Set<number>>();
  for (const { a, b } of segments) {
    const direction = norm(sub(b, a));
    const length = dist(a, b);
    const splits = endpoints.flatMap((point) => {
      const offset = sub(point, a);
      const along = dot(direction, offset);
      return along > EPSILON && along < length - EPSILON && Math.abs(cross(direction, offset)) <= EPSILON
        ? [along]
        : [];
    }).sort((first, second) => first - second);
    let from = pointIndex(a);
    for (const distance of [...splits, length]) {
      const to = pointIndex(lerp(a, b, distance / length));
      if (from === to) continue;
      const ends = outgoing.get(from) ?? new Set<number>();
      ends.add(to);
      outgoing.set(from, ends);
      from = to;
    }
  }

  const loops: Point2[][] = [];
  for (const [start, ends] of outgoing) {
    while (ends.size > 0) {
      const loop = [points[start]!];
      let from = start;
      let to = ends.values().next().value as number;
      while (outgoing.get(from)?.delete(to) && to !== start) {
        const candidates = outgoing.get(to);
        loop.push(points[to]!);
        if (!candidates?.size) return [];
        // At a shared vertex, follow the exterior of the filled portion.
        const entering = sub(points[to]!, points[from]!);
        from = to;
        let turn = -Infinity;
        for (const candidate of candidates) {
          const leaving = sub(points[candidate]!, points[from]!);
          const angle = Math.atan2(cross(entering, leaving), dot(entering, leaving));
          if (angle > turn) {
            to = candidate;
            turn = angle;
          }
        }
      }
      if (loop.length >= 3) loops.push(loop);
    }
  }
  return loops;
}

/**
 * Boundary of the union of the projected triangles. A projected edge shared
 * by triangles on opposite sides is interior. The remaining contour edges
 * can still be covered by other projected faces, so clip before stitching.
 */
export function projectedSilhouette(points: readonly Point2[], indices: Uint32Array): Point2[][] {
  const { minX, minY, maxX, maxY } = boundsOf(points);
  const scale = Math.max(maxX - minX, maxY - minY);
  if (!(scale > 0) || !Number.isFinite(scale)) return [];
  const origin = { x: minX, y: minY };
  const normalized = points.map((point) => mul(sub(point, origin), 1 / scale));
  const triangles: Triangle[] = [];
  const contours = new Map<number, ContourEdge>();
  for (let i = 0; i < indices.length; i += 3) {
    let [a, b, c] = [indices[i]!, indices[i + 1]!, indices[i + 2]!];
    const p = normalized[a]!;
    const normal = cross(sub(normalized[b]!, p), sub(normalized[c]!, p));
    if (Math.abs(normal) <= EPSILON * EPSILON) continue;
    if (normal < 0) [b, c] = [c, b];
    const vertices = [a, b, c];
    const edges = vertices.map((from, j) => {
      const to = vertices[(j + 1) % 3]!;
      const boundary = edge(normalized[from]!, normalized[to]!);
      const other = contours.get(to * points.length + from);
      if (other) {
        other.paired = true;
      } else {
        const key = from * points.length + to;
        if (!contours.has(key)) {
          contours.set(key, { ...boundary, ...boundsOf([boundary.a, boundary.b]), index: triangles.length, paired: false });
        }
      }
      return boundary;
    });
    triangles.push({ ...boundsOf(vertices.map((index) => normalized[index]!)), edges });
  }
  const segments = [...contours.values()].flatMap((contour) => contour.paired ? [] : visibleSegments(contour, triangles));
  return joinSegments(segments).map((loop) => loop.map(({ x, y }) => ({ x: minX + scale * x, y: minY + scale * y })));
}
