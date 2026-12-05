import { describe, expect, it } from "vitest";
import { css, mixOklch, oklchToRgb, parseOklch } from "./colors";

describe("colours", () => {
  it("parses the token forms", () => {
    expect(parseOklch("oklch(96% 0.02 95)")).toEqual({ l: 0.96, c: 0.02, h: 95, a: 1 });
    expect(parseOklch(" oklch(15% 0.02 334 / 70%) ")).toEqual({ l: 0.15, c: 0.02, h: 334, a: 0.7 });
    expect(parseOklch("oklch(0.5 0.1 20 / 0.4)")).toEqual({ l: 0.5, c: 0.1, h: 20, a: 0.4 });
    expect(parseOklch("#fff")).toBeNull();
  });
  it("converts known colours", () => {
    expect(oklchToRgb({ l: 1, c: 0, h: 0, a: 1 })).toMatchObject({ r: 255, g: 255, b: 255 });
    expect(oklchToRgb({ l: 0, c: 0, h: 0, a: 1 })).toMatchObject({ r: 0, g: 0, b: 0 });
    // The room's cherry #2f1d2b.
    const c = oklchToRgb({ l: 0.26, c: 0.037, h: 334.9, a: 1 });
    expect(Math.abs(c.r - 0x2f)).toBeLessThanOrEqual(2);
    expect(Math.abs(c.g - 0x1d)).toBeLessThanOrEqual(2);
    expect(Math.abs(c.b - 0x2b)).toBeLessThanOrEqual(2);
    expect(css({ l: 1, c: 0, h: 0, a: 1 }, 0.5)).toBe("rgba(255, 255, 255, 0.5)");
  });
  it("mixes the short way round the hue circle", () => {
    expect(mixOklch({ l: 0, c: 0, h: 350, a: 1 }, { l: 1, c: 0, h: 10, a: 1 }, 0.5).h).toBeCloseTo(0);
  });
});
