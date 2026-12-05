import { describe, expect, it } from "vitest";
import { changedCells } from "./changeFlash";

const picture = (w: number, h: number, paint: (x: number, y: number) => number) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, v = paint(x, y);
    data.set([v, v, v, 255], i);
  }
  return data;
};

describe("the cells an edit changed", () => {
  it("lights the cells where the picture changed and nothing where it did not", () => {
    const w = 60, h = 30;
    const before = picture(w, h, () => 120);
    const after = picture(w, h, (x, y) => (x >= 12 && x < 24 && y >= 6 && y < 18 ? 160 : 120));
    const cells = changedCells(before, after, w, h, 6);
    expect(cells.cols).toBe(10);
    expect(cells.rows).toBe(5);
    expect(cells.count).toBe(4);
    expect(cells.lit[1 * 10 + 2]).toBe(1);
    expect(cells.lit[0]).toBe(0);
  });

  it("takes no repaint noise or a stray pixel for a change", () => {
    const w = 36, h = 36;
    const before = picture(w, h, (x, y) => 100 + ((x + y) % 3));
    const after = picture(w, h, (x, y) => (x === 7 && y === 7 ? 250 : 101 + ((x * y) % 3)));
    expect(changedCells(before, after, w, h, 6).count).toBe(0);
  });
});
