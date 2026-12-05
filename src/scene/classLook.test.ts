import { describe, expect, it } from "vitest";
import { CLASS_LOOK, CLASS_LOOK_VEC4S, packedClassLook, type ClassLook } from "./classLook";
import { FRAG_SRC } from "./crownShader";

const SIDE = ["canine", "premolar1", "premolar2", "molar1", "molar2"] as const;

describe("what a tooth's class changes in how it is drawn", () => {
  it("gives a canine and the teeth behind it nothing of an incisor's: no mamelons, no lobe grooves, no incisal band, a face not held frontal", () => {
    for (const cls of SIDE) {
      const look = CLASS_LOOK[cls];
      expect(look.incisor, cls).toBe(0);
      expect(look.lobeGrooves, cls).toBe(0);
      // At most a rim at the cusp: under half the incisal translucency's reach and darkening of an incisor.
      expect(look.edgeReach, cls).toBeLessThan(0.5);
      expect(look.edgeDark, cls).toBeLessThan(1);
      // A face turned along the arch by 40–50° (N.z 0.64–0.77) turns from the light as it stands.
      expect(look.normalFloor, cls).toBeLessThan(0.64);
    }
    for (const cls of ["central", "lateral"] as const) {
      expect(CLASS_LOOK[cls].incisor).toBe(1);
      expect(CLASS_LOOK[cls].normalFloor).toBe(0.8);
    }
  });

  it("draws a canine as a roof on a rounded ridge, a premolar as a barrel, a molar as two columns", () => {
    expect(CLASS_LOOK.canine.roof).toBe(1);
    expect(CLASS_LOOK.canine.barrel).toBe(0);
    // A rounded ridge, not a fold: its slopes meet over at least a tenth of the width each way.
    expect(CLASS_LOOK.canine.ridgeSoft).toBeGreaterThanOrEqual(0.1);
    for (const cls of ["premolar1", "premolar2"] as const) {
      expect(CLASS_LOOK[cls].barrel).toBe(1);
      expect(CLASS_LOOK[cls].roof).toBe(0);
      expect(CLASS_LOOK[cls].glintRidge).toBeGreaterThan(0);
      expect(CLASS_LOOK[cls].edgeDark).toBe(0);
    }
    for (const cls of ["molar1", "molar2"] as const) expect(CLASS_LOOK[cls].columns).toBe(1);
    for (const cls of ["central", "lateral"] as const) {
      expect(CLASS_LOOK[cls].roof + CLASS_LOOK[cls].barrel + CLASS_LOOK[cls].columns).toBe(0);
      expect(CLASS_LOOK[cls].glintLines).toBe(1);
    }
    // From the central's flat face to the lateral's arc to the premolar's barrel.
    expect(CLASS_LOOK.central.faceCurve).toBeLessThan(CLASS_LOOK.lateral.faceCurve);
    expect(CLASS_LOOK.lateral.faceCurve).toBeLessThan(CLASS_LOOK.premolar1.faceCurve);
  });

  it("sets each class's line angles: the canine's mesial transition twice its distal one, a premolar's lines soft, concave lines deepest on a premolar", () => {
    expect(CLASS_LOOK.canine.insetM / CLASS_LOOK.canine.insetD).toBeCloseTo(2, 1);
    // A central's flat zone a little mesial of its middle: its mesial transition the narrower.
    expect(CLASS_LOOK.central.insetM).toBeLessThan(CLASS_LOOK.central.insetD);
    expect(1 - CLASS_LOOK.central.insetM - CLASS_LOOK.central.insetD).toBeCloseTo(0.64, 2);
    for (const cls of ["premolar1", "premolar2"] as const) {
      expect(CLASS_LOOK[cls].lineSharp).toBeLessThan(CLASS_LOOK.canine.lineSharp / 2);
      expect(CLASS_LOOK[cls].concave).toBeGreaterThan(CLASS_LOOK.canine.concave);
    }
    expect(CLASS_LOOK.central.lineSharp).toBe(1);
    // An incisor's face between its lines is its mesh's own (its sheen with it); a side tooth's is the model's.
    for (const cls of ["central", "lateral"] as const) expect(CLASS_LOOK[cls].modelFace).toBe(0);
    for (const cls of SIDE) {
      expect(CLASS_LOOK[cls].modelFace, cls).toBe(1);
      expect(CLASS_LOOK[cls].model, cls).toBeGreaterThanOrEqual(0.6);
      // Its shade takes less of the mouth's warmth than an incisor's: no orange distal slope.
      expect(CLASS_LOOK[cls].slopeWarm, cls).toBeLessThan(1);
    }
  });

  it("lights a premolar and the first molar alike: they differ in their surface, not in how the light falls on them", () => {
    const light: (keyof ClassLook)[] = ["normalFloor", "tiltMost", "neckTilt", "edgeTilt", "edgeReach", "edgeDark", "shadeWarm", "slopeWarm", "lineSharp"];
    for (const key of light) expect(CLASS_LOOK.molar1[key], key).toBe(CLASS_LOOK.premolar2[key]);
  });

  it("breaks a side tooth's highlights less than an incisor's, in uneven streaks and not in ruled bands", () => {
    for (const cls of ["central", "lateral"] as const) expect(CLASS_LOOK[cls].texture).toBe(1);
    for (const cls of SIDE) expect(CLASS_LOOK[cls].texture, cls).toBeLessThan(1);
    expect(CLASS_LOOK.premolar1.texture).toBeLessThan(CLASS_LOOK.canine.texture);
    // The streaks come of noise; no wave of the crown's length is left on the mirror's normal or in the relief.
    // (An incisor's on a retracted photograph in short dashes across, a side tooth's in its own finer grain.)
    expect(FRAG_SRC).toMatch(/dash = smoothstep\([^;]*vnoise/);
    expect(FRAG_SRC).toMatch(/periWaveSide = smoothstep\([^;]*vnoise/);
    expect(FRAG_SRC).not.toMatch(/sin\(v \* 6\.2831853 \* 40\.0|sin\(v \* uCrownLengthMm/);
    expect(FRAG_SRC).toMatch(/look\.texture \* periBand \* periWaveSide/);
  });

  it("keeps a side tooth's neck out of the light: a part of the sheen there, and a canine's neck darker than its middle", () => {
    for (const cls of ["central", "lateral"] as const) expect(CLASS_LOOK[cls].neckSheen).toBe(1);
    for (const cls of SIDE) {
      expect(CLASS_LOOK[cls].neckSheen, cls).toBeLessThan(0.5);
      expect(CLASS_LOOK[cls].neckLightness, cls).toBeLessThanOrEqual(-3);
    }
    expect(CLASS_LOOK.canine.neckLightness).toBeLessThan(CLASS_LOOK.premolar1.neckLightness);
    // On a retracted photograph only, and only over the cervical part.
    expect(FRAG_SRC).toMatch(/mix\(mix\(1\.0, look\.neckSheen, uExposedDentition\), 1\.0, smoothstep\(0\.12, 0\.36, v\)\)/);
  });

  it("reaches the shader whole: every weight packed, and the shader reads no class of its own", () => {
    for (const cls of Object.keys(CLASS_LOOK) as (keyof typeof CLASS_LOOK)[]) {
      const packed = packedClassLook(cls).flat();
      const look = CLASS_LOOK[cls];
      expect(packed).toHaveLength(4 * CLASS_LOOK_VEC4S);
      for (const v of Object.values(look)) expect(packed).toContain(v);
    }
    expect(FRAG_SRC).not.toMatch(/uToothClass|uFormClass/);
    for (const key of Object.keys(CLASS_LOOK.central)) expect(FRAG_SRC, key).toMatch(new RegExp(`k\\.${key} = uLook\\d\\.[xyzw]`));
  });
});
