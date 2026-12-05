import { toothClassOf, type ToothClass } from "./classes";
import type { CrownBlend, CrownFamily, CrownFdi, CrownParameters } from "./parameters";
import { resolveParameters } from "./parameters";
import { OPTICS_RANGES, OPTICS_WHOLE, opalescenceTypeOf, type OpticsField } from "./optics";

/**
 * Curated clean-room starter tooth collections built solely from published
 * dental anatomy dimensions and proportions (Nelson/Wheeler 2015, Magne &
 * Belser 2003, Ward 2001, Chu 2007). No third-party meshes or profiles.
 */
export type CollectionStyle = "natural" | "bold" | "soft" | "textured";

export type SurfaceCharacter = {
  /** Strength of the three vertical labial lobes and developmental grooves (0..1). */
  readonly lobeRelief: number;
  /** Subtle horizontal perikymata / micro-surface normal variation (0..1). */
  readonly microTexture: number;
  /** Optical translucency and opalescent halo near the incisal third (0..1). */
  readonly translucency: number;
  /** Specular enamel polish / wet sheen intensity (0..1). */
  readonly gloss: number;
  /** Strength of the reflections, independent of surface relief and polish. 1 is the photograph's default. */
  readonly highlightStrength?: number;
  /** Yamamoto translucency distribution: 0 = A (labial), 1 = B (incisal), 2 = C (incisal-proximal). */
  readonly translucencyZone?: number;
  /**
   * How far apart the line angles stand (their span): 0 narrow (the light face narrower, the dark proximal slopes
   * wider: the crown reads narrower), 0.5 the class's own, 1 wide (reads wider and squarer), the outline the same.
   */
  readonly lineAngleWidth?: number;
  /** Cervical third dentin chroma gradient strength (0 = uniform bleach, 0.5 = natural, 1 = rich warm neck). */
  readonly cervicalChroma?: number;
  /** 1 = drawn as a veneer: a thin shell through which the tooth in the photo shows; 0 or absent = an opaque crown. */
  readonly veneer?: number;
  /**
   * The line angles' course from edge to neck: −1 bowed out in the middle (the crown reads oval), 0 parallel (square),
   * +1 converging to the neck (triangular). Absent: what the crown's shape type gives (`defaultLineAngleTaper`).
   */
  readonly lineAngleTaper?: number;
  /** How crisply the face turns at its line angles: 0 delicate (soft and rounded), 1 strong (a crisp line). Absent: 0.5. */
  readonly lineAngleSharpness?: number;
  // The colour of the thirds and the incisal optics (`optics.ts`). Absent: its default.
  /** The cervical third's lightness against the middle third's, L*. Its chroma is `cervicalChroma`. */
  readonly cervicalLightness?: number;
  /** The cervical third's hue against the middle third's, degrees (negative: towards orange). */
  readonly cervicalHue?: number;
  /** The incisal third's lightness over what its translucency gives it, L*. */
  readonly incisalLightness?: number;
  /** The incisal third's chroma over the middle third's, C*. */
  readonly incisalChroma?: number;
  /** The incisal third's hue against the middle third's, degrees (positive: towards yellow). */
  readonly incisalHue?: number;
  /**
   * How the dentin ends at the incisal edge, and so where the enamel alone is seen: 1 three mamelons with tongues of
   * enamel between them, 4 a straight line above an even band, 5 along the proximal sides only (worn teeth). The split
   * (2) and many (3) mamelons of before are read as the first (`opalescenceTypeOf`).
   */
  readonly opalescenceType?: number;
  /** How strongly the enamel without dentin behind it turns blue before the dark of the mouth, amber before light (0..1). */
  readonly opalescence?: number;
  /** An opaque rim along the incisal edge, the colour of the middle third's dentin a little lighter (0..1). */
  readonly halo?: number;
  /** The halo's appendices up towards the mamelons, as an adult's has them (0..1). */
  readonly haloSpikes?: number;
  /** The light rim of a worn edge, where the halo of a younger tooth was (0..1). */
  readonly wornRim?: number;
  /** White spots under the enamel (0 none .. 1 strong). */
  readonly intensive?: number;
  /** Their form: 0 a spot, 1 a cloud, 2 bands. */
  readonly intensiveShape?: number;
  /** Their size, from a corner (0) to the incisal half (1). */
  readonly intensiveSize?: number;
  /** Fine cracks along the long axis, most from the edge (0..5). */
  readonly cracks?: number;
  /** Their colour: −1 amber .. +1 white. */
  readonly crackTint?: number;
  /** The mamelons' own colour against the dentin: −1 amber .. 0 the dentin's .. +1 white. */
  readonly mamelonTint?: number;
  /** Which pattern the white spots, cracks and mamelons' colour take: 0 the tooth's own, another number another. */
  readonly characterSeed?: number;
};

export const MAX_HIGHLIGHT_STRENGTH = 1.5;
export const SURFACE_FIELDS = [
  "lobeRelief", "microTexture", "translucency", "gloss", "translucencyZone", "lineAngleWidth",
  "cervicalChroma", "veneer", "highlightStrength", "lineAngleTaper", "lineAngleSharpness",
  "cervicalLightness", "cervicalHue", "incisalLightness", "incisalChroma", "incisalHue",
  "opalescenceType", "opalescence", "halo", "haloSpikes", "wornRim",
  "intensive", "intensiveShape", "intensiveSize", "cracks", "crackTint", "mamelonTint", "characterSeed",
] as const satisfies readonly (keyof SurfaceCharacter)[];

/** The optical part of a crown's numeric form record. */
export function surfaceFormParams(surface: Partial<SurfaceCharacter>): Record<string, number> {
  const params: Record<string, number> = {};
  for (const key of SURFACE_FIELDS) {
    const value = surface[key];
    if (value !== undefined) params[key] = value;
  }
  return params;
}

type ClassSculpt = Partial<Omit<CrownParameters, "widthMm" | "lengthMm" | "depthMm">> & {
  /** Relative width multiplier applied when switching collections on an arch. */
  readonly widthScale?: number;
  /** Relative length multiplier applied when switching collections on an arch. */
  readonly lengthScale?: number;
};

export type CrownCollection = {
  readonly id: string;
  readonly name: string;
  readonly family: CrownFamily;
  readonly blend?: CrownBlend;
  readonly style: CollectionStyle;
  readonly tags: readonly [string, string];
  readonly surface: SurfaceCharacter;
  readonly perClass: Readonly<Partial<Record<ToothClass, ClassSculpt>>>;
};

export const DEFAULT_SURFACE_CHARACTER: SurfaceCharacter = Object.freeze({
  lobeRelief: 0.32,
  microTexture: 0.26,
  translucency: 0.42,
  gloss: 0.65,
  translucencyZone: 1,
  lineAngleWidth: 0.5,
  cervicalChroma: 0.5,
});

export const CROWN_COLLECTIONS: readonly CrownCollection[] = [
  {
    id: "natural-soft",
    name: "Natural Soft",
    family: "ovoid",
    style: "natural",
    tags: ["Natural", "Balanced"],
    surface: { lobeRelief: 0.36, microTexture: 0.30, translucency: 0.44, gloss: 0.64 },
    perClass: {
      central: { cervicalFullness: 0.60, incisalRoundness: 0.34, distalEmbrasure: 0.50, labialConvexity: 0.52, lineAngleFullness: 0.52 },
      lateral: { cervicalFullness: 0.48, incisalRoundness: 0.62, distalEmbrasure: 0.64, lengthScale: 0.99 },
      canine: { cervicalFullness: 0.52, incisalRoundness: 0.34, distalEmbrasure: 0.42 },
    },
  },
  {
    id: "dominant-crisp",
    name: "Dominant Crisp",
    family: "square",
    style: "bold",
    tags: ["Bold", "Dominant"],
    surface: { lobeRelief: 0.28, microTexture: 0.20, translucency: 0.24, gloss: 0.80 },
    perClass: {
      central: {
        cervicalFullness: 0.88,
        incisalRoundness: 0.08,
        distalEmbrasure: 0.22,
        labialConvexity: 0.36,
        lineAngleFullness: 0.82,
        widthScale: 1.04,
        lengthScale: 1.03,
      },
      lateral: {
        cervicalFullness: 0.74,
        incisalRoundness: 0.30,
        distalEmbrasure: 0.38,
        lineAngleFullness: 0.72,
        lengthScale: 0.96,
      },
      canine: {
        cervicalFullness: 0.76,
        incisalRoundness: 0.16,
        distalEmbrasure: 0.28,
        lineAngleFullness: 0.78,
      },
    },
  },
  {
    id: "delicate-oval",
    name: "Delicate Oval",
    family: "ovoid",
    blend: { family: "tapered", weight: 0.45 },
    style: "soft",
    tags: ["Soft", "Oval"],
    surface: { lobeRelief: 0.24, microTexture: 0.18, translucency: 0.54, gloss: 0.68 },
    perClass: {
      central: {
        cervicalFullness: 0.42,
        incisalRoundness: 0.68,
        distalEmbrasure: 0.72,
        labialConvexity: 0.64,
        lineAngleFullness: 0.38,
        widthScale: 0.97,
      },
      lateral: {
        cervicalFullness: 0.32,
        incisalRoundness: 0.84,
        distalEmbrasure: 0.82,
        lengthScale: 0.93,
      },
      canine: {
        cervicalFullness: 0.38,
        incisalRoundness: 0.54,
        distalEmbrasure: 0.62,
        lengthScale: 0.98,
      },
    },
  },
  {
    id: "youthful-textured",
    name: "Youthful Textured",
    family: "ovoid",
    blend: { family: "square", weight: 0.32 },
    style: "textured",
    tags: ["Youthful", "Textured"],
    surface: { lobeRelief: 0.82, microTexture: 0.74, translucency: 0.68, gloss: 0.76 },
    perClass: {
      central: {
        cervicalFullness: 0.64,
        incisalRoundness: 0.28,
        distalEmbrasure: 0.54,
        labialConvexity: 0.58,
        lineAngleFullness: 0.66,
        lengthScale: 1.03,
      },
      lateral: {
        cervicalFullness: 0.50,
        incisalRoundness: 0.58,
        distalEmbrasure: 0.70,
        labialConvexity: 0.62,
        lengthScale: 0.95,
      },
      canine: {
        cervicalFullness: 0.56,
        incisalRoundness: 0.22,
        distalEmbrasure: 0.52,
        labialConvexity: 0.68,
        lengthScale: 1.02,
      },
    },
  },
  {
    id: "sculpted-canine",
    name: "Sculpted Canine",
    family: "tapered",
    style: "bold",
    tags: ["Expressive", "Tapered"],
    surface: { lobeRelief: 0.58, microTexture: 0.42, translucency: 0.46, gloss: 0.72 },
    perClass: {
      central: {
        cervicalFullness: 0.28,
        incisalRoundness: 0.42,
        distalEmbrasure: 0.64,
        labialConvexity: 0.62,
        lineAngleFullness: 0.44,
        lengthScale: 1.02,
      },
      lateral: {
        cervicalFullness: 0.20,
        incisalRoundness: 0.72,
        distalEmbrasure: 0.78,
        lengthScale: 0.94,
      },
      canine: {
        cervicalFullness: 0.24,
        incisalRoundness: 0.14,
        distalEmbrasure: 0.58,
        labialConvexity: 0.74,
        widthScale: 1.04,
        lengthScale: 1.06,
      },
    },
  },
  {
    id: "classic-harmonious",
    name: "Classic Harmonious",
    family: "square",
    blend: { family: "ovoid", weight: 0.5 },
    style: "soft",
    tags: ["Classic", "Smooth"],
    surface: { lobeRelief: 0.16, microTexture: 0.10, translucency: 0.26, gloss: 0.66 },
    perClass: {
      central: {
        cervicalFullness: 0.74,
        incisalRoundness: 0.22,
        distalEmbrasure: 0.34,
        labialConvexity: 0.44,
        lineAngleFullness: 0.62,
      },
      lateral: {
        cervicalFullness: 0.62,
        incisalRoundness: 0.46,
        distalEmbrasure: 0.48,
        lengthScale: 0.98,
      },
      canine: {
        cervicalFullness: 0.66,
        incisalRoundness: 0.30,
        distalEmbrasure: 0.34,
        lengthScale: 0.99,
      },
    },
  },
  {
    id: "gentle-taper",
    name: "Gentle Taper",
    family: "tapered",
    blend: { family: "ovoid", weight: 0.42 },
    style: "soft",
    tags: ["Soft", "Slender"],
    surface: { lobeRelief: 0.30, microTexture: 0.22, translucency: 0.50, gloss: 0.70 },
    perClass: {
      central: {
        cervicalFullness: 0.34,
        incisalRoundness: 0.58,
        distalEmbrasure: 0.68,
        labialConvexity: 0.56,
        lineAngleFullness: 0.40,
        widthScale: 0.96,
        lengthScale: 1.02,
      },
      lateral: {
        cervicalFullness: 0.26,
        incisalRoundness: 0.78,
        distalEmbrasure: 0.80,
        lengthScale: 0.94,
      },
      canine: {
        cervicalFullness: 0.30,
        incisalRoundness: 0.42,
        distalEmbrasure: 0.58,
        lengthScale: 1.0,
      },
    },
  },
  {
    id: "mature-classic",
    name: "Mature Classic",
    family: "square",
    blend: { family: "tapered", weight: 0.28 },
    style: "natural",
    tags: ["Mature", "Flat edge"],
    surface: { lobeRelief: 0.12, microTexture: 0.08, translucency: 0.16, gloss: 0.62 },
    perClass: {
      central: {
        cervicalFullness: 0.70,
        incisalRoundness: 0.12,
        distalEmbrasure: 0.20,
        labialConvexity: 0.40,
        lineAngleFullness: 0.74,
        widthScale: 1.02,
        lengthScale: 0.97,
      },
      lateral: {
        cervicalFullness: 0.58,
        incisalRoundness: 0.26,
        distalEmbrasure: 0.30,
        lengthScale: 0.97,
      },
      canine: {
        cervicalFullness: 0.62,
        incisalRoundness: 0.28,
        distalEmbrasure: 0.26,
        lengthScale: 0.97,
      },
    },
  },
  {
    id: "vivid-natural",
    name: "Vivid Natural",
    family: "ovoid",
    blend: { family: "tapered", weight: 0.22 },
    style: "textured",
    tags: ["Organic", "Halo"],
    surface: { lobeRelief: 0.74, microTexture: 0.64, translucency: 0.72, gloss: 0.74 },
    perClass: {
      central: {
        cervicalFullness: 0.52,
        incisalRoundness: 0.40,
        distalEmbrasure: 0.60,
        labialConvexity: 0.62,
        lineAngleFullness: 0.56,
        lengthScale: 1.04,
      },
      lateral: {
        cervicalFullness: 0.40,
        incisalRoundness: 0.68,
        distalEmbrasure: 0.74,
        lengthScale: 0.92,
      },
      canine: {
        cervicalFullness: 0.46,
        incisalRoundness: 0.24,
        distalEmbrasure: 0.48,
        labialConvexity: 0.70,
        lengthScale: 1.03,
      },
    },
  },
] as const;

export const DEFAULT_CROWN_COLLECTION = CROWN_COLLECTIONS[0]!;

export function crownCollectionById(id: string | undefined): CrownCollection | undefined {
  if (!id) return undefined;
  return CROWN_COLLECTIONS.find((collection) => collection.id === id);
}

export function crownCollectionByIndex(index: number | undefined): CrownCollection | undefined {
  if (typeof index !== "number" || !Number.isInteger(index)) return undefined;
  return CROWN_COLLECTIONS[index];
}

export function crownCollectionIndex(id: string): number {
  return CROWN_COLLECTIONS.findIndex((collection) => collection.id === id);
}

export function collectionClassScales(collection: CrownCollection, fdi: CrownFdi): { readonly widthScale: number; readonly lengthScale: number } {
  const sculpt = collection.perClass[toothClassOf(fdi)];
  return {
    widthScale: sculpt?.widthScale ?? 1,
    lengthScale: sculpt?.lengthScale ?? 1,
  };
}

export function collectionParameters(fdi: CrownFdi, collection: CrownCollection): CrownParameters {
  const sculpt = collection.perClass[toothClassOf(fdi)];
  const overrides: { -readonly [K in keyof CrownParameters]?: CrownParameters[K] } = {};
  if (sculpt) {
    if (sculpt.cervicalFullness !== undefined) overrides.cervicalFullness = sculpt.cervicalFullness;
    if (sculpt.incisalRoundness !== undefined) overrides.incisalRoundness = sculpt.incisalRoundness;
    if (sculpt.distalEmbrasure !== undefined) overrides.distalEmbrasure = sculpt.distalEmbrasure;
    if (sculpt.labialConvexity !== undefined) overrides.labialConvexity = sculpt.labialConvexity;
    if (sculpt.lineAngleFullness !== undefined) overrides.lineAngleFullness = sculpt.lineAngleFullness;
  }
  return resolveParameters(fdi, {
    family: collection.family,
    blend: collection.blend,
    parameters: overrides,
  }).parameters;
}

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

export function readSurfaceCharacter(
  params: Readonly<Record<string, number>> | undefined,
  fallbackFamily?: CrownFamily,
): SurfaceCharacter {
  const byIndex = params ? crownCollectionByIndex(params.collection) : undefined;
  const base = byIndex?.surface
    ?? (fallbackFamily === "square"
      ? CROWN_COLLECTIONS[1]!.surface
      : fallbackFamily === "tapered"
        ? CROWN_COLLECTIONS[4]!.surface
        : DEFAULT_SURFACE_CHARACTER);
  if (!params) return base;
  const zone = typeof params.translucencyZone === "number"
    ? Math.max(0, Math.min(2, Math.round(params.translucencyZone)))
    : base.translucencyZone;
  const lineAngle = typeof params.lineAngleWidth === "number" ? clamp01(params.lineAngleWidth) : base.lineAngleWidth;
  const cervical = typeof params.cervicalChroma === "number" ? clamp01(params.cervicalChroma) : base.cervicalChroma;
  const taper = typeof params.lineAngleTaper === "number" ? Math.max(-1, Math.min(1, params.lineAngleTaper)) : base.lineAngleTaper;
  const sharpness = typeof params.lineAngleSharpness === "number" ? clamp01(params.lineAngleSharpness) : base.lineAngleSharpness;
  const highlights = typeof params.highlightStrength === "number"
    ? Math.max(0, Math.min(MAX_HIGHLIGHT_STRENGTH, params.highlightStrength))
    : base.highlightStrength;
  return {
    lobeRelief: typeof params.lobeRelief === "number" ? clamp01(params.lobeRelief) : base.lobeRelief,
    microTexture: typeof params.microTexture === "number" ? clamp01(params.microTexture) : base.microTexture,
    translucency: typeof params.translucency === "number" ? clamp01(params.translucency) : base.translucency,
    gloss: typeof params.gloss === "number" ? clamp01(params.gloss) : base.gloss,
    ...(zone !== undefined ? { translucencyZone: zone } : {}),
    ...(lineAngle !== undefined ? { lineAngleWidth: lineAngle } : {}),
    ...(cervical !== undefined ? { cervicalChroma: cervical } : {}),
    ...(params.veneer === 1 ? { veneer: 1 } : {}),
    ...(highlights !== undefined ? { highlightStrength: highlights } : {}),
    ...(taper !== undefined ? { lineAngleTaper: taper } : {}),
    ...(sharpness !== undefined ? { lineAngleSharpness: sharpness } : {}),
    ...opticsParams(params, base),
  };
}

/** The optical fields a record sets, held to their ranges (whole where they are counts or kinds). */
function opticsParams(params: Readonly<Record<string, number>>, base: SurfaceCharacter): Partial<SurfaceCharacter> {
  const out: Partial<Record<OpticsField, number>> = {};
  for (const key of Object.keys(OPTICS_RANGES) as OpticsField[]) {
    const raw = typeof params[key] === "number" && Number.isFinite(params[key]) ? params[key] : base[key];
    if (raw === undefined) continue;
    const [lo, hi] = OPTICS_RANGES[key];
    const held = Math.max(lo, Math.min(hi, raw));
    out[key] = OPTICS_WHOLE.has(key) ? Math.round(held) : held;
  }
  if (out.opalescenceType !== undefined) out.opalescenceType = opalescenceTypeOf(out.opalescenceType);
  return out;
}
