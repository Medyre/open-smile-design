import { describe, expect, it } from "vitest";
import { cubicAt, curveThrough, distToPolyline, lineAcrossRect, pathData, pointInPolygon, polygonCentroid, reflect, sampleCurve } from "./geometry";

describe("curveThrough", () => {
  it("passes through every point, open and closed", () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 10, y: 5 },
      { x: 30, y: 2 },
      { x: 31, y: 40 },
    ];
    const open = curveThrough(pts, false);
    expect(open).toHaveLength(3);
    open.forEach((c, i) => {
      expect(c.p0).toEqual(pts[i]);
      expect(c.p3).toEqual(pts[i + 1]);
    });
    const closed = curveThrough(pts, true);
    expect(closed).toHaveLength(4);
    expect(closed[3]!.p3).toEqual(pts[0]);
  });

  it("two points make a straight segment", () => {
    const [c] = curveThrough([{ x: 0, y: 0 }, { x: 9, y: 3 }], false);
    const mid = cubicAt(c!, 0.5);
    expect(mid.x).toBeCloseTo(4.5);
    expect(mid.y).toBeCloseTo(1.5);
  });

  it("does not overshoot on very uneven spacing (centripetal)", () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1.2, y: 0 },
      { x: 100, y: 0 },
    ];
    for (const p of sampleCurve(curveThrough(pts, false), 20)) {
      expect(p.x).toBeGreaterThanOrEqual(-1e-9);
      expect(p.x).toBeLessThanOrEqual(100 + 1e-9);
      expect(Math.abs(p.y)).toBeLessThan(1e-9);
    }
  });

  it("writes SVG path data", () => {
    const d = pathData(curveThrough([{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 0 }], true), true);
    expect(d.startsWith("M0 0C")).toBe(true);
    expect(d.endsWith("Z")).toBe(true);
  });
});

describe("polygons", () => {
  const square = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 10 },
    { x: 0, y: 10 },
  ];
  it("point in polygon", () => {
    expect(pointInPolygon({ x: 5, y: 5 }, square)).toBe(true);
    expect(pointInPolygon({ x: 15, y: 5 }, square)).toBe(false);
  });
  it("centroid and area", () => {
    const { area, c } = polygonCentroid(square);
    expect(Math.abs(area)).toBeCloseTo(100);
    expect(c.x).toBeCloseTo(5);
    expect(c.y).toBeCloseTo(5);
  });
  it("distance to a polyline", () => {
    expect(distToPolyline({ x: 5, y: -3 }, square, true).d).toBeCloseTo(3);
    expect(distToPolyline({ x: -2, y: 5 }, square, false).d).toBeCloseTo(Math.hypot(2, 5));
    expect(distToPolyline({ x: -2, y: 5 }, square, true).d).toBeCloseTo(2);
  });
});

describe("lineAcrossRect", () => {
  const r = { x: 0, y: 0, w: 100, h: 50 };
  it("extends a short vertical segment to the rectangle's edges", () => {
    const s = lineAcrossRect({ x: 40, y: 20 }, { x: 40, y: 21 }, r)!;
    expect(s[0]).toEqual({ x: 40, y: 0 });
    expect(s[1]).toEqual({ x: 40, y: 50 });
  });
  it("misses when outside", () => {
    expect(lineAcrossRect({ x: 200, y: 0 }, { x: 200, y: 1 }, r)).toBeNull();
  });
  it("handles a slanted line", () => {
    const s = lineAcrossRect({ x: 0, y: 0 }, { x: 1, y: 1 }, r)!;
    expect(s[1].x).toBeCloseTo(50);
    expect(s[1].y).toBeCloseTo(50);
  });
});

describe("reflect", () => {
  it("mirrors across a vertical line", () => {
    expect(reflect({ x: 3, y: 7 }, { x: 5, y: 0 }, { x: 5, y: 10 })).toEqual({ x: 7, y: 7 });
  });
  it("reflecting twice gives the point back across a slanted line", () => {
    const a = { x: 1, y: 2 };
    const b = { x: 4, y: 9 };
    const p = { x: -3, y: 11 };
    const q = reflect(reflect(p, a, b), a, b);
    expect(q.x).toBeCloseTo(p.x);
    expect(q.y).toBeCloseTo(p.y);
  });
});
