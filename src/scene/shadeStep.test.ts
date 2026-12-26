import { describe, expect, it } from "vitest";
import { shadeLch } from "../core/shade";
import { crownShadeStep, initialCrownShade, lighterThanOwn } from "./shadeStep";
import { NEUTRAL_LIGHTING } from "./photoLight";

describe("the step from the person's own teeth to the crowns", () => {
  const own = { l: 78, c: 14, h: 80 };
  it("is the default's on a photograph alone with no shade chosen: a little lighter and paler, in their hue", () => {
    const step = crownShadeStep({ ...NEUTRAL_LIGHTING, ownEnamel: own }, undefined, true)!;
    expect(step.crown).toEqual(lighterThanOwn(own));
    expect(step.dL).toBeCloseTo(5, 5);
    expect(step.dC).toBeCloseTo(-3.6, 5);
    expect(step.dh).toBeCloseTo(0, 5);
  });
  it("is the chosen shade's when one is chosen, the hue the shorter way round", () => {
    const step = crownShadeStep({ ...NEUTRAL_LIGHTING, ownEnamel: { l: 70, c: 12, h: 350 } }, "natural", true)!;
    const crown = shadeLch("natural");
    expect(step.dL).toBeCloseTo(crown.l - 70, 5);
    expect(Math.abs(step.dh)).toBeLessThan(180);
    expect(step.dh).toBeCloseTo(((crown.h + 10 + 540) % 360) - 180, 5);
  });
  it("is nothing where the person's own enamel was not read", () => {
    expect(crownShadeStep(NEUTRAL_LIGHTING, undefined, true)).toBeNull();
  });
});

describe("the first colour on the shade ladder", () => {
  it("does not turn a pale upper row orange when a warm shadow below it holds the lightness down", () => {
    // A warm, softly lit portrait and the same smile cropped close. Below
    // the upper teeth the sampling strip can contain a lip or skin.
    const enamel = { l: 78.4, c: 7.6, h: 89 };
    const middle = { l: 74.3, c: 9.4, h: 79 };
    const below = { l: 63.7, c: 19, h: 52 };
    const shade = initialCrownShade(enamel, middle, below);
    expect(shade.c).toBeLessThanOrEqual(enamel.c + 2.4);
    expect(shade.l - enamel.l).toBeGreaterThan(2);
    expect(shade.l - middle.l).toBeLessThan(13);
    const face = initialCrownShade({ l: 78.4, c: 8.5, h: 83 });
    expect(Math.abs(face.l - shade.l)).toBeLessThan(3.5);
  });

  it("keeps a warm row warm and never chases low chroma to a bleached step in a dark photo", () => {
    const warm = { l: 72, c: 19, h: 77 };
    expect(initialCrownShade(warm)).toEqual(shadeLch("deep"));
    expect(initialCrownShade({ ...warm, c: 3 }).l).toBeLessThan(84);
    expect(initialCrownShade({ ...warm, l: 92, c: 4 })).toEqual(shadeLch("bleach-2"));
  });
});
