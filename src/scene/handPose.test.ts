import { describe, expect, it } from "vitest";
import type { ToothDesign, ViewPlan } from "../core/view";
import { EMPTY_PLAN } from "../core/view";
import { CROWN_COLLECTIONS, createCollectionCrownForm, toCrownFormRecord, type CrownFdi } from "../teeth";
import { generatedCrownMesh, HAND_POSE_KEYS, handPoseOf, LAYOUT, readLayoutSkeleton } from "./crownShape";
import { regenerateRow } from "./crownSkeleton";
import { morphSingleTooth } from "./designCrowns";
import { toothFrame, toothOutline } from "./teeth2d";

const ROW: readonly CrownFdi[] = [13, 12, 11, 21, 22, 23];
const WIDTH: Record<number, number> = { 13: 66, 12: 62, 11: 84, 21: 84, 22: 62, 23: 66 };
const LENGTH: Record<number, number> = { 13: 104, 12: 92, 11: 108, 21: 108, 22: 92, 23: 104 };

function plan(): ViewPlan {
  const collection = CROWN_COLLECTIONS[0]!;
  let x = 80;
  const teeth = ROW.map((fdi): ToothDesign => {
    const width = WIDTH[fdi]!;
    const zenith = { x: x + width / 2, y: 100 };
    x += width;
    return {
      fdi, origin: "proposed", state: "designed",
      outline: toothOutline(fdi, { zenith, width, length: LENGTH[fdi]!, tilt: 0 }),
      form: toCrownFormRecord(createCollectionCrownForm(fdi, collection), { collection }),
    };
  });
  return { ...EMPTY_PLAN, teeth: regenerateRow(teeth, { join: true }) };
}

const tooth = (p: ViewPlan, fdi: number) => p.teeth.find((t) => t.fdi === fdi)!;
/** How far the mass of the outline lies to the mesial side of the box's middle, in widths. */
function mesialLean(t: ToothDesign): number {
  const f = toothFrame(t.outline), mid = (f.vMin + f.vMax) / 2;
  const mesial = t.outline[LAYOUT.mesialContact]!;
  const sign = Math.sign((mesial.x - f.zenith.x) * f.v.x + (mesial.y - f.zenith.y) * f.v.y - mid);
  let sum = 0;
  for (const p of t.outline) sum += ((p.x - f.zenith.x) * f.v.x + (p.y - f.zenith.y) * f.v.y - mid) * sign;
  return sum / t.outline.length / f.width;
}

describe("a crown turned and inclined by hand", () => {
  it("keeps the turn with the crown and generates it again in the same place", () => {
    const before = plan();
    const after = morphSingleTooth(before, 11, { turnDeg: 20 });
    const a = tooth(before, 11), b = tooth(after, 11);
    expect(handPoseOf(b)).toEqual({ turnDeg: 20, torqueDeg: 0 });
    expect(b.form!.params[HAND_POSE_KEYS.turnDeg]).toBe(20);
    expect(b.outline).toHaveLength(LAYOUT.count);
    expect(readLayoutSkeleton(b)).not.toBeNull();
    // The place is the design's: the same box.
    const fa = toothFrame(a.outline), fb = toothFrame(b.outline);
    expect(fb.width).toBeCloseTo(fa.width, 1);
    expect(fb.length).toBeCloseTo(fa.length, 1);
    expect(Math.hypot(fb.centre.x - fa.centre.x, fb.centre.y - fa.centre.y)).toBeLessThan(1.5);
    // The form in it is another: the crown is seen from another side.
    const moved = b.outline.reduce((m, p, i) => Math.max(m, Math.hypot(p.x - a.outline[i]!.x, p.y - a.outline[i]!.y)), 0);
    expect(moved).toBeGreaterThan(1);
    // No other tooth changes.
    for (const fdi of ROW) if (fdi !== 11) expect(tooth(after, fdi)).toBe(tooth(before, fdi));
  });

  it("draws the turned crown with a surface that faces another way", () => {
    const before = plan();
    const after = morphSingleTooth(before, 11, { turnDeg: 20 });
    const m0 = generatedCrownMesh(tooth(before, 11))!, m1 = generatedCrownMesh(tooth(after, 11))!;
    expect(m0).not.toBeNull();
    expect(m1).not.toBeNull();
    expect(m1.turnDeg - m0.turnDeg).toBe(20);
    // The mean of the normals across the tooth: the labial face looks more to the distal side.
    const lean = (m: typeof m0) => {
      // Of the surface that faces the camera (z grows away from it).
      let s = 0, n = 0;
      for (let i = 0; i < m.normals.length; i += 3) if (m.normals[i + 2]! < -0.2) { s += m.normals[i]!; n++; }
      return s / n;
    };
    expect(Math.abs(lean(m1) - lean(m0))).toBeGreaterThan(0.05);
  });

  it("turns the two sides of the arch as mirror images", () => {
    const p = morphSingleTooth(morphSingleTooth(plan(), 11, { turnDeg: 16 }), 21, { turnDeg: 16 });
    expect(mesialLean(tooth(p, 11))).toBeCloseTo(mesialLean(tooth(p, 21)), 2);
  });

  it("inclines a crown, in steps of two degrees, and takes a pose of zero away again", () => {
    const inclined = morphSingleTooth(plan(), 12, { torqueDeg: 9 });
    expect(handPoseOf(tooth(inclined, 12))).toEqual({ turnDeg: 0, torqueDeg: 10 });
    const back = morphSingleTooth(inclined, 12, { torqueDeg: 0 });
    expect(tooth(back, 12).form!.params[HAND_POSE_KEYS.torqueDeg]).toBeUndefined();
    expect(handPoseOf(tooth(back, 12))).toEqual({ turnDeg: 0, torqueDeg: 0 });
  });

  it("holds the pose within its limits and through a change of the form's own parameters", () => {
    const turned = morphSingleTooth(plan(), 13, { turnDeg: 90 });
    expect(handPoseOf(tooth(turned, 13)).turnDeg).toBe(30);
    const rounder = morphSingleTooth(turned, 13, { incisalRoundness: 0.8 });
    expect(tooth(rounder, 13)).not.toBe(tooth(turned, 13));
    expect(handPoseOf(tooth(rounder, 13)).turnDeg).toBe(30);
    const wider = morphSingleTooth(rounder, 13, { widthFactor: 1.06 });
    expect(handPoseOf(tooth(wider, 13)).turnDeg).toBe(30);
  });

  it("leaves a locked tooth and a tooth kept as it is alone", () => {
    const p = plan();
    const locked = { ...p, teeth: p.teeth.map((t) => (t.fdi === 11 ? { ...t, locked: true } : t)) };
    expect(morphSingleTooth(locked, 11, { turnDeg: 20 })).toBe(locked);
  });
});
