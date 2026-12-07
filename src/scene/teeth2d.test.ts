import { describe, expect, it } from "vitest";
import { curveThrough, pointInPolygon, polygonCentroid, sampleCurve } from "./geometry";
import { counterpartOf, mesialSign, toothClassOf, toothFrame, toothOutline, UPPER_FRONT, unitOutline, type ToothClass } from "./teeth2d";

const CLASSES: ToothClass[] = ["central", "lateral", "canine", "premolar1", "premolar2"];

/** Do two segments properly cross? */
function crosses(a: { x: number; y: number }, b: { x: number; y: number }, c: { x: number; y: number }, d: { x: number; y: number }) {
  const o = (p: typeof a, q: typeof a, r: typeof a) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}

describe("unit outlines", () => {
  for (const cls of CLASSES) {
    it(`${cls}: starts at the zenith, spans the unit box, does not cross itself`, () => {
      const pts = unitOutline(cls);
      expect(pts[0]).toEqual({ x: 0, y: 0 });
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      expect(Math.min(...xs)).toBeCloseTo(-0.5);
      expect(Math.max(...xs)).toBeCloseTo(0.5);
      expect(Math.min(...ys)).toBe(0);
      expect(Math.max(...ys)).toBeGreaterThan(0.99);
      const curve = sampleCurve(curveThrough(pts, true), 10);
      const n = curve.length;
      for (let i = 0; i < n; i++)
        for (let j = i + 2; j < n; j++) {
          if (i === 0 && j === n - 1) continue;
          expect(crosses(curve[i]!, curve[(i + 1) % n]!, curve[j]!, curve[(j + 1) % n]!)).toBe(false);
        }
    });
  }

  it("a canine is pointed, a central is not", () => {
    const tip = (cls: ToothClass) => {
      const pts = unitOutline(cls);
      const bottom = Math.max(...pts.map((p) => p.y));
      const corners = pts.filter((p) => Math.abs(p.x) > 0.3 && p.y > 0.6).map((p) => p.y);
      return bottom - Math.max(...corners);
    };
    expect(tip("canine")).toBeGreaterThan(0.12);
    expect(tip("central")).toBeLessThan(0.08);
  });
});

describe("placed outlines and their frame", () => {
  it("the frame gives back the place: width, length, axis", () => {
    const tilt = (6 * Math.PI) / 180;
    const out = toothOutline(11, { zenith: { x: 300, y: 200 }, width: 40, length: 52, tilt });
    const f = toothFrame(out);
    expect(f.zenith).toEqual({ x: 300, y: 200 });
    expect(f.width).toBeGreaterThan(38);
    expect(f.width).toBeLessThan(44);
    expect(f.length).toBeGreaterThan(51);
    expect(f.length).toBeLessThan(54);
    // u points down, turned by about the tilt.
    const angle = Math.atan2(-f.u.x, f.u.y);
    expect(Math.abs(angle - tilt)).toBeLessThan((3 * Math.PI) / 180);
    expect(pointInPolygon(f.centre, sampleCurve(curveThrough(out, true), 6))).toBe(true);
  });

  it("11 and 21 are mirror images", () => {
    const a = toothOutline(11, { zenith: { x: 0, y: 0 }, width: 10, length: 13, tilt: 0 });
    const b = toothOutline(21, { zenith: { x: 0, y: 0 }, width: 10, length: 13, tilt: 0 });
    a.forEach((p, i) => {
      expect(b[i]!.x).toBeCloseTo(-p.x);
      expect(b[i]!.y).toBeCloseTo(p.y);
    });
    const ca = polygonCentroid(a).c;
    const cb = polygonCentroid(b).c;
    expect(ca.x).toBeCloseTo(-cb.x);
  });

  it("the mesial side of 11 faces the photo's right (the midline)", () => {
    const out = toothOutline(11, { zenith: { x: 0, y: 0 }, width: 10, length: 13, tilt: 0 });
    expect(out[1]!.x).toBeGreaterThan(0);
  });
});

describe("numbering", () => {
  it("classes and twins", () => {
    expect(UPPER_FRONT.map(toothClassOf)).toEqual(["premolar2", "premolar1", "canine", "lateral", "central", "central", "lateral", "canine", "premolar1", "premolar2"]);
    expect(counterpartOf(11)).toBe(21);
    expect(counterpartOf(25)).toBe(15);
    expect(counterpartOf(43)).toBe(33);
  });

  it("the mesial side in a tooth's own frame: a lower tooth is an upper one turned half round", () => {
    // The frame's v is the photo's right for an upper tooth and its left for a lower one (`toothFrame`).
    expect([11, 13, 16].map(mesialSign)).toEqual([1, 1, 1]);
    expect([21, 23, 26].map(mesialSign)).toEqual([-1, -1, -1]);
    expect([31, 33, 36].map(mesialSign)).toEqual([1, 1, 1]);
    expect([41, 43, 46].map(mesialSign)).toEqual([-1, -1, -1]);
    // In the photograph the mesial side of 41 and of 11 is towards the midline, on their right.
    for (const fdi of [11, 41, 21, 31]) {
      const f = toothFrame(toothOutline(fdi, { zenith: { x: 100, y: fdi < 30 ? 50 : 150 }, width: 40, length: 60, tilt: fdi < 30 ? 0 : Math.PI }));
      expect(Math.sign(mesialSign(fdi) * f.v.x), String(fdi)).toBe(fdi === 11 || fdi === 41 ? 1 : -1);
    }
  });
});
