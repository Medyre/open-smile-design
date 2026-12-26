import { describe, expect, it } from "vitest";
import { measureRetractedDentition } from "./retractedObservations";
import { readUpperRow } from "./upperRow";

import { H, W, layout, photograph, type Rgb, type Scene } from "../../fixtures/syntheticRetracted";

const PINK: Rgb = [205, 112, 118], IVORY: Rgb = [232, 220, 198], BLACK: Rgb = [12, 10, 12];

function expectRow(rgba: Uint8ClampedArray, s: Scene, upTo = 3) {
  const row = readUpperRow(rgba, W, H);
  expect(row).not.toBeNull();
  const { c, mid, right, left } = layout(s);
  expect(Math.abs(row!.seam.x - mid)).toBeLessThan(0.06 * c);
  for (let k = 1; k <= upTo; k++) {
    const r = row!.teeth.find((t) => t.fdi === 10 + k), l = row!.teeth.find((t) => t.fdi === 20 + k);
    expect(r, "tooth 1" + k).toBeDefined();
    expect(l, "tooth 2" + k).toBeDefined();
    expect(Math.abs(r!.left.x - right[k]!)).toBeLessThan(0.06 * c);
    expect(Math.abs(r!.right.x - right[k - 1]!)).toBeLessThan(0.06 * c + (k === 1 ? (s.diastema ?? 0) / 2 : 0));
    expect(Math.abs(l!.right.x - left[k]!)).toBeLessThan(0.06 * c);
  }
  return row!;
}

describe("the upper row read on a retracted photograph", () => {
  it("numbers 13 to 23 on a black contraster, and finds the centrals' necks and edges", () => {
    const s: Scene = { gum: PINK, enamel: IVORY, below: BLACK };
    const row = expectRow(photograph(s), s);
    const c11 = row.teeth.find((t) => t.fdi === 11)!;
    expect(Math.abs(c11.cervical!.y - 120)).toBeLessThan(4);
    expect(Math.abs(c11.incisal!.y - 250)).toBeLessThan(4);
    // A canine has a cusp tip, below its sides.
    const canine = row.teeth.find((t) => t.fdi === 13)!;
    expect(canine.cusp).toBeDefined();
  });

  it("learns soft, warm colours from the photograph itself: dim gum and yellow enamel in orange light", () => {
    const s: Scene = { gum: [150, 72, 52], enamel: [196, 168, 118], below: [40, 18, 14], light: 0.85 };
    expectRow(photograph(s), s);
  });

  it("keeps the contact between the centrals when a wet highlight splits across either tooth", () => {
    // Bright streaks on the same crown once read as two sides of a dark
    // contact, numbering a lateral as the other central or losing the row.
    for (const [mid, offset] of [[376, -38], [396, 30], [376, 58]] as const) {
      const s: Scene = { gum: [190, 99, 94], enamel: [198, 172, 149], below: [25, 18, 8], mid };
      const pixels = photograph(s);
      for (let y = 153; y < 218; y++) for (const dx of [-3, -2, -1, 2, 3]) {
        pixels.set([248, 241, 229, 255], 4 * (y * W + mid + offset + dx));
      }
      expectRow(pixels, s);
    }
  });

  it("puts the midline in the middle of a diastema", () => {
    const s: Scene = { gum: PINK, enamel: IVORY, below: BLACK, diastema: 22 };
    expectRow(photograph(s), s, 2);
  });

  it("reads the row in occlusion, where the upper edges overlap the lower teeth", () => {
    const s: Scene = { gum: PINK, enamel: IVORY, below: "lower" };
    const row = expectRow(photograph(s), s, 2);
    const c21 = row.teeth.find((t) => t.fdi === 21)!;
    expect(c21.incisal).toBeDefined();
    expect(Math.abs(c21.incisal!.y - 250)).toBeLessThan(5);
  });

  it("finds the midline of a row photographed off centre", () => {
    const s: Scene = { gum: PINK, enamel: IVORY, below: BLACK, mid: 340 };
    expectRow(photograph(s), s, 2);
  });

  it("keeps the marks other code reads, and says nothing on a photograph without teeth", () => {
    const s: Scene = { gum: PINK, enamel: IVORY, below: BLACK };
    const ids = new Set(measureRetractedDentition(photograph(s), W, H).map((m) => m.id));
    for (const id of ["upper-seam", "fdi-11-left", "fdi-11-right", "fdi-11-cervical", "fdi-11-incisal", "fdi-21-gingival-margin-0", "fdi-13-cusp"])
      expect(ids.has("observed-retracted-" + id), id).toBe(true);
    const plain = new Uint8ClampedArray(W * H * 4).map((_, i) => (i % 4 === 3 ? 255 : PINK[i % 4]!));
    expect(readUpperRow(plain, W, H)).toBeNull();
  });
});
