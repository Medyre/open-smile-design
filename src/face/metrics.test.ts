import { describe, expect, it } from "vitest";
import { EMPTY_PLAN, type Point, type ViewPlan } from "../core/view";
import { measureSmileMetrics } from "./metrics";

function rect(cx: number, cy: number, w: number, h: number): readonly Point[] {
  return [
    { x: cx - w / 2, y: cy - h / 2 },
    { x: cx + w / 2, y: cy - h / 2 },
    { x: cx + w / 2, y: cy + h / 2 },
    { x: cx - w / 2, y: cy + h / 2 },
  ];
}

function samplePlan(overrides?: Partial<ViewPlan>): ViewPlan {
  return {
    ...EMPTY_PLAN,
    photo: { url: "blob:test", name: "p.png", widthPx: 1000, heightPx: 1000 },
    lines: [
      { key: "interpupillary", points: [{ x: 300, y: 300 }, { x: 700, y: 300 }], origin: "detected" },
      { key: "midline", points: [{ x: 500, y: 200 }, { x: 500, y: 800 }], origin: "detected" },
    ],
    teeth: [
      { fdi: 13, outline: rect(370, 500, 42, 95), origin: "proposed" },
      { fdi: 12, outline: rect(425, 500, 56, 90), origin: "proposed" },
      { fdi: 11, outline: rect(460, 500, 80, 100), origin: "proposed" },
      { fdi: 21, outline: rect(540, 500, 80, 100), origin: "proposed" },
      { fdi: 22, outline: rect(575, 500, 56, 90), origin: "proposed" },
      { fdi: 23, outline: rect(630, 500, 42, 95), origin: "proposed" },
    ],
    mmPerPx: 0.1,
    scaleCalibrated: true,
    ...overrides,
  };
}

describe("measureSmileMetrics", () => {
  it("computes central W/H, RED lateral/central, canine/lateral, cant, and midline offset", () => {
    const m = measureSmileMetrics(samplePlan());
    expect(m.centralWidthHeightPct).toBeCloseTo(80, 4);
    expect(m.lateralToCentralPct).toBeCloseTo(70, 4);
    expect(m.canineToLateralPct).toBeCloseTo(75, 4);
    expect(m.interpupillaryCantDeg).toBeCloseTo(0, 4);
    expect(m.midlineOffset).toEqual({ value: 0, unit: "mm" });
    expect(m.centralWidthMm).toBeCloseTo(8.0, 4);
  });

  it("reports interpupillary cant and midline offset in px when uncalibrated", () => {
    const shifted = samplePlan({
      mmPerPx: null,
      lines: [
        { key: "interpupillary", points: [{ x: 300, y: 300 }, { x: 700, y: 314 }], origin: "detected" },
        { key: "midline", points: [{ x: 510, y: 200 }, { x: 510, y: 800 }], origin: "detected" },
      ],
    });
    const m = measureSmileMetrics(shifted);
    expect(m.interpupillaryCantDeg).toBeCloseTo((Math.atan2(14, 400) * 180) / Math.PI, 3);
    expect(m.midlineOffset?.unit).toBe("px");
    expect(m.midlineOffset?.value).toBeCloseTo(10, 1);
    expect(m.centralWidthMm).toBeNull();
  });

  it("gives no millimetres on an assumed scale: the real width of 11 was not given", () => {
    const m = measureSmileMetrics(samplePlan({ scaleCalibrated: undefined, lines: [
      { key: "interpupillary", points: [{ x: 300, y: 300 }, { x: 700, y: 300 }], origin: "detected" },
      { key: "midline", points: [{ x: 508, y: 200 }, { x: 508, y: 800 }], origin: "detected" },
    ] }));
    expect(m.midlineOffset).toEqual({ value: 8, unit: "px" });
    expect(m.centralWidthMm).toBeNull();
    expect(m.centralWidthPx).toBeCloseTo(80, 4);
  });

  it("returns nulls gracefully for an empty plan", () => {
    const m = measureSmileMetrics(EMPTY_PLAN);
    expect(m.centralWidthHeightPct).toBeNull();
    expect(m.lateralToCentralPct).toBeNull();
    expect(m.canineToLateralPct).toBeNull();
    expect(m.interpupillaryCantDeg).toBeNull();
    expect(m.midlineOffset).toBeNull();
    expect(m.centralWidthMm).toBeNull();
  });
});
