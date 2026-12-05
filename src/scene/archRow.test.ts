import { describe, expect, it } from "vitest";
import type { ToothDesign, ViewPlan } from "../core/view";
import { archTurnOf } from "./crownShape";
import { followArch, placeRowByArch } from "./archRow";
import { proposeDemoPlan } from "./propose";
import { toothFrame } from "./teeth2d";
import { createCrownForm, isCrownFdi, toCrownFormRecord } from "../teeth";

const photo = { url: "fixture", name: "portrait.jpg", widthPx: 1200, heightPx: 1200 };
const frame = (plan: ViewPlan, fdi: number) => toothFrame(plan.teeth.find((t) => t.fdi === fdi)!.outline);
const widen = (t: ToothDesign, k: number): ToothDesign => {
  const f = toothFrame(t.outline);
  return { ...t, outline: t.outline.map((p) => ({ x: f.centre.x + (p.x - f.centre.x) * k, y: p.y })) };
};

describe("the row on the arch", () => {
  // Crowns with a form record (a tooth without one is drawn with the arch's default crown and keeps no turn).
  const demo = proposeDemoPlan(photo);
  const base: ViewPlan = { ...demo, teeth: demo.teeth.map((t) => (isCrownFdi(t.fdi) ? { ...t, form: toCrownFormRecord(createCrownForm(t.fdi)) } : t)) };
  const arched: ViewPlan = { ...base, teeth: placeRowByArch(base.teeth, null, { kind: "portrait" }) };

  it("turns the canines and premolars by the arch and puts each premolar partly behind its mesial neighbour", () => {
    for (const fdi of [13, 14, 15, 23, 24, 25]) expect(archTurnOf(arched.teeth.find((t) => t.fdi === fdi)!)).not.toBeNull();
    for (const fdi of [11, 12, 21, 22]) expect(archTurnOf(arched.teeth.find((t) => t.fdi === fdi)!)).toBeNull();
    expect(archTurnOf(arched.teeth.find((t) => t.fdi === 24)!)!).toBeGreaterThan(archTurnOf(arched.teeth.find((t) => t.fdi === 23)!)!);
    // The first premolar's box reaches under the canine: an overlap, not a gap.
    const c = frame(arched, 23), p = frame(arched, 24);
    // At mid-crown, where the seams are read.
    const right = (f: ReturnType<typeof toothFrame>) => f.zenith.x + f.u.x * f.length / 2 + f.v.x * f.vMax;
    const left = (f: ReturnType<typeof toothFrame>) => f.zenith.x + f.u.x * f.length / 2 + f.v.x * f.vMin;
    expect(left(p)).toBeLessThan(right(c));
    expect(right(p)).toBeGreaterThan(right(c));
  });

  it("keeps the front four as they were", () => {
    for (const fdi of [11, 12, 21, 22]) expect(arched.teeth.find((t) => t.fdi === fdi)!.outline).toEqual(base.teeth.find((t) => t.fdi === fdi)!.outline);
  });

  it("lets the back teeth no hand has set follow a front tooth in the same edit; a hand-set one stays", () => {
    const handSet: ViewPlan = { ...arched, teeth: arched.teeth.map((t) => (t.fdi === 25 ? { ...t, origin: "hand" as const } : t)) };
    // The canine is widened by hand: the first premolar must start at its new distal edge.
    const edited: ViewPlan = { ...handSet, teeth: handSet.teeth.map((t) => (t.fdi === 23 ? widen(t, 1.25) : t)) };
    const next = followArch(handSet, edited, null, { kind: "portrait" });
    expect(next).not.toBe(edited);
    expect(frame(next, 24).centre.x).toBeGreaterThan(frame(handSet, 24).centre.x + 1);
    expect(next.teeth.find((t) => t.fdi === 25)!.outline).toBe(edited.teeth.find((t) => t.fdi === 25)!.outline);
    expect(next.teeth.find((t) => t.fdi === 23)!.outline).toBe(edited.teeth.find((t) => t.fdi === 23)!.outline);
    // An edit of a back tooth alone does not move the others.
    const own: ViewPlan = { ...arched, teeth: arched.teeth.map((t) => (t.fdi === 14 ? widen(t, 1.1) : t)) };
    expect(followArch(arched, own)).toBe(own);
  });
});
