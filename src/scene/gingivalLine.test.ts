import { describe, expect, it } from "vitest";
import type { ToothDesign, ViewPlan } from "../core/view";
import { applyGingivalArchitecture } from "./gingivalLine";
import { toothOutline, toothFrame } from "./teeth2d";

// Six upper teeth in a row, photo px; `drop` lowers a tooth whole (its neck and edge), as a row whose centrals were
// lifted by hand onto the person's teeth while the laterals and canines stayed below.
function row(drop: Partial<Record<number, number>> = {}): ViewPlan {
  const widths: Record<number, number> = { 13: 66, 12: 62, 11: 84, 21: 84, 22: 62, 23: 66 };
  const lengths: Record<number, number> = { 13: 104, 12: 92, 11: 108, 21: 108, 22: 92, 23: 104 };
  let x = 80;
  const teeth = [13, 12, 11, 21, 22, 23].map((fdi): ToothDesign => {
    const width = widths[fdi]!;
    const zenith = { x: x + width / 2, y: 100 + (drop[fdi] ?? 0) };
    x += width;
    return { fdi, origin: "proposed", state: "designed", outline: toothOutline(fdi, { zenith, width, length: lengths[fdi]!, tilt: 0 }) };
  });
  return { photo: null, teeth, lines: [], mouthOpening: [], mmPerPx: null, scaleApproximate: true };
}
const lengthOf = (plan: ViewPlan, fdi: number) => toothFrame(plan.teeth.find((t) => t.fdi === fdi)!.outline).length;
const zenithOf = (plan: ViewPlan, fdi: number) => toothFrame(plan.teeth.find((t) => t.fdi === fdi)!.outline).zenith.y;

describe("a gum line pattern", () => {
  it("reaches its level with one press: the same pattern pressed again changes nothing", () => {
    const once = applyGingivalArchitecture(row(), { pattern: "calamita" });
    const twice = applyGingivalArchitecture(once, { pattern: "calamita" });
    for (const fdi of [13, 12, 22, 23]) {
      expect(zenithOf(twice, fdi)).toBeCloseTo(zenithOf(once, fdi), 3);
      expect(lengthOf(twice, fdi)).toBeCloseTo(lengthOf(once, fdi), 3);
    }
  });

  it("carries a tooth standing far from its level there whole, and never stretches it, however often it is pressed", () => {
    // Laterals and canines a whole crown below the centrals.
    let plan = row({ 13: 110, 12: 110, 22: 110, 23: 110 });
    const before = Object.fromEntries([13, 12, 22, 23].map((fdi) => [fdi, lengthOf(plan, fdi)]));
    for (let k = 0; k < 3; k++) plan = applyGingivalArchitecture(plan, { pattern: "calamita" });
    for (const fdi of [13, 12, 22, 23]) {
      expect(lengthOf(plan, fdi)).toBeLessThan(before[fdi]! * 1.25);
      // Its neck now stands near the centrals' level, not a crown below it.
      expect(Math.abs(zenithOf(plan, fdi) - zenithOf(plan, 11))).toBeLessThan(0.3 * lengthOf(plan, 11));
    }
  });
});
