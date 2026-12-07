import { buildMolar } from "./molar";
import { toothClassOf, type ToothClass } from "./classes";
import {
  collectionClassScales,
  collectionParameters,
  CROWN_COLLECTIONS,
  crownCollectionById,
  crownCollectionByIndex,
  crownCollectionIndex,
  DEFAULT_CROWN_COLLECTION,
  DEFAULT_SURFACE_CHARACTER,
  MAX_HIGHLIGHT_STRENGTH,
  readSurfaceCharacter,
  SURFACE_FIELDS,
  surfaceFormParams,
  type CollectionStyle,
  type CrownCollection,
  type SurfaceCharacter,
} from "./collections";
export { OPALESCENCE_TYPES, opalescenceTypeOf, OPTICS_DEFAULTS, OPTICS_RANGES, OPTICS_WHOLE, opticsOf, type OpalescenceType, type OpticsField } from "./optics";
import { buildMesh, buildOutline, type CrownOutlinePoint, type CrownTriangle, type CrownVertex } from "./geometry";
import {
  assertCrownParameters,
  BASIC_CROWN_PARAMETER_RANGES,
  CROWN_FDIS,
  CROWN_FAMILIES,
  CROWN_PARAMETER_RANGES,
  DEFAULT_CROWN_FAMILY,
  getDefaultCrownParameters,
  isCrownFdi,
  readCrownParameters,
  resolveParameters,
  type CrownBlend,
  type CrownFamily,
  type CrownFdi,
  type CrownFormOptions,
  type CrownParameters,
} from "./parameters";

export {
  ARCH_TIP_DEG,
  ARCH_TORQUE_DEG,
  ARCH_TURN_DEG,
  archTurnDeg,
  CROWN_MM,
  VESTIBULAR_WALL_Z_FRAC,
  filterVestibularTriangles,
  toothClassOf,
  type ToothClass,
} from "./classes";

export {
  collectionClassScales,
  collectionParameters,
  CROWN_COLLECTIONS,
  crownCollectionById,
  crownCollectionByIndex,
  crownCollectionIndex,
  DEFAULT_CROWN_COLLECTION,
  DEFAULT_SURFACE_CHARACTER,
  MAX_HIGHLIGHT_STRENGTH,
  readSurfaceCharacter,
  SURFACE_FIELDS,
  surfaceFormParams,
  type CollectionStyle,
  type CrownCollection,
  type SurfaceCharacter,
};

export {
  BASIC_CROWN_PARAMETER_RANGES,
  CROWN_FDIS,
  CROWN_FAMILIES,
  CROWN_PARAMETER_RANGES,
  DEFAULT_CROWN_FAMILY,
  getDefaultCrownParameters,
  isCrownFdi,
  type CrownBlend,
  type CrownFamily,
  type CrownFdi,
  type CrownFormOptions,
  type CrownParameters,
};

export {
  AGE_KEY,
  AGE_STAGES,
  ageShapeValues,
  ageStageAt,
  CLASS_MORPH,
  CONTACT_FIELDS,
  defaultLineAngleTaper,
  LINE_TAPER_OF_TYPE,
  MORPH_FIELDS,
  MORPH_RANGES,
  morphDefaults,
  naturalShapeOfFamily,
  SHAPE_EDITS_KEY,
  type AgeStage,
  type ContactField,
  type MorphField,
} from "./morphology";

const CLASS_IDS = {
  central: "maxillary-central-incisor",
  lateral: "maxillary-lateral-incisor",
  canine: "maxillary-canine",
  premolar1: "maxillary-first-premolar",
  premolar2: "maxillary-second-premolar",
  molar1: "maxillary-first-molar",
  molar2: "maxillary-second-molar",
} as const satisfies Record<ToothClass, string>;

/** With +Y incisal and +Z lingual, +X runs in opposite patient directions between arches. */
function isReflected(fdi: CrownFdi) { return Math.floor(fdi/10) % 2 === 0; }
function classId(fdi: CrownFdi) {
  const id = CLASS_IDS[toothClassOf(fdi)];
  return fdi < 30 ? id : id.replace("maxillary", "mandibular");
}

type CrownGeometry = {
  readonly unit: "mm";
  readonly parameters: CrownParameters;
  readonly vertices: readonly CrownVertex[];
  /** Zero-based vertex indices in outward order. */
  readonly triangles: readonly CrownTriangle[];
  /** Labial orthographic outline, starting at the gingival zenith and going mesially. */
  readonly outline: readonly CrownOutlinePoint[];
};

export type CrownForm = CrownGeometry & {
  readonly id: string;
  readonly version: 1;
  readonly fdi: CrownFdi;
  readonly family: CrownFamily;
  readonly blend?: CrownBlend;
};

/**
 * Generates a synthetic crown in its right-handed local frame. +Y points
 * incisally, +Z lingually, and +X follows their cross product. The photo
 * outline starts at the cervical margin and runs toward the mesial side.
 */
export function createCrownForm(fdi: CrownFdi, options?: CrownFormOptions): CrownForm {
  const { family, blend, parameters } = resolveParameters(fdi, options);
  const toothClass = toothClassOf(fdi);
  const reflected = isReflected(fdi), lower = fdi >= 30;
  const geometry = () => {
    if (toothClass === "molar1" || toothClass === "molar2") return buildMolar(toothClass === "molar2", lower, reflected, parameters);
    const outline = buildOutline(toothClass, parameters, reflected, lower);
    return { ...buildMesh(toothClass, parameters, reflected, outline, lower), outline };
  };
  return {
    id: `${classId(fdi)}-${family}`,
    version: 1,
    fdi,
    family,
    ...(blend && { blend }),
    unit: "mm",
    parameters,
    ...geometry(),
  };
}

/** Generates a crown form tailored to one of the curated clean-room starter collections. */
export function createCollectionCrownForm(
  fdi: CrownFdi,
  collection: CrownCollection,
  dimensions?: Partial<Pick<CrownParameters, "widthMm" | "lengthMm" | "depthMm">>,
): CrownForm {
  const parameters = collectionParameters(fdi, collection);
  return createCrownForm(fdi, {
    family: collection.family,
    blend: collection.blend,
    parameters: dimensions ? { ...parameters, ...dimensions } : parameters,
  });
}

/** Samples the same labial projection as createCrownForm without building its caps. */
export function createCrownOutline(fdi: CrownFdi, options?: CrownFormOptions): readonly CrownOutlinePoint[] {
  const { parameters } = resolveParameters(fdi, options);
  const cls = toothClassOf(fdi), reflected = isReflected(fdi);
  return cls === "molar1" || cls === "molar2"
    ? buildMolar(cls === "molar2", fdi >= 30, reflected, parameters).outline
    : buildOutline(cls, parameters, reflected, fdi >= 30);
}

export type CrownFormRecord = {
  readonly id: string;
  readonly version: number;
  readonly params: Readonly<Record<string, number>>;
};

export function toCrownFormRecord(
  form: CrownForm,
  meta?: { readonly collection?: CrownCollection; readonly surface?: Partial<SurfaceCharacter> },
): CrownFormRecord {
  const blend = form.blend;
  const collectionIdx = meta?.collection ? crownCollectionIndex(meta.collection.id) : -1;
  const surface = meta?.surface || meta?.collection
    ? { ...(meta.collection?.surface ?? DEFAULT_SURFACE_CHARACTER), ...meta.surface }
    : undefined;
  return {
    id: form.id,
    version: form.version,
    params: {
      ...form.parameters,
      ...(blend && { blendFamily: CROWN_FAMILIES.indexOf(blend.family), blendWeight: blend.weight }),
      ...(collectionIdx >= 0 ? { collection: collectionIdx } : {}),
      ...(surface ? surfaceFormParams(surface) : {}),
    },
  };
}

/** Restores exact saved dimensions and shape controls for known v1 records. */
export function createCrownFormFromRecord(fdi: CrownFdi, record: CrownFormRecord): CrownForm | null {
  if (record.version !== 1 || !isCrownFdi(fdi)) return null;
  const id = classId(fdi);
  const family = id === CLASS_IDS.central && record.id === id
    ? DEFAULT_CROWN_FAMILY
    : CROWN_FAMILIES.find((value) => record.id === `${id}-${value}`);
  const parameters = readCrownParameters(record.params);
  if (!family || !parameters) return null;
  const { blendFamily, blendWeight } = record.params;
  if (blendFamily !== undefined || blendWeight !== undefined) {
    const destination = blendFamily === undefined ? undefined : CROWN_FAMILIES[blendFamily];
    if (!destination || typeof blendWeight !== "number" || !(blendWeight >= 0 && blendWeight <= 1)) return null;
    return createCrownForm(fdi, { family, parameters, blend: { family: destination, weight: blendWeight } });
  }
  return createCrownForm(fdi, { family, parameters });
}

// The starter central incisor API remains available for existing callers.
export type CentralIncisorFdi = 11 | 21;
export type CentralIncisorParameters = CrownParameters;
// The parametric central has no finer natural shape: its ranges are the basic ones.
export const CENTRAL_INCISOR_PARAMETER_RANGES = BASIC_CROWN_PARAMETER_RANGES as Readonly<Record<keyof CrownParameters, readonly [number, number]>>;
export const DEFAULT_CENTRAL_INCISOR_PARAMETERS = Object.freeze(getDefaultCrownParameters(11));

export type CentralIncisorForm = CrownGeometry & {
  readonly id: "maxillary-central-incisor";
  readonly version: 1;
  readonly fdi: CentralIncisorFdi;
};

export function createCentralIncisorForm(
  fdi: CentralIncisorFdi,
  parameters: CentralIncisorParameters = DEFAULT_CENTRAL_INCISOR_PARAMETERS,
): CentralIncisorForm {
  if (fdi !== 11 && fdi !== 21) throw new RangeError("Only FDI 11 and 21 are supported");
  assertCrownParameters(parameters);
  const { unit, outline, vertices, triangles } = createCrownForm(fdi, { parameters });
  return { id: CLASS_IDS.central, version: 1, fdi, unit, parameters: { ...parameters }, outline, vertices, triangles };
}
