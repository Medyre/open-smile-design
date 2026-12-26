import { describe, expect, it } from "vitest";
import { createCollectionCrownForm, CROWN_COLLECTIONS } from "../teeth";
import { previewOutline, THUMB_SLOTS } from "./crownThumbnails";
import { toothFrame } from "./teeth2d";

describe("the studio view of a crown set", () => {
  it("places each visible face at one scale even when the source was already turned", () => {
    const set = CROWN_COLLECTIONS[0]!;
    for (const slot of THUMB_SLOTS) {
      const shape = createCollectionCrownForm(slot.fdi, set).outline;
      const angle = 0.14;
      const original = shape.map(({ x, y }) => ({
        x: 17 + 0.64 * x * Math.cos(angle) - y * Math.sin(angle),
        y: 23 + 0.64 * x * Math.sin(angle) + y * Math.cos(angle),
      }));
      const w = 8 * slot.apparentWidth, h = 9.5;
      const seen = previewOutline(original, slot, 10, w, h);
      const frame = toothFrame(seen);
      expect(Math.abs(frame.width / w - 1), String(slot.fdi)).toBeLessThan(0.03);
      expect(Math.abs(frame.length / h - 1), String(slot.fdi)).toBeLessThan(0.02);
      expect(Math.abs(frame.centre.x - 10)).toBeLessThan(0.1 * w);
      expect(Math.abs(frame.zenith.y - slot.zenithDrop)).toBeLessThan(0.1);
    }
  });
});
