import { describe, expect, it } from "vitest";
import { EMPTY_PLAN, measuredMmPerPx, type Point, type ViewPlan } from "../core/view";
import type { PairedPhoto } from "../scene/pairedDesign";
import { calibratedIncisorWidth, calibrateIncisorWidth, knowsOwnIncisor, markIncisorSides, uncalibrated, withIncisorScale } from "./proportions";

const box = (x0: number, w: number): Point[] => [{ x: x0, y: 0 }, { x: x0 + w, y: 0 }, { x: x0 + w, y: 100 }, { x: x0, y: 100 }];
const plan: ViewPlan = { ...EMPTY_PLAN, photo: { url: "blob:t", name: "t", widthPx: 500, heightPx: 400 },
  teeth: [{ fdi: 11, outline: box(100, 90), origin: "proposed" }, { fdi: 21, outline: box(190, 88), origin: "proposed" }] };

describe("the real width of 11", () => {
  it("is never laid on the design's 11: while the person's own 11 is not known nothing is measured", () => {
    const assumed = withIncisorScale(plan, 8.6);
    expect(measuredMmPerPx(assumed)).toBeNull();
    expect(knowsOwnIncisor(assumed)).toBe(false);
    // A reading of 21 alone is not the person's 11 either.
    const only21 = { observations: [
      { id: "observed-retracted-fdi-21-left", point: { x: 400, y: 300 }, origin: "detected" as const },
      { id: "observed-retracted-fdi-21-right", point: { x: 580, y: 300 }, origin: "detected" as const },
    ], manual: [], upper: [1, 0, 0, 0, 1, 0, 0, 0, 1] } as unknown as PairedPhoto;
    expect(knowsOwnIncisor(assumed, only21)).toBe(false);
    expect(calibrateIncisorWidth(assumed, 9)).toBe(assumed);
    expect(calibrateIncisorWidth(assumed, 9, only21)).toBe(assumed);
    expect(calibratedIncisorWidth(assumed)).toBeNull();
  });

  it("is laid between the sides of 11 the hand pressed; pressed again they keep the width given; taken back, it is assumed", () => {
    const assumed = withIncisorScale(plan, 8.6);
    const marked = markIncisorSides(assumed, [{ x: 260, y: 50 }, { x: 140, y: 50 }]);
    expect(knowsOwnIncisor(marked)).toBe(true);
    // Marking measures nothing by itself.
    expect(measuredMmPerPx(marked)).toBeNull();
    const measured = calibrateIncisorWidth(marked, 9);
    expect(measured.scaleCalibrated).toBe(true);
    expect(measuredMmPerPx(measured)).toBeCloseTo(9 / 120, 9);
    expect(calibratedIncisorWidth(measured)).toBe(9);
    // The design's 11 made wider does not change what was measured.
    const wider = { ...measured, teeth: [{ ...plan.teeth[0]!, outline: box(100, 140) }, plan.teeth[1]!] };
    expect(calibratedIncisorWidth(wider)).toBe(9);
    // The sides pressed again, narrower: the same 9 mm, laid on them.
    const again = markIncisorSides(measured, [{ x: 150, y: 50 }, { x: 240, y: 50 }]);
    expect(again.landmarks!.filter((m) => m.id.startsWith("hand-11-side-"))).toHaveLength(2);
    expect(calibratedIncisorWidth(again)).toBe(9);
    expect(measuredMmPerPx(again)).toBeCloseTo(9 / 90, 9);
    // The hand's sides go before the reading of the photograph.
    const pair = { observations: [
      { id: "observed-retracted-fdi-11-left", point: { x: 0, y: 0 }, origin: "detected" as const },
      { id: "observed-retracted-fdi-11-right", point: { x: 300, y: 0 }, origin: "detected" as const },
    ], manual: [], upper: [1, 0, 0, 0, 1, 0, 0, 0, 1] } as unknown as PairedPhoto;
    expect(measuredMmPerPx(calibrateIncisorWidth(marked, 9, pair))).toBeCloseTo(9 / 120, 9);
    // Taken back, the scale is the assumption again.
    const back = uncalibrated(again);
    expect(back.scaleCalibrated).toBeUndefined();
    expect(back.mmPerPx).toBeCloseTo(8.6 / 90, 9);
  });

  it("is laid on the person's own 11 as the retracted photograph's reading has it, carried by the match's scale", () => {
    const marks = [
      { id: "observed-retracted-fdi-11-left", point: { x: 400, y: 300 }, origin: "detected" as const },
      { id: "observed-retracted-fdi-11-right", point: { x: 580, y: 302 }, origin: "detected" as const },
    ];
    // One retracted pixel is half a pixel of the design's photograph.
    const pair = { observations: marks, manual: [], upper: [0.5, 0, 10, 0, 0.5, 20, 0, 0, 1] } as unknown as PairedPhoto;
    const measured = calibrateIncisorWidth(plan, 9, pair);
    expect(measured.mmPerPx).toBeCloseTo(9 / 90, 9);
    expect(calibratedIncisorWidth(measured, pair)).toBe(9);
    // The design's 11 made wider later does not change what was measured.
    const wider = { ...measured, teeth: [{ ...plan.teeth[0]!, outline: box(100, 120) }, plan.teeth[1]!] };
    expect(calibratedIncisorWidth(wider, pair)).toBe(9);
  });
});
