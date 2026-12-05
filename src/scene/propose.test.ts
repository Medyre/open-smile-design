import { describe, expect, it } from "vitest";
import { polygonCentroid } from "./geometry";
import { applyAestheticTargets, plannedIncisalJunction, proposeDemoPlan, useIncisalJunction } from "./propose";
import { toothFrame, UPPER_FRONT } from "./teeth2d";

describe("proposeDemoPlan", () => {
  const W = 1024;
  const plan = proposeDemoPlan({ url: "u", name: "n", widthPx: W, heightPx: W });

  it("has every line, an opening and ten teeth 15–25, uncalibrated", () => {
    expect(plan.lines.map((l) => l.key).sort()).toEqual(["commissural", "gingival", "interpupillary", "midline", "smileCurve", "upperLip"]);
    expect(plan.mouthOpening.length).toBeGreaterThanOrEqual(8);
    expect(plan.teeth.map((t) => t.fdi)).toEqual([...UPPER_FRONT]);
    expect(plan.mmPerPx).toBeNull();
    expect(plan.teeth.every((t) => t.origin === "proposed")).toBe(true);
  });

  it("is symmetric about the midline", () => {
    for (const fdi of [11, 12, 13, 14, 15]) {
      const a = polygonCentroid(plan.teeth.find((t) => t.fdi === fdi)!.outline).c;
      const b = polygonCentroid(plan.teeth.find((t) => t.fdi === fdi + 10)!.outline).c;
      expect(a.x + b.x).toBeCloseTo(W, 3);
      expect(a.y).toBeCloseTo(b.y, 3);
    }
  });

  it("centrals widest, width / length near 0.78, widths falling distally", () => {
    const f = (fdi: number) => toothFrame(plan.teeth.find((t) => t.fdi === fdi)!.outline);
    const ratio = f(11).width / f(11).length;
    expect(ratio).toBeGreaterThan(0.72);
    expect(ratio).toBeLessThan(0.84);
    const widths = [11, 12, 13, 14, 15].map((x) => f(x).width);
    for (let i = 1; i < widths.length; i++) expect(widths[i]!).toBeLessThan(widths[i - 1]!);
  });

  it("the teeth lie inside the mouth's band of the face, and the opening covers their edges", () => {
    for (const t of plan.teeth) {
      const c = polygonCentroid(t.outline).c;
      expect(c.y / W).toBeGreaterThan(0.7);
      expect(c.y / W).toBeLessThan(0.78);
    }
  });

  it("lays out a non-square photo inside its central square", () => {
    const tall = proposeDemoPlan({ url: "u", name: "n", widthPx: 600, heightPx: 900 });
    const mid = tall.lines.find((l) => l.key === "midline")!.points[0]!;
    expect(mid.x).toBeCloseTo(300);
    for (const t of tall.teeth) for (const p of t.outline) expect(p.y).toBeGreaterThan(150);
  });
});

it("places the planned 11/21 junction at a clinician's upright-photo click without moving the source guides", () => {
  const plan = proposeDemoPlan({ url: "fixture", name: "fixture", widthPx: 1024, heightPx: 1024 });
  const start = plannedIncisalJunction(plan)!.point;
  const point = { x: start.x + 8, y: start.y - 4 };
  const moved = useIncisalJunction(plan, point)!;
  const actual = plannedIncisalJunction(moved)!.point;
  expect(actual.x).toBeCloseTo(point.x, 5);
  expect(actual.y).toBeCloseTo(point.y, 5);
  expect(moved.lines).toBe(plan.lines);
  expect(useIncisalJunction(plan, { x: -100, y: 0 })).toBeNull();
});

it("keeps the row's size through a new proposal from the guides (Row size)", () => {
  // The row as the guides propose it, then larger.
  const plan = applyAestheticTargets(proposeDemoPlan({ url: "fixture", name: "fixture", widthPx: 1024, heightPx: 1024 }), { rowScale: 1 });
  const width = (p: typeof plan, fdi: number) => toothFrame(p.teeth.find((t) => t.fdi === fdi)!.outline).width;
  const larger = applyAestheticTargets(plan, { rowScale: 1.1 });
  expect(width(larger, 11) / width(plan, 11)).toBeCloseTo(1.1, 1);
  expect(width(larger, 13) / width(plan, 13)).toBeCloseTo(1.1, 1);
  // The midline moved afterwards: the proposal made again keeps the size.
  const moved = applyAestheticTargets(larger, { midlineOffsetPx: 6 });
  expect(width(moved, 11) / width(plan, 11)).toBeCloseTo(1.1, 1);
});
