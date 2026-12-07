import { describe, expect, it } from "vitest";
import { H, W, layout, photograph, type Rgb, type Scene } from "../../fixtures/syntheticRetracted";
import { readLowerRow } from "./lowerRow";

const PINK: Rgb = [205, 112, 118], IVORY: Rgb = [232, 220, 198], BLACK: Rgb = [12, 10, 12];
const SCENE: Scene = { gum: PINK, enamel: IVORY, below: BLACK };

/** The synthetic upper row turned upside down: a lower row standing on its gum, the dark of an open mouth over it. */
function lowerRow(s: Scene): Uint8ClampedArray {
  const upper = photograph(s), out = new Uint8ClampedArray(upper.length);
  for (let y = 0; y < H; y++) out.set(upper.subarray(4 * W * (H - 1 - y), 4 * W * (H - y)), 4 * W * y);
  return out;
}

/** The same row with upper teeth standing over its edges down to `edgeY`: light enamel, a thin shadow under their edge. */
function closed(s: Scene, edgeY: number): Uint8ClampedArray {
  const rgba = lowerRow(s);
  const { right, left } = layout(s);
  const x0 = right[3]!, x1 = left[3]!;
  for (let y = 0; y < edgeY + 3; y++) for (let x = 0; x < W; x++) {
    const i = 4 * (y * W + x), inRow = x >= x0 && x < x1;
    // Gum over the upper teeth, then their enamel; under their edge three rows of the lower teeth in their shadow.
    const col = y < 60 || !inRow ? (y < edgeY ? s.gum : null) : y < edgeY ? [246, 236, 216] : null;
    if (col) for (let k = 0; k < 3; k++) rgba[i + k] = col[k]!;
    else if (inRow) for (let k = 0; k < 3; k++) rgba[i + k] = Math.round(rgba[i + k]! * 0.6);
  }
  return rgba;
}

describe("the lower row read on a retracted photograph", () => {
  it("finds the gum under the teeth, their free edge and the contacts between them", () => {
    const row = readLowerRow(lowerRow(SCENE), W, H)!;
    expect(row).not.toBeNull();
    const { c, mid, right, left } = layout(SCENE);
    // The centrals' necks: the upper row's zenith at y 120, turned upside down.
    const under = row.margin.filter((p) => Math.abs(p.x - (mid - c / 2)) < 0.15 * c).map((p) => p.y);
    expect(under.length).toBeGreaterThan(8);
    expect(Math.abs(Math.max(...under) - (H - 1 - 120))).toBeLessThan(5);
    // Their edge, with the mouth open over it.
    const edge = row.edge.filter((p) => Math.abs(p.x - (mid - c / 2)) < 0.15 * c);
    expect(edge.every((p) => p.free)).toBe(true);
    expect(Math.abs(edge[0]!.y - (H - 1 - 250))).toBeLessThan(5);
    // The contacts of the six front teeth, each read near where it stands.
    for (const x of [mid, right[1]!, right[2]!, left[1]!, left[2]!]) {
      expect(row.seams.some((q) => Math.abs(q.x - x) < 0.08 * c), `contact at ${x}`).toBe(true);
    }
    // An open mouth: no upper tooth stands over the row.
    expect(row.cover).toEqual([]);
  });

  it("finds the upper teeth's edge over a closed row, one line across the photograph", () => {
    const row = readLowerRow(closed(SCENE, 190), W, H)!;
    expect(row).not.toBeNull();
    const { c, mid } = layout(SCENE);
    expect(row.cover.length).toBe(W);
    const over = row.cover.filter((p) => Math.abs(p.x - mid) < 1.5 * c).map((p) => p.y);
    for (const y of over) expect(Math.abs(y - 190)).toBeLessThan(4);
    // The lower edge is behind the upper teeth: not free.
    expect(row.edge.filter((p) => Math.abs(p.x - mid) < c).every((p) => !p.free)).toBe(true);
  });

  it("says nothing of a photograph without a lower row", () => {
    // The upper row alone, hanging over a black contraster.
    const row = readLowerRow(photograph(SCENE), W, H);
    expect(row === null || row.margin.length < 0.2 * W).toBe(true);
    const flat = new Uint8ClampedArray(W * H * 4).fill(128);
    expect(readLowerRow(flat, W, H)).toBeNull();
  });
});
