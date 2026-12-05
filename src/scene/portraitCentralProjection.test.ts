import { expect, it } from "vitest";
import type { Point, ToothDesign } from "../core/view";
import { add, mul, rotate } from "./geometry";
import { EDGE_SAMPLE_X, portraitCentralProjection } from "./portraitCentralProjection";

const outline = [
  { x: 20, y: 0 }, { x: 33, y: 3 }, { x: 40, y: 20 }, { x: 40, y: 46 },
  { x: 35, y: 50 }, { x: 5, y: 50 }, { x: 0, y: 46 }, { x: 0, y: 20 }, { x: 7, y: 3 },
];
const tooth: ToothDesign = { fdi: 11, outline, origin: "proposed", form: { id: "fixture", version: 1, params: {} } };
const horizontal = { x: 1, y: 0 };

function projectedEdge(candidate: ToothDesign, horizon: Point) {
  const { frame, incisal } = portraitCentralProjection(candidate, horizon, 1)!;
  return incisal.map((y, i) => add(frame.zenith,
    add(mul(frame.v, (EDGE_SAMPLE_X[i]! - 0.5) * frame.width), mul(frame.u, y))));
}

it("keeps the labial axis and the planned incisal chord when the cervical cap shifts sideways", () => {
  const adapted = { ...tooth, outline: outline.map((point) => point.y < 8 ? { x: point.x + 7, y: point.y + 2 } : point) };
  const initial = projectedEdge(tooth, horizontal);
  const fitted = projectedEdge(adapted, horizontal);
  for (const [i, point] of initial.entries()) {
    expect(fitted[i]!.x).toBeCloseTo(point.x, 1);
    expect(fitted[i]!.y).toBeCloseTo(point.y, 1);
  }
});

it("preserves the intended incisal tilt of a rotated crown", () => {
  const degrees = 11;
  const pose = degrees * Math.PI / 180;
  const moved = { ...tooth, origin: "hand" as const, outline: outline.map((point) => rotate(point, { x: 20, y: 25 }, pose)) };
  const [left, right] = projectedEdge(moved, horizontal);
  const angle = Math.atan2(right!.y - left!.y, right!.x - left!.x) * 180 / Math.PI;
  expect(angle).toBeCloseTo(degrees, 0);
});
