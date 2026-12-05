/**
 * The colour of the designed teeth: the tool's own ladder of shades, from
 * bleached to deep and warm, and any colour set by hand, both written in
 * CIELAB LCh (L* lightness, C* chroma, h° hue angle; D65, 2° observer), the
 * space in which tooth colour is measured and published.
 *
 * How the ladder was made (also in `THIRD_PARTY.md`): lightness and hue come
 * from natural upper incisors measured in vivo by Pop-Ciutrila et al. (Clujul
 * Med 2015;88:537–44, doi:10.15386/cjmed-497): L* 85.3 ± 3.3, h° 96.1 at the
 * middle step; the same study found canines darker, more chromatic and lower
 * in hue angle (81.7, 24.4, 89.7), i.e. darker teeth are also warmer. Each
 * step is about one standard deviation of L* along that direction, with a
 * smaller step in hue (our own choice: hue of natural teeth spreads little in
 * a photo). The two bleach steps continue the line beyond two standard
 * deviations of lightness, towards neutral chroma (our own reasoning:
 * bleaching raises L* and lowers C*).
 *
 * The hue is not the spectrophotometer's. Its h° 96 (a* slightly negative)
 * reads green beside a person's own teeth in a photograph, and the darker
 * steps, at the same hue, were drawn khaki and olive on a real photograph. The ladder keeps
 * the measured direction — darker teeth are more chromatic and lower in hue,
 * towards orange — and runs along one warm path (`warmthLch`): a* never
 * below zero, rising with b*, the hue from 89° for the palest step to 76° for
 * the deepest. Lightness is kept light (the deepest step L* 78.5; a learner
 * compares smiles, not stained teeth). Every colour a hand or the eyedropper
 * sets is held to the colours of teeth by `toothLch`: no grey, no green, no
 * lemon, no orange at any end of any control, alone or together.
 *
 * Chroma is set on teeth as photographs show them, not as a spectrophotometer
 * in contact reads them (C* 15.4 ± 3.4 there): read by this program's own
 * eyedropper (the photo's light divided out, `neutralizePhotoShade`), the
 * upper central incisors of 39 real smiles (the EasyPortrait panel, through
 * its teeth masks) and of two paired cases (portrait and retracted, four
 * readings) have a median C* of 9.8 and a robust standard
 * deviation of 2.2–2.5 (MAD and interquartile range): a shade at the
 * published 15.4 was drawn more chromatic than the centrals of both cases.
 * The middle step takes the median and each step 2.4. How much yellower a
 * lateral or a canine is than the central scales with the shade's chroma
 * against the natural step (`classShadeLab`), so their ratio to the central
 * stays the published one. No commercial shade guide was used for any value
 * or name.
 */

export type Lch = { readonly l: number; readonly c: number; readonly h: number };

export type ShadePreset = { readonly id: string; readonly name: string; readonly lch: Lch };

/** The warm path: chroma 2 (palest) to 18 (warmest), the hue falling from 90° to 76° with it (a* ≥ 0, rising with b*). */
export const WARMTH = { c: [2, 18], h: [90, 76] } as const;

/** Chroma and hue at a warmth of 0 (the palest, coolest) to 1 (the warmest). */
export function warmthLch(w: number): { readonly c: number; readonly h: number } {
  const t = Math.max(0, Math.min(1, w));
  return { c: WARMTH.c[0] + t * (WARMTH.c[1] - WARMTH.c[0]), h: WARMTH.h[0] + t * (WARMTH.h[1] - WARMTH.h[0]) };
}

/** How warm a colour stands on that path, 0…1, read from its chroma. */
export const warmthOf = (lch: Lch) => Math.max(0, Math.min(1, (lch.c - WARMTH.c[0]) / (WARMTH.c[1] - WARMTH.c[0])));

const onPath = (l: number, c: number): Lch => ({ l, c, h: Math.round(warmthLch(warmthOf({ l, c, h: 0 })).h * 10) / 10 });

export const SHADE_PRESETS: readonly ShadePreset[] = [
  { id: "bleach-2", name: "Bleach 2", lch: onPath(94.5, 2.6) },
  { id: "bleach-1", name: "Bleach 1", lch: onPath(91.6, 5.0) },
  { id: "light", name: "Light", lch: onPath(88.6, 7.4) },
  { id: "natural", name: "Natural", lch: onPath(85.3, 9.8) },
  { id: "medium", name: "Medium", lch: onPath(82.6, 12.2) },
  { id: "warm", name: "Warm", lch: onPath(80.0, 14.6) },
  { id: "deep", name: "Deep", lch: onPath(77.5, 17.0) },
];

export const DEFAULT_SHADE = "bleach-1";

/** The chroma of the natural step: what the class steps (`classShadeLab`) are scaled against. */
export const NATURAL_CHROMA = 9.8;

/**
 * The colours of teeth a hand, a slider or the eyedropper may set (LCh). The
 * chroma's bounds move with lightness (`toothLch`): a light tooth takes less
 * chroma before it turns lemon, a dark one needs some before it turns grey.
 */
export const LCH_RANGE = { l: [77.5, 97], c: [2, 18], h: [76, 90] } as const;

/** What a stored colour may have been written as (older files, the eyedropper). */
const STORED_RANGE = { l: [0, 100], c: [0, 60], h: [0, 360] } as const;

/** Chroma a tooth of lightness `l` may take: [least, most]. */
export function chromaBounds(l: number): readonly [number, number] {
  const most = LCH_RANGE.c[1] - Math.max(0, l - 80) * 0.6;
  const least = LCH_RANGE.c[0] + Math.max(0, 88 - l) * 0.8;
  return [Math.min(least, most), most];
}

/** A colour held to the colours of teeth: lightness, hue and the chroma its lightness allows. */
/** The most yellow hue a tooth of lightness `l` may take: a darker tooth at the yellow end is khaki. */
export const hueMost = (l: number) => LCH_RANGE.h[1] - Math.max(0, 85 - l) * 0.8;

export function toothLch(lch: Lch): Lch {
  const l = clamp(lch.l, LCH_RANGE.l);
  // A hue outside the warm range (green above, red below) is brought to its nearer end.
  const h = clamp(lch.h, [LCH_RANGE.h[0], hueMost(l)]);
  return { l, c: clamp(lch.c, chromaBounds(l)), h };
}

const clamp = (v: number, [lo, hi]: readonly [number, number]) => Math.max(lo, Math.min(hi, v));

/** A shade is a preset id or `lch L C H` (stored in the plan as one string). */
export function encodeLch(lch: Lch): string {
  const t = { l: clamp(lch.l, STORED_RANGE.l), c: clamp(lch.c, STORED_RANGE.c), h: ((lch.h % 360) + 360) % 360 };
  return `lch ${t.l.toFixed(1)} ${t.c.toFixed(1)} ${t.h.toFixed(1)}`;
}

export function presetOf(shade: string | undefined | null): ShadePreset | null {
  return SHADE_PRESETS.find((p) => p.id === shade) ?? null;
}

function parseLch(shade: string): Lch | null {
  const m = /^lch (\d+(?:\.\d+)?) (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)$/.exec(shade);
  if (!m) return null;
  const lch = { l: Number(m[1]), c: Number(m[2]), h: Number(m[3]) };
  return lch.l >= STORED_RANGE.l[0] && lch.l <= STORED_RANGE.l[1] && lch.c >= STORED_RANGE.c[0] && lch.c <= STORED_RANGE.c[1]
    && lch.h >= STORED_RANGE.h[0] && lch.h <= STORED_RANGE.h[1] ? lch : null;
}

export function isShade(value: unknown): value is string {
  return typeof value === "string" && (presetOf(value) !== null || parseLch(value) !== null);
}

/** The colour of a shade; an absent or unknown shade is the default step. */
export function shadeLch(shade: string | undefined | null): Lch {
  if (shade) {
    const preset = presetOf(shade);
    if (preset) return preset.lch;
    const custom = parseLch(shade);
    // A stored colour is drawn as stored: a pick from a real tooth as it was picked; the windows' own controls set
    // only `toothLch` colours.
    if (custom) return custom;
  }
  return presetOf(DEFAULT_SHADE)!.lch;
}

/** The step nearest a colour, for showing which preset a hand-set colour came from. */
export function nearestPreset(lch: Lch): ShadePreset {
  let best = SHADE_PRESETS[0]!, d = Infinity;
  for (const p of SHADE_PRESETS) {
    const e = (p.lch.l - lch.l) ** 2 + (p.lch.c - lch.c) ** 2 + ((p.lch.h - lch.h) * 0.3) ** 2;
    if (e < d) { d = e; best = p; }
  }
  return best;
}

/**
 * The shade step a colour stands nearest to (CIELAB ΔE between the LCh
 * colours), for a colour that is no step itself: the drawn default on a
 * retracted photograph alone, a hand-set lightness, a colour picked on the photo.
 */
export function nearestShadeStep(lch: Lch): ShadePreset {
  const lab = (c: Lch) => [c.l, c.c * Math.cos((c.h * Math.PI) / 180), c.c * Math.sin((c.h * Math.PI) / 180)] as const;
  const [l, a, b] = lab(lch);
  let best = SHADE_PRESETS[0]!;
  let bestD = Infinity;
  for (const p of SHADE_PRESETS) {
    const [pl, pa, pb] = lab(p.lch);
    const d = Math.hypot(l - pl, a - pa, b - pb);
    if (d < bestD) { best = p; bestD = d; }
  }
  return best;
}

/** The ladder's step whose lightness is nearest `l`. */
export function stepNearestLightness(l: number): ShadePreset {
  return SHADE_PRESETS.reduce((best, p) => (Math.abs(p.lch.l - l) < Math.abs(best.lch.l - l) ? p : best));
}

/** The ladder's step a colour is exactly (the default drawn on a step), or null. */
export function stepOf(lch: Lch): ShadePreset | null {
  return SHADE_PRESETS.find((p) => Math.abs(p.lch.l - lch.l) < 1e-6 && Math.abs(p.lch.c - lch.c) < 1e-6 && Math.abs(p.lch.h - lch.h) < 1e-6) ?? null;
}

/** CIELAB LCh (D65) → sRGB in 0..1, clipped. */
export function lchToSrgb({ l, c, h }: Lch): readonly [number, number, number] {
  const a = c * Math.cos((h * Math.PI) / 180), b = c * Math.sin((h * Math.PI) / 180);
  const fy = (l + 16) / 116, fx = fy + a / 500, fz = fy - b / 200;
  const inv = (t: number) => (t ** 3 > 216 / 24389 ? t ** 3 : (116 * t - 16) / (24389 / 27));
  const X = 0.95047 * inv(fx), Y = 1.0 * (l > 8 ? fy ** 3 : l / (24389 / 27)), Z = 1.08883 * inv(fz);
  const lin = [
    3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z,
    -0.969266 * X + 1.8760108 * Y + 0.041556 * Z,
    0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z,
  ];
  const enc = (v: number) => { const x = Math.max(0, Math.min(1, v)); return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055; };
  return [enc(lin[0]!), enc(lin[1]!), enc(lin[2]!)];
}

/** sRGB 0..1 → CIELAB LCh (D65). */
export function srgbToLch([r, g, b]: readonly [number, number, number]): Lch {
  const dec = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const [R, G, B] = [dec(r), dec(g), dec(b)];
  const X = (0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047;
  const Y = 0.2126729 * R + 0.7151522 * G + 0.072175 * B;
  const Z = (0.0193339 * R + 0.119192 * G + 0.9503041 * B) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  const L = 116 * f(Y) - 16, A = 500 * (f(X) - f(Y)), Bb = 200 * (f(Y) - f(Z));
  return { l: L, c: Math.hypot(A, Bb), h: ((Math.atan2(Bb, A) * 180) / Math.PI + 360) % 360 };
}

export function srgbCss(rgb: readonly [number, number, number]): string {
  return `rgb(${rgb.map((v) => Math.round(v * 255)).join(" ")})`;
}

/** The words for a shade on an export: the preset's name, or the CIELAB numbers of a hand-set colour. */
export function shadeName(shade: string | undefined | null): string {
  const preset = presetOf(shade ?? DEFAULT_SHADE);
  if (preset) return preset.name;
  const { l, c, h } = shadeLch(shade);
  return `L* ${l.toFixed(0)} C* ${c.toFixed(0)} h ${h.toFixed(0)}°`;
}
