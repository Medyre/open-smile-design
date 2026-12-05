import { expect, it } from "vitest";
import { invertMatrix3, transformPoint2, type Matrix3 } from "../core/frames";
import type { Point } from "../core/view";
import { portraitToothStretch, stretchedMatch } from "./pairedStretch";

/** The matching found from places along the incisal edges: a retracted pixel is a fifth of a portrait pixel. */
const upper: Matrix3 = [0.2, 0, 60, 0, 0.2, 100, 0, 0, 1];
/** Measured on the retracted photograph: both centrals, necks at 60, edges at 160, 80 wide. */
const observations = ([[11, 200], [21, 280]] as const).flatMap(([fdi, x]) => ([
  ["left", { x, y: 120 }], ["right", { x: x + 80, y: 120 }], ["cervical", { x: x + 40, y: 60 }], ["incisal", { x: x + 40, y: 160 }],
] as const).map(([feature, point]) => ({ id: `observed-retracted-fdi-${fdi}-${feature}`, point: point as Point, origin: "detected" as const })));

/** A portrait in which the enamel of the centrals goes from the lip at `top` down to the edge at 132. */
function portrait(top: number, above: readonly [number, number, number]) {
  const width = 200, height = 200, data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    const tooth = x >= 100 && x < 132 && y >= top && y < 132;
    const [r, g, b] = tooth ? [226, 220, 208] : y < top ? above : [40, 14, 16];
    data[i] = r!; data[i + 1] = g!; data[i + 2] = b!; data[i + 3] = 255;
  }
  return { data, width, height };
}
const LIP = [186, 108, 112] as const;

it("stretches the matching where the portrait shows the teeth taller than the similarity carries them", () => {
  // Carried over, the neck lies at y = 112 and the edge at 132: a crown 20 px tall. The portrait shows 26.
  const stretch = portraitToothStretch(portrait(106, LIP), upper, observations)!;
  expect(stretch.factor).toBeGreaterThan(1.28);
  expect(stretch.factor).toBeLessThan(1.4);
  const match = stretchedMatch(upper, stretch);
  // The edge stays where it was, the neck goes under the lip, the width is untouched.
  const at = (x: number, y: number) => transformPoint2(match, { x, y });
  expect(at(240, 160).y).toBeCloseTo(132, 1);
  expect(at(240, 60).y).toBeLessThan(106);
  expect(at(240, 60).y).toBeGreaterThan(102);
  expect(at(280, 120).x - at(200, 120).x).toBeCloseTo(16, 6);
  // What is designed in the portrait comes back onto the measured neck in the retracted photograph.
  expect(transformPoint2(invertMatrix3(match), at(240, 60)).y).toBeCloseTo(60, 6);
});

it("leaves the matching alone where the two photographs agree, or the lip covers the neck", () => {
  expect(portraitToothStretch(portrait(112, LIP), upper, observations)).toBeNull();
  expect(portraitToothStretch(portrait(116, LIP), upper, observations)).toBeNull();
});

it("measures nothing from a photograph without the measured centrals", () => {
  expect(portraitToothStretch(portrait(106, LIP), upper, [])).toBeNull();
  expect(portraitToothStretch(portrait(106, LIP), upper, observations.filter((m) => !m.id.endsWith("cervical")))).toBeNull();
});

it("does not take a difference beyond a tilted camera for one: where enamel colour goes on as far as is looked, nothing is stretched", () => {
  expect(portraitToothStretch(portrait(60, LIP), upper, observations)).toBeNull();
});

it("finds the factor by which a retracted photograph was squeezed, where the portrait shows the necks", () => {
  // The same mouth, the retracted photograph squeezed to 0.8 of its height: the similarity, found along
  // the incisal edges, carries the centrals 16 px tall where the portrait shows them 20 px (lip at 112).
  const squeezed = observations.map((m) => ({ ...m, point: { x: m.point.x, y: 0.8 * m.point.y } }));
  const along: Matrix3 = [0.2, 0, 60, 0, 0.2, 132 - 0.2 * 128, 0, 0, 1];
  const stretch = portraitToothStretch(portrait(112, LIP), along, squeezed)!;
  // 20 / 16, and the neck taken a little under the lip (+0.04).
  expect(stretch.factor).toBeGreaterThan(1.24);
  expect(stretch.factor).toBeLessThan(1.33);
  // Two real portraits do not show it: their lips cover the necks (the enamel seen ends at 0.71
  // and 0.89 of the crown carried over), and nothing is to be read there, squeezed or not.
  expect(portraitToothStretch(portrait(118, LIP), along, squeezed)).toBeNull();
});
