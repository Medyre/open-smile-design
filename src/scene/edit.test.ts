import { describe, expect, it } from "vitest";
import type { ViewPlan } from "../core/view";
import { applyToothEdit, editTooth, insertMouthPoint, midlineAxis, mirrorToothEdit, moveLine, moveLinePoint, removeMouthPoint, toothTiltDeg } from "./edit";
import { proposeDemoPlan } from "./propose";
import { toothFrame } from "./teeth2d";

const plan: ViewPlan = proposeDemoPlan({ url: "x", name: "x", widthPx: 1024, heightPx: 1024 });
const tooth = (p: ViewPlan, fdi: number) => p.teeth.find((t) => t.fdi === fdi)!;

describe("tooth edits", () => {
  const out = tooth(plan, 11).outline;
  const f0 = toothFrame(out);

  it("width changes width only, about the axis", () => {
    const f = toothFrame(applyToothEdit(out, { kind: "width", k: 1.2 }));
    expect(f.width).toBeCloseTo(f0.width * 1.2, 0);
    expect(f.length).toBeCloseTo(f0.length, 1);
    expect(f.zenith.x).toBeCloseTo(f0.zenith.x);
  });

  it("width with one side held keeps that side where it was", () => {
    const f = toothFrame(applyToothEdit(out, { kind: "width", k: 1.3, hold: "vMin" }));
    const leftBefore = f0.zenith.x + f0.v.x * f0.vMin;
    const leftAfter = f.zenith.x + f.v.x * f.vMin;
    expect(leftAfter).toBeCloseTo(leftBefore, 0);
    expect(f.width).toBeCloseTo(f0.width * 1.3, 0);
  });

  it("a mirrored one-sided width holds the twin's matching side (distal for distal)", () => {
    const next = editTooth(plan, 11, { kind: "width", k: 1.2, hold: "vMin" }, true);
    const a = toothFrame(tooth(next, 11).outline);
    const b = toothFrame(tooth(next, 21).outline);
    const o21 = toothFrame(tooth(plan, 21).outline);
    // 21's distal side is on the photo's right: vMax stays.
    expect(b.zenith.x + b.v.x * b.vMax).toBeCloseTo(o21.zenith.x + o21.v.x * o21.vMax, 0);
    expect(a.width).toBeCloseTo(b.width, 1);
  });

  it("length at the edge keeps the zenith; at the neck keeps the edge", () => {
    const a = toothFrame(applyToothEdit(out, { kind: "length", k: 1.25, anchor: "cervical" }));
    expect(a.zenith.y).toBeCloseTo(f0.zenith.y);
    expect(a.length).toBeCloseTo(f0.length * 1.25, 0);
    const b = applyToothEdit(out, { kind: "length", k: 0.8, anchor: "incisal" });
    const fb = toothFrame(b);
    expect(fb.zenith.y + fb.u.y * fb.length).toBeCloseTo(f0.zenith.y + f0.u.y * f0.length, 0);
  });

  it("a rotation turns the axis by its angle", () => {
    const a = 0.1;
    const f = toothFrame(applyToothEdit(out, { kind: "rotate", a }));
    const turned = Math.atan2(f0.u.x * f.u.y - f0.u.y * f.u.x, f0.u.x * f.u.x + f0.u.y * f.u.y);
    expect(turned).toBeCloseTo(a, 2);
  });

  it("a tiny width is limited, never inverted", () => {
    const f = toothFrame(applyToothEdit(out, { kind: "width", k: -3 }));
    expect(f.width).toBeGreaterThan(2);
  });

  it("mirrored: the twin moves the other way across the midline and turns the other way", () => {
    expect(mirrorToothEdit({ kind: "move", d: { x: 5, y: 2 } }, { x: 0, y: 1 })).toEqual({ kind: "move", d: { x: -5, y: 2 } });
    expect(mirrorToothEdit({ kind: "rotate", a: 0.2 }, { x: 0, y: 1 })).toEqual({ kind: "rotate", a: -0.2 });
    const next = editTooth(plan, 12, { kind: "move", d: { x: 4, y: 3 } }, true);
    const z12 = toothFrame(tooth(next, 12).outline).zenith;
    const z22 = toothFrame(tooth(next, 22).outline).zenith;
    const o12 = toothFrame(tooth(plan, 12).outline).zenith;
    const o22 = toothFrame(tooth(plan, 22).outline).zenith;
    expect(z12.x - o12.x).toBeCloseTo(4);
    expect(z22.x - o22.x).toBeCloseTo(-4);
    expect(z22.y - o22.y).toBeCloseTo(3);
    expect(tooth(next, 12).origin).toBe("hand");
    expect(tooth(next, 11)).toBe(tooth(plan, 11));
  });

  it("a symmetric proposal stays symmetric under a mirrored edit", () => {
    const next = editTooth(plan, 11, { kind: "width", k: 1.1 }, true);
    expect(toothFrame(tooth(next, 11).outline).width).toBeCloseTo(toothFrame(tooth(next, 21).outline).width, 1);
    const tilted = editTooth(plan, 13, { kind: "rotate", a: 0.15 }, true);
    const ax = midlineAxis(plan);
    expect(toothTiltDeg(toothFrame(tooth(tilted, 13).outline), ax)).toBeCloseTo(-toothTiltDeg(toothFrame(tooth(tilted, 23).outline), ax), 1);
  });
});

describe("the tilt of a lower tooth", () => {
  it("is 0 for a lower tooth standing upright, and the same turn has the same sign as on an upper tooth", () => {
    const axis = { x: 0, y: 1 };
    const frame = (u: { x: number; y: number }) => ({ ...toothFrame(tooth(plan, 11).outline), u });
    expect(toothTiltDeg(frame({ x: 0, y: 1 }), axis)).toBeCloseTo(0, 6);
    expect(toothTiltDeg(frame({ x: 0, y: -1 }), axis)).toBeCloseTo(0, 6);
    const a = (5 * Math.PI) / 180;
    // The same turn of the tooth (its long axis turned by `a`): an upper tooth's edge goes one way, a lower one's the other.
    const upper = toothTiltDeg(frame({ x: Math.sin(a), y: Math.cos(a) }), axis);
    const lower = toothTiltDeg(frame({ x: -Math.sin(a), y: -Math.cos(a) }), axis);
    expect(upper).toBeCloseTo(5, 6);
    expect(lower).toBeCloseTo(5, 6);
  });
});

describe("line and mouth edits", () => {
  it("moves one point or a whole line", () => {
    const p = moveLinePoint(plan, "midline", 0, { x: 1, y: 2 });
    expect(p.lines.find((l) => l.key === "midline")!.points[0]).toEqual({ x: 1, y: 2 });
    const q = moveLine(plan, "commissural", { x: 3, y: -1 });
    const before = plan.lines.find((l) => l.key === "commissural")!.points;
    const after = q.lines.find((l) => l.key === "commissural")!.points;
    expect(after[1]!.x - before[1]!.x).toBeCloseTo(3);
  });

  it("mouth: insert after an index, remove never below three", () => {
    const n = plan.mouthOpening.length;
    const a = insertMouthPoint(plan, 2, { x: 9, y: 9 });
    expect(a.mouthOpening).toHaveLength(n + 1);
    expect(a.mouthOpening[3]).toEqual({ x: 9, y: 9 });
    const tri: ViewPlan = { ...plan, mouthOpening: plan.mouthOpening.slice(0, 3) };
    expect(removeMouthPoint(tri, 0)).toBe(tri);
    expect(removeMouthPoint(a, 3).mouthOpening).toEqual(plan.mouthOpening);
  });
});
