import { expect, it } from "vitest";
import { endAtOcclusalLine } from "./fitPairedCrowns";

const line = [{ x: 0, y: 100 }, { x: 50, y: 96 }, { x: 100, y: 100 }];

it("ends a premolar whose cusp runs past the line of the upper edges at that line", () => {
  // Neck at 70, cusp at 110: ten pixels below the line (100 at x = 100).
  const [neck, edge, l, r] = endAtOcclusalLine([{ x: 98, y: 70 }, { x: 100, y: 110 }, { x: 92, y: 90 }, { x: 106, y: 90 }], line);
  expect(neck).toEqual({ x: 98, y: 70 });
  expect(edge.y).toBeCloseTo(100, 6);
  expect(edge.x).toBeCloseTo(99.5, 6);
  // The contacts keep to the middle of the shorter crown.
  expect(l.y).toBeCloseTo(85, 6);
  expect(r.y).toBeCloseTo(85, 6);
});

it("leaves a premolar that ends above the line, and one beyond the line's reach", () => {
  const above = [{ x: 98, y: 60 }, { x: 100, y: 95 }, { x: 92, y: 78 }, { x: 106, y: 78 }] as const;
  expect(endAtOcclusalLine(above, line)).toBe(above);
  const beyond = [{ x: 128, y: 70 }, { x: 130, y: 120 }, { x: 122, y: 95 }, { x: 136, y: 95 }] as const;
  expect(endAtOcclusalLine(beyond, line)).toBe(beyond);
});

it("does not cut a premolar to less than 0.6 of its length for a line read far too high", () => {
  const long = [{ x: 50, y: 90 }, { x: 50, y: 140 }, { x: 44, y: 115 }, { x: 56, y: 115 }] as const;
  expect(endAtOcclusalLine(long, line)).toBe(long);
});
