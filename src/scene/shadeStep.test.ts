import { describe, expect, it } from "vitest";
import { shadeLch } from "../core/shade";
import { crownShadeStep, lighterThanOwn } from "./shadeStep";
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
