/**
 * The colour of a crown's thirds and the optics of its incisal edge, as numbers of its surface
 * (`SurfaceCharacter` in `collections.ts`): their ranges and what a crown shows where none is set. Drawn by the
 * crown shader (`scene/crownShader.ts`).
 */

/** The fields of the thirds' colour and the incisal optics. */
export type OpticsField =
  | "cervicalLightness" | "cervicalHue" | "incisalLightness" | "incisalChroma" | "incisalHue"
  | "opalescenceType" | "opalescence" | "halo" | "haloSpikes" | "wornRim"
  | "intensive" | "intensiveShape" | "intensiveSize" | "cracks" | "crackTint" | "mamelonTint" | "characterSeed";

/** Their ranges. */
export const OPTICS_RANGES: Readonly<Record<OpticsField, readonly [number, number]>> = {
  cervicalLightness: [-6, 6], cervicalHue: [-15, 10],
  incisalLightness: [-8, 6], incisalChroma: [-6, 8], incisalHue: [-12, 12],
  opalescenceType: [1, 5], opalescence: [0, 1], halo: [0, 1], haloSpikes: [0, 1], wornRim: [0, 1],
  intensive: [0, 1], intensiveShape: [0, 2], intensiveSize: [0, 1], cracks: [0, 5], crackTint: [-1, 1], mamelonTint: [-1, 1],
  characterSeed: [0, 999],
};

/** Fields that take whole values. */
export const OPTICS_WHOLE: ReadonlySet<OpticsField> = new Set(["opalescenceType", "intensiveShape", "cracks", "characterSeed"]);

/**
 * What a crown no hand or age has set shows. The thirds are those of a natural central incisor as a colorimeter
 * reads them, as differences from its middle third: the cervical third 1.8 L* lighter and turned 8° towards
 * orange (its chroma, `cervicalChroma`, about 0.7 of the middle's more). The incisal third's darkness before the
 * mouth is its translucency's own (the layers of the shader); its colour takes 1.5 C* more than the middle, as the
 * measured edge (C* 14.3 against 10.7) and the person's own incisors on real photographs (+0.6) have it, the hue
 * left. Three mamelons, the enamel between them as blue as its scattering makes it and a little more, a faint
 * halo; no white spots, cracks or coloured mamelons (they are a person's own, and less is more). Their pattern is the
 * tooth's own (`characterSeed` 0); another number lays another pattern of the same characterisations.
 */
export const OPTICS_DEFAULTS: Readonly<Record<OpticsField, number>> = {
  cervicalLightness: 1.8, cervicalHue: -8,
  incisalLightness: 0, incisalChroma: 1.5, incisalHue: 0,
  opalescenceType: 1, opalescence: 0.35, halo: 0.3, haloSpikes: 0, wornRim: 0,
  intensive: 0, intensiveShape: 1, intensiveSize: 0.4, cracks: 0, crackTint: 1, mamelonTint: 0,
  characterSeed: 0,
};

/**
 * The forms of the opalescent zone, by how the dentin ends at the incisal edge: in three lobes with tongues of enamel
 * between them (1), in a straight line above an even band (4), or worn to the edge but for the proximal sides (5).
 * The numbers are those the five types before them had, so a saved project keeps its own.
 */
export const OPALESCENCE_TYPES = [1, 4, 5] as const;
export type OpalescenceType = (typeof OPALESCENCE_TYPES)[number];

/**
 * The form a stored number stands for. The split (2) and many (3) mamelons of before are the lobes', the nearest by
 * look; anything else is the nearest number's, the lobes' where it is no number.
 */
export function opalescenceTypeOf(value: unknown): OpalescenceType {
  if (typeof value !== "number" || !Number.isFinite(value)) return 1;
  const n = Math.round(value);
  return n >= 5 ? 5 : n === 4 ? 4 : 1;
}

/** Every optical value of a surface, the defaults where it sets none. */
export function opticsOf(surface: Readonly<Partial<Record<OpticsField, number>>>): Record<OpticsField, number> {
  const out = { ...OPTICS_DEFAULTS };
  for (const key of Object.keys(OPTICS_DEFAULTS) as OpticsField[]) {
    const value = surface[key];
    if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
  }
  out.opalescenceType = opalescenceTypeOf(out.opalescenceType);
  return out;
}
