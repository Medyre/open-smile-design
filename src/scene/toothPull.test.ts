import { describe, expect, it } from "vitest";
import type { ToothDesign, ViewPlan } from "../core/view";
import { EMPTY_PLAN } from "../core/view";
import { CROWN_COLLECTIONS, createCollectionCrownForm, toCrownFormRecord, type CrownFdi } from "../teeth";
import { regenerateRow, regenerateTooth } from "./crownSkeleton";
import { toothOutline } from "./teeth2d";
import { readLayoutSkeleton, toothBox, LAYOUT } from "./crownShape";
import { morphSingleTooth } from "./designCrowns";
import { dragResult } from "./drag";
import { editTooth } from "./edit";
import { polygonCentroid } from "./geometry";
import { baseOutline, canPull, clearPull, hasPull, isSimpleClosed, outwardNormals, pullLine, pullLineLocal, readPull } from "./toothPull";
import { zoneAt } from "./toothZones";
import { proposalForm, setToothField, smoothOutline, toothMeasures } from "./toothFields";

// A row generated as the program generates it (as in `handPose.test.ts`), photo px.
const ROW: readonly CrownFdi[] = [13, 12, 11, 21, 22, 23];
const WIDTH: Record<number, number> = { 13: 66, 12: 62, 11: 84, 21: 84, 22: 62, 23: 66 };
const LENGTH: Record<number, number> = { 13: 104, 12: 92, 11: 108, 21: 108, 22: 92, 23: 104 };
function makePlan(): ViewPlan {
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
  return { ...EMPTY_PLAN, photo: { url: "x", name: "x", widthPx: 800, heightPx: 400 }, teeth: regenerateRow(teeth, { join: true }) };
}
const plan = makePlan();
const tooth = (p: ViewPlan, fdi: number) => p.teeth.find((t) => t.fdi === fdi)!;
const area = (t: ToothDesign) => Math.abs(polygonCentroid(t.outline).area);
const gap = (a: ToothDesign, b: ToothDesign) => Math.max(...a.outline.map((p, i) => Math.hypot(p.x - b.outline[i]!.x, p.y - b.outline[i]!.y)));
const at = (t: ToothDesign, i: number, j: number) => Math.hypot(t.outline[i]!.x - t.outline[j]!.x, t.outline[i]!.y - t.outline[j]!.y);

// The middle of the mesial side, between the cervical point and the contact.
const SIDE = Math.round(LAYOUT.mesialContact * 0.7);
const t11 = tooth(plan, 11);

describe("a pulled outline", () => {
  it("the demo central is a generated crown that can be pulled", () => {
    expect(t11.outline.length).toBe(LAYOUT.count);
    expect(canPull(t11)).toBe(true);
  });

  it("moves the piece taken along its normal and leaves the rest of the crown where it was", () => {
    const sigma = 6;
    const pulled = pullLine(t11, SIDE, 4, sigma);
    expect(hasPull(pulled)).toBe(true);
    const moved = Math.hypot(pulled.outline[SIDE]!.x - t11.outline[SIDE]!.x, pulled.outline[SIDE]!.y - t11.outline[SIDE]!.y);
    expect(moved).toBeGreaterThan(3);
    expect(moved).toBeLessThan(5);
    // Outward: the crown is larger; the distal side and the edge stay.
    expect(area(pulled)).toBeGreaterThan(area(t11));
    for (const far of [LAYOUT.tip, LAYOUT.distalCorner, LAYOUT.distalContact]) {
      expect(Math.hypot(pulled.outline[far]!.x - t11.outline[far]!.x, pulled.outline[far]!.y - t11.outline[far]!.y)).toBeLessThan(0.05);
    }
    // The normal used points out of the crown.
    const n = outwardNormals(t11.outline)[SIDE]!;
    const c = polygonCentroid(t11.outline).c;
    expect(n.x * (t11.outline[SIDE]!.x - c.x) + n.y * (t11.outline[SIDE]!.y - c.y)).toBeGreaterThan(0);
  });

  it("keeps the box and the landmarks of the crown it was pulled from", () => {
    const pulled = pullLine(t11, LAYOUT.mesialCorner, -3, 5);
    const b0 = toothBox(t11), b1 = toothBox(pulled);
    expect(Math.abs(b1.width - b0.width)).toBeLessThan(0.02);
    expect(Math.abs(b1.length - b0.length)).toBeLessThan(0.02);
    expect(readLayoutSkeleton(pulled)).not.toBeNull();
    expect(gap({ ...t11, outline: [...baseOutline(pulled)] }, t11)).toBeLessThan(0.02);
  });

  it("is laid on again by a regeneration, and regenerating again changes nothing (no drift)", () => {
    const pulled = pullLine(pullLine(t11, SIDE, 5, 6), LAYOUT.distalCorner, -3, 4);
    const once = regenerateTooth(pulled, { keepCorners: true });
    const twice = regenerateTooth(once, { keepCorners: true });
    expect(hasPull(once)).toBe(true);
    expect(gap(once, pulled)).toBeLessThan(0.6);
    expect(gap(twice, once)).toBeLessThan(0.05);
  });

  it("goes with the tooth through a new width, a turn and an inclination", () => {
    const pulled = pullLine(t11, SIDE, 5, 6);
    const bump = (t: ToothDesign) => at(t, SIDE, LAYOUT.distalContact) / toothBox(t).width;
    const base = bump(t11), withBump = bump(pulled);
    expect(withBump).toBeGreaterThan(base + 0.02);
    const p = { ...plan, teeth: plan.teeth.map((t) => (t.fdi === 11 ? pulled : t)) };
    const wider = tooth(editTooth(p, 11, { kind: "width", k: 1.12, hold: "vMin" }, false), 11);
    expect(hasPull(wider)).toBe(true);
    expect(bump(wider)).toBeGreaterThan(base + 0.02);
    for (const patch of [{ turnDeg: 12 }, { torqueDeg: 8 }]) {
      const posed = tooth(morphSingleTooth(p, 11, patch), 11);
      expect(readPull(posed)).not.toBeNull();
      expect(bump(posed)).toBeGreaterThan(base + 0.015);
      // A corner shaped by hand survives the turn (TODO 1a).
      const corner = pullLine(t11, LAYOUT.distalCorner, -4, 4);
      const pc = { ...plan, teeth: plan.teeth.map((t) => (t.fdi === 11 ? corner : t)) };
      const turned = tooth(morphSingleTooth(pc, 11, patch), 11);
      const unpulled = tooth(morphSingleTooth(plan, 11, patch), 11);
      expect(gap(turned, unpulled)).toBeGreaterThan(1.5);
    }
  });

  it("is cleared back to the crown it was pulled from", () => {
    const cleared = clearPull(pullLine(t11, SIDE, 5, 6));
    expect(hasPull(cleared)).toBe(false);
    expect(gap(cleared, t11)).toBeLessThan(0.05);
  });

  it("a pull on the line of 11 is mirrored on 21 when the pair follows, and only 11 moves with ⌥", () => {
    const zone = zoneAt(t11, t11.outline[SIDE]!, 1, "mouse", true)!;
    expect(zone.kind).toBe("line");
    const target = { kind: "tooth-zone" as const, id: `tooth:11:line:${zone.index}`, fdi: 11, zone, at: t11.outline[SIDE]! };
    const n = outwardNormals(t11.outline)[zone.index!]!;
    const start = t11.outline[zone.index!]!;
    const cur = { x: start.x + n.x * 4, y: start.y + n.y * 4 };
    const paired = dragResult({ target, plan, start, scale: 1 }, cur, { kind: "pair" }).plan;
    expect(readPull(tooth(paired, 11))).not.toBeNull();
    const p11 = tooth(paired, 11).form!.params, p21 = tooth(paired, 21).form!.params;
    const keys = Object.keys(p11).filter((k) => k.startsWith("pull."));
    expect(keys.length).toBeGreaterThan(3);
    for (const k of keys) expect(p21[k]).toBeCloseTo(p11[k]!, 2);
    const alone = dragResult({ target, plan, start, scale: 1 }, cur, false).plan;
    expect(hasPull(tooth(alone, 21))).toBe(false);
    expect(hasPull(tooth(alone, 11))).toBe(true);
  });
});

describe("the values typed in the Tooth window", () => {
  const p = { ...plan, mmPerPx: 0.1 };
  it("width, length, tilt, rotation and inclination take the value typed, on the pair", () => {
    for (const [field, value] of [["width", 9.2], ["length", 11.5], ["tilt", 4], ["turn", 10], ["torque", -6]] as const) {
      const next = setToothField(p, 11, field, value, { kind: "pair" });
      const m = toothMeasures(next, tooth(next, 11));
      expect(m[field]).toBeCloseTo(value, field === "tilt" ? 0 : 1);
      expect(tooth(next, 21)).not.toEqual(tooth(p, 21));
      const alone = setToothField(p, 11, field, value, { kind: "single" });
      expect(tooth(alone, 21)).toEqual(tooth(p, 21));
    }
  });
  it("Smooth the outline takes the pull away; the proposal takes away the pull and the hand's pose", () => {
    const pulled = { ...p, teeth: p.teeth.map((t) => (t.fdi === 11 ? pullLine(t, SIDE, 5, 6) : t)) };
    const turned = setToothField(pulled, 11, "turn", 12, { kind: "single" });
    expect(hasPull(tooth(turned, 11))).toBe(true);
    expect(hasPull(tooth(smoothOutline(turned, 11, { kind: "single" }), 11))).toBe(false);
    const back = tooth(proposalForm(turned, 11, { kind: "single" }), 11);
    expect(hasPull(back)).toBe(false);
    expect(toothMeasures(p, back).turn).toBe(0);
  });
});

describe("the arch behind the canine", () => {
  it("follows a canine moved or made wider, not one whose form alone changed", async () => {
    const { followArch } = await import("./archRow");
    const c = tooth(plan, 13);
    // (A canine is drawn as a body and its outline is not pulled: its form changes by a turn of the hand.)
    const shaped = { ...plan, teeth: plan.teeth.map((t) => (t.fdi === 13 && t.form ? { ...t, form: { ...t.form, params: { ...t.form.params, handTurnDeg: 6 } } } : t)) };
    const moved = editTooth(plan, 13, { kind: "move", d: { x: -6, y: 2 } }, false);
    // Only whether the canine counts as moved is asked here: a plan with no back teeth is returned as it came.
    expect(followArch(plan, shaped)).toBe(shaped);
    expect(c).not.toEqual(tooth(shaped, 13));
    expect(followArch(plan, moved)).toBe(moved);
  });
});

describe("a side made wider", () => {
  it("the neighbour that gives way ends exactly at the shared contact, for 21's mesial and for 11's distal", async () => {
    const { widenSide } = await import("./edit");
    const at = (p: ViewPlan, fdi: number, i: number) => tooth(p, fdi).outline[i]!;
    for (const [fdi, side, nb, own, theirs] of [[11, "distal", 12, LAYOUT.distalContact, LAYOUT.mesialContact], [21, "mesial", 11, LAYOUT.mesialContact, LAYOUT.mesialContact]] as const) {
      for (const amount of [8, -6]) {
        const next = widenSide(plan, fdi, side, amount, { kind: "pair" });
        const a = at(next, fdi, own), b = at(next, nb, theirs);
        // Across the row they meet (the contacts' levels on the two sides may differ by a little).
        const v = toothBox(tooth(next, nb)).v;
        expect(Math.abs((a.x - b.x) * v.x + (a.y - b.y) * v.y)).toBeLessThan(0.1);
        expect(tooth(next, nb)).not.toEqual(tooth(plan, nb));
      }
    }
  });
});

/** The largest turn of the outline between neighbouring segments, degrees: its sharpest corner. */
function sharpest(outline: readonly { x: number; y: number }[]): number {
  let most = 0;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[(i + outline.length - 1) % outline.length]!, b = outline[i]!, c = outline[(i + 1) % outline.length]!;
    const t1 = Math.atan2(b.y - a.y, b.x - a.x), t2 = Math.atan2(c.y - b.y, c.x - b.x);
    let d = Math.abs(t2 - t1); if (d > Math.PI) d = 2 * Math.PI - d;
    most = Math.max(most, (d * 180) / Math.PI);
  }
  return most;
}

describe("a pull where the hand takes it", () => {
  // The upper third of a canine's side, a central's side, a lateral's distal corner; in and out by 4, 8 and 16 px
  // (a third of these teeth's widths is 21 to 28 px).
  const places: [number, number][] = [[13, Math.round(LAYOUT.mesialContact * 0.45)], [11, SIDE], [12, LAYOUT.distalCorner]];
  for (const [fdi, i] of places) for (const amount of [4, 8, 16, -4, -8, -16]) {
    it(`leaves a tooth's line on ${fdi} at point ${i}, ${amount} px: no corner sharper than its own`, () => {
      const t = tooth(plan, fdi);
      const pulled = pullLineLocal(t, i, amount);
      expect(pulled).not.toBe(t);
      // The sharpest turn may grow a little where the stretch passes a corner, never into a new corner of its own.
      expect(sharpest(pulled.outline)).toBeLessThanOrEqual(sharpest(t.outline) * 1.2 + 2);
      // Far from the point taken nothing moves: the opposite side stays where it was.
      const far = (i + Math.round(t.outline.length / 2)) % t.outline.length;
      expect(Math.hypot(pulled.outline[far]!.x - t.outline[far]!.x, pulled.outline[far]!.y - t.outline[far]!.y)).toBeLessThan(0.01);
    });
  }
});

describe("a pull never folds the outline over itself", () => {
  // The four corners (the two incisal corners and the two contacts by the neck) of a central, a lateral and a
  // canine, pulled in and out by up to 60 px, one pull on another as a drag that goes on: always one simple curve,
  // and a corner rounds, it does not spike.
  const corners = [LAYOUT.mesialCorner, LAYOUT.distalCorner, LAYOUT.mesialContact, LAYOUT.distalContact];
  for (const fdi of [11, 12, 13]) for (const i of corners) {
    it(`${fdi} at point ${i}`, () => {
      const t = tooth(plan, fdi);
      for (const amount of [5, 15, 30, 60, -5, -15, -30, -60]) {
        const once = pullLineLocal(t, i, amount);
        expect(isSimpleClosed(once.outline)).toBe(true);
        expect(sharpest(once.outline)).toBeLessThanOrEqual(sharpest(t.outline) * 1.2 + 2);
        const twice = pullLineLocal(once, i, amount);
        expect(isSimpleClosed(twice.outline)).toBe(true);
      }
    });
  }
});
