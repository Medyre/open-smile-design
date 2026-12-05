import { describe, expect, it } from "vitest";
import { rotate } from "../scene/geometry";
import { outlineProfile, rankImportedLibraries, shapeRank } from "./libraryShapeRank";

const contour = [
  { x: 0, y: 0 },
  { x: 2, y: 0 },
  { x: 5, y: 10 },
  { x: -5, y: 10 },
  { x: -2, y: 0 },
];
describe("library silhouette comparison", () => {
  it("measures W/H and horizontal spans in the crown's own frontal axes", () => {
    const result = outlineProfile(contour)!;
    expect(result.widthHeight).toBeCloseTo(1);
    expect(result.neck).toBeCloseTo(0.52);
    expect(result.middle).toBeCloseTo(0.7);
    expect(result.edge).toBeCloseTo(0.91);
    const transformed = contour.map(({ x, y }) => rotate({ x: -2 * x + 100, y: 2 * y - 20 }, { x: 0, y: 0 }, 0.4));
    expect(shapeRank(outlineProfile(transformed), "match", result)).toBeCloseTo(0);
  });
  it("sorts narrower or more tapered crowns independently and keeps unavailable contours out of the ranking", () => {
    const same = outlineProfile(contour)!;
    const narrow = outlineProfile(contour.map((p) => ({ ...p, x: p.x * 0.8 })))!;
    expect(shapeRank(narrow, "width", same)).toBeLessThan(shapeRank(same, "width", same));
    expect(shapeRank(narrow, "neck", same)).toBeCloseTo(shapeRank(same, "neck", same));
    expect(shapeRank(narrow, "match", same)).toBeGreaterThan(0);
    expect(outlineProfile([])).toBeNull();
    expect(shapeRank(null, "match", same)).toBe(Infinity);
  });
});


it("uses assigned local library mesh dimensions and sorts a missing tooth after measured ones", () => {
  const record = (fdi: number, widthMm: number, depthMm: number) => ({
    fdi,
    dimensions: { widthMm, lengthMm: 10, depthMm },
  });
  const data = [
    { name: "Missing", crowns: [record(21, 3, 2)] },
    { name: "Deep", crowns: [record(11, 7.5, 9)] },
    { name: "Shallow", crowns: [record(11, 9, 4), record(11, 8, 3)] },
  ];
  expect(rankImportedLibraries(data, 11, "widthMm").map((row) => row.library.name)).toEqual([
    "Deep",
    "Shallow",
    "Missing",
  ]);
  const ordered = rankImportedLibraries(data, 11, "depthMm");
  expect(ordered.map((row) => row.library.name)).toEqual(["Shallow", "Deep", "Missing"]);
  expect(ordered[0]?.dimensions?.widthMm).toBe(8);
  expect(ordered[2]?.dimensions).toBeUndefined();
});
