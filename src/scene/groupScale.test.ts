import { expect, it } from "vitest";
import type { ToothDesign, ViewPlan } from "../core/view";
import { CROWN_COLLECTIONS, createCollectionCrownForm, toCrownFormRecord, type CrownFdi } from "../teeth";
import { regenerateRow } from "./crownSkeleton";
import { groupBox, groupHandles, scaleGroup } from "./groupScale";
import { toothFrame, toothOutline } from "./teeth2d";
import { buildTargets, hitTest } from "./targets";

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
    return { fdi, origin: "proposed", state: "designed", outline: toothOutline(fdi, { zenith, width, length: LENGTH[fdi]!, tilt: 0 }),
      form: toCrownFormRecord(createCollectionCrownForm(fdi, collection), { collection }) };
  });
  return { photo: { url: "", name: "p", widthPx: 800, heightPx: 600 }, lines: [], mouthOpening: [], teeth: regenerateRow(teeth, { join: true }), mmPerPx: 0.1, scaleApproximate: false };
}
const centre = (p: ViewPlan, fdi: number) => toothFrame(p.teeth.find((t) => t.fdi === fdi)!.outline).centre;
const width = (p: ViewPlan, fdi: number) => toothFrame(p.teeth.find((t) => t.fdi === fdi)!.outline).width;
const length = (p: ViewPlan, fdi: number) => toothFrame(p.teeth.find((t) => t.fdi === fdi)!.outline).length;

it("a corner scales the chosen teeth and the spaces between them by one factor, the opposite corner staying", () => {
  const before = plan(), group = [12, 11, 21, 22];
  const box = groupBox(before, group)!;
  const se = groupHandles(box).find((h) => h.role === "se")!;
  // the hand moves the corner 10 % farther from the corner that stays
  // the corner that stays: the gum side, at the midline
  const stays = { x: box.midB!, y: box.aMin };
  const { plan: after, ka, kb } = scaleGroup(before, group, "se", { x: (se.at.x - stays.x) * 0.1, y: (se.at.y - stays.y) * 0.1 });
  expect(ka).toBeCloseTo(1.1, 3);
  expect(kb).toBeCloseTo(1.1, 3);
  for (const fdi of group) {
    expect(width(after, fdi) / width(before, fdi)).toBeCloseTo(1.1, 2);
    expect(length(after, fdi) / length(before, fdi)).toBeCloseTo(1.1, 2);
  }
  // the spaces: the distance between the centrals' and the laterals' middles grows by the same factor
  const span = (p: ViewPlan) => centre(p, 22).x - centre(p, 12).x;
  expect(span(after) / span(before)).toBeCloseTo(1.1, 2);
  // the gum side stays, and with both centrals chosen the midline between them stays too
  const after2 = groupBox(after, group)!;
  expect(after2.aMin).toBeCloseTo(box.aMin, 1);
  expect(after2.midB).toBeCloseTo(box.midB!, 1);
  expect(after2.bMax - after2.bMin).toBeCloseTo((box.bMax - box.bMin) * 1.1, 0);
  // teeth outside the group are untouched
  for (const fdi of [13, 23]) expect(after.teeth.find((t) => t.fdi === fdi)).toBe(before.teeth.find((t) => t.fdi === fdi));
});

it("a side scales across the row only, the teeth keeping their length", () => {
  const before = plan(), group = [13, 12, 11];
  const box = groupBox(before, group)!;
  // the right side pulled out by a tenth of the frame's width (the midline straight down: across is x)
  const { plan: after, ka, kb } = scaleGroup(before, group, "e", { x: (box.bMax - box.bMin) * 0.1, y: 0 });
  expect(ka).toBe(1);
  expect(kb).toBeCloseTo(1.1, 3);
  for (const fdi of group) expect(length(after, fdi)).toBeCloseTo(length(before, fdi), 0);
  expect(width(after, 11) / width(before, 11)).toBeCloseTo(1.1, 1);
  // without both centrals the opposite side stays
  expect(groupBox(after, group)!.bMin).toBeCloseTo(box.bMin, 0);
});

it("the frame's handles are offered in the Teeth stage only when several teeth are chosen, and win over the teeth", () => {
  const p = plan(), cam = { s: 1, x: 0, y: 0 }, view = { w: 800, h: 600 };
  const none = buildTargets({ plan: p, tool: "teeth", cam, selectedTooth: 11, split: null, view });
  expect(none.some((t) => t.kind === "group-handle")).toBe(false);
  const some = buildTargets({ plan: p, tool: "teeth", cam, selectedTooth: 11, split: null, view, group: [11, 21] });
  const handles = some.filter((t) => t.kind === "group-handle");
  expect(handles).toHaveLength(8);
  const se = handles.find((t) => t.kind === "group-handle" && t.role === "se")!;
  expect(hitTest(some, (se as { at: { x: number; y: number } }).at)?.id).toBe("group:se");
});
