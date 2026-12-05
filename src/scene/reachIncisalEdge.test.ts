import { describe, expect, it } from "vitest";
import { reachIncisalEdge } from "./patientPhotoFit";
import { toothFrame, toothOutline } from "./teeth2d";

describe("bringing a crown's edge to a measured incisal edge", () => {
  const tooth = { fdi: 11, origin: "proposed" as const, outline: toothOutline(11, { zenith: { x: 100, y: 50 }, width: 40, length: 50, tilt: 0 }) };
  it("keeps the zenith and width and moves the edge onto the point", () => {
    const fitted = reachIncisalEdge(tooth, { x: 100, y: 95 })!;
    const before = toothFrame(tooth.outline), after = toothFrame(fitted.outline);
    expect(after.zenith).toEqual(before.zenith);
    expect(after.width).toBeCloseTo(before.width, 1);
    expect(after.zenith.y + after.length).toBeCloseTo(95, 1);
  });
  it("refuses a point that would change the length by more than 40 %", () => {
    expect(reachIncisalEdge(tooth, { x: 100, y: 130 })).toBeNull();
    expect(reachIncisalEdge(tooth, { x: 100, y: 70 })).toBeNull();
  });
});
