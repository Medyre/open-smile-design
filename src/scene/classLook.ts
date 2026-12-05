/**
 * What a tooth's class changes in how the crown shader draws it (`crownShader.ts`, its `ClassLook`), in one place:
 * nothing else in the shader looks at the class. Each tooth is drawn as its own class on every photograph.
 *
 * On a photograph a crown's volume is read from its line angles, not its silhouette: between them a light reflecting
 * face, outside them the proximal slopes turned from the lens, along them a vertical highlight. Every class is lit
 * through that one model of its face (its insets, how sharp its lines are), and differs in what lies between them:
 * an incisor's face is flat (a central) or an arc (a lateral), with three lobes, mamelons and a translucent incisal
 * band. A canine's is a roof: a mesial and a steeper distal slope on a rounded labial ridge, translucent only at its
 * cusp. A premolar's is a barrel: one broad buccal ridge whose sheen widens towards the neck, its line angles all but
 * gone, a shallow concave line down each side of it (the distal deeper). A molar's buccal face is two columns, one
 * per cusp, with the buccal groove between them.
 */
import type { ToothClass } from "./teeth2d";

export type ClassLook = {
  /** The incisors' own: mamelons, lobe grooves, the late line-angle turn on a retracted photograph, the incisal band. */
  readonly incisor: number;
  /** How deep the lobe grooves of an incisor's face are drawn on a photograph (a lateral's are shallower). */
  readonly lobeGrooves: number;
  /** The three labial lobes and their grooves in the mesh's normal, against an incisor's. */
  readonly lobes: number;
  /** Where the shade toward a contact starts, from the middle, share of the width (the contact's own, not the line angles'). */
  readonly contactU: number;
  /** How far the mesial line angle stands in from the mesial outline at mid-height, share of the crown's own width. */
  readonly insetM: number;
  /** The same for the distal line angle. */
  readonly insetD: number;
  /** How sharp the class's line angles are against the crown's sharpness control (a premolar's are all but gone). */
  readonly lineSharp: number;
  /** How far the face between the line angles turns at them (N.x): a central's nearly flat, a lateral's an arc, a premolar's a barrel. */
  readonly faceCurve: number;
  /** The labial face as a roof of two slopes on a rounded ridge (the canine's). */
  readonly roof: number;
  /** Where the labial (buccal) ridge stands from the crown's own middle, mesial positive, share of its width. */
  readonly ridgeU: number;
  /** Half the width over which the roof's two slopes round into each other at the ridge, share of the width. */
  readonly ridgeSoft: number;
  /** One broad buccal ridge whose sheen widens to the neck (premolars), against a roof of two slopes (canine). */
  readonly barrel: number;
  /** Two buccal cusps side by side, each a column of light, the buccal groove between them (a molar's). */
  readonly columns: number;
  /** How deep the concave lines beside the ridge's cervical bulge are drawn (the distal one deeper). */
  readonly concave: number;
  /** Share of the face's light the model of its line angles takes from the mesh's own normal on a retracted photograph. */
  readonly model: number;
  /** How much of that share it takes between the lines too (an incisor's face there is the mesh's own, its sheen with it). */
  readonly modelFace: number;
  /** The vertical highlights along the two line angles (an incisor's), the far one fading as the tooth turns away. */
  readonly glintLines: number;
  /** The vertical highlight along the ridge: on a canine's mesial slope beside it, on a premolar's barrel. */
  readonly glintRidge: number;
  /** How far the cervical third faces up, to the gum: a canine's cervical bulge faces the lens. */
  readonly neckTilt: number;
  /** How far the incisal (occlusal) third leans in, away from the lens. */
  readonly edgeTilt: number;
  /** The least N.z on a retracted photograph: an incisor's face is held frontal to its contacts; a tooth turned
   * along the arch turns from the light as it stands. */
  readonly normalFloor: number;
  /** The incisal translucency's reach, against an incisor's: a canine's and a premolar's is a rim at the cusp. */
  readonly edgeReach: number;
  /** The incisal third's darkening before the dark of the mouth, against an incisor's. */
  readonly edgeDark: number;
  /** Share of the turn the light's mirror image takes back: a convex face still shows the lens its middle. */
  readonly mirrorBack: number;
  /** Its shade (the neck, the far slope) keeps the chroma its shade gives it, its neck's chroma not held to the middle's. */
  readonly shadeWarm: number;
  /** How much of the warmth a surface takes in shade from the mouth around it (1 an incisor's): on a canine's distal
   * slope the whole of it turned the slope orange beside the person's own canines. */
  readonly slopeWarm: number;
  /** How far its face may turn up or down on a retracted photograph, as N.y (the incisors' floor holds theirs). */
  readonly tiltMost: number;
  /** Times the cervical key's chroma its neck takes (a canine is most chromatic at its neck). */
  readonly neckChroma: number;
  /** L* its neck stands from the cervical key (lit facing the lens at its cervical bulge, a canine's or premolar's
   * neck came out lighter than its middle, where the person's own stand about 3 L* darker on real photographs). */
  readonly neckLightness: number;
  /** Times the cervical key's turn towards orange its neck takes (a chromatic canine's neck turned in full read peach). */
  readonly neckTurn: number;
  /** How much of the surface's fine texture breaks its highlights, against an incisor's (in full, the one narrow
   * highlight of a canine's ridge or a premolar's barrel came out as a row of dashes). */
  readonly texture: number;
  /** How much of the light's image its cervical fifth keeps on a retracted photograph, against an incisor's (in
   * full, a canine's or a premolar's neck was a lit cap over a darker middle). */
  readonly neckSheen: number;
};

const INCISOR = {
  incisor: 1, lobes: 1, modelFace: 0, roof: 0, ridgeU: 0, ridgeSoft: 0.1, barrel: 0, columns: 0, glintLines: 1, glintRidge: 0,
  neckTilt: 0.32, edgeTilt: 0.15, normalFloor: 0.8, edgeReach: 1, edgeDark: 1, shadeWarm: 0, slopeWarm: 1, tiltMost: 1,
  neckChroma: 1, neckLightness: 0, neckTurn: 1, texture: 1, neckSheen: 1,
} as const;

const POSTERIOR = {
  incisor: 0, lobeGrooves: 0, contactU: 0.2, modelFace: 1, roof: 0, ridgeU: 0.04, ridgeSoft: 0.1, glintLines: 0, neckTilt: 0.16, edgeTilt: 0.3,
  normalFloor: 0.28, edgeReach: 0.3, edgeDark: 0, shadeWarm: 1, slopeWarm: 0.55, tiltMost: 0.3,
  neckChroma: 1.2, neckLightness: -3, neckTurn: 0.75, texture: 0.4, neckSheen: 0.3,
} as const;

// A premolar's line angles stand 6–12 % in from its outline and are soft; its face is one broad convex ridge.
const PREMOLAR: ClassLook = {
  ...POSTERIOR, lobes: 0.35, insetM: 0.1, insetD: 0.1, lineSharp: 0.3, faceCurve: 0.55, barrel: 1, columns: 0,
  concave: 1, model: 0.75, glintRidge: 1.5, mirrorBack: 0.45,
  // Turned 42–48° along the arch, a premolar shows its mesial half and its ridge: what is seen of it begins about
  // at its middle. The ridge stands a little mesial of the middle, in the distal third of what is seen.
  ridgeU: 0.18,
};
const MOLAR: ClassLook = {
  ...POSTERIOR, lobes: 0.5, insetM: 0.08, insetD: 0.1, lineSharp: 0.3, faceCurve: 0.42, barrel: 0, columns: 1,
  concave: 0.4, model: 0.6, glintRidge: 0, mirrorBack: 0.3,
};

/**
 * The flat zone between the line angles, share of the width at mid-height: a central's about 0.64, a little mesial
 * of its middle (the mesial transition narrow, the distal broad), a lateral's 0.69, a canine's about 0.8 with the
 * mesial transition twice the distal (0.14 against 0.07). Their convergence to the neck is the taper control's.
 */
export const CLASS_LOOK: Readonly<Record<ToothClass, ClassLook>> = {
  central: {
    ...INCISOR, lobeGrooves: 1, contactU: 0.3, insetM: 0.16, insetD: 0.2, lineSharp: 1, faceCurve: 0.12, concave: 0.15, model: 0.35,
    mirrorBack: 0,
  },
  lateral: {
    ...INCISOR, lobeGrooves: 0.52, contactU: 0.25, insetM: 0.14, insetD: 0.17, lineSharp: 0.9, faceCurve: 0.3, concave: 0.3, model: 0.35,
    mirrorBack: 0.3,
  },
  canine: {
    incisor: 0, lobeGrooves: 0, lobes: 0.8, contactU: 0.21, modelFace: 1, insetM: 0.14, insetD: 0.07, lineSharp: 0.75, faceCurve: 0, roof: 1,
    ridgeU: 0.06, ridgeSoft: 0.14, barrel: 0, columns: 0, concave: 0.6, model: 0.8, glintLines: 0, glintRidge: 1.3,
    neckTilt: 0.04, edgeTilt: 0.24, normalFloor: 0.28, edgeReach: 0.45, edgeDark: 0.7, mirrorBack: 0.5, shadeWarm: 1,
    slopeWarm: 0.45, tiltMost: 0.3,
    // The canine's extra chroma over the lateral is its neck's: in its middle third it is held under the measured
    // canine's ratio to its central (`classShadeLab`), and there it stood 1.5 C* over its lateral on real photographs.
    // Its neck 4.5 L* under the key: at 3 the drawn necks stood 1.3 L* under their middle, the person's own 2.9.
    neckChroma: 1.55, neckLightness: -4.5, neckTurn: 0.5, texture: 0.7, neckSheen: 0.3,
  },
  premolar1: PREMOLAR,
  premolar2: PREMOLAR,
  molar1: MOLAR,
  molar2: MOLAR,
};

/** The order the shader unpacks a look from its vec4 uniforms (`uLook0`…), four to each. */
const PACKED: readonly (keyof ClassLook | null)[] = [
  "incisor", "lobeGrooves", "lobes", "model",
  "insetM", "insetD", "lineSharp", "faceCurve",
  "roof", "ridgeU", "ridgeSoft", "barrel",
  "columns", "concave", "glintLines", "glintRidge",
  "neckTilt", "edgeTilt", "normalFloor", "tiltMost",
  "edgeReach", "edgeDark", "mirrorBack", "shadeWarm",
  "slopeWarm", "contactU", "modelFace", "neckChroma",
  "neckLightness", "neckTurn", "texture", "neckSheen",
];

export const CLASS_LOOK_VEC4S = PACKED.length / 4;

/** A class's look as the shader's vec4 uniforms. */
export function packedClassLook(cls: ToothClass): readonly (readonly [number, number, number, number])[] {
  const look = CLASS_LOOK[cls];
  return Array.from({ length: CLASS_LOOK_VEC4S }, (_, i) => PACKED.slice(i * 4, i * 4 + 4).map((k) => (k ? look[k] : 0)) as unknown as readonly [number, number, number, number]);
}

/** The shader's side of the table: its uniforms, the struct and the function that unpacks them, in `PACKED`'s order. */
export function classLookGlsl(): string {
  const fields = PACKED.filter((k): k is keyof ClassLook => k !== null);
  const uniforms = Array.from({ length: CLASS_LOOK_VEC4S }, (_, i) => `uLook${i}`);
  const unpack = PACKED.map((k, i) => (k ? `k.${k} = uLook${Math.floor(i / 4)}.${"xyzw"[i % 4]};` : "")).filter(Boolean);
  return [
    `uniform vec4 ${uniforms.join(", ")}; // the tooth's class, as its ClassLook (classLook.ts)`,
    `struct ClassLook { float ${fields.join(", ")}; };`,
    `ClassLook classLook() {`,
    `  ClassLook k;`,
    ...unpack.map((line) => `  ${line}`),
    `  return k;`,
    `}`,
  ].join("\n");
}
