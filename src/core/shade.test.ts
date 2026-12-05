import { describe, expect, it } from "vitest";
import { chromaBounds, DEFAULT_SHADE, encodeLch, LCH_RANGE, NATURAL_CHROMA, isShade, lchToSrgb, nearestPreset, SHADE_PRESETS, shadeLch, shadeName, srgbToLch, toothLch, warmthLch } from "./shade";
import { widthProfileOf } from "./aesthetics";

describe("shade ladder", () => {
  it("runs from bleached to deep: lightness falls, chroma rises, hue turns warmer", () => {
    for (let i = 1; i < SHADE_PRESETS.length; i++) {
      const a = SHADE_PRESETS[i - 1]!.lch, b = SHADE_PRESETS[i]!.lch;
      expect(b.l).toBeLessThan(a.l);
      expect(b.c).toBeGreaterThan(a.c);
      expect(b.h).toBeLessThanOrEqual(a.h);
    }
  });
  it("puts the natural step on the published lightness and hue of upper incisors, its chroma on centrals as photographs show them, and the steps evenly", () => {
    const natural = shadeLch("natural");
    // Lightness as published; the hue on the warm path (a* above zero), not the spectrophotometer's 96.1°, which
    // reads green beside a person's own teeth in a photograph.
    expect(natural.l).toBe(85.3);
    expect(natural.c).toBe(NATURAL_CHROMA);
    expect(natural.h).toBeLessThan(90);
    // Read by the eyedropper on the centrals of 39 real smiles and the two paired cases: median C* 9.8.
    expect(NATURAL_CHROMA).toBeCloseTo(9.8, 5);
    expect(shadeLch("light").l - natural.l).toBeCloseTo(3.3, 1);
    expect(natural.l - shadeLch("medium").l).toBeCloseTo(2.7, 1);
    // Every step a tooth colour: never green (a* < 0), the deepest still light.
    for (const p of SHADE_PRESETS) expect(p.lch.c * Math.cos((p.lch.h * Math.PI) / 180)).toBeGreaterThanOrEqual(0);
    expect(shadeLch("deep").l).toBeGreaterThan(77);
    // Even chroma steps of 2.4 (the robust spread of the measured centrals, 2.2–2.5).
    for (let i = 1; i < SHADE_PRESETS.length; i++) expect(SHADE_PRESETS[i]!.lch.c - SHADE_PRESETS[i - 1]!.lch.c).toBeCloseTo(2.4, 5);
  });
  it("names no commercial shade tab", () => {
    for (const p of SHADE_PRESETS) expect(p.name).not.toMatch(/^(A|B|C|D|BL|OM)\d/);
  });
  it("stores a hand-set colour as one string and reads it back", () => {
    const s = encodeLch({ l: 87.25, c: 10, h: 85 });
    expect(s).toBe("lch 87.3 10.0 85.0");
    expect(isShade(s)).toBe(true);
    expect(shadeLch(s)).toEqual({ l: 87.3, c: 10, h: 85 });
    expect(isShade("lch 120 10 97")).toBe(false);
    expect(isShade("A2")).toBe(false);
    expect(shadeLch(undefined)).toEqual(shadeLch(DEFAULT_SHADE));
    expect(shadeName(s)).toBe("L* 87 C* 10 h 85°");
    expect(shadeName("deep")).toBe("Deep");
    expect(nearestPreset(shadeLch("warm")).id).toBe("warm");
  });
  it("converts CIELAB LCh to sRGB and back within a hundredth", () => {
    for (const p of SHADE_PRESETS) {
      const back = srgbToLch(lchToSrgb(p.lch));
      expect(back.l).toBeCloseTo(p.lch.l, 1);
      expect(back.c).toBeCloseTo(p.lch.c, 1);
      expect(back.h).toBeCloseTo(p.lch.h, 0);
    }
    const [r, g, b] = lchToSrgb({ l: 100, c: 0, h: 0 });
    expect(Math.min(r, g, b)).toBeGreaterThan(0.999);
  });

  it("holds every colour a control can set to the colours of teeth", () => {
    for (const l of [LCH_RANGE.l[0], 85, LCH_RANGE.l[1]]) for (const c of [0, 10, 40]) for (const h of [40, 82, 120]) {
      const t = toothLch({ l, c, h });
      const a = t.c * Math.cos((t.h * Math.PI) / 180), b = t.c * Math.sin((t.h * Math.PI) / 180);
      expect(a).toBeGreaterThanOrEqual(0); // never green
      expect(a).toBeLessThan(b / 2.5); // never orange or pink: yellow leads
      const [least, most] = chromaBounds(t.l);
      expect(t.c).toBeGreaterThanOrEqual(least - 1e-9); // a dark tooth is never grey
      expect(t.c).toBeLessThanOrEqual(most + 1e-9); // a light one never lemon
    }
    // The warm path: warmer is more chroma and a lower hue, a* rising with b*.
    const cool = warmthLch(0), warm = warmthLch(1);
    expect(warm.c).toBeGreaterThan(cool.c);
    expect(warm.c * Math.cos((warm.h * Math.PI) / 180)).toBeGreaterThan(cool.c * Math.cos((cool.h * Math.PI) / 180));
  });
  it("reads the width profiles once stored under their authors' names under the names of what they are", () => {
    expect(widthProfileOf("preston")).toBe("two-thirds");
    expect(widthProfileOf("snow")).toBe("quarters");
    expect(widthProfileOf("red")).toBe("red");
  });
});
