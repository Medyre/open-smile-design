/**
 * Colours for the canvas: the tokens are written in OKLCH; the canvas gets
 * plain rgb() so it draws the same in every engine. Pure functions.
 */

export type Oklch = { readonly l: number; readonly c: number; readonly h: number; readonly a: number };

/** Parse `oklch(96% 0.02 95)` / `oklch(0.96 0.02 95 / 70%)`; null if not OKLCH. */
export function parseOklch(text: string): Oklch | null {
  const m = /oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)(?:deg)?\s*(?:\/\s*([\d.]+)(%?))?\s*\)/i.exec(text.trim());
  if (!m) return null;
  const l = Number(m[1]) / (m[2] ? 100 : 1);
  const a = m[5] === undefined ? 1 : Number(m[5]) / (m[6] ? 100 : 1);
  return { l, c: Number(m[3]), h: Number(m[4]), a };
}

/** OKLCH → sRGB 0..255 (clipped), per Björn Ottosson's OKLab matrices. */
export function oklchToRgb(o: Oklch): { r: number; g: number; b: number; a: number } {
  const hr = (o.h * Math.PI) / 180;
  const L = o.l;
  const A = o.c * Math.cos(hr);
  const B = o.c * Math.sin(hr);
  const l_ = L + 0.3963377774 * A + 0.2158037573 * B;
  const m_ = L - 0.1055613458 * A - 0.0638541728 * B;
  const s_ = L - 0.0894841775 * A - 1.291485548 * B;
  const l = l_ ** 3;
  const m = m_ ** 3;
  const s = s_ ** 3;
  const lin = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  const enc = (v: number) => {
    const x = Math.max(0, Math.min(1, v));
    const g = x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
    return Math.round(g * 255);
  };
  return { r: enc(lin[0]!), g: enc(lin[1]!), b: enc(lin[2]!), a: o.a };
}

export function css(o: Oklch, alpha = o.a): string {
  const { r, g, b } = oklchToRgb(o);
  return `rgba(${r}, ${g}, ${b}, ${Math.round(alpha * 1000) / 1000})`;
}

/** Mix in OKLCH (hue the short way round). */
export function mixOklch(a: Oklch, b: Oklch, t: number): Oklch {
  let dh = b.h - a.h;
  if (dh > 180) dh -= 360;
  if (dh < -180) dh += 360;
  return { l: a.l + (b.l - a.l) * t, c: a.c + (b.c - a.c) * t, h: (a.h + dh * t + 360) % 360, a: a.a + (b.a - a.a) * t };
}

/** A token read from CSS, or the fallback when the engine gave something else. */
export function tokenOklch(raw: string, fallback: Oklch): Oklch {
  return parseOklch(raw) ?? fallback;
}

/** sRGB 0..1 → OKLCH, per Björn Ottosson's OKLab matrices. */
export function srgbToOklch(r: number, g: number, b: number, a = 1): Oklch {
  const dec = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const [R, G, B] = [dec(r), dec(g), dec(b)];
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const Bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { l: L, c: Math.hypot(A, Bb), h: ((Math.atan2(Bb, A) * 180) / Math.PI + 360) % 360, a };
}
