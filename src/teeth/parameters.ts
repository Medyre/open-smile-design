import type { Fdi } from "../core/fdi";
import { CROWN_MM, MANDIBULAR_MM, toothClassOf, type ToothClass } from "./classes";
import { CONTACT_FIELDS, MORPH_FIELDS, MORPH_RANGES, type ContactField, type MorphField } from "./morphology";

export const CROWN_FDIS = [
  17,16,15,14,13,12,11,21,22,23,24,25,26,27,
  47,46,45,44,43,42,41,31,32,33,34,35,36,37,
] as const satisfies readonly Fdi[];
export type CrownFdi = (typeof CROWN_FDIS)[number];

export function isCrownFdi(value: unknown): value is CrownFdi {
  return CROWN_FDIS.some((fdi) => fdi === value);
}

export const CROWN_FAMILIES = ["ovoid", "square", "tapered"] as const;
export type CrownFamily = (typeof CROWN_FAMILIES)[number];
export const DEFAULT_CROWN_FAMILY: CrownFamily = "ovoid";

export type CrownParameters = {
  readonly widthMm: number;
  readonly lengthMm: number;
  readonly depthMm: number;
  /** Fullness of the outline near the gingival margin. */
  readonly cervicalFullness: number;
  /** Curvature of the incisal or occlusal transition into the proximal sides. */
  readonly incisalRoundness: number;
  /** Additional rounding and cervical displacement of the distal contact. */
  readonly distalEmbrasure: number;
  /** Depth retained across the labial face as it tapers into the outline. */
  readonly labialConvexity: number;
  /** Labial fullness toward the mesial and distal sides. */
  readonly lineAngleFullness: number;
} & {
  /**
   * The finer shape of a built-in natural crown (`morphology.ts`). Absent on
   * parametric crowns and on records saved before them: absent is neutral.
   */
  readonly [K in MorphField | ContactField]?: number;
};

/** Inclusive ranges of what every crown has (the parametric generator's own controls). The shape controls are unitless. */
export const BASIC_CROWN_PARAMETER_RANGES = {
  widthMm: [4, 14],
  lengthMm: [5, 16],
  depthMm: [3, 12],
  cervicalFullness: [0, 1],
  incisalRoundness: [0, 1],
  distalEmbrasure: [0, 1],
  labialConvexity: [0, 1],
  lineAngleFullness: [0, 1],
} as const;

/** Inclusive ranges, with the finer shape of a natural crown. */
export const CROWN_PARAMETER_RANGES = {
  ...BASIC_CROWN_PARAMETER_RANGES,
  ...MORPH_RANGES,
} as const satisfies Record<keyof CrownParameters, readonly [number, number]>;

const PARAMETER_NAMES = Object.keys(CROWN_PARAMETER_RANGES) as (keyof CrownParameters)[];
/** The finer shape fields may be absent; the older eight may not. */
const OPTIONAL_NAMES: ReadonlySet<string> = new Set<string>([...MORPH_FIELDS, ...CONTACT_FIELDS]);
type ShapeParameters = Pick<CrownParameters, "cervicalFullness" | "incisalRoundness" | "distalEmbrasure" | "labialConvexity" | "lineAngleFullness">;

type ClassDefaults = readonly [
  depthMm: number,
  cervicalFullness: number,
  incisalRoundness: number,
  distalEmbrasure: number,
  labialConvexity: number,
  lineAngleFullness: number,
];

/** Design defaults for the ovoid family. Depth and relief are synthetic. */
const CLASS_DEFAULTS = {
  central: [7, 0.58, 0.36, 0.48, 0.5, 0.5],
  lateral: [6, 0.46, 0.66, 0.62, 0.56, 0.45],
  canine: [8, 0.49, 0.32, 0.38, 0.62, 0.55],
  premolar1: [9, 0.62, 0.53, 0.42, 0.57, 0.53],
  premolar2: [9, 0.69, 0.70, 0.26, 0.61, 0.50],
  molar1: [11.2, .73, .46, .40, .50, .64],
  molar2: [9.6, .66, .58, .58, .52, .56],
} as const satisfies Record<ToothClass, ClassDefaults>;

const LOWER_DEFAULTS = {
  central: [7.5,.49,.28,.16,.36,.40], lateral: [6.8,.46,.44,.40,.41,.45],
  canine: [7.8,.43,.36,.33,.52,.51], premolar1: [8.8,.56,.44,.33,.69,.48],
  premolar2: [8.8,.68,.53,.36,.60,.51], molar1: [10.6,.74,.48,.37,.48,.60],
  molar2: [10.1,.72,.50,.30,.45,.58],
} as const satisfies Record<ToothClass, ClassDefaults>;

/** Offsets applied to each class's five shape controls. Dimensions stay fixed. */
const FAMILY_OFFSETS = {
  ovoid: [0, 0, 0, 0, 0],
  square: [0.27, -0.29, -0.18, -0.13, 0.25],
  tapered: [-0.32, 0.18, 0.16, 0.12, -0.16],
} as const satisfies Record<CrownFamily, readonly [number, number, number, number, number]>;

const bounded = (value: number) => Math.min(1, Math.max(0, value));

export function getDefaultCrownParameters(fdi: CrownFdi, family: CrownFamily = DEFAULT_CROWN_FAMILY): CrownParameters {
  if (!isCrownFdi(fdi)) throw new RangeError("Crown geometry supports permanent teeth through the second molars");
  if (!CROWN_FAMILIES.includes(family)) throw new RangeError("Unknown crown family");
  const toothClass = toothClassOf(fdi);
  const { width: widthMm, length: lengthMm } = (fdi < 30 ? CROWN_MM : MANDIBULAR_MM)[toothClass];
  const [depthMm, cervical, incisal, distal, labial, lineAngle] = (fdi < 30 ? CLASS_DEFAULTS : LOWER_DEFAULTS)[toothClass];
  const [neckOffset, edgeOffset, embrasureOffset, faceOffset, lineAngleOffset] = FAMILY_OFFSETS[family];
  return {
    widthMm, lengthMm, depthMm,
    cervicalFullness: bounded(cervical + neckOffset),
    incisalRoundness: bounded(incisal + edgeOffset),
    distalEmbrasure: bounded(distal + embrasureOffset),
    labialConvexity: bounded(labial + faceOffset),
    lineAngleFullness: bounded(lineAngle + lineAngleOffset),
  };
}

export type CrownBlend = { readonly family: CrownFamily; readonly weight: number };

export type CrownFormOptions = {
  readonly family?: CrownFamily;
  /** Mix in a second family before applying explicit per-tooth overrides. */
  readonly blend?: CrownBlend;
  readonly parameters?: Partial<CrownParameters>;
};

export function resolveParameters(fdi: CrownFdi, options: CrownFormOptions = {}) {
  const { family = DEFAULT_CROWN_FAMILY, blend, parameters: overrides } = options;
  const defaults = getDefaultCrownParameters(fdi, family);
  let shape: ShapeParameters = defaults;
  if (blend) {
    const destination = getDefaultCrownParameters(fdi, blend.family);
    const { weight } = blend;
    if (!(weight >= 0 && weight <= 1) || typeof weight !== "number") {
      throw new RangeError("Crown family blend weight must be in [0, 1]");
    }
    const mix = (key: keyof ShapeParameters) => defaults[key] * (1 - weight) + destination[key] * weight;
    shape = {
      cervicalFullness: mix("cervicalFullness"),
      incisalRoundness: mix("incisalRoundness"),
      distalEmbrasure: mix("distalEmbrasure"),
      labialConvexity: mix("labialConvexity"),
      lineAngleFullness: mix("lineAngleFullness"),
    };
  }
  const parameters = { ...defaults, ...shape, ...overrides };
  assertCrownParameters(parameters);
  return { family, blend: blend && { ...blend }, parameters };
}

function invalidParameter(parameters: Partial<CrownParameters>): keyof CrownParameters | undefined {
  return PARAMETER_NAMES.find((name) => {
    const [min, max] = CROWN_PARAMETER_RANGES[name];
    const value = parameters[name];
    if (value === undefined && OPTIONAL_NAMES.has(name)) return false;
    return typeof value !== "number" || !(value >= min && value <= max);
  });
}

export function assertCrownParameters(parameters: CrownParameters) {
  const name = invalidParameter(parameters);
  if (name) {
    const [min, max] = CROWN_PARAMETER_RANGES[name];
    throw new RangeError(`${name} must be in [${min}, ${max}]`);
  }
}

export function readCrownParameters(record: Readonly<Record<string, number>>): CrownParameters | null {
  if (invalidParameter(record)) return null;
  const parameters = {} as Record<keyof CrownParameters, number>;
  for (const key of PARAMETER_NAMES) if (record[key] !== undefined) parameters[key] = record[key]!;
  return parameters;
}
