import { expect, it } from "vitest";
import { shadeLch } from "../core/shade";
import { NEUTRAL_LIGHTING, photoShadeExposureGain } from "./photoLight";
import { enamelOfCircle, PICK_RADIUS_MM, pickRadiusPx, shadeFromPhotoPatch } from "./photoShade";
import { srgbToLch as lchOf } from "../core/shade";

function patch(r: number, g: number, b: number) {
  const out = new Uint8ClampedArray(7 * 7 * 4);
  for (let i = 0; i < out.length; i += 4) out.set([r, g, b, 255], i);
  return out;
}

const sample = (rgba: Uint8ClampedArray, lighting = NEUTRAL_LIGHTING) => shadeFromPhotoPatch(rgba, 7, 7, { x: 3, y: 3 }, 3, lighting);

it("keeps the body shade when a patch includes flash and shadow pixels", () => {
  const enamel = patch(218, 206, 185);
  const expected = sample(enamel);
  enamel.set([255, 255, 255, 255], (3 * 7 + 3) * 4);
  enamel.set([25, 12, 12, 255], (3 * 7 + 4) * 4);
  expect(expected).toMatch(/^lch /);
  expect(sample(enamel)).toBe(expected);
  expect(sample(patch(186, 90, 112))).toBeNull();
});

it("removes camera exposure and tint before saving a sampled tooth shade", () => {
  const lighting = { ...NEUTRAL_LIGHTING, hasToothSample: true, tint: [1.12, 0.995, 0.8] as const };
  const source = [218, 206, 185];
  const gain = photoShadeExposureGain(lighting);
  const photoRgb = source.map((channel, i) => {
    const linear = ((channel / 255 + 0.055) / 1.055) ** 2.4 * gain * lighting.tint[i]!;
    return (1.055 * linear ** (1 / 2.4) - 0.055) * 255;
  });
  const picked = sample(patch(photoRgb[0]!, photoRgb[1]!, photoRgb[2]!), lighting);
  expect(picked).toMatch(/^lch /);
  const restored = shadeLch(picked);
  const expected = shadeLch(sample(patch(218, 206, 185)));
  expect(Math.abs(restored.l - expected.l)).toBeLessThan(0.5);
  expect(Math.abs(restored.c - expected.c)).toBeLessThan(0.75);
  expect(Math.abs(restored.h - expected.h)).toBeLessThan(2.5);
});

it("takes the colour of a circle of enamel, its glare, a crack and the gum it reaches left out", () => {
  // A circle 41 px across: enamel with a little grain, a band of clipped glare and a softer sheen over a quarter of
  // it, a dark crack across it, and the gum over its top edge.
  const size = 41, r = 20, rgba = new Uint8ClampedArray(size * size * 4);
  const enamel = [214, 198, 172];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const o = (y * size + x) * 4, grain = ((x * 7 + y * 13) % 5) - 2;
    let px = [enamel[0]! + grain, enamel[1]! + grain, enamel[2]! + grain];
    if (x > 24 && x < 34) px = y % 3 ? [255, 255, 252] : [246, 240, 232];
    if (Math.abs(x - y) < 2) px = [92, 80, 70];
    if (y < 6) px = [196, 92, 104];
    rgba.set([...px, 255], o);
  }
  const rgb = enamelOfCircle(rgba, size, size, { x: r, y: r }, r)!;
  const got = lchOf(rgb), want = lchOf(enamel.map((v) => v / 255) as [number, number, number]);
  expect(Math.abs(got.l - want.l)).toBeLessThan(1);
  expect(Math.abs(got.c - want.c)).toBeLessThan(1);
  expect(Math.abs(got.h - want.h)).toBeLessThan(2);
});

it("takes a light tooth whose red is at the top of the camera's range, as flash photographs show it", () => {
  const size = 21, rgba = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < size * size; i++) rgba.set([255, 228 + (i % 3), 196 + (i % 5), 255], i * 4);
  expect(enamelOfCircle(rgba, size, size, { x: 10, y: 10 }, 10)).not.toBeNull();
});

it("sizes the circle in millimetres of the tooth: from the photo's scale, else from a central drawn 8.6 mm wide", () => {
  const central = { fdi: 11, outline: [{ x: 100, y: 0 }, { x: 272, y: 0 }, { x: 272, y: 200 }, { x: 100, y: 200 }] };
  expect(pickRadiusPx({ mmPerPx: 0.05, teeth: [] }, { w: 4000, h: 3000 })).toBeCloseTo(PICK_RADIUS_MM / 0.05);
  expect(pickRadiusPx({ mmPerPx: null, teeth: [central] as never }, { w: 4000, h: 3000 })).toBeCloseTo((PICK_RADIUS_MM * 172) / 8.6);
});
