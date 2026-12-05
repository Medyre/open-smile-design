import { describe, expect, it } from "vitest";
import { crownFaceOutline } from "./silhouette";

/** A 10 × 10 crown traced in 0.1 steps with a V notch 3 deep in the middle of its cervical side. */
function notchedSquare() {
  const pts: { x: number; y: number }[] = [];
  const step = 0.1;
  for (let x = 0; x <= 10; x += step) pts.push({ x, y: x < 5 ? Math.max(0, 3 - Math.abs(x - 5) * 1.2) : Math.max(0, 3 - Math.abs(x - 5) * 1.2) });
  for (let y = 0; y <= 10; y += step) pts.push({ x: 10, y });
  for (let x = 10; x >= 0; x -= step) pts.push({ x, y: 10 });
  for (let y = 10; y >= 0; y -= step) pts.push({ x: 0, y });
  // Staircase noise, as a raster trace has.
  return pts.map((p, i) => ({ x: p.x + (i % 2) * 0.05, y: p.y + ((i + 1) % 2) * 0.05 }));
}

describe("crown face outline", () => {
  it("fills the cervical notch with the gum-line hull and keeps the traced box", () => {
    const out = crownFaceOutline(notchedSquare());
    const near = out.filter((p) => Math.abs(p.x - 5) < 0.6);
    expect(Math.min(...near.map((p) => p.y))).toBeLessThan(0.6);
    const xs = out.map((p) => p.x), ys = out.map((p) => p.y);
    expect(Math.min(...xs)).toBeCloseTo(0, 1);
    expect(Math.max(...xs)).toBeCloseTo(10.05, 1);
    expect(Math.max(...ys)).toBeCloseTo(10.05, 1);
  });
  it("has no raster steps: neighbouring turns stay small", () => {
    const out = crownFaceOutline(notchedSquare());
    let worst = 0;
    for (let i = 0; i < out.length; i++) {
      const a = out[(i - 1 + out.length) % out.length]!, b = out[i]!, c = out[(i + 1) % out.length]!;
      const t = Math.abs(Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x));
      worst = Math.max(worst, Math.min(t, 2 * Math.PI - t));
    }
    expect(worst).toBeLessThan(1.2);
  });
});
