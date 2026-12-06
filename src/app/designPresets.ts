/** Named steps for the arch-wide surface and edge parameters (Design parameters → Form and Colour). */
import type { SurfaceCharacter } from "../teeth";

export type TexturePreset = "smooth" | "natural" | "textured";

export const TEXTURE_PRESETS: Readonly<Record<TexturePreset, Partial<SurfaceCharacter>>> = {
  smooth: { lobeRelief: 0.14, microTexture: 0.08, gloss: 0.72 },
  natural: { lobeRelief: 0.38, microTexture: 0.30, gloss: 0.66 },
  textured: { lobeRelief: 0.80, microTexture: 0.72, gloss: 0.78 },
};

export const TEXTURE_OPTIONS = [
  { value: "smooth", word: "Smooth", hint: "Give the enamel a smooth, glossy surface" },
  { value: "natural", word: "Natural", hint: "Give the enamel the fine ridges of a natural tooth" },
  { value: "textured", word: "Textured", hint: "Give the enamel strong ridges and grooves that break up the light" },
] as const satisfies readonly { value: TexturePreset; word: string; hint: string }[];

export type EdgePreset = "crisp" | "natural" | "soft";

export const EDGE_PRESETS: Readonly<Record<EdgePreset, { readonly incisalRoundness: number; readonly distalEmbrasure: number }>> = {
  crisp: { incisalRoundness: 0.14, distalEmbrasure: 0.28 },
  natural: { incisalRoundness: 0.38, distalEmbrasure: 0.50 },
  soft: { incisalRoundness: 0.68, distalEmbrasure: 0.72 },
};

export const EDGE_OPTIONS = [
  { value: "crisp", word: "Crisp", hint: "Give the incisal corners a sharp, square finish" },
  { value: "natural", word: "Natural", hint: "Round the incisal corners as most natural teeth have them" },
  { value: "soft", word: "Soft", hint: "Round the incisal corners broadly" },
] as const satisfies readonly { value: EdgePreset; word: string; hint: string }[];

export function edgePresetOf(roundness: number): EdgePreset {
  if (roundness >= 0.54) return "soft";
  if (roundness <= 0.24) return "crisp";
  return "natural";
}

export function texturePresetOf(surface: SurfaceCharacter): TexturePreset {
  if (surface.lobeRelief >= 0.6) return "textured";
  if (surface.lobeRelief <= 0.22) return "smooth";
  return "natural";
}


export type LineAnglePreset = "slim" | "balanced" | "wide";

export const LINE_ANGLE_PRESETS: Readonly<Record<LineAnglePreset, Partial<SurfaceCharacter>>> = {
  slim: { lineAngleWidth: 0.16 },
  balanced: { lineAngleWidth: 0.50 },
  wide: { lineAngleWidth: 0.86 },
};

export const LINE_ANGLE_OPTIONS = [
  { value: "slim", word: "Slim", hint: "Draw the transition lines close together, so that the front of the tooth looks narrower" },
  { value: "balanced", word: "Balanced", hint: "Draw the transition lines as far apart as on most natural teeth" },
  { value: "wide", word: "Wide", hint: "Draw the transition lines far apart, so that the front of the tooth looks broad and flat" },
] as const satisfies readonly { value: LineAnglePreset; word: string; hint: string }[];

export function lineAnglePresetOf(surface: SurfaceCharacter): LineAnglePreset {
  const w = surface.lineAngleWidth ?? 0.5;
  if (w <= 0.34) return "slim";
  if (w >= 0.68) return "wide";
  return "balanced";
}

