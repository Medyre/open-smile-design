import type { Point2, Point3 } from "../core/frames";
import { ScanFormatError, type ScanTriangles } from "./mesh";

function turn(a: Point2, b: Point2, c: Point2): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function projectFace(vertices: readonly number[], positions: Float64Array): Point2[] {
  const origin = 3 * vertices[0]!;
  const points: Point3[] = vertices.map((vertex) => ({
    x: positions[3 * vertex]! - positions[origin]!,
    y: positions[3 * vertex + 1]! - positions[origin + 1]!,
    z: positions[3 * vertex + 2]! - positions[origin + 2]!,
  }));
  const normal = { x: 0, y: 0, z: 0 };
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    normal.x += a.y * b.z - a.z * b.y;
    normal.y += a.z * b.x - a.x * b.z;
    normal.z += a.x * b.y - a.y * b.x;
  }
  const x = Math.abs(normal.x);
  const y = Math.abs(normal.y);
  const z = Math.abs(normal.z);
  const largest = Math.max(x, y, z);
  if (!Number.isFinite(largest) || largest === 0) {
    throw new ScanFormatError("A scan polygon has no valid projection");
  }
  if (x === largest) return points.map((p) => ({ x: p.y, y: p.z }));
  if (y === largest) return points.map((p) => ({ x: p.z, y: p.x }));
  return points;
}

function withinSegment(a: Point2, b: Point2, p: Point2): boolean {
  return p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x) &&
    p.y >= Math.min(a.y, b.y) && p.y <= Math.max(a.y, b.y);
}

function segmentsIntersect(a: Point2, b: Point2, c: Point2, d: Point2): boolean {
  const ac = turn(a, b, c);
  const ad = turn(a, b, d);
  const ca = turn(c, d, a);
  const cb = turn(c, d, b);
  if (ac === 0 && withinSegment(a, b, c)) return true;
  if (ad === 0 && withinSegment(a, b, d)) return true;
  if (ca === 0 && withinSegment(c, d, a)) return true;
  if (cb === 0 && withinSegment(c, d, b)) return true;
  return Math.sign(ac) * Math.sign(ad) < 0 && Math.sign(ca) * Math.sign(cb) < 0;
}

/** Ear clipping preserves face winding and handles simple concave polygons. */
export function addFace(triangles: ScanTriangles, vertices: readonly number[], positions: Float64Array): void {
  if (vertices.length === 3) {
    triangles.add(vertices[0]!, vertices[1]!, vertices[2]!);
    return;
  }
  const points = projectFace(vertices, positions);
  const remaining = points.map((_, i) => i);
  let twiceArea = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    twiceArea += a.x * b.y - a.y * b.x;
    if (a.x === b.x && a.y === b.y) throw new ScanFormatError("A scan polygon has a repeated point");
    for (let j = i + 2; j < points.length; j++) {
      if (i === 0 && j === points.length - 1) continue;
      if (segmentsIntersect(a, b, points[j]!, points[(j + 1) % points.length]!)) {
        throw new ScanFormatError("A scan polygon crosses itself");
      }
    }
  }

  const winding = Math.sign(twiceArea);
  while (remaining.length > 3) {
    const ear = remaining.findIndex((current, i) => {
      const before = remaining[(i + remaining.length - 1) % remaining.length]!;
      const after = remaining[(i + 1) % remaining.length]!;
      const a = points[before]!;
      const b = points[current]!;
      const c = points[after]!;
      if (!(winding * turn(a, b, c) > 0)) return false;
      return remaining.every((other) => {
        if (other === before || other === current || other === after) return true;
        const p = points[other]!;
        return winding * turn(a, b, p) < 0 || winding * turn(b, c, p) < 0 || winding * turn(c, a, p) < 0;
      });
    });
    if (ear < 0) throw new ScanFormatError("A scan polygon cannot be triangulated");
    const before = remaining[(ear + remaining.length - 1) % remaining.length]!;
    const after = remaining[(ear + 1) % remaining.length]!;
    triangles.add(vertices[before]!, vertices[remaining[ear]!]!, vertices[after]!);
    remaining.splice(ear, 1);
  }
  triangles.add(vertices[remaining[0]!]!, vertices[remaining[1]!]!, vertices[remaining[2]!]!);
}
