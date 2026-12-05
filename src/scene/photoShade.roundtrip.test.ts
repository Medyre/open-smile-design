import { describe, expect, it } from "vitest";
import { shadeLch, srgbToLch } from "../core/shade";
import { resolveCrownColors } from "./crownRender";
import { NEUTRAL_LIGHTING, type PhotoLighting } from "./photoLight";
import { shadeFromPhotoPatch } from "./photoShade";

/**
 * "Pick colour from photo": a press on enamel gives the designed teeth the
 * colour of the pressed place as drawn in that photograph. The pick
 * (`neutralizePhotoShade`) is the inverse of how a crown's middle third is
 * drawn (`resolveCrownColors`), so the round trip returns the pressed colour.
 * The GPU's own share (shading normalised to 1 facing the camera, the
 * highlights) is measured in the browser (`tests/e2e/colour-pick.pw.ts`).
 */
const de76 = (p: readonly number[], q: readonly number[]) => {
  const a = srgbToLch(p as [number, number, number]), b = srgbToLch(q as [number, number, number]);
  const ab = (x: { l: number; c: number; h: number }) => [x.l, x.c * Math.cos((x.h * Math.PI) / 180), x.c * Math.sin((x.h * Math.PI) / 180)];
  const [l1, a1, b1] = ab(a), [l2, a2, b2] = ab(b);
  return Math.hypot(l1! - l2!, a1! - a2!, b1! - b2!);
};

function patch(r: number, g: number, b: number) {
  const out = new Uint8ClampedArray(7 * 7 * 4);
  for (let i = 0; i < out.length; i += 4) out.set([r, g, b, 255], i);
  return out;
}

const LIGHTS: Record<string, PhotoLighting> = {
  // A smile under a warm light, highlights well below clipping.
  portrait: { ...NEUTRAL_LIGHTING, hasToothSample: true, tint: [1.08, 0.99, 0.86], highlightCeiling: 0.82, toothRgb: [0.76, 0.71, 0.64], toothLum: 0.71 },
  // A flash close-up: highlights at the top of the range, a reddish cast from the retractors and gingiva.
  retracted: { ...NEUTRAL_LIGHTING, hasToothSample: true, tint: [1.116, 0.973, 0.927], highlightCeiling: 0.96, toothRgb: [0.85, 0.76, 0.66], toothLum: 0.77 },
};

const ENAMEL: Record<string, readonly (readonly [number, number, number])[]> = {
  portrait: [[150, 128, 96], [180, 166, 140], [194, 182, 162], [212, 196, 170]],
  retracted: [[170, 150, 118], [212, 196, 170], [227, 218, 204], [236, 228, 214]],
};

describe("a picked colour is drawn as the place it was picked from", () => {
  for (const [name, lighting] of Object.entries(LIGHTS)) {
    it(`in a ${name}: the middle third of a central in the picked shade is the pressed colour (ΔE*ab < 1.5)`, () => {
      // Enamel as photographed, from a dark yellow tooth to a light one near the highlights; the
      // shade range (L* 60–100 under the photo's white) bounds what a pick can be in each photo.
      for (const rgb of ENAMEL[name]!) {
        const shade = shadeFromPhotoPatch(patch(rgb[0], rgb[1], rgb[2]), 7, 7, { x: 3, y: 3 }, 3, lighting);
        expect(shade).toMatch(/^lch /);
        const drawn = resolveCrownColors(shadeLch(shade), "central", lighting).base.map((v) => v * 255);
        expect(de76(drawn.map((v) => v / 255), rgb.map((v) => v / 255))).toBeLessThan(1.5);
      }
    });
  }

  it("a darker shade is never drawn lighter than a lighter one, in either photograph", () => {
    for (const lighting of Object.values(LIGHTS)) {
      const lum = (id: string) => { const [r, g, b] = resolveCrownColors(shadeLch(id), "central", lighting, id).base; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const ids = ["bleach-2", "bleach-1", "light", "natural", "medium", "warm", "deep"];
      for (let i = 1; i < ids.length; i++) expect(lum(ids[i]!)).toBeLessThan(lum(ids[i - 1]!));
    }
  });

  it("keeps deliberately selected bleach steps lighter and less yellow in a warm photo", () => {
    for (const lighting of Object.values(LIGHTS)) {
      const sampled = resolveCrownColors(shadeLch("bleach-2"), "central", lighting).base;
      const bleach = resolveCrownColors(shadeLch("bleach-2"), "central", lighting, "bleach-2").base;
      const previous = srgbToLch(sampled), chosen = srgbToLch(bleach);
      const yellow = (lch: ReturnType<typeof srgbToLch>) => lch.c * Math.sin(lch.h * Math.PI / 180);
      expect(chosen.l - previous.l).toBeGreaterThan(1.5);
      expect(yellow(previous) - yellow(chosen)).toBeGreaterThan(2);
      expect(Math.max(...bleach)).toBeLessThan(0.985);
      expect(resolveCrownColors(shadeLch("natural"), "central", lighting, "natural").base)
        .toEqual(resolveCrownColors(shadeLch("natural"), "central", lighting).base);
    }
  });
});
