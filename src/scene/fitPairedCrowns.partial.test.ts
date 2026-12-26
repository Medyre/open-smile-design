import { expect, it } from "vitest";
import type { Matrix3 } from "../core/frames";
import { EMPTY_PLAN, type Point, type ToothDesign, type ViewPlan } from "../core/view";
import { fitPairedCrowns } from "./fitPairedCrowns";
import { projectPairedDesign, type PairedPhoto } from "./pairedDesign";
import { toothFrame } from "./teeth2d";

/**
 * A retracted photograph in which the gingiva over the centrals is too pale to be told from
 * enamel: the centrals come with their contacts only, the left side with no necks, the left
 * canine not at all. The right lateral, canine and premolar are measured whole.
 */
const measured: Record<number, Partial<Record<"left" | "right" | "cervical" | "incisal", Point>>> = {
  14: { left: { x: 60, y: 110 }, right: { x: 90, y: 110 }, cervical: { x: 70, y: 74 }, incisal: { x: 82, y: 158 } },
  13: { left: { x: 90, y: 110 }, right: { x: 140, y: 118 }, cervical: { x: 105, y: 66 }, incisal: { x: 124, y: 154 } },
  12: { left: { x: 140, y: 118 }, right: { x: 198, y: 126 }, cervical: { x: 160, y: 72 }, incisal: { x: 180, y: 165 } },
  11: { left: { x: 198, y: 126 }, right: { x: 278, y: 126 } },
  21: { left: { x: 278, y: 126 }, right: { x: 360, y: 132 }, incisal: { x: 330, y: 170 } },
  22: { left: { x: 360, y: 132 }, right: { x: 417, y: 118 }, incisal: { x: 378, y: 165 } },
};
const observations = Object.entries(measured).flatMap(([fdi, marks]) =>
  Object.entries(marks).map(([feature, point]) => ({
    id: `observed-retracted-fdi-${fdi}-${feature}`, point: point!, origin: "detected" as const,
  })));

/** The portrait is small: a retracted pixel is 0.18 of a portrait pixel. */
const upper: Matrix3 = [0.18, 0, 167, 0, 0.18, 361, 0, 0, 1];
const photo = { url: "portrait", name: "portrait.jpg", widthPx: 423, heightPx: 514 };
const pair: PairedPhoto = {
  assetId: "retracted", photo: { url: "retracted", name: "retracted.jpg", widthPx: 567, heightPx: 298 },
  upper, lower: null, observations, manual: [],
};

/** What the portrait alone proposed: crowns a quarter too large and a little too high. */
const proposed = (fdi: number, x: number, width: number): ToothDesign => ({
  fdi, origin: "proposed",
  outline: [[-0.5, 0.1], [-0.4, 0.9], [0, 1], [0.4, 0.9], [0.5, 0.1], [0, 0]].map(([u, v]) => ({ x: x + u! * width, y: 366 + v! * 23 })),
});
const plan: ViewPlan = {
  ...EMPTY_PLAN, photo, treatmentFdis: [13, 12, 11, 21, 22, 23],
  teeth: [proposed(13, 183, 11), proposed(12, 194, 13), proposed(11, 207, 18), proposed(21, 225, 18), proposed(22, 238, 13), proposed(23, 249, 11)],
};

it("a row measured only in part is completed in the photograph's own scale, not mixed with the portrait's proposal", () => {
  const fitted = projectPairedDesign(fitPairedCrowns(plan, pair), pair);
  const frame = new Map(fitted.teeth.map((tooth) => [tooth.fdi, toothFrame(tooth.outline)]));
  const box = (fdi: number) => {
    const xs = fitted.teeth.find((tooth) => tooth.fdi === fdi)!.outline.map((p) => p.x);
    const ys = fitted.teeth.find((tooth) => tooth.fdi === fdi)!.outline.map((p) => p.y);
    return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
  };
  expect([...frame.keys()].sort()).toEqual([11, 12, 13, 21, 22, 23]);

  // The centrals take the width between their own contacts (80 and 82 px), not the proposal's 100.
  for (const fdi of [11, 21]) expect(frame.get(fdi)!.width).toBeGreaterThan(76), expect(frame.get(fdi)!.width).toBeLessThan(86);
  // They meet at the measured contact and stand between their measured neighbours.
  expect(box(11).right).toBeCloseTo(278, -1);
  expect(box(21).left).toBeCloseTo(278, -1);
  // The edge is the one that was seen; the neck, which was not, gives a central of natural proportion.
  expect(box(21).bottom).toBeGreaterThan(164);
  expect(box(21).bottom).toBeLessThan(178);
  for (const fdi of [11, 21]) {
    const { width, length } = frame.get(fdi)!;
    expect(width / length).toBeGreaterThan(0.7);
    expect(width / length).toBeLessThan(0.92);
  }
  // The laterals keep their measured width, and the unseen left canine mirrors the right one.
  expect(frame.get(12)!.width).toBeGreaterThan(50);
  expect(frame.get(12)!.width).toBeLessThan(64);
  expect(frame.get(23)!.width / frame.get(13)!.width).toBeGreaterThan(0.9);
  expect(frame.get(23)!.width / frame.get(13)!.width).toBeLessThan(1.1);
  // One row: each tooth begins where the one before it ends, on both sides of the midline.
  expect(Math.abs(box(12).right - box(11).left)).toBeLessThan(6);
  expect(Math.abs(box(22).left - box(21).right)).toBeLessThan(6);
  // The canine meets the lateral at the contact; it is no longer widened 8 % behind it, so the
  // drawn extremes of these form-less six-point outlines (which lie away from the contact) may part
  // by up to 4 % of a central's width.
  expect(box(13).right).toBeGreaterThan(box(12).left - 4);
  expect(box(23).left).toBeLessThan(box(22).right + 4);
});

it("uses a confirmed detail's outside canine edge only where its contacts were missing", () => {
  const canine = (x: number) => {
    const outline = Array.from({ length: 40 }, (_, i) => {
      const t = (2 * Math.PI * i) / 40;
      return { x: x + 24 * Math.sin(t), y: 115 - 43 * Math.cos(t) };
    });
    return { fdi: 23, outline, zenith: outline[0]!, mesialContact: outline[30]!, distalContact: outline[10]!,
      tip: outline[20]!, verdict: { usable: true, reason: "form" as const } };
  };
  const shown = (p: PairedPhoto) => projectPairedDesign(fitPairedCrowns(plan, p), p).teeth;
  const base = shown(pair);
  const edge = (row: readonly ToothDesign[]) => Math.max(...row.find(t => t.fdi === 23)!.outline.map(p => p.x));
  const ownCanines = [canine(edge(base) - 18)];
  const adjusted = shown({ ...pair, portraitFromDetail: upper, ownCanines });
  expect(edge(adjusted)).toBeGreaterThan(edge(base) + 1);
  expect(edge(adjusted)).toBeLessThan(edge(base) + 11);
  expect(adjusted.filter(t => t.fdi !== 23)).toEqual(base.filter(t => t.fdi !== 23));
  expect(shown({ ...pair, ownCanines })).toEqual(base);
  expect(shown({ ...pair, portraitFromDetail: upper, ownCanines: [canine(edge(base) + 50)] })).toEqual(base);
});
