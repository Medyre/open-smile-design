/**
 * One crown and many parameters: the shape a built-in crown is drawn with is
 * its library mesh bent by the numbers below (`library/naturalSculpt.ts`).
 * Every number has a neutral value per class at which the mesh is left as
 * the library has it, so a project saved before these numbers existed opens
 * as it was. Values are kept in the crown's `form.params` (any numeric key is
 * allowed there).
 *
 * Measures are fractions of the crown's width (W) or length from the neck (t:
 * 0 at the cemento-enamel junction, 1 at the edge or cusp tip), mesial and
 * distal per tooth. The class numbers below are readings of published
 * drawings of model teeth, rounded; they describe a typical crown, and the
 * library crowns stand at their neutral values.
 */
import { toothClassOf, type ToothClass } from "./classes";
import { opalescenceTypeOf, OPTICS_WHOLE, type OpticsField } from "./optics";
import type { CrownFamily, CrownFdi } from "./parameters";

/** Fields that bend the crown's mesh. The order is that of the hand-edit mask (`SHAPE_EDITS_KEY`): append only. */
export const MORPH_FIELDS = [
  /** Push towards an oval, a rectangular or a triangular crown (weights, 0 = the library's own; summed above 1 they are shares). */
  "shapeOval", "shapeRect", "shapeTri",
  /** Width at the neck as a share of the greatest width. */
  "cervicalWidthRatio",
  /** Height of the greatest width, share of the length from the neck. */
  "maxWidthPosition",
  /** Incisal edge or cusp slopes: −1 concave, 0 straight, +1 convex. */
  "edgeCurvature",
  /** Lobes of an unworn incisal edge (the scallops over the mamelons). */
  "edgeIrregularity",
  /** Radius of the mesial and distal incisal angle (or the cusp's shoulder), share of the width. */
  "mesialAngleRadius", "distalAngleRadius",
  /** Wear: the edge cut flat and the cusp tip ground to a facet. */
  "wear",
  /** How much more the distal side falls than the mesial: the distal angle and contact lower, the distal side converging to the neck. */
  "mdAsymmetry",
  /** Angle at the cusp tip of a canine or a premolar, degrees. */
  "cuspAngleDeg",
  /** Cusp tip across the crown, share of the width, mesial positive. */
  "cuspTipShift",
] as const;
export type MorphField = (typeof MORPH_FIELDS)[number];

/** Contact heights, share of the length measured from the edge or cusp tip. Absent: the row's norm (`crownSkeleton.ts`). */
export const CONTACT_FIELDS = ["mesialContactTop", "distalContactTop"] as const;
export type ContactField = (typeof CONTACT_FIELDS)[number];

export const MORPH_RANGES: Readonly<Record<MorphField | ContactField, readonly [number, number]>> = {
  shapeOval: [0, 1], shapeRect: [0, 1], shapeTri: [0, 1],
  cervicalWidthRatio: [0.5, 0.95],
  maxWidthPosition: [0.4, 0.9],
  edgeCurvature: [-1, 1],
  edgeIrregularity: [0, 1],
  mesialAngleRadius: [0, 0.3], distalAngleRadius: [0, 0.3],
  wear: [0, 1],
  mdAsymmetry: [0, 1],
  cuspAngleDeg: [80, 160],
  cuspTipShift: [-0.15, 0.15],
  mesialContactTop: [0.1, 0.7], distalContactTop: [0.1, 0.7],
};

/** The master age, 0 young … 0.5 adult … 1 older. It writes the other fields; it bends nothing itself. */
export const AGE_KEY = "age";
/**
 * Which shape fields a hand set: bit i for entry i of the five older shape
 * controls, then `MORPH_FIELDS`, then `CONTACT_FIELDS` (`designCrowns.ts`).
 */
export const SHAPE_EDITS_KEY = "shape.edits";

type ClassMorph = {
  readonly cervicalWidthRatio: number;
  readonly maxWidthPosition: number;
  readonly mesialAngleRadius: number;
  readonly distalAngleRadius: number;
  readonly mdAsymmetry: number;
  /** Null for an incisor: its edge has no cusp. */
  readonly cuspAngleDeg: number | null;
  /** Height of the mesial and distal angles (the ends of the edge or of the cusp slopes), t. */
  readonly mesialAngleAt: number;
  readonly distalAngleAt: number;
};

/**
 * The typical crown of each class seen from the front. Neck / greatest width:
 * 0.65 central, 0.74 lateral, 0.69 canine, 0.68 and 0.62 premolars. Greatest
 * width at 0.30–0.34 of the length from the edge on the incisors, at the
 * contacts (0.42–0.52 from the cusp) behind them. Incisal angle radii: the
 * central's mesial nearly square, the lateral's distal rounded and lowered;
 * the cusp of a canine about 105°, of the first premolar 115°, of the second
 * 130°. M/D asymmetry grows from the central to the canine and is small on
 * the premolars.
 */
export const CLASS_MORPH: Readonly<Record<ToothClass, ClassMorph>> = {
  central: { cervicalWidthRatio: 0.65, maxWidthPosition: 0.69, mesialAngleRadius: 0.03, distalAngleRadius: 0.10, mdAsymmetry: 0.4, cuspAngleDeg: null, mesialAngleAt: 0.98, distalAngleAt: 0.96 },
  lateral: { cervicalWidthRatio: 0.74, maxWidthPosition: 0.66, mesialAngleRadius: 0.05, distalAngleRadius: 0.2, mdAsymmetry: 0.7, cuspAngleDeg: null, mesialAngleAt: 0.95, distalAngleAt: 0.85 },
  canine: { cervicalWidthRatio: 0.69, maxWidthPosition: 0.53, mesialAngleRadius: 0.05, distalAngleRadius: 0.08, mdAsymmetry: 1.0, cuspAngleDeg: 105, mesialAngleAt: 0.80, distalAngleAt: 0.71 },
  premolar1: { cervicalWidthRatio: 0.68, maxWidthPosition: 0.57, mesialAngleRadius: 0.06, distalAngleRadius: 0.08, mdAsymmetry: 0.3, cuspAngleDeg: 115, mesialAngleAt: 0.77, distalAngleAt: 0.80 },
  premolar2: { cervicalWidthRatio: 0.62, maxWidthPosition: 0.58, mesialAngleRadius: 0.06, distalAngleRadius: 0.08, mdAsymmetry: 0.25, cuspAngleDeg: 130, mesialAngleAt: 0.84, distalAngleAt: 0.80 },
  molar1: { cervicalWidthRatio: 0.74, maxWidthPosition: 0.6, mesialAngleRadius: 0.06, distalAngleRadius: 0.06, mdAsymmetry: 0.3, cuspAngleDeg: 140, mesialAngleAt: 0.85, distalAngleAt: 0.85 },
  molar2: { cervicalWidthRatio: 0.74, maxWidthPosition: 0.6, mesialAngleRadius: 0.06, distalAngleRadius: 0.06, mdAsymmetry: 0.3, cuspAngleDeg: 140, mesialAngleAt: 0.85, distalAngleAt: 0.85 },
};

export const isIncisorClass = (cls: ToothClass) => cls === "central" || cls === "lateral";

/** The value of every morph field at which the crown is the library's. */
export function morphDefaults(fdi: number): Record<MorphField, number> {
  const c = CLASS_MORPH[toothClassOf(fdi)];
  return {
    shapeOval: 0, shapeRect: 0, shapeTri: 0,
    cervicalWidthRatio: c.cervicalWidthRatio,
    maxWidthPosition: c.maxWidthPosition,
    edgeCurvature: 0,
    edgeIrregularity: 0,
    mesialAngleRadius: c.mesialAngleRadius,
    distalAngleRadius: c.distalAngleRadius,
    wear: 0,
    mdAsymmetry: c.mdAsymmetry,
    cuspAngleDeg: c.cuspAngleDeg ?? 120,
    cuspTipShift: 0,
  };
}

// Shape types -----------------------------------------------------------------------------

/**
 * Width along the length of the three crown types, greatest width 1, from the
 * neck (t = 0) to the edge: an oval crown widest in its middle with strongly
 * rounded incisal angles, a rectangular one with nearly parallel sides in its
 * incisal half and square angles, a triangular one narrowest at the neck and
 * widest near the edge. Readings of frontal photographs and silhouettes of
 * model teeth differ by a few hundredths; where they do the table takes the
 * reading that sets the three types further apart, so that a type reads as
 * itself on a photograph. The last two columns are the incisal angles.
 */
const TYPE_T = [0, 0.2, 0.4, 0.6, 0.8, 0.9, 0.95, 0.98, 1] as const;
const TYPE_PROFILES = {
  oval: [0.76, 0.86, 0.97, 1.00, 0.95, 0.86, 0.76, 0.62, 0.52],
  rect: [0.88, 0.94, 0.99, 1.00, 1.00, 0.99, 0.97, 0.92, 0.86],
  tri: [0.64, 0.75, 0.87, 0.96, 1.00, 1.00, 0.98, 0.95, 0.90],
} as const;
const TYPE_KEYS = { oval: "shapeOval", rect: "shapeRect", tri: "shapeTri" } as const;

function tableAt(table: readonly number[], t: number): number {
  if (t <= TYPE_T[0]) return table[0]!;
  for (let i = 1; i < TYPE_T.length; i++) {
    if (t <= TYPE_T[i]!) {
      const a = TYPE_T[i - 1]!, b = TYPE_T[i]!, f = (t - a) / (b - a);
      const s = f * f * (3 - 2 * f);
      return table[i - 1]! + (table[i]! - table[i - 1]!) * s;
    }
  }
  return table[table.length - 1]!;
}

/** The three type weights as shares: under a total of one the rest is the library's own form. */
export function typeShares(params: Partial<Record<MorphField, number>>): { oval: number; rect: number; tri: number } {
  const oval = Math.max(0, params.shapeOval ?? 0), rect = Math.max(0, params.shapeRect ?? 0), tri = Math.max(0, params.shapeTri ?? 0);
  const sum = oval + rect + tri;
  const k = sum > 1 ? 1 / sum : 1;
  return { oval: oval * k, rect: rect * k, tri: tri * k };
}

/**
 * How much wider (above 1) or narrower the crown becomes at height t for a
 * type mix: the mix's width over the mean of the three types, which stands
 * for the library crown (a crown of no type in particular).
 */
export function typeWidthRatio(shares: { oval: number; rect: number; tri: number }, t: number): number {
  const rest = 1 - shares.oval - shares.rect - shares.tri;
  if (rest >= 1 - 1e-9) return 1;
  const o = tableAt(TYPE_PROFILES.oval, t), r = tableAt(TYPE_PROFILES.rect, t), tr = tableAt(TYPE_PROFILES.tri, t);
  const mean = (o + r + tr) / 3;
  return rest + (shares.oval * o + shares.rect * r + shares.tri * tr) / mean;
}

/** The type weights for a crown family: the parametric crowns' families named as natural shape types. */
export function naturalShapeOfFamily(family: CrownFamily, blend?: { readonly family: CrownFamily; readonly weight: number }): Record<"shapeOval" | "shapeRect" | "shapeTri", number> {
  const of = (f: CrownFamily) => (f === "square" ? "rect" : f === "tapered" ? "tri" : "oval");
  const out = { shapeOval: 0, shapeRect: 0, shapeTri: 0 };
  const w = blend ? Math.max(0, Math.min(1, blend.weight)) : 0;
  out[TYPE_KEYS[of(family)]] += 1 - w;
  if (blend) out[TYPE_KEYS[of(blend.family)]] += w;
  return out;
}

/**
 * The course of the line angles a shape type gives (`SurfaceCharacter.lineAngleTaper`, −1 bowed out … 0 parallel …
 * +1 converging to the neck): an oval crown's bow out and meet at both ends, a rectangular one's run nearly
 * parallel, a triangular one's converge to the neck. The library crown (no type in particular) and a crown's own
 * face converge a little: the flat zone of a central is about 0.80 of its width at the edge, 0.64 in the middle
 * and 0.53 at the neck. The same outline with other lines reads as another type.
 */
export const LINE_TAPER_OF_TYPE = { oval: -0.5, rect: 0.05, tri: 1, library: 0.5 } as const;

/** The line angles' taper of a crown whose own is not set: its type mix's, the library's for the rest. */
export function defaultLineAngleTaper(params: Partial<Record<MorphField, number>> | undefined): number {
  const shares = typeShares(params ?? {});
  const rest = 1 - shares.oval - shares.rect - shares.tri;
  return rest * LINE_TAPER_OF_TYPE.library + shares.oval * LINE_TAPER_OF_TYPE.oval + shares.rect * LINE_TAPER_OF_TYPE.rect
    + shares.tri * LINE_TAPER_OF_TYPE.tri;
}

/**
 * Width along the length of a crown with its neck at `cervical` of its
 * greatest width and that width at height `peak`: a quarter sine up to the
 * peak, a parabola down to the edge (`edge` of the greatest width there).
 */
export function widthProfile(t: number, cervical: number, peak: number, edge: number): number {
  if (t <= peak) return cervical + (1 - cervical) * Math.sin((Math.PI / 2) * Math.max(0, t) / peak);
  const f = Math.min(1, (t - peak) / (1 - peak));
  return 1 - (1 - edge) * f * f;
}

// Age --------------------------------------------------------------------------------------

/** What a stage of age sets: shape (offsets from the class's neutral values) and, for another module, optics. */
export type AgeStage = {
  /** Absolute type weights. */
  readonly type: Readonly<Record<"shapeOval" | "shapeRect" | "shapeTri", number>>;
  /** Added to the class's neck / greatest width. */
  readonly cervicalWidthRatio: number;
  readonly edgeCurvature: number;
  readonly edgeIrregularity: number;
  /** Times the class's incisal angle radii. */
  readonly angleRadiusScale: number;
  readonly wear: number;
  /** Added to the older labial controls (0..1). */
  readonly labialConvexity: number;
  readonly lineAngleFullness: number;
  /**
   * Optical values this stage gives, keyed by their form parameter names
   * (`SurfaceCharacter` fields and whatever the optics add later). Written
   * like the shape: not over a value set by hand (`surface.edits`).
   */
  readonly optics: Readonly<Record<string, number>>;
};

/**
 * Young: an oval crown, a convex edge with its lobes, soft angles, no wear.
 * Adult: the library's own crown, the edge a little uneven, the cusp slightly
 * worn. Older: a squarer crown with a flat edge, sharp angles, a worn cusp
 * with a facet, a flatter labial face with wide line angles. Greatest width
 * over neck width 1.50 → 1.45 → 1.39 (the neck share rising by about 0.03
 * each way).
 *
 * Its surface: a young crown's line angles narrow and soft (their course
 * follows the type: bowed out on an oval one), its lobes and perikymata
 * marked, so its highlight is broken; an adult's of the middle; an older
 * one's wide and crisp, its face smooth and polished, its highlight one
 * whole mirror image.
 *
 * Its colour (the chosen shade, the middle third, is the hand's and stays):
 * a young crown pale at the neck and light, three mamelons with white tips
 * under a blue incisal zone, a thin halo of the dentin's colour, a white spot
 * at a corner; an adult's neck more chromatic, the mamelons amber, a marked
 * halo with appendices up to them (towards the older stage the tongues of
 * enamel between them give way to an even band, then to the sides); an older crown's neck most
 * chromatic and its incisal third darker, no mamelons and no halo: the enamel
 * is seen alone along the proximal sides, the worn edge is a light rim, and two
 * cracks run up from it, stained amber.
 */
export const AGE_STAGES: readonly [AgeStage, AgeStage, AgeStage] = [
  {
    type: { shapeOval: 0.7, shapeRect: 0, shapeTri: 0 },
    cervicalWidthRatio: -0.03, edgeCurvature: 0.6, edgeIrregularity: 0.7, angleRadiusScale: 1.8, wear: 0,
    labialConvexity: 0.1, lineAngleFullness: -0.1,
    optics: {
      lineAngleWidth: 0.3, lineAngleSharpness: 0.3, lobeRelief: 0.5, microTexture: 0.5, gloss: 0.6,
      cervicalChroma: 0.35, cervicalLightness: 2.4, cervicalHue: -6, incisalLightness: 0.5, incisalChroma: 0.5,
      opalescenceType: 1, opalescence: 0.55, halo: 0.4, haloSpikes: 0, wornRim: 0, mamelonTint: 0.5,
      intensive: 0.4, intensiveShape: 0, intensiveSize: 0.3, cracks: 0, crackTint: 1,
    },
  },
  {
    type: { shapeOval: 0, shapeRect: 0, shapeTri: 0 },
    cervicalWidthRatio: 0, edgeCurvature: 0, edgeIrregularity: 0.2, angleRadiusScale: 1, wear: 0.15,
    labialConvexity: 0, lineAngleFullness: 0,
    optics: {
      lineAngleWidth: 0.5, lineAngleSharpness: 0.5, lobeRelief: 0.32, microTexture: 0.26, gloss: 0.65,
      cervicalChroma: 0.5, cervicalLightness: 1.8, cervicalHue: -8, incisalLightness: 0, incisalChroma: 1.5,
      opalescenceType: 1, opalescence: 0.45, halo: 0.55, haloSpikes: 0.6, wornRim: 0, mamelonTint: -0.4,
      intensive: 0, intensiveShape: 1, intensiveSize: 0.4, cracks: 0, crackTint: 0,
    },
  },
  {
    type: { shapeOval: 0, shapeRect: 0.7, shapeTri: 0 },
    cervicalWidthRatio: 0.035, edgeCurvature: -0.15, edgeIrregularity: 0, angleRadiusScale: 0.25, wear: 0.8,
    labialConvexity: -0.15, lineAngleFullness: 0.15,
    optics: {
      lineAngleWidth: 0.75, lineAngleSharpness: 0.85, lobeRelief: 0.06, microTexture: 0.04, gloss: 0.85,
      cervicalChroma: 0.75, cervicalLightness: 0.5, cervicalHue: -9, incisalLightness: -1.5, incisalChroma: 2.5,
      opalescenceType: 5, opalescence: 0.5, halo: 0, haloSpikes: 0, wornRim: 0.7, mamelonTint: 0,
      intensive: 0, intensiveShape: 1, intensiveSize: 0.4, cracks: 2, crackTint: -0.6,
    },
  },
];

const lerp = (a: number, b: number, f: number) => a + (b - a) * f;
const clampTo = (v: number, [lo, hi]: readonly [number, number]) => Math.max(lo, Math.min(hi, v));

/** The stage at an age between the three (piecewise linear). */
export function ageStageAt(age: number): AgeStage {
  const a = Math.max(0, Math.min(1, age));
  const [from, to, f] = a <= 0.5 ? [AGE_STAGES[0], AGE_STAGES[1], a / 0.5] : [AGE_STAGES[1], AGE_STAGES[2], (a - 0.5) / 0.5];
  const optics: Record<string, number> = {};
  for (const key of new Set([...Object.keys(from.optics), ...Object.keys(to.optics)])) {
    const x = from.optics[key], y = to.optics[key];
    const value = x === undefined ? y! : y === undefined ? x : lerp(x, y, f);
    // A kind or a count is one or the other: the nearer stage's. The opalescent zone's form passes from the lobes'
    // through the band to the sides' (`opalescenceTypeOf`).
    optics[key] = key === "opalescenceType" ? opalescenceTypeOf(value)
      : OPTICS_WHOLE.has(key as OpticsField) ? Math.round(value) : value;
  }
  return {
    type: {
      shapeOval: lerp(from.type.shapeOval, to.type.shapeOval, f),
      shapeRect: lerp(from.type.shapeRect, to.type.shapeRect, f),
      shapeTri: lerp(from.type.shapeTri, to.type.shapeTri, f),
    },
    cervicalWidthRatio: lerp(from.cervicalWidthRatio, to.cervicalWidthRatio, f),
    edgeCurvature: lerp(from.edgeCurvature, to.edgeCurvature, f),
    edgeIrregularity: lerp(from.edgeIrregularity, to.edgeIrregularity, f),
    angleRadiusScale: lerp(from.angleRadiusScale, to.angleRadiusScale, f),
    wear: lerp(from.wear, to.wear, f),
    labialConvexity: lerp(from.labialConvexity, to.labialConvexity, f),
    lineAngleFullness: lerp(from.lineAngleFullness, to.lineAngleFullness, f),
    optics,
  };
}

/**
 * The shape values an age gives a tooth: morph fields absolute, the two older
 * labial controls as the tooth's neutral value plus the stage's offset.
 * `neutral` holds the crown's own values of those two (its class defaults).
 */
export function ageShapeValues(
  age: number,
  fdi: CrownFdi,
  neutral: { readonly labialConvexity: number; readonly lineAngleFullness: number },
): Partial<Record<MorphField | "labialConvexity" | "lineAngleFullness", number>> {
  const stage = ageStageAt(age);
  const base = morphDefaults(fdi);
  const cls = toothClassOf(fdi);
  return {
    ...stage.type,
    cervicalWidthRatio: clampTo(base.cervicalWidthRatio + stage.cervicalWidthRatio, MORPH_RANGES.cervicalWidthRatio),
    edgeCurvature: stage.edgeCurvature,
    // The lobes of the edge are an incisor's.
    edgeIrregularity: isIncisorClass(cls) ? stage.edgeIrregularity : 0,
    mesialAngleRadius: clampTo(base.mesialAngleRadius * stage.angleRadiusScale, MORPH_RANGES.mesialAngleRadius),
    distalAngleRadius: clampTo(base.distalAngleRadius * stage.angleRadiusScale, MORPH_RANGES.distalAngleRadius),
    wear: stage.wear,
    labialConvexity: clampTo(neutral.labialConvexity + stage.labialConvexity, [0, 1]),
    lineAngleFullness: clampTo(neutral.lineAngleFullness + stage.lineAngleFullness, [0, 1]),
  };
}
