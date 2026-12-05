/**
 * Colour › Detailed: what the controls of the thirds read from a crown's surface and write to it. The middle third
 * is the shade itself; the cervical and incisal thirds are keys against it (`teeth/optics.ts`), drawn by the crown
 * shader. A third's colour is held to the colours of teeth: its chroma no more than 30 C*, its hue between orange
 * (50°) and yellow (92°), never green, grey or red.
 */
import type { Lch } from "../core/shade";
import { OPTICS_DEFAULTS, OPTICS_RANGES } from "../teeth";

/** How much more chroma the neck takes at "Cervical chroma" 50 %, as the shader has it, C*. */
export function neckChromaAt(middleChroma: number): number {
  return Math.min(7, 0.7 * middleChroma + 1.5);
}

/** The neck's chroma over the middle, C*, for a stored `cervicalChroma` (0..1). */
export function cervicalChromaShown(cervicalChroma: number, middle: Lch): number {
  return (neckChromaAt(middle.c) * cervicalChroma) / 0.5;
}

/** The stored `cervicalChroma` for the neck's chroma over the middle, C*. */
export function cervicalChromaStored(shown: number, middle: Lch): number {
  return Math.max(0, Math.min(1, (0.5 * shown) / Math.max(1e-3, neckChromaAt(middle.c))));
}

/** The colour of teeth a third may take. */
const THIRD_MOST_C = 30;
const THIRD_HUE: readonly [number, number] = [50, 92];

/** The range of a third's hue key (degrees against the middle) that keeps its hue within the colours of teeth. */
export function hueKeyRange(middle: Lch, key: "cervicalHue" | "incisalHue"): readonly [number, number] {
  const [lo, hi] = OPTICS_RANGES[key];
  return [Math.min(0, Math.max(lo, Math.ceil(THIRD_HUE[0] - middle.h))), Math.max(0, Math.min(hi, Math.floor(THIRD_HUE[1] - middle.h)))];
}

/** The range of the incisal chroma key that keeps the third's chroma within 0…30 C*. */
export function incisalChromaRange(middle: Lch): readonly [number, number] {
  const [lo, hi] = OPTICS_RANGES.incisalChroma;
  return [Math.max(lo, -Math.floor(middle.c)), Math.min(hi, Math.max(0, Math.floor(THIRD_MOST_C - middle.c)))];
}

/** The neck's chroma over the middle at most (C*): twice the default, and the third within 30 C*. */
export function cervicalChromaMost(middle: Lch): number {
  return Math.min(2 * neckChromaAt(middle.c), Math.max(0, THIRD_MOST_C - middle.c));
}

/** A third's colour, as a swatch (the middle's with the key laid on). */
export function thirdLch(middle: Lch, dl: number, dc: number, dh: number): Lch {
  return { l: middle.l + dl, c: Math.max(0, middle.c + dc), h: middle.h + dh };
}

/**
 * The neck in one value, −1 … 1: at 0 a natural central's (`OPTICS_DEFAULTS`); towards −1 lighter and paler, nearly
 * the middle's colour; towards 1 darker, more chroma and turned to orange, as dentin under thin enamel. Read back
 * from its chroma, which every step of it moves.
 */
export function neckOf(cervicalChroma: number | undefined): number {
  return Math.max(-1, Math.min(1, 2 * (cervicalChroma ?? 0.5) - 1));
}

/** The neck's three keys for a value of `neckOf`, held within the colours of teeth for the middle `middle`. */
export function neckPatch(t: number, middle: Lch): { cervicalLightness: number; cervicalChroma: number; cervicalHue: number } {
  const v = Math.max(-1, Math.min(1, t));
  const l0 = OPTICS_DEFAULTS.cervicalLightness, h0 = OPTICS_DEFAULTS.cervicalHue;
  const [lLo, lHi] = OPTICS_RANGES.cervicalLightness;
  const [hLo, hHi] = hueKeyRange(middle, "cervicalHue");
  const l = v < 0 ? l0 + (lHi - l0) * -v : l0 - (l0 - (lLo + 3)) * v;
  const h = v < 0 ? h0 * (1 + v) : h0 + (OPTICS_RANGES.cervicalHue[0] - h0) * v;
  return { cervicalLightness: round2(l), cervicalChroma: round2((v + 1) / 2), cervicalHue: round2(Math.max(hLo, Math.min(hHi, h))) };
}

/**
 * The incisal edge in one value, −1 … 1: at 0 its default keys; towards −1 darker and greyer (less chroma), as an
 * edge the mouth's dark shows through; towards 1 lighter and whiter. Read back from its lightness key.
 */
export function edgeOf(incisalLightness: number | undefined): number {
  const l = incisalLightness ?? OPTICS_DEFAULTS.incisalLightness, l0 = OPTICS_DEFAULTS.incisalLightness;
  const [lo, hi] = OPTICS_RANGES.incisalLightness;
  return Math.max(-1, Math.min(1, l < l0 ? -(l0 - l) / (l0 - lo) : (l - l0) / (hi - l0)));
}

/** The edge's keys for a value of `edgeOf`; its hue stays the middle's. */
export function edgePatch(t: number, middle: Lch): { incisalLightness: number; incisalChroma: number; incisalHue: number } {
  const v = Math.max(-1, Math.min(1, t));
  const l0 = OPTICS_DEFAULTS.incisalLightness, c0 = OPTICS_DEFAULTS.incisalChroma;
  const [lLo, lHi] = OPTICS_RANGES.incisalLightness;
  const [cLo, cHi] = incisalChromaRange(middle);
  const l = v < 0 ? l0 + (l0 - lLo) * v : l0 + (lHi - l0) * v;
  // Greyer: the chroma down to half the default below it; lighter: down to the middle's own.
  const c = v < 0 ? c0 + (c0 + 3) * v : c0 * (1 - v);
  return { incisalLightness: round2(l), incisalChroma: round2(Math.max(cLo, Math.min(cHi, c))), incisalHue: 0 };
}

const round2 = (v: number) => Math.round(v * 100) / 100;
