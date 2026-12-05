import { expect, it } from "vitest";
import { LENGTH_TO_WIDTH, widthToLength, withinProportion } from "./ownCanine";

it("holds the row's canine to a real canine's proportion: no long point", () => {
  const tongue = [{ x: 100, y: 100 }, { x: 140, y: 100 }, { x: 140, y: 150 }, { x: 120, y: 240 }, { x: 100, y: 150 }];
  expect(widthToLength(tongue)).toBeLessThan(LENGTH_TO_WIDTH.least);
  const held = withinProportion(tongue);
  expect(widthToLength(held)).toBeCloseTo(LENGTH_TO_WIDTH.least, 2);
  expect(held[0]).toEqual(tongue[0]);
  const fine = [{ x: 100, y: 100 }, { x: 160, y: 100 }, { x: 160, y: 150 }, { x: 130, y: 200 }, { x: 100, y: 150 }];
  expect(withinProportion(fine)).toEqual(fine);
});
