import { expect, it } from "vitest";
import { blotches, slidingMedians } from "./ownTeeth";

it("slides a window's median along a column exactly as a fresh sort of each window gives it", () => {
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (const [n, reach] of [[1, 3], [5, 3], [40, 3], [97, 7], [200, 12]] as const) {
    const values = Array.from({ length: n }, () => Math.round(random() * 50) / 10);
    const got = slidingMedians(values, reach);
    values.forEach((_, k) => {
      const window = values.slice(Math.max(0, k - reach), k + reach + 1).sort((a, b) => a - b);
      expect(got[k]).toBe(window[(window.length - 1) >> 1]);
    });
  }
});


/** The neighbourhood sums cell by cell, as `blotches` took them before its summed-area tables. */
function blotchesByLoops(lab: Float32Array, top: Int16Array, bottom: Int16Array, cols: number, first: number, last: number, r: number): number {
  const inTooth = (i: number, j: number) => i >= first && i <= last && top[i]! >= 0 && j > top[i]! + 1 && j < bottom[i]! - 1;
  let sum = 0, n = 0;
  for (let i = first; i <= last; i += 2) {
    if (top[i]! < 0) continue;
    for (let j = top[i]! + 2; j < bottom[i]! - 1; j += 2) {
      let ma = 0, mb = 0, m = 0;
      for (let q = i - r; q <= i + r; q += 2) for (let k = j - r; k <= j + r; k += 2) if (inTooth(q, k)) { const c = k * cols + q; ma += lab[3 * c + 1]!; mb += lab[3 * c + 2]!; m++; }
      if (m < 4) continue;
      const c = j * cols + i;
      sum += Math.hypot(lab[3 * c + 1]! - ma / m, lab[3 * c + 2]! - mb / m); n++;
    }
  }
  return n ? sum / n : 0;
}

it("measures the blotches of a tooth from summed-area tables as the cell-by-cell sums did", () => {
  let seed = 11;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (const [cols, rows, r, first, last] of [[30, 40, 3, 4, 25], [31, 37, 4, 0, 30], [50, 60, 5, 7, 41]] as const) {
    const lab = Float32Array.from({ length: 3 * cols * rows }, () => random() * 0.2 - 0.1);
    const top = Int16Array.from({ length: cols }, (_, i) => (i % 7 === 3 ? -1 : 2 + Math.round(random() * 5)));
    const bottom = Int16Array.from({ length: cols }, () => rows - 2 - Math.round(random() * 6));
    expect(blotches(lab, top, bottom, cols, first, last, r)).toBeCloseTo(blotchesByLoops(lab, top, bottom, cols, first, last, r), 9);
  }
});
