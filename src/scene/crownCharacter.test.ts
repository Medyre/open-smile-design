import { describe, expect, it } from "vitest";
import { CROWN_CHARACTER_GLSL, MAX_CRACKS, characterSeedOf, crackLayout, crackUniforms } from "./crownCharacter";
import { FRAG_SRC } from "./crownShader";
import { OPTICS_DEFAULTS, OPTICS_RANGES } from "../teeth/optics";

// The seeds of the upper front teeth as the renderer gives them (crownRender: by the tooth's place in the row and side).
const toothSeed = (fdi: number) => (fdi % 10) * 1.73 + ([1, 4].includes(Math.floor(fdi / 10)) ? 0.4 : 2.1);
const FRONT = [13, 12, 11, 21, 22, 23];

describe("the cracks of a crown", () => {
  it("run where the tooth's seed puts them, the same each time; another pattern (vary) moves them", () => {
    for (const fdi of FRONT) {
      const seed = characterSeedOf(toothSeed(fdi), 0);
      expect(crackLayout(seed, 5, 0)).toEqual(crackLayout(seed, 5, 0));
      const varied = crackLayout(characterSeedOf(toothSeed(fdi), 1), 5, 0);
      expect(varied.map((c) => c.x)).not.toEqual(crackLayout(seed, 5, 0).map((c) => c.x));
    }
  });

  it("are laid differently on every tooth, the two of a pair not mirror images of each other", () => {
    const firsts = FRONT.map((fdi) => crackLayout(characterSeedOf(toothSeed(fdi), 0), 3, 0));
    for (let i = 0; i < firsts.length; i++) for (let j = i + 1; j < firsts.length; j++) {
      expect(firsts[i]!.map((c) => c.x.toFixed(3)), `${FRONT[i]} / ${FRONT[j]}`).not.toEqual(firsts[j]!.map((c) => c.x.toFixed(3)));
    }
    // (x is mesial positive on both sides: equal values would mirror about the midline.)
    for (const [a, b] of [[11, 21], [12, 22], [13, 23]] as const) {
      const xa = crackLayout(characterSeedOf(toothSeed(a), 0), 3, 0).map((c) => c.x);
      const xb = crackLayout(characterSeedOf(toothSeed(b), 0), 3, 0).map((c) => c.x);
      expect(Math.max(...xa.map((x, k) => Math.abs(x - xb[k]!))), `${a} / ${b}`).toBeGreaterThan(0.05);
    }
  });

  it("one more leaves the others where they were; never two together; inside the face", () => {
    for (let s = 0; s < 40; s++) {
      const seed = characterSeedOf(s * 0.37, s % 3);
      const five = crackLayout(seed, 5, 0);
      expect(five).toHaveLength(MAX_CRACKS);
      expect(crackLayout(seed, 3, 0)).toEqual(five.slice(0, 3));
      const xs = five.map((c) => c.x).sort((a, b) => a - b);
      for (let k = 1; k < xs.length; k++) expect(xs[k]! - xs[k - 1]!).toBeGreaterThan(0.05);
      for (const c of five) {
        expect(Math.abs(c.x)).toBeLessThan(0.4);
        expect(c.top).toBeGreaterThanOrEqual(0.12);
        expect(c.bottom - c.top).toBeGreaterThan(0.1);
        expect(c.width).toBeGreaterThan(0.002);
        expect(c.width).toBeLessThan(0.007);
      }
    }
    expect(crackLayout(1, 0, 0)).toEqual([]);
    expect(crackLayout(1, 9, 0)).toHaveLength(MAX_CRACKS);
    expect(OPTICS_RANGES.cracks[1]).toBe(MAX_CRACKS);
  });

  it("most begin at the incisal edge; stained ones (an older tooth's) run further up; some branch", () => {
    const all = Array.from({ length: 60 }, (_, s) => crackLayout(s * 0.91 + 0.3, 5, 0)).flat();
    const fromEdge = all.filter((c) => c.bottom > 1).length / all.length;
    expect(fromEdge).toBeGreaterThan(0.65);
    expect(fromEdge).toBeLessThan(0.95);
    const branching = all.filter((c) => c.branchAt > 0).length / all.length;
    expect(branching).toBeGreaterThan(0.2);
    expect(branching).toBeLessThan(0.6);
    for (const c of all.filter((k) => k.branchAt > 0)) {
      expect(c.branchAt).toBeLessThan(c.bottom);
      expect(c.branchAt).toBeGreaterThan(c.top);
    }
    const length = (amber: number) => {
      const cs = Array.from({ length: 60 }, (_, s) => crackLayout(s * 0.91 + 0.3, 5, amber)).flat();
      return cs.reduce((sum, c) => sum + c.bottom - c.top, 0) / cs.length;
    };
    expect(length(1)).toBeGreaterThan(length(0) * 1.1);
  });

  it("go to the shader as two vec4 each", () => {
    const cs = crackLayout(2.5, 2, 0);
    const { a, b } = crackUniforms(cs);
    expect(a).toHaveLength(4 * MAX_CRACKS);
    expect(Array.from(a.slice(0, 4))).toEqual([cs[0]!.x, cs[0]!.top, cs[0]!.bottom, cs[0]!.lean].map(Math.fround));
    expect(b[1]).toBeCloseTo(cs[0]!.side * cs[0]!.strength, 6);
    expect(Array.from(a.slice(8))).toEqual(new Array(12).fill(0));
  });
});

describe("the characterisations in the crown shader", () => {
  it("are drawn from the module, called once from the shader's main, the highlight broken along the cracks", () => {
    expect(FRAG_SRC).toContain(CROWN_CHARACTER_GLSL);
    expect(FRAG_SRC.match(/characterise\(refl, /g)).toHaveLength(1);
    expect(FRAG_SRC).toMatch(/relief \*= 1\.0 \+ crackSheen;/);
    expect(FRAG_SRC).toMatch(/float rimV = smoothstep\(mix\(0\.95, 0\.915, haloAmount\) \+ haloWobble\(uMes\), 0\.985, v\);/);
  });

  it("leave a crown with none of them as it was (an older project, the default)", () => {
    expect(OPTICS_DEFAULTS.intensive).toBe(0);
    expect(OPTICS_DEFAULTS.cracks).toBe(0);
    expect(OPTICS_DEFAULTS.mamelonTint).toBe(0);
    // Nothing is done to the colour, nor to the highlight, unless one is set.
    expect(CROWN_CHARACTER_GLSL).toMatch(/bool any = uOpal\.z != 0\.0 \|\| uCharacter\.x > 0\.0 \|\| uCharacter\.w > 0\.5;\s*if \(!any\) return refl;/);
    expect(CROWN_CHARACTER_GLSL.indexOf("crackSheen = 0.0;")).toBeLessThan(CROWN_CHARACTER_GLSL.indexOf("if (!any) return refl;"));
  });

  it("are made of noise in the crown's frame, seeded by the tooth and the hand's vary alone (nothing that changes between frames)", () => {
    const uniforms = new Set(CROWN_CHARACTER_GLSL.match(/\bu[A-Z]\w*/g));
    expect([...uniforms].sort()).toEqual(["uCharacter", "uCharacterSeed", "uCrackA", "uCrackB", "uCrackTint", "uOpal", "uToothSeed"]);
    expect(CROWN_CHARACTER_GLSL).toContain("float seed = uToothSeed + 7.31 * uCharacterSeed;");
    expect(characterSeedOf(2, 1)).toBeCloseTo(2 + 7.31, 9);
    // The forms are noise (fbm, warped), not circles and sines: no plain distance to a fixed centre, no ruled sine bands.
    expect(CROWN_CHARACTER_GLSL).toMatch(/chFbm/);
    expect(CROWN_CHARACTER_GLSL).not.toMatch(/sin\(v \*/);
    // Derivatives (the pixel's size) are taken before any branch.
    expect(CROWN_CHARACTER_GLSL.indexOf("fwidth(")).toBeLessThan(CROWN_CHARACTER_GLSL.indexOf("if (!any)"));
  });
});
