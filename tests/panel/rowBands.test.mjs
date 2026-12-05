import { expect, it } from "vitest";
import { anteriorRowBands } from "../../scripts/rowBands.mjs";

it("includes the distal halves of both canines in the measured row", () => {
  const outlines = [10, 20, 30, 40, 50, 60].map((x) => [
    { x, y: 0 }, { x: x + 5, y: 4 }, { x: x + 4, y: 10 },
    { x: x - 4, y: 10 }, { x: x - 5, y: 4 },
  ]);
  const { row, contacts } = anteriorRowBands(outlines);
  expect(row[0].x).toBeLessThanOrEqual(5);
  expect(row[7].x).toBeGreaterThanOrEqual(65);
  expect(contacts).toHaveLength(5);
});
