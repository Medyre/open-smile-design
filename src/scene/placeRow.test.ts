import { describe, expect, it } from "vitest";
import { rowAnchorsFromPresses, rowPresses } from "./placeRow";

const near = (a: { x: number; y: number }, b: { x: number; y: number }, eps = 1e-6) =>
  expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(eps);

describe("the row from three presses", () => {
  const level = { midline: { x: 500, y: 420 }, right: { x: 300, y: 400 }, left: { x: 700, y: 400 } };

  it("tells the canine tips apart by side, in either order, and refuses a contact outside them", () => {
    expect(rowPresses([level.midline, level.left, level.right])).toEqual(level);
    expect(rowPresses([level.midline, level.right, level.left])).toEqual(level);
    expect(rowPresses([{ x: 800, y: 420 }, level.right, level.left])).toBeNull();
    expect(rowPresses([level.midline, level.right])).toBeNull();
  });

  it("puts the canines' tips on the pressed points and the centrals' contact at the midline", () => {
    const row = rowAnchorsFromPresses(level)!;
    near(row.get(13)![1], level.right);
    near(row.get(23)![1], level.left);
    // The centrals meet at the midline: 11's contact on the photo's right and 21's on its left.
    near(row.get(11)![3], row.get(21)![2]);
    expect(Math.abs(row.get(11)![3].x - level.midline.x)).toBeLessThan(1e-6);
    // Their edges stand at the incisal level of the contact (the arc's lowest part), not above the tips.
    expect(row.get(11)![1].y).toBeGreaterThan(level.right.y);
    expect(Math.abs(row.get(11)![1].y - level.midline.y)).toBeLessThan(3);
  });

  it("is the mirror image of itself for a symmetric press", () => {
    const row = rowAnchorsFromPresses(level)!;
    for (let pos = 1; pos <= 7; pos++) {
      const r = row.get(10 + pos)!, l = row.get(20 + pos)!;
      for (let k = 0; k < 2; k++) {
        expect(r[k]!.x - level.midline.x).toBeCloseTo(-(l[k]!.x - level.midline.x), 6);
        expect(r[k]!.y).toBeCloseTo(l[k]!.y, 6);
      }
    }
  });

  it("takes its size from the canines' distance and its direction from their line", () => {
    const small = rowAnchorsFromPresses({ midline: { x: 500, y: 410 }, right: { x: 400, y: 400 }, left: { x: 600, y: 400 } })!;
    const big = rowAnchorsFromPresses(level)!;
    const width = (row: Map<number, readonly { x: number; y: number }[]>) => row.get(21)![3]!.x - row.get(21)![2]!.x;
    expect(width(big) / width(small)).toBeCloseTo(2, 6);
    // A turned row: rotate the presses by 10° about the contact; every anchor turns with them.
    const turn = (p: { x: number; y: number }) => {
      const a = (10 * Math.PI) / 180, d = { x: p.x - 500, y: p.y - 420 };
      return { x: 500 + d.x * Math.cos(a) - d.y * Math.sin(a), y: 420 + d.x * Math.sin(a) + d.y * Math.cos(a) };
    };
    const turned = rowAnchorsFromPresses({ midline: level.midline, right: turn(level.right), left: turn(level.left) })!;
    for (const [fdi, anchors] of big) anchors.forEach((p, i) => near(turned.get(fdi)![i]!, turn(p), 1e-6));
  });

  it("lays the premolars behind the canines and the necks above the edges", () => {
    const row = rowAnchorsFromPresses(level)!;
    for (const fdi of [11, 12, 13, 14, 15, 16, 17, 21, 22, 23, 24, 25, 26, 27]) {
      const [neck, edge, a, b] = row.get(fdi)!;
      expect(neck.y).toBeLessThan(edge.y);
      expect(b.x).toBeGreaterThan(a.x);
    }
    expect(row.get(14)![3].x).toBeCloseTo(row.get(13)![2].x, 6);
    expect(row.get(24)![2].x).toBeCloseTo(row.get(23)![3].x, 6);
    // Each side keeps its own size: a canine pressed further out widens that side only.
    const lopsided = rowAnchorsFromPresses({ ...level, left: { x: 760, y: 400 } })!;
    near(lopsided.get(13)![1], level.right, 1e-6);
    near(lopsided.get(23)![1], { x: 760, y: 400 }, 1e-6);
  });

  it("stands the canines and the teeth behind them upright, as a frontal photograph shows them", () => {
    const row = rowAnchorsFromPresses(level)!;
    for (const fdi of [13, 14, 15, 23, 24, 25]) {
      const [neck, edge] = row.get(fdi)!;
      const lean = (Math.atan2(Math.abs(edge.x - neck.x), edge.y - neck.y) * 180) / Math.PI;
      expect(lean, `${fdi}`).toBeLessThan(1.5);
      // What lean there is, is the tip towards the midline.
      expect(Math.abs(edge.x - level.midline.x)).toBeLessThanOrEqual(Math.abs(neck.x - level.midline.x));
    }
    // The incisors keep the angulation of their class.
    const [neck, edge] = row.get(12)!;
    expect((Math.atan2(Math.abs(edge.x - neck.x), edge.y - neck.y) * 180) / Math.PI).toBeGreaterThan(4);
  });

  it("refuses places that are no row", () => {
    expect(rowAnchorsFromPresses({ midline: { x: 500, y: 900 }, right: level.right, left: level.left })).toBeNull();
    expect(rowAnchorsFromPresses({ midline: level.midline, right: { x: 499, y: 400 }, left: { x: 501, y: 400 } })).toBeNull();
  });
});
