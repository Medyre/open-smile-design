import { beforeAll, describe, expect, it } from "vitest";
import type { ToothDesign, ViewPlan } from "../core/view";
import { loadNaturalLibraryFromBuffers, resetNaturalLibraryCache, type NaturalLibraryMetadata } from "../library";
import { morphArch, morphSingleTooth } from "../scene/designCrowns";
import { proposeDemoPlan } from "../scene/propose";
import { CLASS_MORPH, MORPH_RANGES, naturalShapeOfFamily } from "../teeth/morphology";
import {
  ageOf, ageProposal, ageWord, cornerPatch, cornerPresetOf, fieldPatch, fieldReaches, formValueOf, shapeFamilyOf, spreadValue,
} from "./formParameters";

type ReadFile = (url: URL, encoding?: "utf8") => string & Uint8Array;

beforeAll(async () => {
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

const demo = (): ViewPlan => proposeDemoPlan({ name: "demo.png", url: "blob:test", widthPx: 1200, heightPx: 900 });
const toothOf = (plan: ViewPlan, fdi: number) => plan.teeth.find((t) => t.fdi === fdi)!;
/** Every tooth of the row given its own patch, as the Form window does with the whole row. */
const eachTooth = (plan: ViewPlan, patchOf: (t: ToothDesign) => Record<string, number> | null) =>
  plan.teeth.reduce((working, t) => {
    const patch = patchOf(t);
    return patch ? morphSingleTooth(working, t.fdi, patch) : working;
  }, plan);

describe("Teeth › Form values", () => {
  it("spreads a value as the field asks: the same, by as much, or by as many times", () => {
    expect(spreadValue("wear", 0.2, 0.6, 0.1)).toBe(0.6);
    expect(spreadValue("cervicalWidthRatio", 0.65, 0.6, 0.74)).toBeCloseTo(0.69, 9);
    expect(spreadValue("distalAngleRadius", 0.1, 0.2, 0.2)).toBeCloseTo(0.3, 9);
    // Held in the field's range.
    expect(spreadValue("cervicalWidthRatio", 0.65, 0.5, 0.52)).toBe(MORPH_RANGES.cervicalWidthRatio[0]);
    expect(spreadValue("edgeCurvature", 0, 3, 0)).toBe(1);
  });

  it("a cusp's numbers reach a canine and a premolar, an edge's lobes an incisor", () => {
    expect(fieldReaches("cuspAngleDeg", 11)).toBe(false);
    expect(fieldReaches("cuspAngleDeg", 13)).toBe(true);
    expect(fieldReaches("edgeIrregularity", 14)).toBe(false);
    expect(fieldPatch("cuspTipShift", 0, 0.1)(toothOf(demo(), 21))).toBeNull();
  });

  it("a row made narrower at the neck keeps the lateral's neck wider than the central's", () => {
    const plan = demo();
    const from = formValueOf(toothOf(plan, 11), "cervicalWidthRatio");
    const lateralBefore = formValueOf(toothOf(plan, 12), "cervicalWidthRatio");
    const narrower = eachTooth(plan, fieldPatch("cervicalWidthRatio", from, from - 0.05));
    expect(formValueOf(toothOf(narrower, 11), "cervicalWidthRatio")).toBeCloseTo(from - 0.05, 9);
    expect(formValueOf(toothOf(narrower, 12), "cervicalWidthRatio")).toBeCloseTo(lateralBefore - 0.05, 9);
    expect(toothOf(narrower, 11).outline).not.toEqual(toothOf(plan, 11).outline);
  });

  it("reads the incisal angles' preset back from each class's own radii", () => {
    const plan = demo();
    expect(cornerPresetOf(toothOf(plan, 12))).toBe("natural");
    for (const preset of ["crisp", "soft"] as const) {
      const set = eachTooth(plan, cornerPatch(preset));
      for (const fdi of [11, 12, 13]) expect(cornerPresetOf(toothOf(set, fdi))).toBe(preset);
    }
    // Square angles are the class's own made smaller, not one radius for every tooth.
    const crisp = eachTooth(plan, cornerPatch("crisp"));
    expect(formValueOf(toothOf(crisp, 12), "distalAngleRadius")).toBeCloseTo(CLASS_MORPH.lateral.distalAngleRadius * 0.35, 9);
  });

  it("names the shape type a crown mostly is, and none for the library's own", () => {
    const plan = demo();
    expect(shapeFamilyOf(toothOf(plan, 11))).toBeNull();
    expect(shapeFamilyOf(toothOf(morphArch(plan, naturalShapeOfFamily("square")), 11))).toBe("square");
    // The age gives its type where no hand set one.
    expect(shapeFamilyOf(toothOf(morphArch(plan, { age: 0 }), 21))).toBe("ovoid");
    expect(shapeFamilyOf(toothOf(morphArch(morphArch(plan, naturalShapeOfFamily("tapered")), { age: 0 }), 21))).toBe("tapered");
  });

  it("reads a contact no hand set where the outline has it, and one set as it was set", () => {
    const plan = demo();
    const free = formValueOf(toothOf(plan, 11), "distalContactTop");
    expect(free).toBeGreaterThan(MORPH_RANGES.distalContactTop[0]);
    expect(free).toBeLessThan(MORPH_RANGES.distalContactTop[1]);
    expect(formValueOf(toothOf(morphSingleTooth(plan, 11, { distalContactTop: 0.5 }), 11), "distalContactTop")).toBe(0.5);
  });

  it("an age no one set is an adult's", () => {
    const plan = demo();
    expect(ageOf(toothOf(plan, 11))).toBe(0.5);
    expect(ageWord(ageOf(toothOf(plan, 11)))).toBe("Adult");
    expect(ageOf(toothOf(morphArch(plan, { age: 0.1 }), 11))).toBe(0.1);
    expect(ageWord(0.1)).toBe("Young");
    expect(ageWord(0.9)).toBe("Older");
    // The notch: the library crown's own until an age is given, then the age's.
    expect(ageProposal(toothOf(plan, 13), "wear")).toBe(0);
    expect(ageProposal(toothOf(morphArch(plan, { age: 1 }), 13), "wear")).toBeCloseTo(0.8, 9);
    expect(ageProposal(toothOf(plan, 13), "mesialContactTop")).toBeUndefined();
  });
});
