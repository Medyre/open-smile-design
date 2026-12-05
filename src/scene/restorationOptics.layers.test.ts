import { describe, expect, it } from "vitest";
import { SHADE_PRESETS, shadeLch } from "../core/shade";
import {
  bodyExposure, bodyExposureInverse, classShadeLab, DENTIN_S, dentinAbsorption, ENAMEL_K, ENAMEL_S, enamelProfile,
  enamelThicknessAt, kmLayer, linearToLab, MIDDLE_THIRD_ENAMEL_MM, saunderson, shadeReflectance, solveDentin, SURFACE_K1,
  toothStack, viewThickness,
} from "./restorationOptics";

/** CIEDE2000 (Sharma, Wu & Dalal, Color Res Appl 2005;30:21). */
function de00(p: readonly number[], q: readonly number[]): number {
  const [L1, a1, b1] = p as [number, number, number], [L2, a2, b2] = q as [number, number, number];
  const rad = Math.PI / 180;
  const Cb = (Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cb ** 7 / (Cb ** 7 + 25 ** 7)));
  const a1p = a1 * (1 + G), a2p = a2 * (1 + G), C1 = Math.hypot(a1p, b1), C2 = Math.hypot(a2p, b2);
  const h1 = (Math.atan2(b1, a1p) / rad + 360) % 360, h2 = (Math.atan2(b2, a2p) / rad + 360) % 360;
  let dh = h2 - h1; if (dh > 180) dh -= 360; else if (dh < -180) dh += 360;
  const dH = 2 * Math.sqrt(C1 * C2) * Math.sin((dh * rad) / 2);
  const Lb = (L1 + L2) / 2, Cp = (C1 + C2) / 2;
  const hb = Math.abs(h1 - h2) > 180 ? (h1 + h2 + 360) / 2 : (h1 + h2) / 2;
  const T = 1 - 0.17 * Math.cos((hb - 30) * rad) + 0.24 * Math.cos(2 * hb * rad) + 0.32 * Math.cos((3 * hb + 6) * rad) - 0.2 * Math.cos((4 * hb - 63) * rad);
  const SL = 1 + (0.015 * (Lb - 50) ** 2) / Math.sqrt(20 + (Lb - 50) ** 2), SC = 1 + 0.045 * Cp, SH = 1 + 0.015 * Cp * T;
  const RT = -2 * Math.sqrt(Cp ** 7 / (Cp ** 7 + 25 ** 7)) * Math.sin(60 * Math.exp(-(((hb - 275) / 25) ** 2)) * rad);
  return Math.sqrt(((L2 - L1) / SL) ** 2 + ((C2 - C1) / SC) ** 2 + (dH / SH) ** 2 + RT * ((C2 - C1) / SC) * (dH / SH));
}

const BLACK: [number, number, number] = [0.04, 0.04, 0.04];
const WHITE: [number, number, number] = [0.88, 0.88, 0.88];
const enamelOver = (d: number, rg: readonly number[]) => [0, 1, 2].map((c) => saunderson(kmLayer(ENAMEL_K[c]!, ENAMEL_S[c]!, d, rg[c]!).r)) as [number, number, number];
const enamelThrough = (d: number) => [0, 1, 2].map((c) => kmLayer(ENAMEL_K[c]!, ENAMEL_S[c]!, d, 0).t * (1 - SURFACE_K1) ** 2) as [number, number, number];

describe("the slab tests of enamel and dentin (section 6.1 of the research)", () => {
  it("1 mm of enamel has the opalescence of human enamel, about 23 (Lee & Yu 2007: 22.9 ± 1.9)", () => {
    const reflected = linearToLab(enamelOver(1, BLACK)), transmitted = linearToLab(enamelThrough(1));
    const op = Math.hypot(reflected[1] - transmitted[1], reflected[2] - transmitted[2]);
    expect(op).toBeGreaterThan(21);
    expect(op).toBeLessThan(25);
    // Blue in reflected light, amber in transmitted.
    expect(reflected[2]).toBeLessThan(-8);
    expect(transmitted[2]).toBeGreaterThan(5);
  });

  it("translucency falls with thickness, and enamel is more translucent than dentin of the same thickness", () => {
    const tp = (over: (d: number, rg: readonly number[]) => readonly number[], d: number) => {
      const b = linearToLab(over(d, BLACK) as [number, number, number]), w = linearToLab(over(d, WHITE) as [number, number, number]);
      return Math.hypot(b[0] - w[0], b[1] - w[1], b[2] - w[2]);
    };
    const tps = [0.5, 1, 2].map((d) => tp(enamelOver, d));
    expect(tps[0]!).toBeGreaterThan(tps[1]!);
    expect(tps[1]!).toBeGreaterThan(tps[2]!);
    // A natural dentin: the one the natural shade needs.
    const dentin = solveDentin(shadeReflectance(shadeLch("natural")));
    const dentinOver = (d: number, rg: readonly number[]) => [0, 1, 2].map((c) => saunderson(kmLayer(dentinAbsorption(dentin[c]!), DENTIN_S, d, rg[c]!).r));
    expect(tp(dentinOver, 1)).toBeLessThan(tps[1]!);
    // Reported, not tuned away: our 1 mm of enamel is more translucent than the measured 18.7 (Yu 2009).
    expect(tps[1]!).toBeGreaterThan(18.7);
  });

  it("enamel with no dentin behind it is dark and blue over the mouth, lighter as it thickens", () => {
    const labs = [0.5, 1, 2].map((d) => linearToLab(enamelOver(d, [0.02, 0.02, 0.02])));
    expect(labs[0]![0]).toBeGreaterThan(30);
    expect(labs[0]![0]).toBeLessThan(42);
    expect(labs[2]![0]).toBeGreaterThan(labs[1]![0]);
    for (const lab of labs) expect(lab[2]).toBeLessThan(-8);
  });
});

describe("the thirds of a crown (section 6.2): dentin solved from the shade", () => {
  const thirds = (lch: { l: number; c: number; h: number }, cls: string) => {
    const dentin = solveDentin(shadeReflectance(lch, cls));
    const profile = enamelProfile(cls), length = 10.2;
    const at = (h: number) => linearToLab(toothStack(dentin, enamelThicknessAt(profile, h, length), 6, enamelThicknessAt(profile, h, length), BLACK));
    return { cervical: at(1.2), middle: linearToLab(toothStack(dentin, MIDDLE_THIRD_ENAMEL_MM, 12, MIDDLE_THIRD_ENAMEL_MM, [0.03, 0.03, 0.03])), incisalOverDentin: at(length - 1) };
  };

  it("the middle third is the chosen shade in every step of the ladder (ΔE00 ≤ 0.8)", () => {
    for (const preset of SHADE_PRESETS) {
      const { l, c, h } = preset.lch;
      const want = [l, c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)];
      const error = de00(thirds(preset.lch, "central").middle, want);
      expect(error).toBeLessThan(0.8);
    }
  });

  it("the neck is yellower than the middle by about what O'Brien 1997 measured (+2.2 on b* 16.2), the bleached shade hardly so", () => {
    const natural = thirds(shadeLch("natural"), "central");
    const db = natural.cervical[2] - natural.middle[2];
    // The ladder's chroma is that of teeth in photographs (lower than a spectrophotometer reads): the
    // gradient is compared as a share of the middle's b*, 2.2 / 16.2 = 0.14 in O'Brien's teeth.
    expect(db / natural.middle[2]).toBeGreaterThan(0.08);
    expect(db / natural.middle[2]).toBeLessThan(0.22);
    const bleached = thirds(shadeLch("bleach-2"), "central");
    expect(Math.abs(bleached.cervical[2] - bleached.middle[2])).toBeLessThan(db);
    // The incisal third over dentin is a little less yellow than the middle (O'Brien: 12.8 against 16.2).
    expect(natural.incisalOverDentin[2]).toBeLessThan(natural.middle[2]);
  });

  it("a canine is as light as the lateral, 3° more orange than the central, and one to two shade steps more chromatic than the lateral", () => {
    const chroma = (v: readonly number[]) => Math.hypot(v[1]!, v[2]!);
    const central = classShadeLab(shadeLch("natural"), "central"), canine = classShadeLab(shadeLch("natural"), "canine");
    const lateral = classShadeLab(shadeLch("natural"), "lateral");
    // A shade step of the ladder is 2.4 C* (`core/shade.ts`); the measured canine is 24.4 / 15.4 of its central.
    expect(chroma(canine) - chroma(lateral)).toBeGreaterThanOrEqual(2.4 - 1e-6);
    expect(chroma(canine) - chroma(lateral)).toBeLessThanOrEqual(4.8);
    expect(chroma(canine) / chroma(central)).toBeLessThan(24.4 / 15.4);
    for (const step of SHADE_PRESETS) {
      const lch = shadeLch(step.id), c = classShadeLab(lch, "central"), k = classShadeLab(lch, "canine");
      const hue = (v: readonly number[]) => Math.atan2(v[2]!, v[1]!);
      if (chroma(c) > 1) expect((hue(c) - hue(k)) * 180 / Math.PI, step.id).toBeCloseTo(3, 6);
      // A pale shade's canine is paler too: its extra chroma scales with the shade's own below the natural step.
      expect(chroma(k) - chroma(c), step.id).toBeLessThanOrEqual(5.6 * Math.min(1, chroma(c) / 9.8) + 1e-6);
    }
    expect(lateral[0]).toBeCloseTo(central[0] - 3, 5);
    // The lateral's lightness step (no grey-brown canine beside its lateral).
    expect(canine[0]).toBeCloseTo(lateral[0], 5);
  });

  it("the premolars stand between the lateral and the canine in chroma, darker tooth by tooth to the molars, with no jump at the first molar", () => {
    const row = ["canine", "premolar1", "premolar2", "molar1", "molar2"];
    const chroma = (v: readonly number[]) => Math.hypot(v[1]!, v[2]!);
    const hue = (v: readonly number[]) => Math.atan2(v[2]!, v[1]!);
    // With and without a step read on the person's own canine.
    for (const own of [undefined, [-4.6, 1.2, 5.0] as const]) for (const step of SHADE_PRESETS) {
      const lch = shadeLch(step.id);
      const labs = row.map((cls) => classShadeLab(lch, cls, own));
      const lateral = classShadeLab(lch, "lateral");
      const dl = labs.slice(1).map((v, i) => v[0] - labs[i]![0]);
      for (const d of dl) { expect(d, step.id).toBeLessThanOrEqual(0); expect(d, step.id).toBeGreaterThan(-1); }
      // Each premolar no more chromatic than the canine, and (at a shade with chroma to speak of) not below the lateral.
      for (const p of [labs[1]!, labs[2]!]) {
        expect(chroma(p), step.id).toBeLessThanOrEqual(chroma(labs[0]!) + 1e-6);
        if (!own && chroma(lateral) > 4) expect(chroma(p), step.id).toBeGreaterThanOrEqual(chroma(lateral) - 0.3);
      }
      // The first molar is a step in lightness like the others, and no more than 1.5 C* over the premolar beside it.
      expect(Math.abs(dl[2]! - dl[1]!), step.id).toBeLessThan(0.2);
      expect(chroma(labs[3]!) - chroma(labs[2]!), step.id).toBeLessThan(1.5);
      for (const v of labs) if (chroma(labs[0]!) > 1) expect(Math.abs(hue(v) - hue(labs[0]!)), step.id).toBeLessThan(1e-6);
    }
    // At the natural step the first molar is about 4.5 L* darker and 5–6 C* more chromatic than the central.
    const central = classShadeLab(shadeLch("natural"), "central"), molar = classShadeLab(shadeLch("natural"), "molar1");
    expect(molar[0] - central[0]).toBeCloseTo(-4.5, 5);
    expect(chroma(molar) - chroma(central)).toBeGreaterThan(4.5);
    expect(chroma(molar) - chroma(central)).toBeLessThan(7);
  });
});

describe("the body easing and its inverse", () => {
  it("bodyExposureInverse undoes bodyExposure", () => {
    for (const lum of [0.1, 0.4, 0.6, 0.75, 0.9, 1.1]) expect(bodyExposureInverse(bodyExposure(lum, 0.9), 0.9)).toBeCloseTo(lum, 6);
  });
});

describe("the thickness of a crown along the line of sight", () => {
  // A closed box 8 wide, 10 long, 6 deep, tapering to 1 mm at the incisal end (y = 10).
  const box = (() => {
    const v: [number, number, number][] = [];
    const t: [number, number, number][] = [];
    const ring = (y: number, depth: number) => { const base = v.length; v.push([-4, y, -depth / 2], [4, y, -depth / 2], [4, y, depth / 2], [-4, y, depth / 2]); return base; };
    const a = ring(0, 6), b = ring(10, 1);
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; t.push([a + i, a + j, b + j], [a + i, b + j, b + i]); }
    t.push([a, a + 1, a + 2], [a, a + 2, a + 3], [b, b + 2, b + 1], [b, b + 3, b + 2]);
    return { v, t };
  })();

  it("is the depth of the crown where the line of sight crosses it", () => {
    const used = new Uint8Array(box.v.length).fill(1);
    const thick = viewThickness(box.v, box.t, used, [0, 0, 1]);
    // Labial corners: 6 mm at the cervical end, 1 mm at the incisal end.
    expect(thick[0]).toBeCloseTo(6, 3);
    expect(thick[4]).toBeCloseTo(1, 3);
  });

  it("is taken as thick where the line leaves through an open end", () => {
    const used = new Uint8Array(box.v.length).fill(1);
    const open = box.t.slice(0, 8); // the walls only
    const thick = viewThickness(box.v, open, used, [0, 1, 0], 8);
    expect(thick[4]).toBe(8);
  });
});
