import { describe, expect, it } from "vitest";
import { lchToSrgb, shadeLch, SHADE_PRESETS, srgbToLch } from "../core/shade";
import { readSurfaceCharacter } from "../teeth";
import { applyArchSurface } from "./designCrowns";
import { proposeDemoPlan } from "./propose";
import { bodyExposure, enamelSubstrate, mouthBackdrop } from "./restorationOptics";

const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const enc = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

describe("how light the body of a crown may be in a photograph", () => {
  it("leaves a shade the exposure can show as it is, and keeps a lighter one under the highlights", () => {
    const highlight = 0.70;
    expect(bodyExposure(0.30, highlight)).toBe(0.30);
    // Past the knee the body rises ever more slowly and never reaches 0.95 of the highlight.
    let previous = 0;
    for (let lum = 0.05; lum <= 1.2; lum += 0.05) {
      const out = bodyExposure(lum, highlight);
      expect(out).toBeGreaterThan(previous);
      expect(out).toBeLessThan(highlight * 0.95);
      previous = out;
    }
  });

  it("keeps the ladder in order in a dark exposure: every step is still lighter than the next", () => {
    const white = 0.62, highlight = 0.66;
    const bodies = SHADE_PRESETS.map((preset) => {
      const [r, g, b] = lchToSrgb(preset.lch).map(lin) as [number, number, number];
      return bodyExposure((0.2126 * r + 0.7152 * g + 0.0722 * b) * white, highlight);
    });
    for (let i = 1; i < bodies.length; i++) expect(bodies[i]!).toBeLessThan(bodies[i - 1]! - 0.003);
  });
});

describe("what a veneer is laid on: the photo's own teeth", () => {
  const white = lin(0.90 * 1.03);
  /** A colour under neutral light as this photo shows it. */
  const shown = (lch: { l: number; c: number; h: number }) => lchToSrgb(lch).map((v) => enc(lin(v) * white)) as [number, number, number];
  const lighting = { tint: [1, 1, 1] as const, toothRgb: shown(shadeLch("natural")), highlightCeiling: 0.90 };
  /** A photo of `width` × `height` whose pixels are the given reflectance under this light. */
  const photo = (width: number, height: number, at: (x: number, y: number) => readonly [number, number, number] | null) => {
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      const colour = at(x, y);
      const rgb = colour ? colour.map((v) => enc(Math.min(1, v * white)) * 255) : [70, 20, 22];
      rgba[p] = rgb[0]!; rgba[p + 1] = rgb[1]!; rgba[p + 2] = rgb[2]!; rgba[p + 3] = 255;
    }
    return rgba;
  };
  const read = (map: Uint8Array, width: number, x: number, y: number) => {
    const p = (y * width + x) * 4;
    return srgbToLch([enc((map[p]! / 255) ** 2), enc((map[p + 1]! / 255) ** 2), enc((map[p + 2]! / 255) ** 2)]);
  };
  const natural = lchToSrgb(shadeLch("natural")).map(lin) as [number, number, number];
  const deep = lchToSrgb(shadeLch("deep")).map(lin) as [number, number, number];

  it("reads an average tooth as average and carries enamel over the dark of the mouth", () => {
    const w = 64, h = 32;
    // Enamel in the upper half, the dark of the mouth below: no tooth to lay a veneer on there.
    const map = enamelSubstrate(photo(w, h, (_x, y) => (y < 16 ? natural : null)), w, h, lighting);
    const seen = read(map, w, 32, 6), carried = read(map, w, 32, 28);
    expect(seen.l).toBeCloseTo(85.3, 0);
    expect(seen.c).toBeCloseTo(shadeLch("natural").c, 0);
    expect(Math.abs(carried.l - seen.l)).toBeLessThan(1.5);
    expect(Math.abs(carried.c - seen.c)).toBeLessThan(1.5);
  });

  it("reads a darker, yellower tooth among lighter ones as darker and yellower, by less than it measures", () => {
    const w = 96, h = 32;
    const map = enamelSubstrate(photo(w, h, (x) => (x < 64 ? natural : deep)), w, h, lighting);
    const light = read(map, w, 20, 16), dark = read(map, w, 86, 16);
    expect(light.l - dark.l).toBeGreaterThan(3);
    // Shade and a dark tooth cannot be told apart: darkness counts for power 0.8 of its ratio.
    expect(light.l - dark.l).toBeLessThan(85.3 - 75.4);
    expect(dark.c - light.c).toBeGreaterThan(5);
    expect(dark.h).toBeLessThan(light.h);
  });

  it("takes the lightest teeth for average when the light estimate leaves them whiter than natural enamel", () => {
    const w = 96, h = 32;
    const pale = lchToSrgb({ l: 88, c: 5, h: 98 }).map(lin) as [number, number, number];
    const map = enamelSubstrate(photo(w, h, (x) => (x < 64 ? pale : deep)), w, h,
      { ...lighting, toothRgb: shown({ l: 88, c: 5, h: 98 }) });
    const light = read(map, w, 20, 16), dark = read(map, w, 86, 16);
    // The pale teeth are laid on as average incisors; the yellow one stays yellower than they are.
    expect(light.c).toBeGreaterThan(shadeLch("natural").c - 3);
    expect(light.c).toBeLessThan(shadeLch("natural").c + 3.5);
    expect(dark.c).toBeGreaterThan(light.c + 5);
  });
});

describe("crown or veneer is part of the design", () => {
  it("is kept with every designed tooth and can be taken back", () => {
    const plan = proposeDemoPlan({ widthPx: 1000, heightPx: 1000, url: "data:,", name: "demo.png" });
    expect(readSurfaceCharacter(plan.teeth[0]!.form?.params, plan.crownFamily).veneer).toBeUndefined();
    const veneers = applyArchSurface(plan, { veneer: 1 });
    for (const tooth of veneers.teeth) expect(readSurfaceCharacter(tooth.form?.params, plan.crownFamily).veneer).toBe(1);
    // The other optics of the surface stay as they were.
    expect(readSurfaceCharacter(veneers.teeth[0]!.form?.params, plan.crownFamily).gloss)
      .toBe(readSurfaceCharacter(plan.teeth[0]!.form?.params, plan.crownFamily).gloss);
    const crowns = applyArchSurface(veneers, { veneer: 0 });
    for (const tooth of crowns.teeth) expect(readSurfaceCharacter(tooth.form?.params, plan.crownFamily).veneer).toBeUndefined();
  });
});

describe("what is behind the crowns in a photograph", () => {
  // Four rows of one column each: gum, the old upper tooth, the dark of the mouth, a lower tooth.
  const W = 1, H = 4;
  const px = [[0.85, 0.45, 0.5], [0.9, 0.88, 0.82], [0.08, 0.04, 0.05], [0.88, 0.86, 0.8]];
  const rgba = new Uint8ClampedArray(px.flatMap((c) => [...c.map((v) => Math.round(v * 255)), 255]));
  const lighting = { toothRgb: [0.88, 0.86, 0.8] as [number, number, number], mouthDark: [0.08, 0.04, 0.05] as [number, number, number] };

  it("marks the old upper teeth as no backing even where they are kept (the alpha), the mouth and the lower teeth as backing", () => {
    const alpha = (out: Uint8Array) => Array.from({ length: H }, (_, i) => out[i * 4 + 3]);
    // Kept whole (a retracted photograph whose old edge was not read): the teeth are there, but not behind the crowns.
    expect(alpha(mouthBackdrop(rgba, W, H, lighting, true))).toEqual([255, 0, 255, 0]);
    // The old edge read between the old tooth and the mouth: the tooth under it is a lower tooth, behind the crowns.
    expect(alpha(mouthBackdrop(rgba, W, H, lighting, false, new Float32Array([1.5])))).toEqual([255, 0, 255, 255]);
  });
});
