import { expect, it } from "vitest";
import { CORRIDOR_HUE_FLOOR, CORRIDOR_HUE_TURN, corridorHue } from "./retractedPasses";

it("turns a chromatic crown in the corridor's shade towards orange, never past the floor, and leaves a pale or a lit one", () => {
  // Deep in the shade, a chromatic yellow: the whole turn.
  expect(corridorHue(80, 22, 0.5)).toBeCloseTo(80 - CORRIDOR_HUE_TURN, 9);
  // Near the floor already: to the floor and no further.
  expect(corridorHue(66, 22, 0.5)).toBe(CORRIDOR_HUE_FLOOR);
  // Warmer than the floor as it is: left.
  expect(corridorHue(54, 22, 0.5)).toBe(54);
  // In the light, or hardly shaded: none, then a part.
  expect(corridorHue(80, 22, 1)).toBe(80);
  expect(corridorHue(80, 22, 1.2)).toBe(80);
  expect(corridorHue(80, 22, 0.8)).toBeCloseTo(80 - CORRIDOR_HUE_TURN / 2, 9);
  // A pale crown keeps its hue; between 10 and 18 C* the turn comes in.
  expect(corridorHue(80, 9, 0.5)).toBe(80);
  expect(corridorHue(80, 14, 0.5)).toBeCloseTo(80 - CORRIDOR_HUE_TURN / 2, 9);
  // Never a turn away from orange, whatever comes in.
  for (const hue of [30, 60, 75, 95]) for (const chroma of [0, 12, 30]) for (const light of [0.2, 0.6, 1]) {
    expect(corridorHue(hue, chroma, light)).toBeLessThanOrEqual(hue);
    expect(corridorHue(hue, chroma, light)).toBeGreaterThanOrEqual(Math.min(hue, CORRIDOR_HUE_FLOOR));
  }
});
