import { hasPull, layPull, pullParamsOf, readPull } from "./toothPull";
import {
  backProjectPhotoToSource, invertMatrix4, multiplyMatrix4, projectSourceToPhoto,
  transformPoint2, transformPoint3, type Matrix4, type PhotoCamera, type Point3,
} from "../core/frames";
import { inTreatmentScope, type CrownFamily, type Point, type ToothDesign, type ToothShade, type ViewPlan } from "../core/view";
import {
  createPlacedCrownMesh, editCrownPlacement, proposeCrownPlacement, renderCrownPlacement,
  type CrownPlacement, type CrownPlacementEdit,
} from "../placement";
import { placeMeshInSource, type LoadedScan, type SourceTriangleMesh } from "../scan";
import {
  isNaturalCrownFormId,
  isUserCrownFormId,
  loadNaturalLibraryForRecords,
  naturalSetOfFormId,
  type NaturalSetId,
  NATURAL_SURFACE_CHARACTER,
  naturalCrownForm,
  toNaturalCrownFormRecord,
  toUserCrownFormRecord,
  type UserLibrary,
} from "../library";
import { libraryCoverage } from "../library/coverage";
import { cacheUserCrownPreview, resolveLocalCrown, userCrownPreview } from "../library/runtimeCatalogue";
import {
  collectionParameters, createCollectionCrownForm, createCrownForm,
  createCrownFormFromRecord, crownCollectionByIndex, CROWN_PARAMETER_RANGES, isCrownFdi,
  readSurfaceCharacter, SURFACE_FIELDS, surfaceFormParams, toCrownFormRecord,
  type CrownCollection, type CrownFormRecord, type CrownParameters, type SurfaceCharacter,
} from "../teeth";
import { observedArchDirection } from "../placement/archDirection";
import type { ImportedPhoto } from "../app/photo";
import { NATURAL_SHAPE_FIELDS } from "../library/naturalLibrary";
import {
  AGE_KEY, ageShapeValues, ageStageAt, CONTACT_FIELDS, getDefaultCrownParameters, MORPH_FIELDS, MORPH_RANGES, SHAPE_EDITS_KEY,
  type ContactField, type CrownFdi, type MorphField,
} from "../teeth";
import { isEditLocked } from "./editScope";
import { applyToothEdit } from "./edit";
import { add, cross, dot, mul, sub } from "./geometry";
import { counterpartOf, toothFrame, type ToothFrame } from "./teeth2d";
import { regenerateRow, regenerateTooth } from "./crownSkeleton";
import { ARCH_DEPTH_KEY, ARCH_TURN_KEY, generatesCrown, HAND_POSE_KEYS, HAND_POSE_LIMITS, handPoseOf, resolveCrownSource } from "./crownShape";

const NATURAL_FIELD_SET: ReadonlySet<string> = new Set(NATURAL_SHAPE_FIELDS);

function asPlacement(tooth: ToothDesign): CrownPlacement | null {
  return tooth.form && tooth.pose3d ? { form: tooth.form, pose3d: tooth.pose3d } : null;
}

function photoOf(plan: ViewPlan): ImportedPhoto | null {
  const photo = plan.photo;
  return photo && "upright" in photo && "source" in photo ? photo as ImportedPhoto : null;
}

function reproject(
  tooth: ToothDesign,
  placement: CrownPlacement,
  photo: ImportedPhoto,
  camera: PhotoCamera,
): ToothDesign | null {
  if (!isCrownFdi(tooth.fdi)) return null;
  const projection = renderCrownPlacement(tooth.fdi, placement, camera, photo.upright["upright<-photo"]);
  const outline = projection?.silhouette[0];
  return outline ? { ...tooth, ...placement, outline } : null;
}

/**
 * Maps a tooth-local silhouette into an existing 2D tooth frame while keeping
 * the tooth's exact position, axis, width, and length intact (< 0.01 mm drift).
 */
function mapOutlineToFrame(
  crownOutline: readonly { readonly x: number; readonly y: number }[],
  frame: ToothFrame,
  width = frame.width,
  length = frame.length,
): Point[] {
  const source = toothFrame(crownOutline);
  if (!(source.width > 1e-6 && source.length > 1e-6)) {
    return crownOutline.map((p) => ({ x: p.x, y: p.y }));
  }
  const sx = width / source.width;
  const sy = length / source.length;
  let mapped = crownOutline.map((p) => {
    const d = sub(p, source.centre);
    const rv = dot(d, source.v);
    const ru = dot(d, source.u);
    return add(frame.centre, add(mul(frame.v, rv * sx), mul(frame.u, ru * sy)));
  });
  // One refinement pass absorbs any sub-pixel difference from spline parameterization.
  const actual = toothFrame(mapped);
  if (actual.width > 1e-6 && actual.length > 1e-6) {
    const fx = width / actual.width;
    const fy = length / actual.length;
    if (Math.abs(fx - 1) > 1e-4 || Math.abs(fy - 1) > 1e-4 || Math.hypot(actual.centre.x - frame.centre.x, actual.centre.y - frame.centre.y) > 1e-3) {
      mapped = mapped.map((p) => {
        const d = sub(p, actual.centre);
        const rv = dot(d, actual.v);
        const ru = dot(d, actual.u);
        return add(frame.centre, add(mul(frame.v, rv * fx), mul(frame.u, ru * fy)));
      });
    }
  }
  return mapped;
}

// Each bit records one authored optical field, including settings that happen to equal a library default.
const SURFACE_EDITS = "surface.edits";
const surfaceValue = (surface: SurfaceCharacter, key: keyof SurfaceCharacter): number | undefined =>
  surface[key] ?? (key === "veneer" ? 0 : key === "highlightStrength" ? 1 : undefined);

/** A replacement crown supplies its own shape and defaults. Carry the previous crown's authored optics. */
function keepSurfaceEdits(tooth: ToothDesign, record: CrownFormRecord, override?: Partial<SurfaceCharacter>): CrownFormRecord {
  const previous = tooth.form?.params;
  if (!previous) return record;
  const family = crownFamilyOf(tooth);
  const surface = readSurfaceCharacter(previous, family);
  const defaults = tooth.form && isNaturalCrownFormId(tooth.form.id)
    ? NATURAL_SURFACE_CHARACTER
    : toothCollectionOf(tooth)?.surface ?? readSurfaceCharacter(undefined, family);
  const explicit = previous[SURFACE_EDITS] ?? 0;
  const params = { ...record.params };
  let retained = 0;
  for (const [index, key] of SURFACE_FIELDS.entries()) {
    if (override?.[key] !== undefined || previous[key] === undefined) continue;
    const value = surfaceValue(surface, key);
    // Files written before the edit mask still carry settings that differ from their original library.
    if (value !== undefined && ((explicit & (1 << index)) || value !== surfaceValue(defaults, key))) {
      params[key] = value;
      retained |= 1 << index;
    }
  }
  return retained ? { ...record, params: { ...params, [SURFACE_EDITS]: retained } } : record;
}

export function createNaturalContour(
  tooth: ToothDesign,
  surfaceOverride?: Partial<SurfaceCharacter>,
): ToothDesign {
  if (!isCrownFdi(tooth.fdi) || isEditLocked(tooth) || tooth.pose3d) return tooth;
  const form = naturalCrownForm(tooth.fdi);
  if (!form) return tooth;
  const frame = toothFrame(tooth.outline);
  if (!(frame.width > 0 && frame.length > 0)) return tooth;
  const outline = mapOutlineToFrame(form.outline, frame);
  const surface = surfaceOverride ?? (tooth.form?.params ? readSurfaceCharacter(tooth.form.params) : NATURAL_SURFACE_CHARACTER);
  // The box comes from the tooth; the crown is generated under its skeleton.
  const record = keepSurfaceEdits(tooth, toNaturalCrownFormRecord(form, surface), surfaceOverride);
  return regenerateTooth({ ...tooth, outline, form: record }, { carriedFrom: tooth });
}

/**
 * A small wear facet for the two upper canines of a new photograph. Shape the
 * actual library mesh before fitting, so the outline, light and controls agree.
 * The empty edit mask leaves these choices free to follow the age control.
 * Never used to open a saved file or to switch the library.
 */
export function firstCanines(plan: ViewPlan): ViewPlan {
  const teeth = plan.teeth.map(tooth => {
    if ((tooth.fdi !== 13 && tooth.fdi !== 23) || !tooth.form || !isNaturalTooth(tooth)
      || tooth.origin !== "proposed" || isEditLocked(tooth) || tooth.pose3d) return tooth;
    const { params } = tooth.form;
    if (params.wear !== undefined || params.cuspAngleDeg !== undefined || params[SHAPE_EDITS_KEY] !== undefined) return tooth;
    const form = { ...tooth.form, params: { ...params, wear: .32, cuspAngleDeg: 114, [SHAPE_EDITS_KEY]: 0 } };
    return regenerateTooth({ ...tooth, form }, { carriedFrom: tooth });
  });
  return teeth.some((t, i) => t !== plan.teeth[i]) ? { ...plan, teeth } : plan;
}

export function createLibraryContour(tooth: ToothDesign, family: CrownFamily): ToothDesign {
  if (!isCrownFdi(tooth.fdi) || isEditLocked(tooth) || tooth.pose3d) return tooth;
  const frame = toothFrame(tooth.outline);
  if (!(frame.width > 0 && frame.length > 0)) return tooth;
  const crown = createCrownForm(tooth.fdi, { family });
  const outline = mapOutlineToFrame(crown.outline, frame);
  const record = keepSurfaceEdits(tooth, toCrownFormRecord(crown));
  return regenerateTooth({ ...tooth, outline, form: record }, { carriedFrom: tooth });
}

export function crownFamilyOf(tooth: ToothDesign): CrownFamily | undefined {
  return tooth.form && isCrownFdi(tooth.fdi) ? createCrownFormFromRecord(tooth.fdi, tooth.form)?.family : undefined;
}

export function isNaturalTooth(tooth: ToothDesign): boolean {
  return tooth.state !== "kept" && !!tooth.form && isNaturalCrownFormId(tooth.form.id);
}

export function isNaturalLibraryPlan(plan: ViewPlan): boolean {
  return plan.teeth.some(isNaturalTooth);
}

/** The built-in set the design's natural crowns come from, if it has any. */
export function naturalSetOfPlan(plan: ViewPlan): NaturalSetId | null {
  const tooth = plan.teeth.find(isNaturalTooth);
  return tooth?.form ? naturalSetOfFormId(tooth.form.id) : null;
}

export function toothCollectionOf(tooth: ToothDesign): CrownCollection | undefined {
  if (tooth.state === "kept" || !tooth.form || isUserCrownFormId(tooth.form.id) || isNaturalCrownFormId(tooth.form.id)) {
    return undefined;
  }
  return crownCollectionByIndex(tooth.form.params.collection);
}

export function crownCollectionOf(plan: ViewPlan): CrownCollection | undefined {
  for (const tooth of plan.teeth) {
    const found = toothCollectionOf(tooth);
    if (found) return found;
  }
  return undefined;
}

export type ToothMorphState = {
  readonly parameters: CrownParameters;
  readonly isUserMesh: boolean;
};

export function readToothMorph(tooth: ToothDesign, fallbackFamily: CrownFamily = "ovoid"): ToothMorphState | null {
  if (!isCrownFdi(tooth.fdi)) return null;
  if (tooth.form && isNaturalCrownFormId(tooth.form.id)) {
    const natural = naturalCrownForm(tooth.fdi, tooth.form);
    return natural ? { parameters: natural.parameters, isUserMesh: false } : null;
  }
  if (tooth.form && isUserCrownFormId(tooth.form.id)) {
    const imported = userCrownPreview(tooth.fdi, tooth.form);
    return imported ? { parameters: imported.parameters, isUserMesh: true } : null;
  }
  const restored = tooth.form ? createCrownFormFromRecord(tooth.fdi, tooth.form) : null;
  if (restored) return { parameters: restored.parameters, isUserMesh: false };
  return { parameters: createCrownForm(tooth.fdi, { family: fallbackFamily }).parameters, isUserMesh: false };
}

export function createCollectionContour(
  tooth: ToothDesign,
  collection: CrownCollection,
  surfaceOverride?: Partial<SurfaceCharacter>,
): ToothDesign {
  if (!isCrownFdi(tooth.fdi) || isEditLocked(tooth) || tooth.pose3d) return tooth;
  const frame = toothFrame(tooth.outline);
  if (!(frame.width > 0 && frame.length > 0)) return tooth;
  const crown = createCollectionCrownForm(tooth.fdi, collection);
  const outline = mapOutlineToFrame(crown.outline, frame);
  return regenerateTooth({
    ...tooth,
    outline,
    form: keepSurfaceEdits(tooth, toCrownFormRecord(crown, { collection, surface: surfaceOverride }), surfaceOverride),
  }, { carriedFrom: tooth });
}

function clampRange(value: number, range: readonly [number, number]): number {
  return Math.min(range[1], Math.max(range[0], value));
}

function applyNaturalToTooth(
  tooth: ToothDesign,
  photo: ImportedPhoto | null,
  camera?: PhotoCamera,
  surfaceOverride?: Partial<SurfaceCharacter>,
): ToothDesign {
  const placement = asPlacement(tooth);
  if (isEditLocked(tooth) || !isCrownFdi(tooth.fdi)) return tooth;
  if (!placement) return createNaturalContour(tooth, surfaceOverride);
  if (!photo || !camera) return tooth;
  const seed = naturalCrownForm(tooth.fdi);
  if (!seed) return tooth;
  const { widthMm, lengthMm, depthMm } = placement.form.params;
  const baseRecord = keepSurfaceEdits(tooth, toNaturalCrownFormRecord(seed, surfaceOverride), surfaceOverride);
  const record = {
    ...baseRecord,
    params: {
      ...baseRecord.params,
      ...(typeof widthMm === "number" && widthMm > 0 ? { widthMm } : {}),
      ...(typeof lengthMm === "number" && lengthMm > 0 ? { lengthMm } : {}),
      ...(typeof depthMm === "number" && depthMm > 0 ? { depthMm } : {}),
    },
  };
  return reproject(tooth, { ...placement, form: record }, photo, camera) ?? tooth;
}

export function applyNaturalCrownLibrary(
  plan: ViewPlan,
  camera?: PhotoCamera,
  surfaceOverride?: Partial<SurfaceCharacter>,
): ViewPlan {
  const photo = photoOf(plan);
  const changed = plan.teeth.map((tooth) => applyNaturalToTooth(tooth, photo, camera, surfaceOverride));
  const teeth = regenerateRow(changed, { only: new Set(changed.filter((t, i) => t !== plan.teeth[i]).map((t) => t.fdi)) });
  return teeth.some((tooth, i) => tooth !== plan.teeth[i]) ? { ...plan, teeth } : plan;
}

export function applySingleNaturalCrown(
  plan: ViewPlan,
  fdi: number,
  camera?: PhotoCamera,
  mirrorTwin = false,
): ViewPlan {
  const photo = photoOf(plan);
  const targets = targetFdiSet(fdi, mirrorTwin);
  let changed = false;
  const teeth = plan.teeth.map((tooth) => {
    if (!targets.has(tooth.fdi) || isEditLocked(tooth)) return tooth;
    const next = applyNaturalToTooth(tooth, photo, camera);
    if (next !== tooth) changed = true;
    return next === tooth ? tooth : { ...next, origin: "hand" as const };
  });
  return changed ? { ...plan, teeth } : plan;
}

function applyCollectionToTooth(
  tooth: ToothDesign,
  collection: CrownCollection,
  photo: ImportedPhoto | null,
  camera?: PhotoCamera,
  surfaceOverride?: Partial<SurfaceCharacter>,
): ToothDesign {
  const placement = asPlacement(tooth);
  if (isEditLocked(tooth) || !isCrownFdi(tooth.fdi)) return tooth;
  if (!placement) return createCollectionContour(tooth, collection, surfaceOverride);
  if (!photo || !camera) return tooth;
  const sculpted = collectionParameters(tooth.fdi, collection);
  const updated = editCrownPlacement(tooth.fdi, placement, {
    family: collection.family,
    parameters: {
      cervicalFullness: sculpted.cervicalFullness,
      incisalRoundness: sculpted.incisalRoundness,
      distalEmbrasure: sculpted.distalEmbrasure,
      labialConvexity: sculpted.labialConvexity,
      lineAngleFullness: sculpted.lineAngleFullness,
    },
  });
  const form = createCrownFormFromRecord(tooth.fdi, updated.form);
  const enrichedPlacement: CrownPlacement = form
    ? { ...updated, form: keepSurfaceEdits(tooth, toCrownFormRecord(form, { collection, surface: surfaceOverride }), surfaceOverride) }
    : updated;
  return reproject(tooth, enrichedPlacement, photo, camera) ?? tooth;
}

function applyArchForms(plan: ViewPlan, teeth: ToothDesign[], family: CrownFamily): ViewPlan {
  if (teeth.every((tooth, i) => tooth === plan.teeth[i])) return plan;
  const previousFamily = plan.crownFamily ?? "ovoid";
  // Older proposals render form-less crowns using the arch default. Materialize
  // that geometry for protected teeth before changing their shared default.
  if (family !== previousFamily) {
    teeth = teeth.map(tooth => tooth.locked && !tooth.form && isCrownFdi(tooth.fdi)
      ? { ...tooth, form: toCrownFormRecord(createCrownForm(tooth.fdi, { family: previousFamily })) }
      : tooth);
  }
  return { ...plan, teeth, crownFamily: family };
}

export function applyCrownCollection(
  plan: ViewPlan,
  collection: CrownCollection,
  camera?: PhotoCamera,
  surfaceOverride?: Partial<SurfaceCharacter>,
): ViewPlan {
  const photo = photoOf(plan);
  const changed = plan.teeth.map((tooth) => applyCollectionToTooth(tooth, collection, photo, camera, surfaceOverride));
  const teeth = regenerateRow(changed, { only: new Set(changed.filter((t, i) => t !== plan.teeth[i]).map((t) => t.fdi)) });
  return applyArchForms(plan, teeth, collection.family);
}

function targetFdiSet(fdi: number, mirrorTwin: boolean): Set<number> {
  const targets = new Set<number>([fdi]);
  if (mirrorTwin) {
    const twin = counterpartOf(fdi);
    if (twin !== null) targets.add(twin);
  }
  return targets;
}

export function applySingleToothCollection(
  plan: ViewPlan,
  fdi: number,
  collection: CrownCollection,
  camera?: PhotoCamera,
  mirrorTwin = false,
): ViewPlan {
  const photo = photoOf(plan);
  const targets = targetFdiSet(fdi, mirrorTwin);
  let changed = false;
  const teeth = plan.teeth.map((tooth) => {
    if (!targets.has(tooth.fdi) || isEditLocked(tooth)) return tooth;
    const next = applyCollectionToTooth(tooth, collection, photo, camera);
    if (next !== tooth) changed = true;
    return next === tooth ? tooth : { ...next, origin: "hand" as const };
  });
  return changed ? { ...plan, teeth } : plan;
}

export type ToothMorphPatch = {
  /** The finer shape of a natural crown and its contacts (`teeth/morphology.ts`); a parametric crown keeps none of them. */
  readonly [K in MorphField | ContactField]?: number;
} & {
  /** Multiplicative width scaling (e.g. 0.95 or 1.05). */
  readonly widthFactor?: number;
  /** Multiplicative length scaling anchored at the gingival zenith. */
  readonly lengthFactor?: number;
  readonly cervicalFullness?: number;
  readonly incisalRoundness?: number;
  readonly distalEmbrasure?: number;
  readonly labialConvexity?: number;
  readonly lineAngleFullness?: number;
  /**
   * The master age, 0 young … 1 older (`teeth/morphology.ts`): it sets every
   * field of the age table that a hand has not set on this tooth.
   */
  readonly age?: number;
  /** The crown's turn about its long axis and its inclination, set by hand, degrees (`handPoseOf`). */
  readonly turnDeg?: number;
  readonly torqueDeg?: number;
};

/** Kept through a change of the form's own parameters: the hand's pose and the arch's turn and depth. */
const HAND_PARAM_KEYS: readonly string[] = [...Object.values(HAND_POSE_KEYS), ARCH_TURN_KEY, ARCH_DEPTH_KEY, SURFACE_EDITS, SHAPE_EDITS_KEY, AGE_KEY];

/** A change of the form's own parameters keeps the pose a hand gave the crown. */
function carryHandParams(before: ToothDesign, after: ToothDesign): ToothDesign {
  if (after === before || !before.form || !after.form) return after;
  // What a hand pulled of the outline goes with the pose (`toothPull.ts`).
  const kept = [...HAND_PARAM_KEYS, ...Object.keys(pullParamsOf(before.form.params))]
    .filter((key) => typeof before.form!.params[key] === "number" && after.form!.params[key] === undefined);
  if (!kept.length) return after;
  const params = { ...after.form.params };
  for (const key of kept) params[key] = before.form.params[key]!;
  const carried = { ...after, form: { ...after.form, params } };
  // The new outline was generated without the pull its record now carries: it is laid on.
  const pulled = !hasPull(after) && hasPull(carried);
  return pulled ? { ...carried, outline: layPull(after.outline, after.fdi, readPull(carried)) } : carried;
}

/**
 * The crown turned or inclined by hand: the pose goes into the form's record
 * and the crown is generated again in its place, with the corners its form
 * shows at that turn (the contacts stay where the row put them).
 */
function poseToothByHand(tooth: ToothDesign, patch: ToothMorphPatch, fallbackFamily: CrownFamily): ToothDesign {
  if (patch.turnDeg === undefined && patch.torqueDeg === undefined) return tooth;
  if (isEditLocked(tooth) || tooth.pose3d || !generatesCrown(tooth.fdi)) return tooth;
  const source = resolveCrownSource(tooth, fallbackFamily);
  if (!source) return tooth;
  // A tooth drawn with the arch's default crown gets a record to keep its pose in.
  const form = tooth.form ?? (isCrownFdi(tooth.fdi) ? toCrownFormRecord(createCrownForm(tooth.fdi, { family: fallbackFamily })) : null);
  if (!form) return tooth;
  const now = handPoseOf({ ...tooth, form });
  const params = { ...form.params };
  const set = (key: keyof typeof HAND_POSE_KEYS, value: number | undefined) => {
    if (value === undefined) return;
    const limit = HAND_POSE_LIMITS[key];
    const v = Math.max(-limit, Math.min(limit, Math.round(value)));
    if (v === 0) delete params[HAND_POSE_KEYS[key]];
    else params[HAND_POSE_KEYS[key]] = v;
  };
  set("turnDeg", patch.turnDeg);
  set("torqueDeg", patch.torqueDeg);
  const posed: ToothDesign = { ...tooth, form: { ...form, params }, origin: "hand" };
  const next = handPoseOf(posed);
  if (next.turnDeg === now.turnDeg && next.torqueDeg === now.torqueDeg) return tooth;
  const generated = regenerateTooth(posed, { carriedFrom: tooth, fallbackFamily });
  // A turn at which the crown's face cannot be read is not taken.
  return generated === posed ? tooth : generated;
}

/** Shape fields of a natural crown whose hand edits are recorded, bit i for entry i: append only. */
const SHAPE_MASK_FIELDS: readonly string[] = [...NATURAL_SHAPE_FIELDS, ...CONTACT_FIELDS];
/** Fields that bend only the labial face, not the outline. */
const FACE_ONLY_FIELDS: ReadonlySet<string> = new Set(["labialConvexity", "lineAngleFullness"]);

/** Whether a hand has set this shape field on the crown (an older file without the mask: a value off its class's default). */
function shapeEditedByHand(params: Readonly<Record<string, number>>, fdi: CrownFdi, field: string): boolean {
  const index = SHAPE_MASK_FIELDS.indexOf(field);
  const mask = params[SHAPE_EDITS_KEY];
  if (mask !== undefined) return index >= 0 && (mask & (1 << index)) !== 0;
  const defaults = getDefaultCrownParameters(fdi) as Record<string, number | undefined>;
  const value = params[field], neutral = defaults[field];
  return value !== undefined && neutral !== undefined && Math.abs(value - neutral) > 1e-6;
}

const naturalRange = (field: string): readonly [number, number] =>
  (MORPH_RANGES as Record<string, readonly [number, number]>)[field] ?? [0, 1];

/**
 * The params of a natural crown with a patch's shape laid on: what the patch
 * names is set and marked as the hand's; an age sets the rest of its table
 * where no hand has. The changed fields come back with the params.
 */
function naturalShapeParams(
  fdi: CrownFdi, params: Readonly<Record<string, number>>, current: CrownParameters, patch: ToothMorphPatch,
): { readonly params: Record<string, number>; readonly changed: ReadonlySet<string> } {
  const next: Record<string, number> = { ...params };
  const changed = new Set<string>();
  const currentOf = (field: string) => next[field] ?? (current as Record<string, number | undefined>)[field];
  let mask = params[SHAPE_EDITS_KEY] ?? SHAPE_MASK_FIELDS.reduce((m, field, i) => (shapeEditedByHand(params, fdi, field) ? m | (1 << i) : m), 0);
  const explicit = new Set<string>();
  for (const field of SHAPE_MASK_FIELDS) {
    const requested = (patch as Record<string, number | undefined>)[field];
    if (requested === undefined || !Number.isFinite(requested)) continue;
    explicit.add(field);
    const value = clampRange(requested, naturalRange(field));
    mask |= 1 << SHAPE_MASK_FIELDS.indexOf(field);
    if (value !== currentOf(field)) {
      next[field] = value;
      changed.add(field);
    }
  }
  if (patch.age !== undefined && Number.isFinite(patch.age)) {
    const age = Math.max(0, Math.min(1, patch.age));
    const neutral = getDefaultCrownParameters(fdi);
    const fromAge = ageShapeValues(age, fdi, neutral) as Record<string, number | undefined>;
    for (const [field, value] of Object.entries(fromAge)) {
      if (value === undefined || explicit.has(field) || shapeEditedByHand({ ...next, [SHAPE_EDITS_KEY]: mask }, fdi, field)) continue;
      if (value !== currentOf(field)) {
        next[field] = value;
        changed.add(field);
      }
    }
    // The optics of the age go where a hand has not set them either (`surface.edits`).
    const surfaceMask = params[SURFACE_EDITS] ?? 0;
    for (const [key, value] of Object.entries(ageStageAt(age).optics)) {
      const index = (SURFACE_FIELDS as readonly string[]).indexOf(key);
      if (index >= 0 && surfaceMask & (1 << index)) continue;
      if (next[key] !== value) next[key] = value;
    }
    if (next[AGE_KEY] !== age) {
      next[AGE_KEY] = age;
      changed.add(AGE_KEY);
    }
  }
  // The mask goes with a change: a value typed again as it was changes nothing.
  if (changed.size) next[SHAPE_EDITS_KEY] = mask;
  return { params: next, changed };
}

/** Whether a patch moves contacts, so the row's shared contacts are found again. */
const movesContacts = (patch: ToothMorphPatch) =>
  patch.mesialContactTop !== undefined || patch.distalContactTop !== undefined || patch.mdAsymmetry !== undefined;

/** Keys of a patch only a natural crown takes. */
const NATURAL_ONLY_KEYS: ReadonlySet<string> = new Set([...MORPH_FIELDS, ...CONTACT_FIELDS, AGE_KEY]);
const POSE_PATCH_KEYS: ReadonlySet<string> = new Set(["turnDeg", "torqueDeg"]);

/** The teeth a morph changed, with their neighbours, generated again under the row's contacts. */
function rejoinContacts(before: readonly ToothDesign[], after: ToothDesign[], patch: ToothMorphPatch): ToothDesign[] {
  if (!movesContacts(patch)) return after;
  const changed = after.filter((t, i) => t !== before[i]).map((t) => t.fdi);
  if (!changed.length) return after;
  const near = new Set<number>(changed);
  for (const fdi of changed) {
    const q = Math.floor(fdi / 10), i = fdi % 10;
    near.add(i === 1 ? (q === 1 ? 21 : q === 2 ? 11 : fdi) : fdi - 1);
    near.add(fdi + 1);
  }
  return regenerateRow(after, { only: near });
}

function morphToothOne(
  tooth: ToothDesign,
  patch: ToothMorphPatch,
  fallbackFamily: CrownFamily,
  photo: ImportedPhoto | null,
  camera?: PhotoCamera,
): ToothDesign {
  const shaped = carryHandParams(tooth, morphToothForm(tooth, patch, fallbackFamily, photo, camera));
  return poseToothByHand(shaped, patch, fallbackFamily);
}

function morphToothForm(
  tooth: ToothDesign,
  patch: ToothMorphPatch,
  fallbackFamily: CrownFamily,
  photo: ImportedPhoto | null,
  camera?: PhotoCamera,
): ToothDesign {
  if (isEditLocked(tooth) || !isCrownFdi(tooth.fdi)) return tooth;
  // A patch of the finer natural shape alone leaves any other crown as it is.
  const keys = Object.keys(patch).filter((k) => (patch as Record<string, unknown>)[k] !== undefined);
  if (keys.some((k) => NATURAL_ONLY_KEYS.has(k)) && keys.every((k) => NATURAL_ONLY_KEYS.has(k) || POSE_PATCH_KEYS.has(k))
    && !(tooth.form && isNaturalCrownFormId(tooth.form.id))) return tooth;
  const widthFactor = patch.widthFactor && patch.widthFactor > 0.5 && patch.widthFactor < 1.8 ? patch.widthFactor : 1;
  const lengthFactor = patch.lengthFactor && patch.lengthFactor > 0.5 && patch.lengthFactor < 1.8 ? patch.lengthFactor : 1;
  const existingCollection = toothCollectionOf(tooth);
  const existingSurface = readSurfaceCharacter(tooth.form?.params, fallbackFamily);
  const placement = asPlacement(tooth);

  if (placement && photo && camera) {
    const local = isUserCrownFormId(placement.form.id);
    const natural = isNaturalCrownFormId(placement.form.id);
    const meshBased = local || natural;
    const seed = natural
      ? naturalCrownForm(tooth.fdi, placement.form)
      : local
        ? userCrownPreview(tooth.fdi, placement.form)
        : createCrownFormFromRecord(tooth.fdi, placement.form);
    if (!seed) return tooth;
    const params: { -readonly [K in keyof CrownParameters]?: CrownParameters[K] } = {};
    if (widthFactor !== 1) {
      params.widthMm = meshBased
        ? Math.max(0.5, Number((seed.parameters.widthMm * widthFactor).toFixed(2)))
        : clampRange(Number((seed.parameters.widthMm * widthFactor).toFixed(2)), CROWN_PARAMETER_RANGES.widthMm);
    }
    if (lengthFactor !== 1) {
      params.lengthMm = meshBased
        ? Math.max(0.5, Number((seed.parameters.lengthMm * lengthFactor).toFixed(2)))
        : clampRange(Number((seed.parameters.lengthMm * lengthFactor).toFixed(2)), CROWN_PARAMETER_RANGES.lengthMm);
    }
    if (natural) {
      const shaped = naturalShapeParams(tooth.fdi, placement.form.params, seed.parameters, patch);
      for (const key of shaped.changed) (params as Record<string, number>)[key] = shaped.params[key]!;
      if (shaped.changed.size) (params as Record<string, number>)[SHAPE_EDITS_KEY] = shaped.params[SHAPE_EDITS_KEY]!;
    } else if (!local) {
      if (patch.cervicalFullness !== undefined) params.cervicalFullness = clampRange(patch.cervicalFullness, CROWN_PARAMETER_RANGES.cervicalFullness);
      if (patch.incisalRoundness !== undefined) params.incisalRoundness = clampRange(patch.incisalRoundness, CROWN_PARAMETER_RANGES.incisalRoundness);
      if (patch.distalEmbrasure !== undefined) params.distalEmbrasure = clampRange(patch.distalEmbrasure, CROWN_PARAMETER_RANGES.distalEmbrasure);
      if (patch.labialConvexity !== undefined) params.labialConvexity = clampRange(patch.labialConvexity, CROWN_PARAMETER_RANGES.labialConvexity);
      if (patch.lineAngleFullness !== undefined) params.lineAngleFullness = clampRange(patch.lineAngleFullness, CROWN_PARAMETER_RANGES.lineAngleFullness);
    }
    if (Object.keys(params).length === 0) return tooth;
    const edited = editCrownPlacement(tooth.fdi, placement, { parameters: params });
    const restored = meshBased ? null : createCrownFormFromRecord(tooth.fdi, edited.form);
    const enriched: CrownPlacement = restored
      ? { ...edited, form: toCrownFormRecord(restored, { collection: existingCollection, surface: existingSurface }) }
      : edited;
    return reproject({ ...tooth, origin: "hand" }, enriched, photo, camera) ?? tooth;
  }

  // 2D-only morphing: handle mesh-based crowns (natural or imported user meshes) for width/length
  if (tooth.form && (isUserCrownFormId(tooth.form.id) || isNaturalCrownFormId(tooth.form.id))) {
    let outline = tooth.outline;
    const nextParams = { ...tooth.form.params };
    if (widthFactor !== 1) {
      outline = applyToothEdit(outline, { kind: "width", k: widthFactor });
      if (typeof nextParams.widthMm === "number") nextParams.widthMm = Number((nextParams.widthMm * widthFactor).toFixed(2));
    }
    if (lengthFactor !== 1) {
      outline = applyToothEdit(outline, { kind: "length", k: lengthFactor, anchor: "cervical" });
      if (typeof nextParams.lengthMm === "number") nextParams.lengthMm = Number((nextParams.lengthMm * lengthFactor).toFixed(2));
    }
    const nextForm = { ...tooth.form, params: nextParams };
    let shapeChanged = false;
    let outlineChanged = false;
    if (isNaturalCrownFormId(tooth.form.id)) {
      const previous = naturalCrownForm(tooth.fdi, tooth.form);
      if (!previous) return tooth;
      const shaped = naturalShapeParams(tooth.fdi, nextParams, previous.parameters, patch);
      Object.assign(nextParams, shaped.params);
      shapeChanged = shaped.changed.size > 0;
      outlineChanged = [...shaped.changed].some((key) => NATURAL_FIELD_SET.has(key) && !FACE_ONLY_FIELDS.has(key));
      if (outlineChanged && !naturalCrownForm(tooth.fdi, nextForm)) return tooth;
    }
    if (outline === tooth.outline && !shapeChanged) return tooth;
    // A changed corner or embrasure is a new skeleton; a changed size keeps the one the tooth carries;
    // a change of the labial surface alone leaves the outline as it is.
    const cornersChanged = outlineChanged && !(patch.cervicalFullness !== undefined && Object.keys(patch).every((k) => k === "cervicalFullness" || k === "widthFactor" || k === "lengthFactor"));
    if (outline === tooth.outline && !outlineChanged) return { ...tooth, form: nextForm, origin: "hand" };
    // The new shape is generated in the box the tooth stands in. Laid in by its own outline first, the shape
    // gave a box a little aside, and a side tooth crept towards the midline with every change.
    const next: ToothDesign = { ...tooth, outline, form: nextForm, origin: "hand" };
    const generated = regenerateTooth(next, { carriedFrom: tooth, keepCorners: !cornersChanged });
    if (generated !== next || !outlineChanged) return generated;
    // A crown that is not generated takes the shape's own outline in its frame.
    const updated = naturalCrownForm(tooth.fdi, nextForm);
    return updated ? { ...next, outline: mapOutlineToFrame(updated.outline, toothFrame(outline)) } : next;
  }

  const frame = toothFrame(tooth.outline);
  if (!(frame.width > 0 && frame.length > 0)) return tooth;
  const current = tooth.form ? createCrownFormFromRecord(tooth.fdi, tooth.form) : null;
  const base = current ?? createCrownForm(tooth.fdi, { family: fallbackFamily });
  const nextParameters: CrownParameters = {
    ...base.parameters,
    widthMm: widthFactor !== 1
      ? clampRange(Number((base.parameters.widthMm * widthFactor).toFixed(2)), CROWN_PARAMETER_RANGES.widthMm)
      : base.parameters.widthMm,
    lengthMm: lengthFactor !== 1
      ? clampRange(Number((base.parameters.lengthMm * lengthFactor).toFixed(2)), CROWN_PARAMETER_RANGES.lengthMm)
      : base.parameters.lengthMm,
    cervicalFullness: patch.cervicalFullness !== undefined
      ? clampRange(patch.cervicalFullness, CROWN_PARAMETER_RANGES.cervicalFullness)
      : base.parameters.cervicalFullness,
    incisalRoundness: patch.incisalRoundness !== undefined
      ? clampRange(patch.incisalRoundness, CROWN_PARAMETER_RANGES.incisalRoundness)
      : base.parameters.incisalRoundness,
    distalEmbrasure: patch.distalEmbrasure !== undefined
      ? clampRange(patch.distalEmbrasure, CROWN_PARAMETER_RANGES.distalEmbrasure)
      : base.parameters.distalEmbrasure,
    labialConvexity: patch.labialConvexity !== undefined
      ? clampRange(patch.labialConvexity, CROWN_PARAMETER_RANGES.labialConvexity)
      : base.parameters.labialConvexity,
    lineAngleFullness: patch.lineAngleFullness !== undefined
      ? clampRange(patch.lineAngleFullness, CROWN_PARAMETER_RANGES.lineAngleFullness)
      : base.parameters.lineAngleFullness,
  };
  const crown = createCrownForm(tooth.fdi, {
    family: base.family,
    blend: base.blend,
    parameters: nextParameters,
  });
  const targetWidth = frame.width * widthFactor;
  const targetLength = frame.length * lengthFactor;
  const outline = crown.outline.map(({ x, y }) => add(frame.zenith, add(
    mul(frame.v, x * targetWidth / crown.parameters.widthMm),
    mul(frame.u, y * targetLength / crown.parameters.lengthMm),
  )));
  const cornersChanged = patch.incisalRoundness !== undefined || patch.distalEmbrasure !== undefined;
  return regenerateTooth({
    ...tooth,
    outline,
    form: toCrownFormRecord(crown, { collection: existingCollection, surface: existingSurface }),
    origin: "hand",
  }, { carriedFrom: tooth, keepCorners: !cornersChanged });
}

export function morphSingleTooth(
  plan: ViewPlan,
  fdi: number,
  patch: ToothMorphPatch,
  camera?: PhotoCamera,
  mirrorTwin = false,
): ViewPlan {
  const photo = photoOf(plan);
  const fallback = plan.crownFamily ?? "ovoid";
  const targets = targetFdiSet(fdi, mirrorTwin);
  let changed = false;
  const teeth = plan.teeth.map((tooth) => {
    if (!targets.has(tooth.fdi)) return tooth;
    const next = morphToothOne(tooth, patch, fallback, photo, camera);
    if (next !== tooth) changed = true;
    return next;
  });
  return changed ? { ...plan, teeth: rejoinContacts(plan.teeth, teeth, patch) } : plan;
}

export function morphArch(plan: ViewPlan, patch: ToothMorphPatch, camera?: PhotoCamera): ViewPlan {
  const photo = photoOf(plan);
  const fallback = plan.crownFamily ?? "ovoid";
  let changed = false;
  const teeth = plan.teeth.map((tooth) => {
    const next = morphToothOne(tooth, patch, fallback, photo, camera);
    if (next !== tooth) changed = true;
    return next;
  });
  return changed ? { ...plan, teeth: rejoinContacts(plan.teeth, teeth, patch) } : plan;
}

export function applyArchShade(plan: ViewPlan, shade: ToothShade): ViewPlan {
  const teeth = plan.teeth.map((tooth) => isEditLocked(tooth) || tooth.shade === shade ? tooth : { ...tooth, shade });
  return teeth.some((tooth, i) => tooth !== plan.teeth[i]) ? { ...plan, teeth } : plan;
}

/** Edit the surface of the editable design, or only one FDI when requested. */
export function applyArchSurface(plan: ViewPlan, patch: Partial<SurfaceCharacter>, onlyFdi: number | null = null): ViewPlan {
  const teeth = plan.teeth.map((tooth) => {
    if (isEditLocked(tooth) || !isCrownFdi(tooth.fdi) || !inTreatmentScope(plan, tooth.fdi)
      || (onlyFdi !== null && tooth.fdi !== onlyFdi)) return tooth;
    const current = readSurfaceCharacter(tooth.form?.params, plan.crownFamily);
    const proposed = readSurfaceCharacter({ ...tooth.form?.params, ...surfaceFormParams(patch) }, plan.crownFamily);
    const edits: Record<string, number> = {};
    let mask = tooth.form?.params[SURFACE_EDITS] ?? 0;
    for (const [index, key] of SURFACE_FIELDS.entries()) {
      const value = surfaceValue(proposed, key);
      if (patch[key] !== undefined && value !== undefined && value !== surfaceValue(current, key)) {
        edits[key] = value;
        mask |= 1 << index;
      }
    }
    if (!Object.keys(edits).length) return tooth;
    const form = tooth.form ?? toCrownFormRecord(createCrownForm(tooth.fdi, { family: plan.crownFamily ?? "ovoid" }));
    return {
      ...tooth,
      form: { ...form, params: { ...form.params, ...edits, [SURFACE_EDITS]: mask } },
    };
  });
  return teeth.some((tooth, i) => tooth !== plan.teeth[i]) ? { ...plan, teeth } : plan;
}

export function applyCrownLibrary(plan: ViewPlan, family: CrownFamily, camera?: PhotoCamera): ViewPlan {
  const photo = photoOf(plan);
  const teeth = plan.teeth.map((tooth) => {
    const placement = asPlacement(tooth);
    if (isEditLocked(tooth) || !isCrownFdi(tooth.fdi)) return tooth;
    if (!placement) return createLibraryContour(tooth, family);
    if (!photo || !camera) return tooth;
    const edited = editCrownPlacement(tooth.fdi, placement, { family });
    return reproject(tooth, { ...edited, form: keepSurfaceEdits(tooth, edited.form) }, photo, camera) ?? tooth;
  });
  const rowTeeth = regenerateRow(teeth, { only: new Set(teeth.filter((t, i) => t !== plan.teeth[i]).map((t) => t.fdi)) });
  return applyArchForms(plan, rowTeeth, family);
}

/** Opposing must already share the original scan's registered source coordinates. */
export function placeCrownsOnScan(plan: ViewPlan, scan: LoadedScan, camera: PhotoCamera,
  anchor?: { fdi: number; point: Point3 }, opposing?: LoadedScan | null, selected?: ReadonlySet<number>) {
  const photo = photoOf(plan);
  let placed = 0;
  let missed = 0;
  if (!photo) return { plan, placed, missed };
  const directions = new Map<LoadedScan, ReturnType<typeof observedArchDirection>>();
  const teeth = plan.teeth.map((tooth): ToothDesign => {
    if (isEditLocked(tooth) || !isCrownFdi(tooth.fdi) || (selected && !selected.has(tooth.fdi)) ||
        (plan.treatmentFdis && !plan.treatmentFdis.includes(tooth.fdi)) ||
        (anchor ? tooth.fdi !== anchor.fdi : !!tooth.pose3d)) return tooth;
    const jaw = tooth.fdi < 30 ? "upper" : "lower";
    const target = scan.record.jaw === jaw ? scan : opposing?.record.jaw === jaw ? opposing : null;
    if (!target) { missed++; return tooth; }
    const posterior=tooth.fdi%10 >= 4;
    if (posterior && !directions.has(target)) directions.set(target,
      observedArchDirection(plan, target, camera, photo.upright["photo<-upright"]));
    const result = proposeCrownPlacement({
      fdi: tooth.fdi,
      outline: tooth.outline,
      photoFromOutline: photo.upright["photo<-upright"],
      camera,
      scan: target.mesh,
      family: plan.crownFamily,
      form: tooth.form,
      surfaceAnchor: anchor?.point,
      archTangent: posterior ? directions.get(target)?.(tooth) : undefined,
    });
    if (result.status === "placed") {
      const next = reproject(tooth, { form: result.form, pose3d: result.pose3d }, photo, camera);
      if (next) {
        placed++;
        return anchor && next.pose3d ? { ...next, pose3d: { ...next.pose3d, origin: "hand" } } : next;
      }
    }
    missed++;
    return tooth;
  });
  return { plan: placed ? { ...plan, scan: scan.record, teeth } : plan, placed, missed };
}

export function changePlacedCrown(
  plan: ViewPlan,
  fdi: number,
  camera: PhotoCamera,
  edit: CrownPlacementEdit,
): ViewPlan | null {
  const photo = photoOf(plan);
  const tooth = plan.teeth.find((item) => item.fdi === fdi);
  const placement = tooth && asPlacement(tooth);
  if (!photo || !tooth || isEditLocked(tooth) || !placement || !isCrownFdi(fdi)) return null;
  const projected = reproject({ ...tooth, origin: "hand" }, editCrownPlacement(fdi, placement, edit), photo, camera);
  if (!projected) return null;
  return { ...plan, teeth: plan.teeth.map((item) => item === tooth ? projected : item) };
}

function bounded(source: number, scale: number, range: readonly [number, number]) {
  return Math.min(range[1], Math.max(range[0], source * scale));
}

export function linkPortraitEdit(previous: ViewPlan, next: ViewPlan, camera: PhotoCamera): ViewPlan | null {
  const photo = photoOf(previous);
  if (!photo) return next;
  const original = new Map(previous.teeth.map((tooth) => [tooth.fdi, tooth]));
  const cameraFromSource = camera.extrinsics["camera<-source"];
  const rawFromUpright = photo.upright["photo<-upright"];
  let failed = false;
  const teeth = next.teeth.map((tooth) => {
    const before = original.get(tooth.fdi);
    if (!before || before.outline === tooth.outline || !isCrownFdi(tooth.fdi)) return tooth;
    const placement = asPlacement(before);
    if (!placement) return tooth;
    const seed = isNaturalCrownFormId(placement.form.id)
      ? naturalCrownForm(tooth.fdi, placement.form)
      : isUserCrownFormId(placement.form.id)
        ? userCrownPreview(tooth.fdi, placement.form)
        : createCrownFormFromRecord(tooth.fdi, placement.form);
    if (!seed) {
      failed = true;
      return before;
    }
    const oldFrame = toothFrame(before.outline);
    const newFrame = toothFrame(tooth.outline);
    try {
      const m = placement.pose3d["source<-tooth"];
      const zenith = { x: m[3], y: m[7], z: m[11] };
      const depth = transformPoint3(cameraFromSource, zenith).z;
      const inPhoto = transformPoint2(photo.upright["upright<-photo"], projectSourceToPhoto(camera, zenith));
      const target = transformPoint2(rawFromUpright, add(inPhoto, sub(newFrame.zenith, oldFrame.zenith)));
      const translated = backProjectPhotoToSource(camera, target, depth);
      const rawDirection = (axis: Point) => sub(transformPoint2(rawFromUpright, axis), transformPoint2(rawFromUpright, { x: 0, y: 0 }));
      const from = rawDirection(oldFrame.u);
      const to = rawDirection(newFrame.u);
      const angle = Math.atan2(cross(from, to), dot(from, to));
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      const inPlane: Matrix4 = [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
      const rotation = multiplyMatrix4(invertMatrix4(cameraFromSource),
        multiplyMatrix4(inPlane, multiplyMatrix4(cameraFromSource, m)));
      const pose: Matrix4 = [
        rotation[0], rotation[1], rotation[2], translated.x,
        rotation[4], rotation[5], rotation[6], translated.y,
        rotation[8], rotation[9], rotation[10], translated.z,
        0, 0, 0, 1,
      ];
      const widthRatio = newFrame.width / oldFrame.width;
      const lengthRatio = newFrame.length / oldFrame.length;
      const posed: CrownPlacement = { form: placement.form, pose3d: { "source<-tooth": pose, origin: "hand" } };
      const meshBased = isNaturalCrownFormId(placement.form.id) || isUserCrownFormId(placement.form.id);
      const changedWidth = Math.abs(widthRatio - 1) > 1e-7;
      const changedLength = Math.abs(lengthRatio - 1) > 1e-7;
      const updated = changedWidth || changedLength ? editCrownPlacement(tooth.fdi, posed, {
        parameters: {
          ...(changedWidth ? { widthMm: bounded(seed.parameters.widthMm, widthRatio, meshBased ? [0.1, 60] : CROWN_PARAMETER_RANGES.widthMm) } : {}),
          ...(changedLength ? { lengthMm: bounded(seed.parameters.lengthMm, lengthRatio, meshBased ? [0.1, 60] : CROWN_PARAMETER_RANGES.lengthMm) } : {}),
        },
      }) : posed;
      const projected = reproject(tooth, updated, photo, camera);
      if (projected) return projected;
    } catch {
      // If the edit takes the crown out of the camera volume, keep its last valid pose.
    }
    failed = true;
    return before;
  });
  return failed ? null : { ...next, teeth };
}

export async function applyUserCrownLibrary(
  plan: ViewPlan,
  library: UserLibrary,
  camera: PhotoCamera | undefined,
  signal: AbortSignal,
  sources?: { scan: LoadedScan | null; opposingScan?: LoadedScan | null },
): Promise<ViewPlan> {
  const matches = new Set(libraryCoverage(plan, library).matched);
  const assignments = new Map(library.crowns.map((record) => [record.fdi, record]));
  const photo = photoOf(plan);
  let count = 0;
  const teeth: ToothDesign[] = [];
  for (const tooth of plan.teeth) {
    const assigned = isCrownFdi(tooth.fdi) ? assignments.get(tooth.fdi) : undefined;
    if (!assigned || !matches.has(tooth.fdi) || !isCrownFdi(tooth.fdi)) {
      teeth.push(tooth);
      continue;
    }
    let record = keepSurfaceEdits(tooth, toUserCrownFormRecord(assigned));
    const existing = asPlacement(tooth);
    if (existing) {
      const { widthMm, lengthMm, depthMm } = existing.form.params;
      record = { ...record, params: { ...record.params,
        ...(widthMm && lengthMm && depthMm ? { widthMm, lengthMm, depthMm } : {}),
      } };
    }
    const imported = await cacheUserCrownPreview(tooth.fdi, record, signal);
    if (!imported) throw new Error(`The imported form for tooth ${tooth.fdi} is unavailable.`);
    if (existing && (!photo || !camera)) throw new Error("Restore the photo–scan alignment before replacing a placed crown.");
    if (existing && photo && camera) {
      const next = reproject(tooth, { ...existing, form: record }, photo, camera);
      if (!next) throw new Error(`The imported contour for tooth ${tooth.fdi} cannot be projected.`);
      teeth.push(next);
    } else {
      const frame = toothFrame(tooth.outline);
      const outline = mapOutlineToFrame(imported.outline, frame);
      teeth.push(regenerateTooth({ ...tooth, outline, form: record }, { carriedFrom: tooth }));
    }
    count++;
  }
  if (!count) throw new Error("The library has no forms for these teeth to design.");
  signal.throwIfAborted();
  const withForms = { ...plan, teeth };
  if (!camera || !sources?.scan) return withForms;
  return placeCrownsOnScan(withForms, sources.scan, camera, undefined, sources.opposingScan, matches).plan;
}

export async function exportableCrownMeshes(plan: ViewPlan, signal?: AbortSignal): Promise<SourceTriangleMesh[]> {
  const naturalTeeth = plan.teeth
    .filter((tooth) => tooth.state !== "kept" && isCrownFdi(tooth.fdi) && tooth.form && isNaturalCrownFormId(tooth.form.id));
  if (naturalTeeth.length > 0) {
    await loadNaturalLibraryForRecords(naturalTeeth, signal);
  }
  const meshes: SourceTriangleMesh[] = [];
  for (const tooth of plan.teeth) {
    signal?.throwIfAborted();
    const placement = asPlacement(tooth);
    if (!placement || tooth.state === "kept" || !isCrownFdi(tooth.fdi)) continue;
    if (isUserCrownFormId(placement.form.id)) {
      const full = await resolveLocalCrown(tooth.fdi, placement.form, "full", signal);
      if (!full) throw new Error("The original imported crown could not be reopened.");
      meshes.push(placeMeshInSource(full, placement.pose3d["source<-tooth"]));
    } else {
      const mesh = createPlacedCrownMesh(tooth.fdi, placement);
      if (!mesh) throw new Error("The saved crown geometry could not be generated.");
      meshes.push(mesh);
    }
  }
  return meshes;
}

export function projectPlacedCrowns(plan: ViewPlan, camera: PhotoCamera): ViewPlan | null {
  const photo = photoOf(plan);
  if (!photo || !plan.teeth.some((tooth) => tooth.pose3d)) return plan;
  const teeth: ToothDesign[] = [];
  for (const tooth of plan.teeth) {
    const placement = asPlacement(tooth);
    const next = placement ? reproject(tooth, placement, photo, camera) : tooth;
    if (!next) return null;
    teeth.push(next);
  }
  return { ...plan, teeth };
}

/** Keep source scan and crowns in separate buffers; join only the small overlay or the exported STL. */
export type CrownDrawRange = { readonly fdi: number; readonly start: number; readonly count: number };
export type CrownOverlayMesh = SourceTriangleMesh & { readonly crownRanges?: readonly CrownDrawRange[] };

export function placedCrownMeshes(plan: ViewPlan): (SourceTriangleMesh & { readonly fdi: number })[] {
  return plan.teeth.flatMap((tooth) => {
    const placement = asPlacement(tooth);
    if (!placement || tooth.state === "kept" || !isCrownFdi(tooth.fdi)) return [];
    const mesh = createPlacedCrownMesh(tooth.fdi, placement);
    return mesh ? [{ ...mesh, fdi: tooth.fdi }] : [];
  });
}

export function combineCrownMeshes(meshes: readonly (SourceTriangleMesh & { readonly fdi?: number })[]): CrownOverlayMesh | null {
  if (!meshes.length) return null;
  const positions = new Float64Array(meshes.reduce((total, mesh) => total + mesh.positions.length, 0));
  const indices = new Uint32Array(meshes.reduce((total, mesh) => total + mesh.indices.length, 0));
  const crownRanges: CrownDrawRange[] = [];
  let nextVertex = 0;
  let nextIndex = 0;
  for (const mesh of meshes) {
    if (mesh.fdi !== undefined) crownRanges.push({ fdi: mesh.fdi, start: nextIndex, count: mesh.indices.length });
    positions.set(mesh.positions, nextVertex);
    for (const i of mesh.indices) indices[nextIndex++] = i + nextVertex / 3;
    nextVertex += mesh.positions.length;
  }
  return { frame: "source", positions, indices, ...(crownRanges.length === meshes.length && { crownRanges }) };
}
