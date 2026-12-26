import { beforeAll, describe, expect, it } from "vitest";
import {
  loadNaturalLibraryFromBuffers, NATURAL_LIBRARY_ID, naturalCrownForm, naturalSetOfFormId, resetNaturalLibraryCache,
  toNaturalCrownFormRecord, type NaturalLibraryMetadata,
} from ".";
import { NATURAL_SHAPE_FIELDS } from "./naturalLibrary";
import {
  AGE_KEY, ageShapeValues, CROWN_COLLECTIONS, defaultLineAngleTaper, LINE_TAPER_OF_TYPE, ageStageAt, getDefaultCrownParameters, morphDefaults, MORPH_FIELDS, naturalShapeOfFamily,
  SHAPE_EDITS_KEY, type CrownFdi, type CrownFormRecord,
} from "../teeth";
import { typeShares, typeWidthRatio } from "../teeth/morphology";
import { applyArchSurface, applyCrownCollection, firstCanines, morphArch, morphSingleTooth } from "../scene/designCrowns";
import { proposeDemoPlan } from "../scene/propose";
import { readLayoutSkeleton, resolveCrownSource } from "../scene/crownShape";
import type { Point, ToothDesign, ViewPlan } from "../core/view";

type ReadFile = (url: URL, encoding?: "utf8") => string & Uint8Array;

beforeAll(async () => {
  // The module's own scanned crowns, read from its public folder (Node's reader, without Node's types in this browser project).
  const fsModule = "node:fs";
  const { readFileSync } = (await import(/* @vite-ignore */ fsModule)) as { readFileSync: ReadFile };
  resetNaturalLibraryCache();
  const dir = new URL("../../public/libraries/natural/", import.meta.url);
  const meta = JSON.parse(readFileSync(new URL("library.json", dir), "utf8")) as NaturalLibraryMetadata;
  const stls: Record<number, ArrayBuffer> = {};
  for (const fdi of [21, 22, 23, 24, 25]) {
    const bytes = readFileSync(new URL(meta.teeth[String(fdi)]!.file, dir)) as Uint8Array;
    stls[fdi] = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  }
  loadNaturalLibraryFromBuffers(meta, stls);
});

/** The crown of a tooth with some of its shape set. */
function shaped(fdi: CrownFdi, params: Record<string, number> = {}) {
  const seed = naturalCrownForm(fdi)!;
  const record = toNaturalCrownFormRecord(seed);
  return naturalCrownForm(fdi, { ...record, params: { ...record.params, ...params } })!;
}

/** The outline's extent across at a height (share of its length from the neck), mesial and distal ends. */
function across(outline: readonly Point[], t: number): { lo: number; hi: number; width: number } {
  const ys = outline.map((p) => p.y), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const y = y0 + t * (y1 - y0);
  const xs: number[] = [];
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i]!, b = outline[(i + 1) % outline.length]!;
    if ((a.y - y) * (b.y - y) <= 0 && a.y !== b.y) xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
  }
  const lo = Math.min(...xs), hi = Math.max(...xs);
  return { lo, hi, width: hi - lo };
}
const greatestWidth = (outline: readonly Point[]) => Math.max(...outline.map((p) => p.x)) - Math.min(...outline.map((p) => p.x));
const share = (outline: readonly Point[], t: number) => across(outline, t).width / greatestWidth(outline);
/** Height of the outline at a place across (share of the half-width from the middle), its top crossing. */
function heightAt(outline: readonly Point[], xn: number): number {
  const xs = outline.map((p) => p.x), mid = (Math.min(...xs) + Math.max(...xs)) / 2, half = (Math.max(...xs) - Math.min(...xs)) / 2;
  const x = mid + xn * half;
  let best = -Infinity;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i]!, b = outline[(i + 1) % outline.length]!;
    if ((a.x - x) * (b.x - x) <= 0 && a.x !== b.x) best = Math.max(best, a.y + ((x - a.x) * (b.y - a.y)) / (b.x - a.x));
  }
  return best;
}
const top = (outline: readonly Point[]) => Math.max(...outline.map((p) => p.y));
/** Mesial is +x on the right side (quadrant 1) in the crown's own frame. */
const MESIAL_11 = 1 as const;

const demo = (): ViewPlan => proposeDemoPlan({ name: "demo.png", url: "blob:test", widthPx: 1200, heightPx: 900 });
const toothOf = (plan: ViewPlan, fdi: number) => plan.teeth.find((t) => t.fdi === fdi)!;

describe("one natural crown and its shape parameters", () => {
  it("leaves every crown as the library has it at the neutral values, written or not", () => {
    for (const fdi of [11, 12, 13, 14, 15, 21, 23, 25] as const) {
      const seed = naturalCrownForm(fdi)!;
      const record = toNaturalCrownFormRecord(seed);
      // A record of a crown not bent writes only what records held before.
      for (const key of MORPH_FIELDS) expect(record.params[key]).toBeUndefined();
      // The crown such a record gave before (sized to its record's rounded millimetres).
      const plain = naturalCrownForm(fdi, record)!;
      const explicit = naturalCrownForm(fdi, { ...record, params: { ...record.params, ...morphDefaults(fdi) } })!;
      expect(explicit.vertices.flat()).toEqual(plain.vertices.flat());
      expect(explicit.outline).toEqual(plain.outline);
    }
  });

  it("opens a project saved before the parameters, and its row is drawn as it was", () => {
    const plan = demo();
    // Such a record holds the five older controls and the optics only.
    const old = JSON.parse(JSON.stringify(plan)) as ViewPlan;
    for (const tooth of old.teeth) for (const key of [...MORPH_FIELDS, AGE_KEY, SHAPE_EDITS_KEY]) expect(tooth.form!.params[key]).toBeUndefined();
    for (const tooth of old.teeth) {
      const before = resolveCrownSource(toothOf(plan, tooth.fdi))!;
      const after = resolveCrownSource(tooth)!;
      expect(after.key).toBe(before.key);
      expect(after.vertices).toEqual(before.vertices);
    }
    // An edit of something else leaves its shape alone.
    const wider = morphArch(old, { widthFactor: 1.02 });
    for (const tooth of wider.teeth) for (const key of MORPH_FIELDS) expect(tooth.form!.params[key]).toBeUndefined();
  });

  it("reserves the softer cusp for a new row, once, and leaves wear editable", () => {
    const original = demo();
    const initial = firstCanines(original);
    expect(firstCanines(initial)).toBe(initial);
    for (const t of original.teeth) {
      const next = toothOf(initial, t.fdi);
      if (t.fdi === 13 || t.fdi === 23) {
        expect(t.form!.params.wear).toBeUndefined();
        expect(next.form!.params.wear).toBeGreaterThan(0);
        expect(next.form!.params[SHAPE_EDITS_KEY]).toBe(0);
        expect(next.outline).not.toEqual(t.outline);
      } else expect(next).toBe(t);
    }
    const edited = morphArch(initial, { wear: 0 });
    expect(toothOf(edited, 13).form!.params.wear).toBe(0);
    expect(firstCanines(edited)).toBe(edited);
  });

  it("tells every value apart in the keys of the geometry caches", () => {
    const base = toothOf(demo(), 13);
    const keys = new Set<string>();
    for (const params of <Record<string, number>[]>[{}, { wear: 0.5 }, { wear: 0.6 }, { shapeTri: 1 }, { cuspAngleDeg: 130 }, { edgeCurvature: 0.4 }, { mdAsymmetry: 0.5 }]) {
      keys.add(resolveCrownSource({ ...base, form: { ...base.form!, params: { ...base.form!.params, ...params } } })!.key);
    }
    expect(keys.size).toBe(7);
    for (const field of MORPH_FIELDS) expect(NATURAL_SHAPE_FIELDS).toContain(field);
  });

  it("makes a crown oval, rectangular or triangular, and mixes them", () => {
    const neutral = shaped(11).outline, oval = shaped(11, { shapeOval: 1 }).outline;
    const rect = shaped(11, { shapeRect: 1 }).outline, tri = shaped(11, { shapeTri: 1 }).outline;
    // Triangular: the narrowest neck; rectangular: the widest.
    expect(share(tri, 0.15)).toBeLessThan(share(neutral, 0.15) - 0.03);
    expect(share(rect, 0.15)).toBeGreaterThan(share(neutral, 0.15) + 0.02);
    // Oval: incisal angles rounded off; rectangular and triangular keep a wider edge.
    expect(share(oval, 0.95)).toBeLessThan(share(neutral, 0.95) - 0.03);
    expect(share(rect, 0.95)).toBeGreaterThan(share(oval, 0.95) + 0.05);
    expect(share(tri, 0.95)).toBeGreaterThan(share(oval, 0.95) + 0.05);
    // A half-and-half mix lies between its two types.
    const mix = shaped(11, { shapeOval: 0.5, shapeTri: 0.5 }).outline;
    expect(share(mix, 0.15)).toBeGreaterThan(share(tri, 0.15));
    expect(share(mix, 0.15)).toBeLessThan(share(oval, 0.15) + 1e-6);
    // Weights above one in total are shares.
    expect(typeWidthRatio(typeShares({ shapeOval: 2, shapeTri: 2 }), 0.2)).toBeCloseTo(typeWidthRatio(typeShares({ shapeOval: 0.5, shapeTri: 0.5 }), 0.2), 9);
    // The families of the parametric crowns name the types.
    expect(naturalShapeOfFamily("ovoid")).toEqual({ shapeOval: 1, shapeRect: 0, shapeTri: 0 });
    expect(naturalShapeOfFamily("square", { family: "tapered", weight: 0.25 })).toEqual({ shapeOval: 0, shapeRect: 0.75, shapeTri: 0.25 });
    // And bend the side teeth too: a triangular canine is narrower at its neck.
    expect(share(shaped(13, { shapeTri: 1 }).outline, 0.12)).toBeLessThan(share(shaped(13).outline, 0.12));
  });

  it("narrows or widens the neck and moves the greatest width", () => {
    const at = (v: Record<string, number>) => share(shaped(12, v).outline, 0.12);
    expect(at({ cervicalWidthRatio: 0.55 })).toBeLessThan(at({}) - 0.03);
    expect(at({ cervicalWidthRatio: 0.9 })).toBeGreaterThan(at({}) + 0.03);
    // A greatest width set higher: the crown wider near its edge than near its middle.
    const high = shaped(11, { maxWidthPosition: 0.88 }).outline, low = shaped(11, { maxWidthPosition: 0.45 }).outline;
    expect(share(high, 0.85) - share(high, 0.45)).toBeGreaterThan(share(low, 0.85) - share(low, 0.45) + 0.03);
  });

  it("bows the incisal edge, scallops it over the lobes, and grinds it flat", () => {
    const edgeDrop = (o: readonly Point[]) => heightAt(o, 0) - (heightAt(o, -0.75) + heightAt(o, 0.75)) / 2;
    const flat = edgeDrop(shaped(11).outline);
    expect(edgeDrop(shaped(11, { edgeCurvature: 1 }).outline)).toBeGreaterThan(flat + 0.2);
    expect(edgeDrop(shaped(11, { edgeCurvature: -1 }).outline)).toBeLessThan(flat - 0.2);
    // Lobes: the edge lower between them (a third of the half-width out) than on them.
    const notchDepth = (o: readonly Point[]) => (heightAt(o, 0) + heightAt(o, 0.62)) / 2 - heightAt(o, 0.33);
    expect(notchDepth(shaped(11, { edgeIrregularity: 1 }).outline)).toBeGreaterThan(notchDepth(shaped(11).outline) + 0.12);
    // Wear takes off the top of the edge and the lobes with it.
    const worn = shaped(11, { edgeIrregularity: 1, wear: 1 });
    expect(top(worn.outline)).toBeLessThan(top(shaped(11, { edgeIrregularity: 1 }).outline) - 0.5);
    expect(notchDepth(worn.outline)).toBeLessThan(notchDepth(shaped(11, { edgeIrregularity: 1 }).outline) * 0.5);
  });

  it("grinds a facet on the canine's cusp and opens or closes a premolar's cusp", () => {
    // A worn cusp is flat: across a little below its top it is wide.
    const facet = (o: readonly Point[]) => across(o, 0.97).width / greatestWidth(o);
    expect(facet(shaped(13, { wear: 1 }).outline)).toBeGreaterThan(facet(shaped(13).outline) + 0.1);
    expect(top(shaped(13, { wear: 1 }).outline)).toBeLessThan(top(shaped(13).outline) - 0.6);
    // An open cusp stands lower over its shoulders, a closed one higher.
    for (const fdi of [14, 15] as const) {
      const h = (v: Record<string, number>) => top(shaped(fdi, v).outline);
      expect(h({ cuspAngleDeg: 150 })).toBeLessThan(h({}) - 0.3);
      expect(h({ cuspAngleDeg: 95 })).toBeGreaterThan(h({}) + 0.3);
    }
    // The tip moved distally (on 14, the left of its own frame is distal on the right side).
    const tipX = (o: readonly Point[]) => o.reduce((b, p) => (p.y > b.y ? p : b)).x;
    expect(tipX(shaped(14, { cuspTipShift: -0.1 }).outline)).toBeLessThan(tipX(shaped(14).outline) - 0.2);
    // On the other side too (distal there is the right of its own frame): the field is mesial positive on both.
    expect(tipX(shaped(24, { cuspTipShift: -0.1 }).outline)).toBeGreaterThan(tipX(shaped(24).outline) + 0.2);
    expect(tipX(shaped(24, { cuspTipShift: -0.1 }).outline)).toBeCloseTo(-tipX(shaped(14, { cuspTipShift: -0.1 }).outline), 6);
    // An incisor has no cusp to open.
    expect(shaped(11, { cuspAngleDeg: 150 }).vertices).toEqual(shaped(11).vertices);
  });

  it("rounds or squares each incisal angle on its own, and lowers the distal side with the asymmetry", () => {
    // The corner's reach: how far out and up the outline gets towards it.
    const reach = (o: readonly Point[], side: number) => Math.max(...o.map((p) => side * p.x + p.y));
    const n = shaped(11).outline;
    const roundM = shaped(11, { mesialAngleRadius: 0.25 }).outline;
    expect(reach(roundM, MESIAL_11)).toBeLessThan(reach(n, MESIAL_11) - 0.3);
    expect(reach(roundM, -MESIAL_11)).toBeCloseTo(reach(n, -MESIAL_11), 1);
    const roundD = shaped(11, { distalAngleRadius: 0.28 }).outline;
    expect(reach(roundD, -MESIAL_11)).toBeLessThan(reach(n, -MESIAL_11) - 0.2);
    const square = shaped(12, { mesialAngleRadius: 0, distalAngleRadius: 0 }).outline;
    expect(reach(square, -MESIAL_11)).toBeGreaterThan(reach(shaped(12).outline, -MESIAL_11) + 0.1);
    // More asymmetry: the distal end of the edge lower than the mesial.
    const tilt = (o: readonly Point[]) => heightAt(o, 0.7 * MESIAL_11) - heightAt(o, -0.7 * MESIAL_11);
    expect(tilt(shaped(11, { mdAsymmetry: 1 }).outline)).toBeGreaterThan(tilt(n) + 0.25);
    expect(tilt(shaped(11, { mdAsymmetry: 0 }).outline)).toBeLessThan(tilt(n) - 0.1);
  });

  it("keeps the mesh whole at the limits: no lost or flipped triangles", () => {
    const volume = (form: ReturnType<typeof shaped>) => form.triangles.reduce((s, [a, b, c]) => {
      const [p, q, r] = [form.vertices[a]!, form.vertices[b]!, form.vertices[c]!];
      return s + p[0] * (q[1] * r[2] - q[2] * r[1]) + p[1] * (q[2] * r[0] - q[0] * r[2]) + p[2] * (q[0] * r[1] - q[1] * r[0]);
    }, 0);
    const extremes: Record<string, number>[] = [
      { shapeOval: 1, edgeCurvature: 1, edgeIrregularity: 1, mesialAngleRadius: 0.3, distalAngleRadius: 0.3 },
      { shapeRect: 1, edgeCurvature: -1, mesialAngleRadius: 0, distalAngleRadius: 0, wear: 1, mdAsymmetry: 0 },
      { shapeTri: 1, cervicalWidthRatio: 0.5, maxWidthPosition: 0.9, mdAsymmetry: 1, cuspAngleDeg: 80, cuspTipShift: 0.15 },
      { cervicalWidthRatio: 0.95, maxWidthPosition: 0.4, cuspAngleDeg: 160, cuspTipShift: -0.15, wear: 1 },
    ];
    for (const fdi of [11, 12, 13, 14, 15] as const) {
      const v0 = volume(naturalCrownForm(fdi)!);
      for (const params of extremes) {
        const form = shaped(fdi, params);
        expect(form.vertices.flat().every(Number.isFinite)).toBe(true);
        const v = volume(form);
        expect(Math.sign(v)).toBe(Math.sign(v0));
        expect(Math.abs(v) / Math.abs(v0)).toBeGreaterThan(0.6);
      }
    }
    // A value outside its range is no crown.
    const record = toNaturalCrownFormRecord(naturalCrownForm(11)!);
    expect(naturalCrownForm(11, { ...record, params: { ...record.params, edgeCurvature: 2 } })).toBeNull();
  });
});

describe("the parameters on the design", () => {
  it("sets a shape on the row and keeps the twin a mirror image", () => {
    const plan = demo();
    const tri = morphArch(plan, naturalShapeOfFamily("tapered"));
    for (const fdi of [11, 21, 12, 13, 14]) {
      expect(toothOf(tri, fdi).form!.params.shapeTri).toBe(1);
      expect(toothOf(tri, fdi).outline).not.toEqual(toothOf(plan, fdi).outline);
    }
    const a = naturalCrownForm(11, toothOf(tri, 11).form!)!, b = naturalCrownForm(21, toothOf(tri, 21).form!)!;
    for (let i = 0; i < a.vertices.length; i += 13) expect(a.vertices[i]![0]).toBeCloseTo(-b.vertices[i]![0], 8);
    // Saved and opened again, it is the same crown.
    const reopened = JSON.parse(JSON.stringify(toothOf(tri, 11))) as ToothDesign;
    expect(resolveCrownSource(reopened)!.vertices).toEqual(resolveCrownSource(toothOf(tri, 11))!.vertices);
  });

  it("moves the contacts a crown names, with its neighbour, and parts them with the asymmetry", () => {
    const plan = demo();
    const skel = (p: ViewPlan, fdi: number) => readLayoutSkeleton(toothOf(p, fdi))!;
    const moved = morphSingleTooth(plan, 11, { distalContactTop: 0.5 });
    // Higher up the crown (further from the edge): a smaller share of the box from the zenith.
    expect(skel(moved, 11).distalContact.y).toBeLessThan(skel(plan, 11).distalContact.y - 0.03);
    // The lateral meets it at the level the two share.
    expect(skel(moved, 12).mesialContact.y).not.toBeCloseTo(skel(plan, 12).mesialContact.y, 3);
    const parted = morphSingleTooth(plan, 12, { mdAsymmetry: 1 });
    const gap = (p: ViewPlan) => skel(p, 12).mesialContact.y - skel(p, 12).distalContact.y;
    expect(gap(parted)).toBeGreaterThan(gap(plan) + 0.005);
  });

  it("leaves every tooth where it stands however often its shape changes", () => {
    const plan = demo();
    const box = (p: ViewPlan, fdi: number) => {
      const xs = toothOf(p, fdi).outline.map((q) => q.x), ys = toothOf(p, fdi).outline.map((q) => q.y);
      return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    };
    // The age there and back, each tooth by itself as the Form window sets it, and the wear on the row.
    let aged = morphArch(plan, { age: 0.5 }), worn = plan;
    const settled = aged;
    for (let i = 0; i < 8; i++) {
      aged = aged.teeth.map((t) => t.fdi).reduce((working, fdi) => morphSingleTooth(working, fdi, { age: i % 2 ? 0.5 : 0.6 }), aged);
      worn = morphArch(worn, { wear: i % 2 ? 0 : 0.2 });
    }
    for (const fdi of [11, 12, 13, 14, 15, 23, 24, 25]) {
      const width = box(plan, fdi)[1]! - box(plan, fdi)[0]!;
      for (let k = 0; k < 4; k++) {
        expect(Math.abs(box(aged, fdi)[k]! - box(settled, fdi)[k]!), `age ${fdi}`).toBeLessThan(0.01 * width);
        expect(Math.abs(box(worn, fdi)[k]! - box(plan, fdi)[k]!), `wear ${fdi}`).toBeLessThan(0.01 * width);
      }
    }
  });

  it("sets the age on every tooth without undoing what a hand set", () => {
    const plan = demo();
    const handSet = morphArch(morphSingleTooth(plan, 11, { edgeCurvature: 0.3 }), { incisalRoundness: 0.8 });
    const older = morphArch(handSet, { age: 1 });
    const t11 = toothOf(older, 11).form!.params, t21 = toothOf(older, 21).form!.params, t13 = toothOf(older, 13).form!.params;
    expect(t11[AGE_KEY]).toBe(1);
    expect(t11.edgeCurvature).toBe(0.3);
    expect(t21.edgeCurvature).toBeCloseTo(ageStageAt(1).edgeCurvature, 9);
    expect(t11.incisalRoundness).toBe(0.8);
    expect(t13.wear).toBeCloseTo(ageStageAt(1).wear, 9);
    expect(t13.shapeRect).toBeCloseTo(0.7, 9);
    // The other way, and back: the age writes, the hand's values stay.
    const young = morphArch(older, { age: 0 });
    expect(toothOf(young, 13).form!.params.wear).toBe(0);
    expect(toothOf(young, 21).form!.params.edgeIrregularity).toBeCloseTo(ageStageAt(0).edgeIrregularity, 9);
    expect(toothOf(young, 13).form!.params.edgeIrregularity ?? 0).toBe(0);
    expect(toothOf(young, 11).form!.params.edgeCurvature).toBe(0.3);
    // An older file has no mask: a control off its class's default is the hand's.
    const legacy = demo();
    const t = toothOf(legacy, 12);
    const edited: ToothDesign = { ...t, form: { ...t.form!, params: { ...t.form!.params, incisalRoundness: 0.9 } } as CrownFormRecord };
    const aged = morphArch({ ...legacy, teeth: legacy.teeth.map((x) => (x.fdi === 12 ? edited : x)) }, { age: 1 });
    expect(toothOf(aged, 12).form!.params.incisalRoundness).toBe(0.9);
    expect(toothOf(aged, 12).form!.params.labialConvexity).toBeCloseTo(ageShapeValues(1, 12, getDefaultCrownParameters(12)).labialConvexity!, 9);
    expect(toothOf(aged, 12).form!.params.wear).toBeCloseTo(0.8, 9);
  });

  it("leaves a parametric crown alone under the finer natural shape", () => {
    const parametric = applyCrownCollection(demo(), CROWN_COLLECTIONS[0]!);
    expect(morphArch(parametric, { age: 1 })).toBe(parametric);
    expect(morphArch(parametric, { wear: 1, shapeTri: 1 })).toBe(parametric);
  });

  it("puts the age between its three stages, its surface with it", () => {
    expect(ageStageAt(0.25).wear).toBeCloseTo((ageStageAt(0).wear + ageStageAt(0.5).wear) / 2, 9);
    expect(ageStageAt(0.75).edgeCurvature).toBeCloseTo((ageStageAt(0.5).edgeCurvature + ageStageAt(1).edgeCurvature) / 2, 9);
    expect(ageStageAt(0.5).type).toEqual({ shapeOval: 0, shapeRect: 0, shapeTri: 0 });
    expect(ageStageAt(0.25).optics.microTexture).toBeCloseTo((ageStageAt(0).optics.microTexture! + ageStageAt(0.5).optics.microTexture!) / 2, 9);
    // Young: narrow soft line angles, marked lobes and perikymata (a broken highlight); older: wide crisp lines, a
    // smooth polished face (one whole highlight).
    const [young, older] = [ageStageAt(0).optics, ageStageAt(1).optics];
    expect(young.lineAngleWidth!).toBeLessThan(older.lineAngleWidth!);
    expect(young.lineAngleSharpness!).toBeLessThan(older.lineAngleSharpness!);
    expect(young.microTexture!).toBeGreaterThan(older.microTexture! * 5);
    expect(young.lobeRelief!).toBeGreaterThan(older.lobeRelief! * 5);
    expect(young.gloss!).toBeLessThan(older.gloss!);
    // The adult stage is the surface a design starts with.
    expect(ageStageAt(0.5).optics).toMatchObject({ lineAngleWidth: 0.5, lineAngleSharpness: 0.5, lobeRelief: 0.32, microTexture: 0.26 });
  });

  it("writes the age's surface on every tooth but where a hand set it", () => {
    const plan = applyArchSurface(demo(), { microTexture: 0.9 }, 21);
    const older = morphArch(plan, { age: 1 });
    expect(toothOf(older, 11).form!.params.microTexture).toBeCloseTo(ageStageAt(1).optics.microTexture!, 9);
    expect(toothOf(older, 11).form!.params.lineAngleSharpness).toBeCloseTo(ageStageAt(1).optics.lineAngleSharpness!, 9);
    expect(toothOf(older, 21).form!.params.microTexture).toBe(0.9);
  });

  it("gives the age its colour: a young crown pale at the neck with three white-tipped mamelons and a halo, an adult's amber mamelons with spikes, an older one's chromatic neck, its enamel alone at the sides, a worn rim and a crack", () => {
    const [young, adult, older] = [ageStageAt(0).optics, ageStageAt(0.5).optics, ageStageAt(1).optics];
    expect(young.cervicalChroma!).toBeLessThan(adult.cervicalChroma!);
    expect(adult.cervicalChroma!).toBeLessThan(older.cervicalChroma!);
    expect(young.cervicalLightness!).toBeGreaterThan(older.cervicalLightness!);
    expect(older.incisalLightness!).toBeLessThan(0);
    expect([young.opalescenceType, adult.opalescenceType, older.opalescenceType]).toEqual([1, 1, 5]);
    // Between the adult and the older stage the tongues between the mamelons give way to the band, then to the sides;
    // never a form that is no longer offered.
    expect([0.6, 0.85, 0.95].map((age) => ageStageAt(age).optics.opalescenceType)).toEqual([1, 4, 5]);
    for (let age = 0; age <= 1; age += 0.05) expect([1, 4, 5], `at ${age}`).toContain(ageStageAt(age).optics.opalescenceType);
    expect(young.mamelonTint!).toBeGreaterThan(0);
    expect(adult.mamelonTint!).toBeLessThan(0);
    expect(young.halo!).toBeGreaterThan(0);
    expect(adult.haloSpikes!).toBeGreaterThan(young.haloSpikes!);
    expect(older.halo).toBe(0);
    expect(older.wornRim!).toBeGreaterThan(0);
    expect(young.wornRim).toBe(0);
    expect(young.intensive!).toBeGreaterThan(0);
    expect(older.cracks!).toBeGreaterThanOrEqual(1);
    expect(older.crackTint!).toBeLessThan(0);
    // A kind or a count between the stages is the nearer stage's, never a fraction.
    for (const age of [0.1, 0.3, 0.6, 0.85]) {
      const o = ageStageAt(age).optics;
      for (const key of ["opalescenceType", "intensiveShape", "cracks"]) expect(Number.isInteger(o[key]), `${key} at ${age}`).toBe(true);
    }
  });

  it("writes the age's colour on every tooth but where a hand set it", () => {
    const plan = applyArchSurface(applyArchSurface(demo(), { opalescenceType: 4, halo: 0.9 }, 21), { cervicalChroma: 0.2 });
    const older = morphArch(plan, { age: 1 });
    expect(toothOf(older, 11).form!.params.opalescenceType).toBe(5);
    expect(toothOf(older, 11).form!.params.wornRim).toBeCloseTo(ageStageAt(1).optics.wornRim!, 9);
    expect(toothOf(older, 21).form!.params.opalescenceType).toBe(4);
    expect(toothOf(older, 21).form!.params.halo).toBe(0.9);
    // Set on the whole row by hand, it stays on every tooth.
    for (const fdi of [11, 21, 13]) expect(toothOf(older, fdi).form!.params.cervicalChroma, String(fdi)).toBe(0.2);
    // Younger again: still the hand's.
    const young = morphArch(older, { age: 0 });
    expect(toothOf(young, 21).form!.params.halo).toBe(0.9);
    expect(toothOf(young, 11).form!.params.opalescenceType).toBe(1);
  });

  it("gives the line angles' course from the shape type, the library's own converging a little", () => {
    expect(defaultLineAngleTaper(undefined)).toBe(LINE_TAPER_OF_TYPE.library);
    expect(defaultLineAngleTaper({ shapeTri: 1 })).toBe(LINE_TAPER_OF_TYPE.tri);
    expect(defaultLineAngleTaper({ shapeOval: 1 })).toBeLessThan(0);
    expect(Math.abs(defaultLineAngleTaper({ shapeRect: 1 }))).toBeLessThan(0.1);
    expect(defaultLineAngleTaper({ shapeTri: 0.5 })).toBeCloseTo((LINE_TAPER_OF_TYPE.tri + LINE_TAPER_OF_TYPE.library) / 2, 9);
    // The age's types carry it: a young crown's lines bow out, an older one's run nearer parallel than an adult's.
    const tapers = [0, 0.5, 1].map((age) => defaultLineAngleTaper(ageStageAt(age).type));
    expect(tapers[0]!).toBeLessThan(0);
    expect(tapers[2]!).toBeLessThan(tapers[1]!);
  });

  it("draws every tooth from one built-in set unless a design names another", () => {
    const plan = demo();
    for (const tooth of plan.teeth) expect(naturalSetOfFormId(tooth.form!.id)).toBe(NATURAL_LIBRARY_ID);
  });
});
