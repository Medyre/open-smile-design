import { expect, it } from "vitest";
import type { ToothDesign } from "../core/view";
import { papillaTipBetween } from "./papilla";
import { toothFrame } from "./teeth2d";

const outline = [
  { x: 0, y: 0 }, { x: 10, y: 8 }, { x: 14, y: 21 }, { x: 17, y: 32 },
  { x: 17, y: 40 }, { x: 13, y: 49 }, { x: -13, y: 49 }, { x: -17, y: 40 },
  { x: -17, y: 32 }, { x: -14, y: 21 }, { x: -10, y: 8 },
];

function crown(fdi: number, offset: number) {
  const tooth: ToothDesign = {
    fdi, origin: "proposed", form: { id: "fixture", version: 1, params: {} },
    outline: outline.map((p) => ({ x: p.x + offset, y: p.y })),
  };
  return { tooth, frame: toothFrame(tooth.outline) };
}

it("ends the papilla just apical to the proximal contact and above the incisal opening", () => {
  const tip = papillaTipBetween(crown(11, 0), crown(21, 33.5), { x: 1, y: 0 }, { x: 0, y: 1 }, 0.82);
  expect(tip?.x).toBeCloseTo(16.75);
  expect(tip?.y).toBeGreaterThan(25);
  expect(tip?.y).toBeLessThan(32);
});

it("leaves an open diastema without a papilla created from the expected contact height", () => {
  const tip = papillaTipBetween(crown(11, 0), crown(21, 44), { x: 1, y: 0 }, { x: 0, y: 1 }, 0.82);
  expect(tip).toBeNull();
});
