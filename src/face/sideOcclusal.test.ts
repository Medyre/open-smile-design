import { describe, expect, it } from "vitest";
import type { ViewPlan } from "../core/view";
import { boundaryInColumn, occlusalLevelAt, readSideOcclusalLines } from "./sideOcclusal";

type Mark = NonNullable<ViewPlan["landmarks"]>[number];
const W = 400, H = 240;

/** Upper side teeth (bright) down to `edge(x)`, then the mouth (dark) or, in a closed bite, a crease and the lower teeth. */
function photo(edge: (x: number) => number, closed = false): Uint8ClampedArray {
  const px = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const e = edge(x);
    // Between the cusps the boundary rises into the embrasures every 30 px.
    const embrasure = 6 * Math.max(0, 1 - Math.abs(((x % 30) - 15) / 6));
    let v = y < 40 ? 150 : y < e - embrasure ? 225 : closed ? (y < e - embrasure + 3 ? 120 : 210) : 30;
    if (closed && y > e + 40) v = 30;
    const o = 4 * (y * W + x);
    px[o] = v; px[o + 1] = v * 0.97; px[o + 2] = v * 0.9; px[o + 3] = 255;
  }
  return px;
}

const marks = (tip: { x: number; y: number }): Mark[] => [
  { id: "observed-retracted-fdi-23-cusp", point: tip, origin: "detected" },
  { id: "observed-retracted-fdi-23-cervical", point: { x: tip.x, y: tip.y - 70 }, origin: "detected" },
];

describe("where the upper side teeth end against the mouth", () => {
  it("reads the boundary in a column as the edge of the fall to the mouth's dark", () => {
    const px = photo(() => 150);
    const found = boundaryInColumn(px, W, H, 31, 60, 220, 120)!; // a cusp, not an embrasure
    expect(Math.abs(found.y - 150)).toBeLessThan(1.5);
  });

  it("follows the cusps behind the canine, not the embrasures between them, as one line through the canine's tip", () => {
    // The side's cusps rise 0.2 px per px behind the canine at x = 200, tip at y = 150.
    const edge = (x: number) => 150 - 0.2 * Math.max(0, x - 200);
    const line = readSideOcclusalLines(photo(edge), W, H, marks({ x: 200, y: 150 })).find((l) => l.quadrant === 2)!;
    expect(line).toBeDefined();
    for (const x of [250, 290, 310]) expect(Math.abs(occlusalLevelAt(line, x)! - edge(x))).toBeLessThan(3);
  });

  it("finds the crease where the upper teeth meet the lower ones in a closed bite", () => {
    const edge = (x: number) => 150 - 0.1 * Math.max(0, x - 200);
    const line = readSideOcclusalLines(photo(edge, true), W, H, marks({ x: 200, y: 150 })).find((l) => l.quadrant === 2)!;
    expect(line).toBeDefined();
    for (const x of [250, 300]) expect(Math.abs(occlusalLevelAt(line, x)! - edge(x))).toBeLessThan(3);
  });

  it("says nothing where enamel and mouth do not differ", () => {
    const flat = new Uint8ClampedArray(W * H * 4).fill(180);
    expect(readSideOcclusalLines(flat, W, H, marks({ x: 200, y: 150 }))).toEqual([]);
  });
});
