import { expect, it } from "vitest";
import { holdCrownHue } from "./retractedPasses";

const hueOf = (r: number, g: number, b: number) => {
  const lin = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const R = lin(r), G = lin(g), B = lin(b);
  const x = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047), y = f(0.2126 * R + 0.7152 * G + 0.0722 * B), z = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883);
  const a = 500 * (x - y), bb = 200 * (y - z);
  return { L: 116 * y - 16, c: Math.hypot(a, bb), h: (Math.atan2(bb, a) * 180) / Math.PI };
};

it("turns a crown pixel redder than the person's teeth round to their hue, keeping its lightness and chroma", () => {
  // a pink crown pixel (h ≈ 46°), a cream one (h ≈ 70°), a grey one, and one not drawn
  const pixels = new Uint8ClampedArray([251, 216, 204, 255, 250, 225, 195, 255, 220, 220, 220, 255, 251, 216, 204, 0]);
  const before = hueOf(251, 216, 204);
  const crowns = new Uint8ClampedArray(16).fill(255);
  holdCrownHue(pixels, crowns, 4, 1, 57);
  const pink = hueOf(pixels[0]!, pixels[1]!, pixels[2]!);
  expect(pink.h).toBeGreaterThan(54);
  expect(pink.L).toBeCloseTo(before.L, 0);
  expect(Math.abs(pink.c - before.c)).toBeLessThan(1.5);
  expect([...pixels.slice(4, 8)]).toEqual([250, 225, 195, 255]);
  expect([...pixels.slice(8, 12)]).toEqual([220, 220, 220, 255]);
  expect([...pixels.slice(12, 16)]).toEqual([251, 216, 204, 0]);
  // beyond the crowns' outlines nothing is turned
  const gum = new Uint8ClampedArray([251, 216, 204, 255]);
  holdCrownHue(gum, new Uint8ClampedArray(4), 1, 1, 57);
  expect([...gum]).toEqual([251, 216, 204, 255]);
});
