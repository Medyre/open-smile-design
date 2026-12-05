/**
 * The optics of a restoration that do not need the graphics card: how light
 * the body of a crown may be in a given photograph, and what a veneer is laid
 * on (the photo's own teeth). Pure functions over numbers and pixel arrays.
 */
import { lchToSrgb, NATURAL_CHROMA, shadeLch } from "../core/shade";
import type { PhotoLighting } from "./photoLight";

/**
 * The linear luminance the lit body of a crown takes, given what its shade
 * would take under the photo's exposure and the photo's highlight level:
 * unchanged in the lower part, eased towards 0.95 of the highlight above 0.70 of it.
 */
export function bodyExposure(lum: number, highlightLin: number): number {
  const limit = highlightLin * BODY_UNDER_HIGHLIGHT;
  const knee = highlightLin * 0.70;
  if (lum <= knee) return lum;
  return knee + (limit - knee) * (1 - Math.exp(-(lum - knee) / (limit - knee)));
}
const BODY_UNDER_HIGHLIGHT = 0.95;

/**
 * The teeth that are in the photo, as the backing a veneer is laid on: their
 * reflectance (the photo's light and exposure divided out), smoothed so that
 * the old contours and the gaps between the old teeth are gone, and stretched
 * over the places where no tooth is seen. RGBA, square-root encoded.
 *
 * A photo cannot tell a dark tooth from a tooth in shade, so darkness counts
 * for a little less than it measures (power 0.8 of its ratio to the lit enamel). Nor
 * can it tell yellow teeth from yellow light with certainty: where the light
 * estimate leaves the lightest teeth of the photo (as a rule the central
 * incisors) less yellow than an average natural incisor, they are taken for
 * average, and what counts is how much yellower the rest of the same
 * dentition is (a neck, a canine, a discoloured tooth).
 */
export function enamelSubstrate(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  lighting: Pick<PhotoLighting, "tint" | "toothRgb" | "highlightCeiling">,
  radius = Math.max(2, Math.round(width / 64)),
): Uint8Array {
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const white = lin(Math.max(0.36, Math.min(0.97, lighting.highlightCeiling * 1.03)));
  const typical = lighting.toothRgb.map((c, i) => lin(c) / (white * lighting.tint[i]!)) as [number, number, number];
  const typicalLum = Math.max(0.05, 0.2126 * typical[0] + 0.7152 * typical[1] + 0.0722 * typical[2]);
  const toothLum = 0.2126 * lighting.toothRgb[0] + 0.7152 * lighting.toothRgb[1] + 0.0722 * lighting.toothRgb[2];
  const natural = lchToSrgb(shadeLch("natural")).map(lin) as [number, number, number];
  const naturalLum = 0.2126 * natural[0] + 0.7152 * natural[1] + 0.0722 * natural[2];
  const yellow = (r: number, g: number, b: number) => (r + g) / Math.max(1e-4, 2 * b);
  const n = width * height;
  let sum = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    if (rgba[p + 3]! < 200) continue;
    const r = rgba[p]! / 255, g = rgba[p + 1]! / 255, b = rgba[p + 2]! / 255;
    const peak = Math.max(r, g, b, 1e-4);
    const pink = (r - g) - 0.85 * Math.max(0, g - b);
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (pink > 0.085 || (r - g) / peak > 0.19 || lum < toothLum * 0.42 || peak > 0.985) continue;
    sum[p] = lin(r); sum[p + 1] = lin(g); sum[p + 2] = lin(b); sum[p + 3] = 1;
  }
  // Normalised box blur, twice each way: a smooth mean of enamel only.
  let tmp = new Float32Array(n * 4);
  const pass = (src: Float32Array, dst: Float32Array, stride: number, count: number, lines: number, lineStride: number) => {
    for (let line = 0; line < lines; line++) {
      const base = line * lineStride;
      for (let c = 0; c < 4; c++) {
        let acc = 0;
        for (let k = 0; k <= radius && k < count; k++) acc += src[(base + k * stride) * 4 + c]!;
        for (let k = 0; k < count; k++) {
          dst[(base + k * stride) * 4 + c] = acc;
          const enter = k + radius + 1, leave = k - radius;
          if (enter < count) acc += src[(base + enter * stride) * 4 + c]!;
          if (leave >= 0) acc -= src[(base + leave * stride) * 4 + c]!;
        }
      }
    }
  };
  for (let round = 0; round < 2; round++) {
    pass(sum, tmp, 1, width, height, width);
    pass(tmp, sum, width, height, width, 1);
  }
  // Where no enamel is near (gingiva, the dark of the mouth), the nearest enamel is carried in.
  const weight = (i: number) => sum[i * 4 + 3]!;
  const floor = (2 * radius + 1) ** 4 * 0.02;
  let known = new Uint8Array(n);
  // Which pixels show what is behind the teeth (not the old upper teeth, even where those are kept, nor what is filled
  // in from round them below): the alpha of the result, 255 or 0.
  const given = new Uint8Array(n);
  for (let i = 0; i < n; i++) known[i] = weight(i) > floor ? 1 : 0;
  const value = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) if (known[i]) for (let c = 0; c < 3; c++) value[i * 3 + c] = sum[i * 4 + c]! / weight(i);
  for (let iteration = 0; iteration < width + height; iteration++) {
    const next = new Uint8Array(known);
    let grown = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (known[i]) continue;
      let count = 0, r = 0, g = 0, b = 0;
      for (const j of [x > 0 ? i - 1 : -1, x + 1 < width ? i + 1 : -1, y > 0 ? i - width : -1, y + 1 < height ? i + width : -1]) {
        if (j < 0 || !known[j]) continue;
        r += value[j * 3]!; g += value[j * 3 + 1]!; b += value[j * 3 + 2]!; count++;
      }
      if (!count) continue;
      value[i * 3] = r / count; value[i * 3 + 1] = g / count; value[i * 3 + 2] = b / count;
      next[i] = 1; grown++;
    }
    known = next;
    if (!grown) break;
  }
  tmp = sum = new Float32Array(0);
  // The least yellow third of the lit enamel: the dentition's own incisor colour.
  const lit: { yellow: number; i: number }[] = [];
  for (let i = 0; i < n; i++) {
    if (!known[i]) continue;
    const r = value[i * 3]! / lighting.tint[0], g = value[i * 3 + 1]! / lighting.tint[1], b = value[i * 3 + 2]! / lighting.tint[2];
    if ((0.2126 * r + 0.7152 * g + 0.0722 * b) / white >= typicalLum * 0.9) lit.push({ yellow: yellow(r, g, b), i });
  }
  let toAverage: [number, number, number] = [1, 1, 1];
  if (lit.length >= 12) {
    lit.sort((p, q) => p.yellow - q.yellow);
    const incisor = [0, 0, 0];
    const third = lit.slice(0, Math.max(4, Math.floor(lit.length / 3)));
    for (const { i } of third) for (let c = 0; c < 3; c++) incisor[c]! += value[i * 3 + c]! / lighting.tint[c]! / third.length;
    const incisorLum = Math.max(1e-4, 0.2126 * incisor[0]! + 0.7152 * incisor[1]! + 0.0722 * incisor[2]!);
    if (yellow(incisor[0]!, incisor[1]!, incisor[2]!) < yellow(natural[0], natural[1], natural[2])) {
      toAverage = [0, 1, 2].map((c) => (natural[c]! / naturalLum) / Math.max(1e-4, incisor[c]! / incisorLum)) as [number, number, number];
    }
  }
  const out = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    let rgb: [number, number, number] = known[i]
      ? [value[i * 3]! / (white * lighting.tint[0]), value[i * 3 + 1]! / (white * lighting.tint[1]), value[i * 3 + 2]! / (white * lighting.tint[2])]
      : [typical[0], typical[1], typical[2]];
    const lum = Math.max(1e-4, 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]);
    const eased = typicalLum * Math.max(0.3, Math.min(1.3, lum / typicalLum)) ** 0.8;
    rgb = [rgb[0] * toAverage[0], rgb[1] * toAverage[1], rgb[2] * toAverage[2]];
    const tinted = Math.max(1e-4, 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]);
    rgb = [rgb[0] * eased / tinted, rgb[1] * eased / tinted, rgb[2] * eased / tinted];
    for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round(Math.sqrt(Math.max(0.01, Math.min(1, rgb[c]!))) * 255);
    out[i * 4 + 3] = given[i] ? 255 : 0;
  }
  return out;
}


/**
 * The tooth as two layers of light-scattering tissue: enamel of known
 * thickness over a dentin core, with whatever lies behind the crown (the
 * mouth) under both. Each colour channel is a Kubelka–Munk layer (Kubelka,
 * J Opt Soc Am 1948;38:448 and 1954;44:330) with Saunderson's surface
 * correction (J Opt Soc Am 1942;32:727). Ragain & Johnston (J Dent Res
 * 2001;80:449) found corrected Kubelka–Munk theory to reproduce the diffuse
 * reflectance of enamel, dentin and enamel-over-dentin discs.
 *
 * The channels are read at 610 / 550 / 465 nm and taken as linear sRGB: an
 * approximation that ignores the shape of the spectra.
 */

/**
 * Enamel scattering and absorption per mm (R, G, B). Scattering at 550 nm is
 * the bulk value of whole incisors, 0.6 per mm (ten Bosch & Coops, J Dent Res
 * 1995;74:374; Fried et al., Appl Opt 1995;34:1278 give a reduced scattering
 * near 0.42), falling with wavelength as λ^−2.94 (the exponent between Fried's
 * values at 543 and 1053 nm). Absorption is small (Fried: "negligible"). This
 * one law makes enamel blue over the dark of the mouth and amber in
 * transmitted light: the opalescence parameter it gives, 23.2, is the measured
 * 22.9 ± 1.9 of human enamel (Lee & Yu, J Dent 2007;35:690) without having
 * been fitted to it. Its translucency parameter for 1 mm (about 40) is higher
 * than the measured 18.7 (Yu et al., Acta Odontol Scand 2009;67:57), which
 * fits the edge loss of a small measuring aperture but is not proven.
 */
export const ENAMEL_S: readonly [number, number, number] = [0.44, 0.60, 0.98];
export const ENAMEL_K: readonly [number, number, number] = [0.010, 0.012, 0.020];

/**
 * Dentin scattering per mm, the same in every channel (dentin scatters about
 * ten times more than enamel and changes little with wavelength: Fried 1995
 * as summarised by Chan et al., Proc SPIE 2014;8929:89290M). The bulk value
 * of 13–28 per mm with an anisotropy of 0.4–0.93 gives a reduced scattering of
 * about 1–17; 6 per mm is our own choice in that range. It only shapes how a
 * thin end of the core fades: under the middle of a crown the core is several
 * millimetres thick and opaque, and its colour is solved from the shade.
 */
export const DENTIN_S = 6.0;

/** Saunderson's k1 (air → enamel at normal incidence, n 1.631, Meng et al., J Biomed Opt 2009;14:034010) and k2 (diffuse light inside enamel reflected at its surface). */
export const SURFACE_K1 = 0.0575;
export const SURFACE_K2 = 0.666;

/** Reflectance and transmittance of a layer `d` mm thick, absorption `k` and scattering `s` per mm, over a backing of reflectance `rg`. */
export function kmLayer(k: number, s: number, d: number, rg: number): { readonly r: number; readonly t: number } {
  if (!(d > 1e-6)) return { r: rg, t: 1 };
  const a = 1 + k / s;
  const b = Math.sqrt(a * a - 1);
  const bsd = b * s * d;
  const sh = Math.sinh(bsd), ch = Math.cosh(bsd);
  const coth = ch / sh;
  return { r: (1 - rg * (a - b * coth)) / (a - rg + b * coth), t: b / (a * sh + b * ch) };
}

/** What is seen of a body of internal reflectance `ri`, its mirror reflection left out. */
export function saunderson(ri: number): number {
  return ((1 - SURFACE_K1) * (1 - SURFACE_K2) * ri) / (1 - SURFACE_K2 * ri);
}

export function unsaunderson(ro: number): number {
  return ro / ((1 - SURFACE_K1) * (1 - SURFACE_K2) + SURFACE_K2 * ro);
}

/**
 * Labial enamel thickness (mm) of a maxillary central incisor by height above
 * the cemento-enamel junction (CBCT of 1600 teeth, Jánosi et al., Diagnostics
 * 2024;14:2518): 0.48 at 1 mm, 0.81 at 3 mm, 0.95 at 5 mm, 1.10 at 1 mm from
 * the incisal edge. Sectioned laterals are thinner at the neck (0.235 against
 * 0.345 mm for centrals, as cited by later reviews), so their cervical value
 * is scaled by that ratio. No labial profile of canines or premolars was
 * found: they take the central's, which is an assumption.
 */
export function enamelProfile(cls: string): readonly [number, number, number, number] {
  return cls === "lateral" ? [0.48 * 0.235 / 0.345, 0.81 * 0.9, 0.95, 1.10] : [0.48, 0.81, 0.95, 1.10];
}

/** The profile at a height `h` mm above the junction on a crown `length` mm long. */
export function enamelThicknessAt(profile: readonly [number, number, number, number], h: number, length: number): number {
  const knots: [number, number][] = [[0, profile[0] * 0.55], [1, profile[0]], [3, profile[1]], [5, profile[2]], [Math.max(5.5, length - 1), profile[3]]];
  if (h <= 0) return knots[0]![1];
  for (let i = 1; i < knots.length; i++) {
    const [x1, y1] = knots[i]!, [x0, y0] = knots[i - 1]!;
    if (h <= x1) return y0 + ((y1 - y0) * (h - x0)) / (x1 - x0);
  }
  return profile[3];
}

/** The enamel thickness at which the chosen shade is the colour the tooth shows: the middle third (Jánosi 2024, 5 mm above the junction). */
export const MIDDLE_THIRD_ENAMEL_MM = 0.95;

/**
 * The dentin (its reflectance when infinitely thick, per channel) that makes
 * the middle third of the crown show `target` (linear reflectance as seen,
 * per channel) through `enamelMm` of enamel, the core there being thick
 * (`dentinBackingShare`). Bisection: the seen colour rises
 * monotonically with the dentin's. A target the enamel alone cannot reach in
 * a channel (lighter than enamel over white dentin) takes the lightest
 * dentin, and one darker than enamel over black dentin the darkest.
 */
export function solveDentin(target: readonly [number, number, number], enamelMm = MIDDLE_THIRD_ENAMEL_MM): [number, number, number] {
  return [0, 1, 2].map((c) => {
    const want = unsaunderson(Math.max(1e-4, Math.min(0.94, target[c]!)));
    let lo = 1e-3, hi = 0.99995;
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if (kmLayer(ENAMEL_K[c]!, ENAMEL_S[c]!, enamelMm, mid).r < want) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  }) as [number, number, number];
}

/**
 * Behind the labial dentin of a crown lies more dentin, the pulp and the
 * palatal dentin: under a core of some thickness the mouth behind no longer
 * shows. The share of the dentin's own (thick) reflectance behind a core
 * `coreMm` thick, the rest being what is behind the crown: our own choice of
 * a 0.8 mm scale. Without it a near-white dentin, which absorbs almost
 * nothing, would let the mouth through millimetres of itself.
 */
export function dentinBackingShare(coreMm: number): number {
  return 1 - Math.exp(-Math.max(0, coreMm) / 0.8);
}

/** Dentin absorption per mm for a dentin of reflectance `rInf` (thick) at `DENTIN_S`: K/S = (1 − R∞)² / 2R∞. */
export function dentinAbsorption(rInf: number): number {
  const r = Math.max(1e-3, Math.min(0.99995, rInf));
  return (DENTIN_S * (1 - r) * (1 - r)) / (2 * r);
}

/**
 * The colour seen where enamel `labialMm` thick lies over a dentin core
 * `dentinMm` thick, over lingual enamel `lingualMm` thick, over a backing of
 * reflectance `backdrop` (the mouth behind the crown, as a photo shows it),
 * per channel, mirror reflection left out. The same stack is drawn by the crown shader.
 */
export function toothStack(
  dentinInf: readonly [number, number, number],
  labialMm: number,
  dentinMm: number,
  lingualMm: number,
  backdrop: readonly [number, number, number],
): [number, number, number] {
  return [0, 1, 2].map((c) => {
    const k = ENAMEL_K[c]!, s = ENAMEL_S[c]!;
    const behind = kmLayer(k, s, lingualMm, unsaunderson(backdrop[c]!)).r;
    const share = dentinBackingShare(dentinMm);
    const core = dentinMm > 0 ? kmLayer(dentinAbsorption(dentinInf[c]!), DENTIN_S, dentinMm, behind * (1 - share) + dentinInf[c]! * share).r : behind;
    return saunderson(kmLayer(k, s, labialMm, core).r);
  }) as [number, number, number];
}

/** CIELAB (D65) to linear sRGB, not clipped. */
export function labToLinear(l: number, a: number, b: number): [number, number, number] {
  const fy = (l + 16) / 116, fx = fy + a / 500, fz = fy - b / 200;
  const inv = (t: number) => (t ** 3 > 216 / 24389 ? t ** 3 : (116 * t - 16) / (24389 / 27));
  const X = 0.95047 * inv(fx), Y = l > 8 ? fy ** 3 : l / (24389 / 27), Z = 1.08883 * inv(fz);
  return [
    3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z,
    -0.969266 * X + 1.8760108 * Y + 0.041556 * Z,
    0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z,
  ];
}

export function linearToLab([r, g, b]: readonly [number, number, number]): [number, number, number] {
  const X = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047;
  const Y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const Z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
}

/**
 * The colour a tooth of each class shows in its middle third, when the chosen
 * shade is that of the central incisors. Measured in vivo: laterals are
 * darker by L* 3.0, redder by a* 0.8 and yellower by b* 4.1 (Ruan & Wang, J
 * Clin Exp Dent 2023;15:e281); canines darker by L* 3.6–7.9, a* +1.9, b*
 * +8.1–9.1 (Pop-Ciutrila et al., Clujul Med 2015;88:537; Ruan & Wang 2023;
 * the middle of each range is taken); molars against incisors L* −5.6, a*
 * +2.4, b* +12.8 (Pop-Ciutrila 2015). Premolars were not measured there; they
 * stand between the canine and the molar (`SIDE_LADDER`), an assumption. Left and right are the same (Ruan &
 * Wang: no difference between homologues).
 *
 * The steps were measured with a spectrophotometer, which reads natural
 * incisors at C* 15.4; the ladder's chroma is that of teeth in photographs
 * (`core/shade.ts`, natural step C* 9.8). So the yellow and red steps scale
 * with the shade's own chroma against the natural step, never above the
 * measured step: a canine of the natural shade is as many times more
 * chromatic than the central as measured (24.4 / 15.4). How the steps shrink
 * for a bleached shade is not measured; the same scaling carries on there,
 * and the lightness step stays.
 */
// The canine takes the lateral's lightness step with its own extra chroma: with the measured L* step (−5.75) a
// designed canine read grey-brown beside its lateral on dark and yellow photographs; the teeth behind are darker
// towards the corridor by its shade as well as by their own (`SIDE_LADDER`).
const CLASS_STEP: Readonly<Record<string, readonly [number, number, number]>> = {
  central: [0, 0, 0],
  lateral: [-3.0, 0.8, 4.1],
  canine: [-3.0, 1.9, 8.6],
};

/**
 * The canine and the teeth behind it, from the canine back, in its hue: each rung a step from the canine (L*, and
 * C* at the natural step's chroma, scaled with the shade's chroma below it). The canine stands one shade step (2.4
 * C*) more chromatic than the lateral; the premolars between the lateral and the canine in chroma, each darker; the
 * molars darker still and back at the canine's chroma, a rise of 1 C* at the first molar and no jump in lightness.
 * (Once the premolars took the canine's colour and the molar its own measured step: the molar stood 2.6 L* darker
 * and 5 C* yellower than the premolar beside it. Then the premolars went past the canine, +0.6 and +1.2 C*, and the
 * drawn 14 and 15 read khaki beside the person's own, which on real retracted photographs are paler than their
 * canines; in the literature too premolars stand between the lateral and the canine.)
 */
const SIDE_LADDER: Readonly<Record<string, { readonly dl: number; readonly dc: number }>> = {
  canine: { dl: 0, dc: 0 },
  premolar1: { dl: -0.5, dc: -1.4 },
  premolar2: { dl: -1.0, dc: -1.4 },
  molar1: { dl: -1.5, dc: -0.4 },
  molar2: { dl: -2.0, dc: 0 },
};

/**
 * How far each class's hue stands from the central's, degrees (negative: towards orange). Canines measure lower
 * in hue angle than centrals (89.7° against 96.1°), and on eleven real retracted photographs the person's own
 * laterals stood 5° and canines 2.6° more orange than their centrals; drawn in the central's own hue they stood
 * 1.3° yellower, and read lemon-khaki beside them.
 */
const CLASS_HUE: Readonly<Record<string, number>> = {
  central: 0, lateral: -3, canine: -3, premolar1: -3, premolar2: -3, molar1: -3, molar2: -3,
};
const turnHue = ([l, a, b]: readonly [number, number, number], deg: number): [number, number, number] => {
  const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180);
  return [l, c * a - s * b, s * a + c * b];
};

/**
 * How much more chromatic a canine is than its central at the natural step, C*: the lateral's step and a little over
 * one shade step more, under the measured canine's ratio to its central. Lit as a rounded roof (its ridge's
 * highlight, its distal slope taking little of the mouth's warmth), a canine at one step more stood 0.9 C* over its
 * lateral as drawn on six real photographs, where the person's own stood 1–5 over theirs.
 */
const CANINE_CHROMA = 5.6;

/** CIELAB of the middle third of a tooth of `cls` for a central shade `lch`. */
export function classShadeLab(
  lch: { readonly l: number; readonly c: number; readonly h: number },
  cls: string,
  /** The step measured on the person's own teeth (CIELAB, their canine against their central), when it was read. */
  own?: readonly [number, number, number],
): [number, number, number] {
  const a = lch.c * Math.cos((lch.h * Math.PI) / 180), b = lch.c * Math.sin((lch.h * Math.PI) / 180);
  const k = Math.min(1, lch.c / NATURAL_CHROMA) * (NATURAL_CHROMA / 15.4);
  const rung = SIDE_LADDER[cls];
  if (!rung) {
    const [dl, da, db] = CLASS_STEP[cls] ?? CLASS_STEP.central!;
    return turnHue([lch.l + dl, a + da * k, b + db * k], CLASS_HUE[cls] ?? 0);
  }
  // How far the chroma steps go at this shade: in full at the natural step and above, less on a paler shade.
  const t = Math.min(1, lch.c / NATURAL_CHROMA);
  const [dl, da, db] = CLASS_STEP.canine!;
  let canine: [number, number, number];
  if (own) {
    // The person's own step, within twice what the literature's step allows, and not the other way round (a
    // measurement under a cheek's shadow is no step of colour). Within the literature's step alone, the drawn
    // canine stood 13.2 L* lighter and 3.3 C* paler than the person's own premolar beside it, where their own
    // canine stands 9.6 L* lighter and 3.3 C* more saturated (ten real photographs, design ending at 13–23).
    const within = (v: number, lit: number) => Math.max(Math.min(0, 2 * lit), Math.min(Math.max(0, 2 * lit), v));
    canine = [lch.l + within(own[0], dl), a + within(own[1], da * k), b + within(own[2], db * k)];
  } else {
    // In the central's own hue, more saturated: the literature's step added as a* and b* turned the canines
    // peach-orange beside cream centrals once the ladder started at its lighter steps.
    const c = lch.c + CANINE_CHROMA * t;
    canine = [lch.l + dl, c * Math.cos((lch.h * Math.PI) / 180), c * Math.sin((lch.h * Math.PI) / 180)];
  }
  // The rungs behind the canine, in the canine's own hue.
  const cc = Math.hypot(canine[1], canine[2]);
  const grow = cc > 1e-6 ? Math.max(0, cc + rung.dc * t) / cc : 1;
  return turnHue([canine[0] + rung.dl, canine[1] * grow, canine[2] * grow], CLASS_HUE[cls] ?? 0);
}

/** The middle-third reflectance (linear, as seen) of a shade on a tooth of `cls`. */
export function shadeReflectance(lch: { readonly l: number; readonly c: number; readonly h: number }, cls = "central", own?: readonly [number, number, number]): [number, number, number] {
  const [l, a, b] = classShadeLab(lch, cls, own);
  return labToLinear(l, a, b).map((v) => Math.max(0.002, Math.min(0.99, v))) as [number, number, number];
}

/** The inverse of `bodyExposure` below its limit: the luminance a shade had before it was eased under the highlights. */
export function bodyExposureInverse(eased: number, highlightLin: number): number {
  const limit = highlightLin * BODY_UNDER_HIGHLIGHT;
  const knee = highlightLin * 0.70;
  if (eased <= knee) return eased;
  const share = Math.min(0.999, (eased - knee) / (limit - knee));
  return knee - (limit - knee) * Math.log(1 - share);
}

/**
 * The labio-lingual thickness of a crown along the line of sight, at each of
 * its vertices: from the vertex along `dir` (mesh coordinates, away from the
 * viewer) to the farthest place the line leaves the mesh. A library crown is
 * drawn as its labial wall only, but the whole crown (palatal surface
 * included) is here, so the thickness is that of the crown. Where the line
 * leaves through the open cervical end of a crown that has no root, nothing
 * is met: there the crown is taken as thick (`openMm`). Only vertices marked
 * in `used` are measured.
 */
export function viewThickness(
  vertices: readonly (readonly [number, number, number])[],
  triangles: readonly (readonly [number, number, number])[],
  used: Uint8Array,
  dir: readonly [number, number, number],
  openMm = 8,
): Float32Array {
  const n = vertices.length;
  const out = new Float32Array(n).fill(openMm);
  const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  const d = [dir[0] / len, dir[1] / len, dir[2] / len] as const;
  // Two axes across the line of sight; triangles are bucketed on the plane they span.
  const helper = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const ux = [d[1] * helper[2]! - d[2] * helper[1]!, d[2] * helper[0]! - d[0] * helper[2]!, d[0] * helper[1]! - d[1] * helper[0]!];
  const ul = Math.hypot(ux[0]!, ux[1]!, ux[2]!);
  const u = ux.map((v) => v / ul) as [number, number, number];
  const v = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]] as const;
  const pu = new Float32Array(n), pv = new Float32Array(n), pd = new Float32Array(n);
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (let i = 0; i < n; i++) {
    const [x, y, z] = vertices[i]!;
    pu[i] = x * u[0] + y * u[1] + z * u[2];
    pv[i] = x * v[0] + y * v[1] + z * v[2];
    pd[i] = x * d[0] + y * d[1] + z * d[2];
    if (pu[i]! < minU) minU = pu[i]!;
    if (pu[i]! > maxU) maxU = pu[i]!;
    if (pv[i]! < minV) minV = pv[i]!;
    if (pv[i]! > maxV) maxV = pv[i]!;
  }
  if (!Number.isFinite(minU) || triangles.length === 0) return out;
  const cells = Math.max(4, Math.min(96, Math.round(Math.sqrt(triangles.length / 2))));
  const cu = (maxU - minU) / cells || 1, cv = (maxV - minV) / cells || 1;
  const buckets: number[][] = Array.from({ length: cells * cells }, () => []);
  const cell = (val: number, min: number, size: number) => Math.max(0, Math.min(cells - 1, Math.floor((val - min) / size)));
  triangles.forEach(([a, b, c], t) => {
    const u0 = cell(Math.min(pu[a]!, pu[b]!, pu[c]!), minU, cu), u1 = cell(Math.max(pu[a]!, pu[b]!, pu[c]!), minU, cu);
    const v0 = cell(Math.min(pv[a]!, pv[b]!, pv[c]!), minV, cv), v1 = cell(Math.max(pv[a]!, pv[b]!, pv[c]!), minV, cv);
    for (let j = v0; j <= v1; j++) for (let i = u0; i <= u1; i++) buckets[j * cells + i]!.push(t);
  });
  for (let i = 0; i < n; i++) {
    if (!used[i]) continue;
    const qu = pu[i]!, qv = pv[i]!, qd = pd[i]!;
    let far = -1;
    for (const t of buckets[cell(qv, minV, cv) * cells + cell(qu, minU, cu)]!) {
      const [a, b, c] = triangles[t]!;
      // Barycentric coordinates of the line's foot in the triangle's shadow on the plane.
      const x0 = pu[a]!, y0 = pv[a]!, x1 = pu[b]!, y1 = pv[b]!, x2 = pu[c]!, y2 = pv[c]!;
      const det = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
      if (Math.abs(det) < 1e-12) continue;
      const l0 = ((y1 - y2) * (qu - x2) + (x2 - x1) * (qv - y2)) / det;
      const l1 = ((y2 - y0) * (qu - x2) + (x0 - x2) * (qv - y2)) / det;
      const l2 = 1 - l0 - l1;
      if (l0 < -1e-6 || l1 < -1e-6 || l2 < -1e-6) continue;
      const depth = l0 * pd[a]! + l1 * pd[b]! + l2 * pd[c]! - qd;
      if (depth > far) far = depth;
    }
    if (far > 0.02) out[i] = far;
  }
  return out;
}

/**
 * What lies behind the upper teeth, from the photo: inside the drawn region,
 * the pixels that are not enamel (the dark of the mouth, the tongue, the lower
 * lip, the gingiva) stand as they are; where an old tooth stands (the design
 * covers it), what is behind it is carried in from the nearest of them by
 * repeated averaging. Linear light, square-root encoded RGBA.
 *
 * A retracted photograph is taken with the teeth together: behind the edges
 * of the upper incisors stand the lower ones, so there (`keepTeeth`) the
 * teeth of the photo are left as what is behind. The program cannot tell an
 * upper from a lower tooth in it; the old upper tooth stands in for the lower
 * one that the overbite hides. In a portrait the lower incisors often stand
 * behind the upper edges too: where the photo's own upper incisal edge was
 * found (`keepBelow`, per column, in rows of this image), teeth under it are
 * lower teeth and are kept; teeth above it are the old upper ones.
 */
export function mouthBackdrop(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  lighting: Pick<PhotoLighting, "toothRgb" | "mouthDark">,
  keepTeeth = false,
  keepBelow?: Float32Array,
): Uint8Array {
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const n = width * height;
  const toothLum = 0.2126 * lighting.toothRgb[0] + 0.7152 * lighting.toothRgb[1] + 0.0722 * lighting.toothRgb[2];
  let known = new Uint8Array(n);
  // Which pixels show what is behind the teeth (not the old upper teeth, even where those are kept, nor what is filled
  // in from round them below): the alpha of the result, 255 or 0.
  const given = new Uint8Array(n);
  const value = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const r = rgba[p]! / 255, g = rgba[p + 1]! / 255, b = rgba[p + 2]! / 255;
    const peak = Math.max(r, g, b, 1e-4);
    const pink = (r - g) - 0.85 * Math.max(0, g - b);
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const enamel = rgba[p + 3]! >= 200 && pink < 0.085 && (r - g) / peak < 0.19 && lum > toothLum * 0.42;
    const lower = keepBelow ? i / width - (keepBelow[i % width] ?? Infinity) > 0 : false;
    if ((enamel && !keepTeeth && !lower) || rgba[p + 3]! < 200) continue;
    known[i] = 1;
    if (!enamel || lower) given[i] = 1;
    value[i * 3] = lin(r); value[i * 3 + 1] = lin(g); value[i * 3 + 2] = lin(b);
  }
  let any = false;
  for (let i = 0; i < n && !any; i++) any = known[i] === 1;
  if (!any) {
    const dark = lighting.mouthDark.map(lin);
    for (let i = 0; i < n; i++) { known[i] = 1; value[i * 3] = dark[0]!; value[i * 3 + 1] = dark[1]!; value[i * 3 + 2] = dark[2]!; }
  }
  for (let iteration = 0; iteration < width + height; iteration++) {
    const next = new Uint8Array(known);
    let grown = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (known[i]) continue;
      let count = 0, r = 0, g = 0, b = 0;
      for (const j of [x > 0 ? i - 1 : -1, x + 1 < width ? i + 1 : -1, y > 0 ? i - width : -1, y + 1 < height ? i + width : -1]) {
        if (j < 0 || !known[j]) continue;
        r += value[j * 3]!; g += value[j * 3 + 1]!; b += value[j * 3 + 2]!; count++;
      }
      if (!count) continue;
      value[i * 3] = r / count; value[i * 3 + 1] = g / count; value[i * 3 + 2] = b / count;
      next[i] = 1; grown++;
    }
    known = next;
    if (!grown) break;
  }
  const out = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round(Math.sqrt(Math.max(0, Math.min(1, value[i * 3 + c]!))) * 255);
    out[i * 4 + 3] = given[i] ? 255 : 0;
  }
  return out;
}
