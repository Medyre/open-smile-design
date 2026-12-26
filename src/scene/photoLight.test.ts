import { lchToSrgb, SHADE_PRESETS, srgbToLch } from "../core/shade";
import { describe, expect, it } from "vitest";
import { scaleArchLength } from "./edit";
import { shadeEnamel } from "./paintAfter";
import {
  constrainTintToNaturalEnamel,
  temperReflectedRed,
  readFlashProfile,
  enamelUnderCrownsFromPixels,
  teethMiddleFromPixels,
  estimateFineNoise,
  estimateOpticalBlurPx,
  estimatePhotoLighting,
  estimateShadeColour,
  estimateScleraTintFromSamples,
  NEUTRAL_LIGHTING,
  SHADE_COLOUR_DEFAULT,
  withGingivalReference,
} from "./photoLight";
import { srgbToOklch } from "./colors";
import { proposeDemoPlan } from "./propose";
import { toothFrame } from "./teeth2d";

it("uses the photographed gingival hue and adjusts its value to portrait exposure", () => {
  const reference = { gingiva: [0.75, 0.42, 0.38], enamel: [0.86, 0.82, 0.76] } as const;
  const source = srgbToOklch(...reference.gingiva);
  const adapted = withGingivalReference({
    ...NEUTRAL_LIGHTING, hasToothSample: true, toothRgb: [0.72, 0.68, 0.62],
  }, reference);
  expect(adapted.hasGumSample).toBe(true);
  expect(adapted.gumHue).toBeCloseTo(source.h);
  expect(adapted.gumLightness).toBeLessThan(source.l);
  expect(adapted.gumLightness).toBeGreaterThan(0.4);
});

function gaussianBlur1dHorizontal(src: Float32Array, w: number, h: number, sigma: number): Float32Array {
  if (sigma <= 0) return new Float32Array(src);
  const r = Math.max(1, Math.ceil(sigma * 3));
  const kernel = new Float32Array(2 * r + 1);
  let sum = 0;
  for (let i = -r; i <= r; i++) {
    const v = Math.exp(-(i * i) / (2 * sigma * sigma));
    kernel[i + r] = v;
    sum += v;
  }
  for (let i = 0; i < kernel.length; i++) kernel[i]! /= sum;
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let i = -r; i <= r; i++) {
        const sx = Math.max(0, Math.min(w - 1, x + i));
        acc += src[row + sx]! * kernel[i + r]!;
      }
      out[row + x] = acc;
    }
  }
  return out;
}

describe("portrait lighting estimation, clinical shades, and arch refinement", () => {
  it("falls back safely to neutral lighting with photographic dynamic range bounds", () => {
    expect(estimatePhotoLighting(null, [])).toBe(NEUTRAL_LIGHTING);
    expect(estimatePhotoLighting(undefined, [{ x: 0, y: 0 }])).toBe(NEUTRAL_LIGHTING);
    expect(NEUTRAL_LIGHTING.highlightCeiling).toBeGreaterThan(0.7);
    expect(NEUTRAL_LIGHTING.highlightCeiling).toBeLessThan(1.0);
    expect(NEUTRAL_LIGHTING.blackFloor).toBeGreaterThan(0);
    expect(NEUTRAL_LIGHTING.blackFloor).toBeLessThan(0.2);
    expect(NEUTRAL_LIGHTING.blurPx).toBeGreaterThan(0);
  });

  it("estimates optical blur monotonically at native resolution and stays invariant to contrast", () => {
    const w = 64;
    const h = 40;
    const makeStep = (lo: number, hi: number) => {
      const buf = new Float32Array(w * h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          buf[y * w + x] = x < 32 ? lo : hi;
        }
      }
      return buf;
    };

    const sharp = makeStep(0.20, 0.85);
    const medium = gaussianBlur1dHorizontal(sharp, w, h, 1.4);
    const soft = gaussianBlur1dHorizontal(sharp, w, h, 2.8);
    const softLowContrast = gaussianBlur1dHorizontal(makeStep(0.35, 0.65), w, h, 2.8);

    const bSharp = estimateOpticalBlurPx(sharp, w, h)!;
    const bMedium = estimateOpticalBlurPx(medium, w, h)!;
    const bSoft = estimateOpticalBlurPx(soft, w, h)!;
    const bSoftLow = estimateOpticalBlurPx(softLowContrast, w, h)!;

    expect(bSharp).toBeLessThan(0.60);
    expect(bMedium).toBeGreaterThan(bSharp + 0.45);
    expect(bSoft).toBeGreaterThan(bMedium + 0.35);
    expect(Math.abs(bSoft - bSoftLow)).toBeLessThan(0.15);
  });

  it("estimates neutral scene white balance from sclera while rejecting iris, caruncle and catchlights", () => {
    const noise = [
      // Dark brown iris pixels
      ...Array.from({ length: 12 }, () => ({ r: 0.18, g: 0.13, b: 0.10 })),
      // Pink medial caruncle / lid margin pixels
      ...Array.from({ length: 10 }, () => ({ r: 0.76, g: 0.45, b: 0.46 })),
      // Clipped specular corneal catchlights
      ...Array.from({ length: 6 }, () => ({ r: 1.0, g: 1.0, b: 1.0 })),
    ];

    const warmSclera = [
      ...noise,
      ...Array.from({ length: 24 }, () => ({ r: 0.86, g: 0.79, b: 0.68 })),
    ];
    const coolSclera = [
      ...noise,
      ...Array.from({ length: 24 }, () => ({ r: 0.74, g: 0.80, b: 0.88 })),
    ];
    const neutralSclera = [
      ...noise,
      ...Array.from({ length: 24 }, () => ({ r: 0.82, g: 0.82, b: 0.82 })),
    ];

    const warmTint = estimateScleraTintFromSamples(warmSclera)!;
    const coolTint = estimateScleraTintFromSamples(coolSclera)!;
    const neutralTint = estimateScleraTintFromSamples(neutralSclera)!;

    expect(warmTint[0]).toBeGreaterThan(warmTint[1] + 0.05);
    expect(warmTint[1]).toBeGreaterThan(warmTint[2] + 0.08);
    expect(coolTint[2]).toBeGreaterThan(coolTint[1] + 0.08);
    expect(coolTint[1]).toBeGreaterThan(coolTint[0] + 0.05);
    expect(neutralTint[0]).toBeCloseTo(1, 3);
    expect(neutralTint[1]).toBeCloseTo(1, 3);
    expect(neutralTint[2]).toBeCloseTo(1, 3);

    // Every sclera illuminant is luminance-normalized so it never shifts tooth L*
    for (const t of [warmTint, coolTint, neutralTint]) {
      expect(0.2126 * t[0] + 0.7152 * t[1] + 0.0722 * t[2]).toBeCloseTo(1, 5);
    }

    // Linear adaptation preserves even ΔE steps across the ladder under both warm and cool casts
    const dec = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const enc = (v: number) => {
      const c = Math.max(0, Math.min(1, v));
      return c <= 0.0031308 ? 12.92 * c : 1.055 * (c ** (1 / 2.4)) - 0.055;
    };
    const wLin = dec(0.88);
    for (const tint of [warmTint, coolTint]) {
      const labs = SHADE_PRESETS.map((preset) => {
        const s = lchToSrgb(preset.lch);
        let lin = [dec(s[0]) * wLin * tint[0], dec(s[1]) * wLin * tint[1], dec(s[2]) * wLin * tint[2]];
        const peak = Math.max(...lin);
        if (peak > 0.96) lin = lin.map((v) => v * (0.96 / peak));
        const lch = srgbToLch([enc(lin[0]!), enc(lin[1]!), enc(lin[2]!)]);
        const rad = (lch.h * Math.PI) / 180;
        return { l: lch.l, a: lch.c * Math.cos(rad), b: lch.c * Math.sin(rad) };
      });
      const steps = labs.slice(1).map((lab, i) => {
        const prev = labs[i]!;
        return Math.hypot(lab.l - prev.l, lab.a - prev.a, lab.b - prev.b);
      });
      const minStep = Math.min(...steps);
      const maxStep = Math.max(...steps);
      // Adjacent step ΔE stays even (ratio well under 1.25) and every step gets darker
      expect(maxStep / minStep).toBeLessThan(1.25);
      for (let i = 1; i < labs.length; i++) {
        expect(labs[i]!.l).toBeLessThan(labs[i - 1]!.l - 2);
      }
      // Under warm light, Warm and Deep stay warm golden-ivory (a* > -0.5), never greenish-khaki
      if (tint === warmTint) {
        expect(labs[5]!.a).toBeGreaterThan(-0.5);
        expect(labs[6]!.a).toBeGreaterThan(0);
      }
    }
  });

  it("walks the shade ladder from bleached to deep: darker steps are lower in value and higher in chroma", () => {
    const base = { l: 0.94, c: 0.02, h: 90, a: 1 };
    const steps = SHADE_PRESETS.map((preset) => shadeEnamel(base, preset.id));
    for (let i = 1; i < steps.length; i++) {
      expect(steps[i]!.l).toBeLessThan(steps[i - 1]!.l);
      expect(steps[i]!.c).toBeGreaterThan(steps[i - 1]!.c);
    }
    // A hand-set colour is drawn as given, and an unknown name falls back to the default step.
    const natural = SHADE_PRESETS.find((p) => p.id === "natural")!.lch;
    expect(shadeEnamel(base, `lch ${natural.l} ${natural.c} ${natural.h}`)).toEqual(shadeEnamel(base, "natural"));
    expect(shadeEnamel(base, "no-such-shade")).toEqual(shadeEnamel(base, undefined));
  });

  it("scales designed arch incisal length cleanly while preserving kept teeth", () => {
    const demo = proposeDemoPlan({ widthPx: 1000, heightPx: 1000, url: "data:,", name: "demo.png" });
    const plan = {
      ...demo,
      teeth: demo.teeth.map((t) => (t.fdi === 15 ? { ...t, state: "kept" as const } : t)),
    };
    const centralBefore = toothFrame(plan.teeth.find((t) => t.fdi === 11)!.outline).length;
    const keptBefore = toothFrame(plan.teeth.find((t) => t.fdi === 15)!.outline).length;

    const longer = scaleArchLength(plan, 1.08);
    const centralAfter = toothFrame(longer.teeth.find((t) => t.fdi === 11)!.outline).length;
    const keptAfter = toothFrame(longer.teeth.find((t) => t.fdi === 15)!.outline).length;

    expect(centralAfter).toBeCloseTo(centralBefore * 1.08, 1);
    expect(keptAfter).toBeCloseTo(keptBefore, 4);
  });
});

describe("the light estimate against the photo's own teeth", () => {
  const dec = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const enc = (v: number) => { const c = Math.max(0, Math.min(1, v)); return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055; };
  const exposure = 0.7;
  /** A tooth of this colour as a photo under a light of this tint shows it. */
  const photographed = (lch: { l: number; c: number; h: number }, light: readonly number[]) =>
    lchToSrgb(lch).map((v, i) => enc(dec(v) * exposure * light[i]!)) as [number, number, number];
  /** The photo's enamel with a tint divided out, as a colour under neutral light. */
  const neutralized = (rgb: readonly number[], tint: readonly number[]) => {
    const lin = rgb.map((v, i) => dec(v) / (exposure * tint[i]!));
    const lab = srgbToLch([enc(lin[0]!), enc(lin[1]!), enc(lin[2]!)]);
    const rad = (lab.h * Math.PI) / 180;
    return { l: lab.l, a: lab.c * Math.cos(rad), b: lab.c * Math.sin(rad) };
  };
  const unit = (t: readonly number[]) => 0.2126 * t[0]! + 0.7152 * t[1]! + 0.0722 * t[2]!;

  it("reads a narrow flash from the upper part of the enamel, independent of exposure", () => {
    const positions = Array.from({ length: 100 }, (_, i) => (i + 0.5) / 100);
    const samples = positions.map((t) => t >= 0.2 && t < 0.3 ? 0.95 : 0.5);
    for (const gain of [1, 0.65]) {
      const profile = readFlashProfile(samples.map((l) => gain * l), positions, 0.5 * gain, positions.map(t => t - 0.1));
      expect(profile?.mesial).toBeCloseTo(0.15, 5);
      expect(profile?.level).toBeCloseTo(0.25, 5);
      expect(profile?.spread).toBeLessThan(0.06);
      expect(profile?.area).toBeCloseTo(0.10, 5);
    }
    expect(readFlashProfile(positions.map(() => 0.5), positions, 0.5)).toBeNull();
    expect(readFlashProfile(samples.slice(18, 22), positions.slice(18, 22), 0.5)).toBeNull();
  });

  it("keeps the exposure but softens the red cast of a warm mouth under a neutral light", () => {
    const cool = [0.96, 1, 1.06] as const, soft = [1.02, 1, 0.97] as const;
    expect(temperReflectedRed(cool)).toEqual(cool);
    expect(temperReflectedRed(soft)).toEqual(soft);
    const red = [1.154, 0.965, 0.896] as const;
    const balanced = temperReflectedRed(red);
    expect(unit(balanced)).toBeCloseTo(unit(red), 7);
    expect(balanced[0]).toBeGreaterThan(balanced[1]);
    expect(balanced[1]).toBeGreaterThan(balanced[2]);
    expect(balanced[0] - balanced[1]).toBeLessThan(0.10);
    // The tint still follows the light as the cast grows.
    let previous = 0;
    for (let i = 1; i <= 40; i++) {
      const [r, g] = temperReflectedRed([1 + i / 100, 1, 0.9]);
      expect(r - g).toBeGreaterThan(previous);
      previous = r - g;
    }
  });

  it("lets a yellow dentition be yellow: the estimate of the light stands", () => {
    const tint = [1, 1, 1] as const;
    // Natural enamel as the in-vivo study measured it (the light model's own reference, not the drawing's ladder):
    // an incisor, a more yellow tooth and a stained one.
    for (const lch of [{ l: 85.3, c: 9.8, h: 96.1 }, { l: 78.7, c: 14.6, h: 92.1 }, { l: 75.4, c: 17.0, h: 90.1 }]) {
      const next = constrainTintToNaturalEnamel(tint, photographed(lch, tint), exposure);
      expect(unit(next)).toBeCloseTo(1, 5);
      for (let c = 0; c < 3; c++) expect(next[c]!).toBeCloseTo(1, 1);
    }
  });

  it("moves a light that would leave the teeth whiter than any natural tooth, until they are possible", () => {
    // Teeth of average colour under a neutral light, and an estimate that calls the light warm:
    // divided by it the teeth would be bluish, which enamel is not.
    const teeth = photographed({ l: 85.3, c: 15.4, h: 96.1 }, [1, 1, 1]);
    const wrong = [1.16, 0.98, 0.70] as const;
    expect(neutralized(teeth, wrong).b).toBeLessThan(4);
    const next = constrainTintToNaturalEnamel(wrong, teeth, exposure);
    expect(unit(next)).toBeCloseTo(1, 5);
    const seen = neutralized(teeth, next);
    expect(seen.b).toBeGreaterThan(7.5);
    expect(seen.b).toBeLessThan(9);
    // The correction is the least that is needed: the teeth are not made average again.
    expect(next[2]!).toBeGreaterThan(wrong[2]);
    expect(next[2]!).toBeLessThan(1);
  });

  it("takes the red of the mouth from the teeth: enamel is never pink nor green", () => {
    // Lips and gingiva throw red on the teeth; the sclera does not show it.
    const reddened = photographed({ l: 85.3, c: 15.4, h: 96.1 }, [1.06, 0.97, 1.0]);
    const next = constrainTintToNaturalEnamel([1, 1, 1], reddened, exposure);
    expect(neutralized(reddened, [1, 1, 1]).a).toBeGreaterThan(1);
    expect(neutralized(reddened, next).a).toBeCloseTo(-1.6, 0);
    expect(next[0]! / next[1]!).toBeGreaterThan(1.04);
  });

  it("measures a photo's fine noise and does not take an edge for noise", () => {
    const w = 80, h = 60;
    let seed = 7;
    const gauss = () => { let s = 0; for (let k = 0; k < 6; k++) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; s += seed / 0xffffffff; } return (s - 3) / Math.sqrt(0.5); };
    const noisy = (sigma: number, edge: boolean) => {
      const luma = new Float32Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) luma[y * w + x] = (edge && x >= 40 ? 0.8 : 0.5) + sigma * gauss();
      return luma;
    };
    // A pixel against the mean of its 3 x 3 keeps sqrt(8/9) of white noise.
    expect(estimateFineNoise(noisy(0.006, false), w, h)!).toBeCloseTo(0.006 * Math.sqrt(8 / 9), 3);
    expect(estimateFineNoise(noisy(0.006, true), w, h)!).toBeCloseTo(0.006 * Math.sqrt(8 / 9), 3);
    expect(estimateFineNoise(noisy(0.002, false), w, h)!).toBeLessThan(0.003);
    expect(estimateFineNoise(new Float32Array(16), 4, 4)).toBeNull();
  });
});

describe("the colour enamel takes in shade", () => {
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const enc = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
  // A tooth colour lit at shares 1 … 0.25 of the light, its chromaticity following a known power of the share.
  const teeth = (beta: readonly [number, number, number]) => {
    const lit = [0.80, 0.76, 0.66].map(lin);
    const px: [number, number, number][] = [];
    for (let k = 0; k < 200; k++) {
      const s = 1 - 0.75 * (k / 199);
      const c = lit.map((v, i) => v * s ** (1 + beta[i]!));
      px.push(c.map(enc) as [number, number, number]);
    }
    return px;
  };
  it("reads the power by which the photo's shaded enamel turns warm", () => {
    const got = estimateShadeColour(teeth([-0.3, 0.1, 0.4]));
    // Luminance renormalisation shifts all three by about the same; the differences are what is read.
    expect(got[0] - got[1]).toBeCloseTo(-0.4, 1);
    expect(got[2] - got[1]).toBeCloseTo(0.3, 1);
    expect(got[0]).toBeLessThan(0);
    expect(got[2]).toBeGreaterThan(0);
  });
  it("does not take lip or gingiva for enamel, and keeps the default without enamel", () => {
    const gum = Array.from({ length: 200 }, (_, k) => [0.75 - k * 0.002, 0.35, 0.36] as [number, number, number]);
    expect(estimateShadeColour(gum)).toEqual(SHADE_COLOUR_DEFAULT);
    // A lip's worth of red among the enamel changes little.
    const mixed = [...teeth([-0.3, 0.1, 0.4]), ...gum.slice(0, 60)];
    expect(estimateShadeColour(mixed)[0]).toBeLessThan(-0.1);
  });
  it("stays near the usual warming under an even light, where a small colour difference would read as a large one", () => {
    // The shaded quarter at about 0.8 of the lit half, its blue a little up and red a little down.
    const enc = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
    const px = Array.from({ length: 200 }, (_, k) => {
      const s = 1 - 0.4 * (k / 199);
      return [0.62 * s * (1 + 0.5 * (1 - s)), 0.58 * s, 0.50 * s * (1 - 0.5 * (1 - s))].map(enc) as [number, number, number];
    });
    const got = estimateShadeColour(px);
    for (let c = 0; c < 3; c++) expect(Math.abs(got[c]! - SHADE_COLOUR_DEFAULT[c]!)).toBeLessThan(0.3);
  });
  it("has the default when the photo shows no shade on its teeth", () => {
    expect(estimateShadeColour(Array.from({ length: 100 }, () => [0.8, 0.76, 0.66] as [number, number, number]))).toEqual(SHADE_COLOUR_DEFAULT);
  });
});

describe("the person's own enamel under the placed crowns of a retracted photograph", () => {
  it("is the lightest low-chroma band, not the gingiva, a worn edge's dentin or a highlight", () => {
    const enamel: [number, number, number] = [0.86, 0.80, 0.70];
    const px: [number, number, number][] = [];
    for (let k = 0; k < 120; k++) px.push(enamel.map((v) => v * (0.92 + 0.08 * (k % 10) / 10)) as [number, number, number]);
    for (let k = 0; k < 160; k++) px.push([0.82, 0.45, 0.48]);      // gingiva under the necks
    for (let k = 0; k < 60; k++) px.push([0.78, 0.55, 0.30]);       // exposed dentin, orange-brown
    for (let k = 0; k < 20; k++) px.push([0.99, 0.99, 0.99]);       // highlight
    for (let k = 0; k < 40; k++) px.push([0.25, 0.22, 0.2]);        // shadow between teeth
    const got = enamelUnderCrownsFromPixels(px)!;
    const lch = srgbToLch(got), want = srgbToLch(enamel);
    expect(Math.abs(lch.h - want.h)).toBeLessThan(6);
    expect(Math.abs(lch.l - want.l)).toBeLessThan(3);
  });
  it("has a middle of the teeth as they show, stains and all, not the gingiva", () => {
    const px: [number, number, number][] = [];
    const yellow: [number, number, number] = [0.66, 0.58, 0.42];   // discoloured centrals, most of the row
    for (let k = 0; k < 80; k++) px.push([0.86, 0.80, 0.70]);       // clear enamel
    for (let k = 0; k < 140; k++) px.push(yellow);
    for (let k = 0; k < 200; k++) px.push([0.82, 0.45, 0.48]);      // gingiva
    const middle = srgbToLch(teethMiddleFromPixels(px)!), want = srgbToLch(yellow);
    expect(Math.abs(middle.l - want.l)).toBeLessThan(1);
    expect(Math.abs(middle.c - want.c)).toBeLessThan(1);
  });
  it("is nothing where no enamel shows", () => {
    expect(enamelUnderCrownsFromPixels(Array.from({ length: 200 }, () => [0.8, 0.42, 0.45] as [number, number, number]))).toBeNull();
  });
  it("gives the light the hue of that enamel, so a white crown is a paler tooth of the same hue", () => {
    const enamel: [number, number, number] = [0.80, 0.62, 0.50]; // a worn, orange-yellow dentition in a red light
    const tint = constrainTintToNaturalEnamel([1.3, 0.92, 0.85], enamel, 0.75, true);
    const enc = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
    const white = srgbToLch(tint.map((v) => enc(Math.min(1, v * 0.8))) as [number, number, number]);
    expect(Math.abs(white.h - srgbToLch(enamel).h)).toBeLessThan(4);
    expect(white.c).toBeLessThanOrEqual(srgbToLch(enamel).c + 0.5);
  });
  it("gives it that hue in part when asked to (beside a portrait), between the light it had and the enamel's", () => {
    const enamel: [number, number, number] = [0.80, 0.62, 0.50];
    const enc = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
    const whiteOf = (t: readonly number[]) => srgbToLch(t.map((v) => enc(Math.min(1, v * 0.8))) as [number, number, number]);
    const lab = (w: { c: number; h: number }) => [w.c * Math.cos((w.h * Math.PI) / 180), w.c * Math.sin((w.h * Math.PI) / 180)];
    const none = lab(whiteOf(constrainTintToNaturalEnamel([1.3, 0.92, 0.85], enamel, 0.75, 0)));
    const all = lab(whiteOf(constrainTintToNaturalEnamel([1.3, 0.92, 0.85], enamel, 0.75, 1)));
    const half = lab(whiteOf(constrainTintToNaturalEnamel([1.3, 0.92, 0.85], enamel, 0.75, 0.5)));
    for (let k = 0; k < 2; k++) expect(Math.abs(half[k]! - (none[k]! + all[k]!) / 2)).toBeLessThan(1.5);
    expect(Math.hypot(all[0]! - none[0]!, all[1]! - none[1]!)).toBeGreaterThan(2);
  });
});

