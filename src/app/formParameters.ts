/**
 * Teeth › Form on a built-in (natural) crown: what each control reads from a
 * tooth and what it writes to each tooth it reaches. One crown, its finer
 * shape from numbers (`teeth/morphology.ts`); the window shows the numbers of
 * one tooth and a change goes to every tooth of the scope as that tooth's
 * own value, so a whole row keeps the differences between its classes (a
 * lateral's neck stays wider than a central's when both are made narrower).
 */
import type { CrownFamily, ToothDesign } from "../core/view";
import { readLayoutSkeleton } from "../scene/crownShape";
import { readToothMorph } from "../scene/designCrowns";
import type { ToothMorphPatch } from "../scene/designCrowns";
import { getDefaultCrownParameters, isCrownFdi } from "../teeth";
import { toothClassOf } from "../teeth/classes";
import {
  AGE_KEY, ageShapeValues, CLASS_MORPH, isIncisorClass, MORPH_RANGES, morphDefaults, typeShares,
  type ContactField, type MorphField,
} from "../teeth/morphology";

export type FormField = MorphField | ContactField;

/**
 * How a value set on the tooth shown reaches the other teeth of a row:
 * `same` — every tooth takes it (fields whose neutral value is the same for
 * every class); `offset` — each tooth moves by as much as the tooth shown;
 * `scale` — each tooth is multiplied as the tooth shown (radii, which differ
 * several times between classes).
 */
const SPREAD: Readonly<Record<FormField, "same" | "offset" | "scale">> = {
  shapeOval: "same", shapeRect: "same", shapeTri: "same",
  cervicalWidthRatio: "offset", maxWidthPosition: "offset",
  edgeCurvature: "same", edgeIrregularity: "same",
  mesialAngleRadius: "scale", distalAngleRadius: "scale",
  wear: "same", mdAsymmetry: "offset",
  cuspAngleDeg: "offset", cuspTipShift: "same",
  mesialContactTop: "offset", distalContactTop: "offset",
};

/** Fields of a cusp: a canine's or a premolar's, not an incisor's. */
const CUSP_FIELDS: ReadonlySet<FormField> = new Set(["cuspAngleDeg", "cuspTipShift"]);
/** The lobes of an edge are an incisor's. */
const INCISOR_FIELDS: ReadonlySet<FormField> = new Set(["edgeIrregularity"]);

export const hasCusp = (fdi: number) => !isIncisorClass(toothClassOf(fdi));

/** Whether a field bends this tooth at all. */
export function fieldReaches(field: FormField, fdi: number): boolean {
  if (CUSP_FIELDS.has(field)) return hasCusp(fdi);
  if (INCISOR_FIELDS.has(field)) return !hasCusp(fdi);
  return true;
}

const clampTo = (v: number, [lo, hi]: readonly [number, number]) => Math.max(lo, Math.min(hi, v));

/** A tooth's value of a form field as it is drawn now (a contact no hand set: where its outline has it). */
export function formValueOf(tooth: ToothDesign, field: FormField): number {
  const params = tooth.form?.params ?? {};
  const stored = params[field];
  if (typeof stored === "number") return stored;
  if (field === "mesialContactTop" || field === "distalContactTop") {
    const skeleton = readLayoutSkeleton(tooth);
    const y = skeleton ? (field === "mesialContactTop" ? skeleton.mesialContact.y : skeleton.distalContact.y) : NaN;
    return Number.isFinite(y) ? clampTo(1 - y, MORPH_RANGES[field]) : 0.3;
  }
  const read = isCrownFdi(tooth.fdi) ? readToothMorph(tooth)?.parameters as Record<string, number | undefined> | undefined : undefined;
  return read?.[field] ?? morphDefaults(tooth.fdi)[field];
}

/** The master age of a tooth, 0 young … 1 older; a crown no age was given is the library's, an adult's. */
export function ageOf(tooth: ToothDesign | undefined): number {
  const age = tooth?.form?.params[AGE_KEY];
  return typeof age === "number" ? age : 0.5;
}

/** The word for an age on the slider. */
export function ageWord(age: number): string {
  return age < 0.25 ? "Young" : age > 0.75 ? "Older" : "Adult";
}

/**
 * The program's value of a field on this tooth (the slider's notch): where its age puts it, or, on a crown no age
 * was given, the library crown's own; undefined for a contact (the row places it).
 */
export function ageProposal(tooth: ToothDesign, field: FormField): number | undefined {
  if (!isCrownFdi(tooth.fdi)) return undefined;
  const neutral = morphDefaults(tooth.fdi) as Record<string, number | undefined>;
  if (typeof tooth.form?.params[AGE_KEY] !== "number") return neutral[field];
  const values = ageShapeValues(ageOf(tooth), tooth.fdi, getDefaultCrownParameters(tooth.fdi)) as Record<string, number | undefined>;
  return values[field] ?? neutral[field];
}

/**
 * The value a tooth takes when the tooth shown (`reference`, its value
 * `from` → `to`) is set: per the field's spread, held in its range.
 */
export function spreadValue(field: FormField, from: number, to: number, current: number): number {
  const range = MORPH_RANGES[field];
  switch (SPREAD[field]) {
    case "same": return clampTo(to, range);
    case "offset": return clampTo(current + (to - from), range);
    case "scale": return clampTo(from > 1e-3 ? current * (to / from) : current + (to - from), range);
  }
}

/** The patch a tooth takes when a field of the tooth shown goes from `from` to `to`; null where the field bends nothing. */
export function fieldPatch(field: FormField, from: number, to: number) {
  return (tooth: ToothDesign): ToothMorphPatch | null => {
    if (!fieldReaches(field, tooth.fdi)) return null;
    return { [field]: spreadValue(field, from, to, formValueOf(tooth, field)) };
  };
}

// Shape type ------------------------------------------------------------------------------

/** The three drawn types, named as the crown families: oval, square (rectangular), tapered (triangular). */
export const SHAPE_OPTIONS = [
  { value: "ovoid", word: "Oval", hint: "Make the crowns widest in the middle, with rounded sides" },
  { value: "square", word: "Square", hint: "Make the crowns' sides nearly parallel from the neck to the edge" },
  { value: "tapered", word: "Tapered", hint: "Make the crowns narrow toward the neck" },
] as const satisfies readonly { value: CrownFamily; word: string; hint: string }[];

/** The type a crown is, when one type has at least half of it; null for the library's own crown or an even mix. */
export function shapeFamilyOf(tooth: ToothDesign): CrownFamily | null {
  const shares = typeShares({
    shapeOval: formValueOf(tooth, "shapeOval"), shapeRect: formValueOf(tooth, "shapeRect"), shapeTri: formValueOf(tooth, "shapeTri"),
  });
  const [family, share] = ([["ovoid", shares.oval], ["square", shares.rect], ["tapered", shares.tri]] as const)
    .reduce((a, b) => (b[1] > a[1] ? b : a));
  return share >= 0.5 ? family : null;
}

// Incisal angles -------------------------------------------------------------------------

export type CornerPreset = "crisp" | "natural" | "soft";

/** The incisal angles' radii as times the class's own: square, as the class has them, rounded. */
export const CORNER_SCALE: Readonly<Record<CornerPreset, number>> = { crisp: 0.35, natural: 1, soft: 2 };

/** The radii a preset gives this tooth. */
export function cornerPatch(preset: CornerPreset) {
  return (tooth: ToothDesign): ToothMorphPatch => {
    const c = CLASS_MORPH[toothClassOf(tooth.fdi)], k = CORNER_SCALE[preset];
    return {
      mesialAngleRadius: clampTo(c.mesialAngleRadius * k, MORPH_RANGES.mesialAngleRadius),
      distalAngleRadius: clampTo(c.distalAngleRadius * k, MORPH_RANGES.distalAngleRadius),
    };
  };
}

/** Which preset a tooth's angles stand nearest to. */
export function cornerPresetOf(tooth: ToothDesign): CornerPreset {
  const c = CLASS_MORPH[toothClassOf(tooth.fdi)];
  const k = (formValueOf(tooth, "mesialAngleRadius") + formValueOf(tooth, "distalAngleRadius")) / (c.mesialAngleRadius + c.distalAngleRadius);
  // Halfway between the presets, on a ratio scale.
  if (k <= Math.sqrt(CORNER_SCALE.crisp * CORNER_SCALE.natural)) return "crisp";
  if (k >= Math.sqrt(CORNER_SCALE.natural * CORNER_SCALE.soft)) return "soft";
  return "natural";
}
