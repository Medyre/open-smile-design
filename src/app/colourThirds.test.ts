import { describe, expect, it } from "vitest";
import { shadeLch, SHADE_PRESETS } from "../core/shade";
import { FRAG_SRC } from "../scene/crownShader";
import { OPTICS_DEFAULTS, OPTICS_RANGES } from "../teeth";
import {
  cervicalChromaMost, cervicalChromaShown, cervicalChromaStored, edgeOf, edgePatch, hueKeyRange, incisalChromaRange, neckChromaAt,
  neckOf, neckPatch,
} from "./colourThirds";

describe("the controls of the thirds", () => {
  it("show the neck's chroma over the middle as the shader draws it, and store it back", () => {
    // The same rule as the shader's (a crown no hand set: "Cervical chroma" 50 %).
    expect(FRAG_SRC).toContain("min(7.0, 0.7 * midC + 1.5) * clamp(uCervicalChroma, 0.0, 1.0) / 0.5 * look.neckChroma");
    for (const step of SHADE_PRESETS) {
      const lch = shadeLch(step.id);
      expect(cervicalChromaShown(0.5, lch)).toBeCloseTo(neckChromaAt(lch.c), 9);
      for (const stored of [0, 0.2, 0.5, 0.9]) expect(cervicalChromaStored(cervicalChromaShown(stored, lch), lch)).toBeCloseTo(stored, 9);
    }
    // At the natural step the neck takes about 0.7 of the middle's chroma more, as a natural central's (7.7 on 10.7).
    expect(neckChromaAt(shadeLch("natural").c) / shadeLch("natural").c).toBeGreaterThan(0.7);
    expect(neckChromaAt(shadeLch("natural").c) / shadeLch("natural").c).toBeLessThan(0.95);
  });

  it("keep every third within the colours of teeth: chroma to 30 C*, hue between orange and yellow", () => {
    for (const step of SHADE_PRESETS) {
      const lch = shadeLch(step.id);
      for (const key of ["cervicalHue", "incisalHue"] as const) {
        const [lo, hi] = hueKeyRange(lch, key);
        expect(lch.h + lo, step.id).toBeGreaterThanOrEqual(50);
        expect(lch.h + hi, step.id).toBeLessThanOrEqual(92);
        expect(lo).toBeLessThanOrEqual(0);
        expect(hi).toBeGreaterThanOrEqual(0);
      }
      const [clo, chi] = incisalChromaRange(lch);
      expect(lch.c + clo, step.id).toBeGreaterThanOrEqual(0);
      expect(lch.c + chi, step.id).toBeLessThanOrEqual(30);
      expect(lch.c + cervicalChromaMost(lch), step.id).toBeLessThanOrEqual(30);
    }
  });
});

describe("the neck and the edge, one value each", () => {
  it("is the natural default at zero and reads back what it wrote, held within the colours of teeth", () => {
    for (const step of SHADE_PRESETS) {
      const lch = shadeLch(step.id);
      const n0 = neckPatch(0, lch);
      expect(n0.cervicalLightness).toBeCloseTo(OPTICS_DEFAULTS.cervicalLightness, 6);
      expect(n0.cervicalChroma).toBeCloseTo(0.5, 6);
      const e0 = edgePatch(0, lch);
      expect(e0.incisalLightness).toBeCloseTo(OPTICS_DEFAULTS.incisalLightness, 6);
      for (const t of [-1, -0.4, 0, 0.35, 1]) {
        const n = neckPatch(t, lch), e = edgePatch(t, lch);
        expect(neckOf(n.cervicalChroma)).toBeCloseTo(t, 1);
        expect(edgeOf(e.incisalLightness)).toBeCloseTo(t, 1);
        const [hLo, hHi] = hueKeyRange(lch, "cervicalHue");
        expect(n.cervicalHue).toBeGreaterThanOrEqual(hLo);
        expect(n.cervicalHue).toBeLessThanOrEqual(hHi);
        expect(n.cervicalLightness).toBeGreaterThanOrEqual(OPTICS_RANGES.cervicalLightness[0]);
        expect(n.cervicalLightness).toBeLessThanOrEqual(OPTICS_RANGES.cervicalLightness[1]);
        const [cLo, cHi] = incisalChromaRange(lch);
        expect(e.incisalChroma).toBeGreaterThanOrEqual(cLo);
        expect(e.incisalChroma).toBeLessThanOrEqual(cHi);
      }
      // Warmer: darker, more chroma; lighter: lighter, paler.
      expect(neckPatch(1, lch).cervicalLightness).toBeLessThan(n0.cervicalLightness);
      expect(neckPatch(-1, lch).cervicalLightness).toBeGreaterThan(n0.cervicalLightness);
      expect(edgePatch(-1, lch).incisalChroma).toBeLessThan(e0.incisalChroma);
      expect(edgePatch(1, lch).incisalLightness).toBeGreaterThan(e0.incisalLightness);
    }
  });
});
