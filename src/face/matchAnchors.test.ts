import { expect, it } from "vitest";
import { fitPhotoSimilarity } from "../project/recordAlignment";
import { anchorPairs, MATCH_FEATURES, upperAnchors } from "./matchAnchors";
import { shownPairs } from "./matchPhotos";
import { applySimilarity, similarityOfMatrix, type Similarity } from "./pairPoints";

// Two rows of teeth in a retracted frontal view: the upper contacts at 222 (the middle), 222 ± 57 and 222 ± 99.
function retracted() {
  const width = 460,
    height = 220,
    rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let rgb = [164, 65, 80];
      if (y > 106 && y < 134) rgb = [39, 28, 30];
      for (const upper of [true, false]) {
        const mid = upper ? 222 : 244,
          widths = upper ? [57, 42, 35, 30] : [32, 33, 37, 31];
        let edge = 0;
        for (let i = 0; i < widths.length; i++) {
          const x0 = Math.abs(x - mid) - edge,
            span = widths[i]!,
            side = Math.abs(x0 / span - 0.5) * 2;
          edge += span;
          if (x0 < 0 || x0 > span) continue;
          const top = upper ? 38 + 15 * side ** 2 + (i === 1 ? 8 : 0) : 130 + 3 * side;
          const bottom = upper ? 111 - 4 * side : 190 - 18 * side ** 2;
          if (y >= top && y <= bottom) {
            const shade = upper ? 213 : 184;
            rgb = side > 0.94 ? [103, 94, 86] : [shade, shade - 8, shade - 21];
          }
        }
      }
      rgba.set([...rgb, 255], (y * width + x) * 4);
    }
  return { rgba, width, height };
}

it("finds the places a person can name on the upper front teeth: every contact from canine to canine, near the edge", () => {
  const { rgba, width, height } = retracted();
  const anchors = new Map(upperAnchors(rgba, width, height).map((a) => [a.feature, a.point]));
  expect([...anchors.keys()].sort()).toEqual([...MATCH_FEATURES].sort());
  for (const [feature, x] of [
    ["midline", 222],
    ["right-lateral", 165],
    ["left-lateral", 279],
    ["right-canine", 123],
    ["left-canine", 321],
  ] as const) {
    const point = anchors.get(feature)!;
    expect(Math.abs(point.x - x)).toBeLessThanOrEqual(3);
    // On the crown, in its lower half, and not past the cutting edge.
    expect(point.y).toBeGreaterThan(75);
    expect(point.y).toBeLessThanOrEqual(111);
  }
  expect(upperAnchors(new Uint8ClampedArray(180 * 100 * 4).fill(200), 180, 100)).toEqual([]);
});

it("shows what was matched as a few pairs on the named places, or on details spread over the teeth when none are seen", () => {
  const { rgba, width, height } = retracted();
  const anchors = upperAnchors(rgba, width, height);
  const fit: Similarity = { a: 0.42 * Math.cos(-0.02), b: 0.42 * Math.sin(-0.02), x: 301, y: 512 };
  // Ten matched details anywhere on the enamel, as the texture match returns them.
  const matched = Array.from({ length: 10 }, (_, i) => {
    const moving = { x: 110 + 25 * i + (i % 2) * 6, y: 60 + ((i * 17) % 40) };
    return { moving, reference: applySimilarity(fit, moving) };
  });
  const named = shownPairs(matched, anchors);
  expect(named.map((p) => p.feature)).toEqual(anchors.map((a) => a.feature));
  // The named pairs say exactly what the match said.
  const shown = similarityOfMatrix(fitPhotoSimilarity(named).uprightReferenceFromMoving);
  for (const key of ["a", "b", "x", "y"] as const) expect(shown[key]).toBeCloseTo(fit[key], 6);
  expect(anchorPairs(anchors, fit)[0]!.reference).toEqual(applySimilarity(fit, anchors[0]!.point));

  const few = shownPairs(matched, []);
  expect(few).toHaveLength(5);
  expect(few.every((p) => !("feature" in p))).toBe(true);
  expect(few[0]).toBe(matched[0]);
  expect(few[4]).toBe(matched[9]);
  const fromFew = similarityOfMatrix(fitPhotoSimilarity(few).uprightReferenceFromMoving);
  expect(fromFew.a).toBeCloseTo(fit.a, 6);
  // Two named places do not hold a fit: the matched details are shown instead.
  expect(shownPairs(matched, anchors.slice(0, 2))).toHaveLength(5);
});
