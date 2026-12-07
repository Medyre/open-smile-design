import { describe, expect, it } from "vitest";
import { EMPTY_PLAN, type Point, type ViewPlan } from "../core/view";
import { designMeasures } from "./measureMarks";

/** A crown hanging from its zenith at (cx, top): an oval `w` wide, `h` long. */
function crown(cx: number, top: number, w: number, h: number): Point[] {
  return Array.from({ length: 24 }, (_, i) => {
    const a = (i / 24) * Math.PI * 2;
    return { x: cx + (Math.sin(a) * w) / 2, y: top + h / 2 - (Math.cos(a) * h) / 2 };
  });
}

/** A lower crown standing on its zenith at (cx, bottom). */
function lowerCrown(cx: number, bottom: number, w: number, h: number): Point[] {
  return Array.from({ length: 24 }, (_, i) => {
    const a = (i / 24) * Math.PI * 2;
    return { x: cx - (Math.sin(a) * w) / 2, y: bottom - h / 2 + (Math.cos(a) * h) / 2 };
  });
}

const lowerRow: ViewPlan["teeth"] = [
  { fdi: 43, outline: lowerCrown(363, 326, 50, 84), origin: "proposed" },
  { fdi: 42, outline: lowerCrown(417, 330, 56, 80), origin: "proposed" },
  { fdi: 41, outline: lowerCrown(473, 330, 54, 80), origin: "proposed" },
  { fdi: 31, outline: lowerCrown(527, 330, 54, 80), origin: "proposed" },
  { fdi: 32, outline: lowerCrown(583, 330, 56, 80), origin: "proposed" },
  { fdi: 33, outline: lowerCrown(637, 326, 50, 84), origin: "proposed" },
];

const plan = (over: Partial<ViewPlan> = {}): ViewPlan => ({
  ...EMPTY_PLAN,
  photo: { url: "blob:t", name: "t", widthPx: 1000, heightPx: 600 },
  teeth: [
    { fdi: 13, outline: crown(310, 110, 50, 92), origin: "proposed" },
    { fdi: 12, outline: crown(375, 108, 58, 84), origin: "proposed" },
    { fdi: 11, outline: crown(455, 100, 80, 100), origin: "proposed" },
    { fdi: 21, outline: crown(545, 100, 80, 100), origin: "proposed" },
    { fdi: 22, outline: crown(625, 108, 58, 84), origin: "proposed" },
    { fdi: 23, outline: crown(690, 110, 50, 92), origin: "proposed" },
  ],
  mmPerPx: 0.1,
  ...over,
});

describe("the design's measures on the photo", () => {
  it("gives the visible widths as shares of the central, its width / length, the zenith steps and the tilts", () => {
    const m = designMeasures(plan())!;
    const of = (fdi: number) => m.widths.find((w) => w.fdi === fdi)!;
    expect(of(11).lines[0]).toBe("1");
    expect(Math.abs(Number(of(12).lines[0]) - 58 / 80)).toBeLessThan(0.011);
    expect(Math.abs(Number(of(13).lines[0]) - 50 / 80)).toBeLessThan(0.011);
    expect(of(11).lines.some((l) => /^W\/L 8\d %$/.test(l))).toBe(true);
    // An assumed scale shows no millimetres: the zeniths' steps are shares of the central's length.
    expect(m.widths.every((w) => !w.lines.some((l) => l.endsWith("mm")))).toBe(true);
    const z12 = m.zeniths.find((z) => z.fdi === 12)!;
    expect(z12.label).toBe("8 %");
    expect(m.tilts.map((t) => t.fdi).sort()).toEqual([11, 21]);
    expect(m.tilts[0]!.label).toMatch(/^[+−]\d+\.\d°$/);
    expect(m.widthsAt).toBeGreaterThanOrEqual(200);
  });

  it("gives millimetres once the photograph is measured", () => {
    const m = designMeasures(plan({ scaleCalibrated: true }))!;
    expect(m.widths.find((w) => w.fdi === 11)!.lines).toContain("8.0 mm");
    expect(m.zeniths.find((z) => z.fdi === 12)!.label).toBe("0.8 mm");
  });

  it("is nothing without a central", () => {
    expect(designMeasures(plan({ teeth: [] }))).toBeNull();
  });

  it("measures the lower front row as the upper one, under its necks", () => {
    const upper = designMeasures(plan())!;
    const both = designMeasures(plan({ teeth: [...plan().teeth, ...lowerRow] }))!;
    // The upper row's measures are what they are without the lower one.
    expect(both.widths.filter((w) => w.fdi < 30)).toEqual(upper.widths);
    expect(both.widthsAt).toBe(upper.widthsAt);
    const of = (fdi: number) => both.widths.find((w) => w.fdi === fdi)!;
    expect(of(41).lines[0]).toBe("1");
    expect(Math.abs(Number(of(42).lines[0]) - 56 / 54)).toBeLessThan(0.011);
    expect(Math.abs(Number(of(33).lines[0]) - 50 / 54)).toBeLessThan(0.011);
    expect(of(31).lines.some((l) => /^W\/L 6\d %$/.test(l))).toBe(true);
    // Under the lowest neck of the lower front teeth, and a lower central's tilt with its width (an upright tooth: 0°).
    expect(of(41).at).toBeCloseTo(330, 0);
    expect(of(41).lines.at(-1)).toMatch(/^[+−]0\.0°$/);
    expect(both.tilts.filter((t) => t.fdi > 30).map((t) => [t.fdi, t.label])).toEqual([[41, ""], [31, ""]]);
    expect(both.zeniths.find((z) => z.fdi === 43)!.label).toBe("5 %");
  });

  it("measures a design of lower teeth alone", () => {
    const m = designMeasures(plan({ teeth: lowerRow }))!;
    expect(m.widths.map((w) => w.fdi).sort()).toEqual([31, 32, 33, 41, 42, 43]);
    expect(m.tilts.map((t) => t.fdi).sort()).toEqual([31, 41]);
  });
});
