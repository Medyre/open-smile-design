import { expect, it } from "vitest";
import type { Point2 } from "../core/frames";
import {
  applySimilarity,
  fitSimilarity,
  invertSimilarity,
  lumaOf,
  oddLink,
  refineMatch,
  spreadSubset,
  type Similarity,
} from "./pairPoints";

const turn: Similarity = { a: 0.31 * Math.cos(0.03), b: 0.31 * Math.sin(0.03), x: 218, y: 626 };
// The five places of the front teeth in a retracted photograph, about as far apart as they are in one.
const places: Point2[] = [
  { x: 340, y: 146 },
  { x: 187, y: 130 },
  { x: 493, y: 127 },
  { x: 244, y: 136 },
  { x: 434, y: 133 },
];
const links = (move: (p: Point2, i: number) => Point2 = (p) => p) =>
  places.map((from, i) => ({ from, to: move(applySimilarity(turn, from), i) }));

it("finds the size, turn and place that relate two sets of points, and their inverse", () => {
  const fit = fitSimilarity(links())!;
  for (const key of ["a", "b", "x", "y"] as const) expect(fit[key]).toBeCloseTo(turn[key], 6);
  const there = applySimilarity(fit, { x: 300, y: 100 });
  const back = applySimilarity(invertSimilarity(fit), there);
  expect(back.x).toBeCloseTo(300, 6);
  expect(back.y).toBeCloseTo(100, 6);
  expect(fitSimilarity(links().slice(0, 1))).toBeNull();
  expect(fitSimilarity([links()[0]!, links()[0]!])).toBeNull();
});

it("names the one pair that the others contradict, and none while they merely differ as two photographs do", () => {
  // A point put on the neighbouring contact: one central incisor away.
  expect(oddLink(links((p, i) => (i === 3 ? { x: p.x + 28, y: p.y } : p)))).toBe(3);
  expect(oddLink(links((p, i) => (i === 0 ? { x: p.x - 3, y: p.y + 14 } : p)))).toBe(0);
  // Outer contacts a few pixels higher in the portrait, as when it was taken from above: nobody's mistake.
  expect(oddLink(links((p, i) => (i === 1 || i === 2 ? { x: p.x, y: p.y - 4 } : p)))).toBeNull();
  expect(oddLink(links((p, i) => (i === 2 ? { x: p.x + 2, y: p.y - 5 } : p)))).toBeNull();
  expect(oddLink(links())).toBeNull();
  // Three pairs cannot tell which of them is the wrong one.
  expect(oddLink(links((p, i) => (i === 1 ? { x: p.x + 30, y: p.y } : p)).slice(0, 3))).toBeNull();
});

it("keeps a few of many points, spread from end to end", () => {
  const many = Array.from({ length: 10 }, (_, i) => ({ x: [3, 50, 52, 54, 100, 101, 150, 152, 198, 200][i]!, y: i % 3 }));
  const few = spreadSubset(many, (p) => p, 5);
  expect(few).toHaveLength(5);
  expect(few[0]!.x).toBe(3);
  expect(few[4]!.x).toBe(200);
  for (let i = 1; i < few.length; i++) expect(few[i]!.x - few[i - 1]!.x).toBeGreaterThan(40);
  expect(spreadSubset(many.slice(0, 4), (p) => p, 5)).toHaveLength(4);
});

// Enamel with contacts and a cutting edge, without any period that would let one contact pass for the next.
function teeth(p: Point2) {
  const seams = [31, 52, 78, 112, 146, 171, 194];
  const edge = 70 + 4 * Math.sin(p.x / 23) + 2 * Math.cos(p.x / 7);
  if (p.y > edge) return 60 + 10 * Math.sin(p.x / 31);
  const nearest = seams.reduce((a, b) => (Math.abs(b - p.x) < Math.abs(a - p.x) ? b : a));
  return 190 + 12 * Math.sin(p.x * 0.11 + p.y * 0.07) - 70 * Math.exp(-((p.x - nearest) ** 2) / 5);
}
function picture(width: number, height: number, value: (p: Point2) => number) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const v = value({ x: x + 0.5, y: y + 0.5 });
      rgba.set([v, v, v, 255], 4 * (y * width + x));
    }
  return lumaOf(rgba, width, height);
}

it("puts the match of a marked point on the same detail of the other photograph", () => {
  // The second photograph shows the same teeth 1.9 times larger, slightly turned, darker.
  const c = 1.9 * Math.cos(0.04),
    s = 1.9 * Math.sin(0.04);
  const truth: Similarity = { a: c, b: s, x: 12, y: 9 };
  const first = picture(230, 110, teeth);
  const back = invertSimilarity(truth);
  const second = picture(470, 240, (p) => 0.75 * teeth(applySimilarity(back, p)) + 14);
  // What three hand-marked pairs would say: right in size and turn, a few pixels off in place.
  const guess = { ...truth, x: truth.x + 5, y: truth.y - 4 };
  for (const point of [
    { x: 112, y: 68 },
    { x: 78, y: 66 },
    { x: 146, y: 71 },
  ]) {
    const found = refineMatch(first, second, guess, point, 26, 12)!;
    const wanted = applySimilarity(truth, point);
    expect(Math.hypot(found.point.x - wanted.x, found.point.y - wanted.y)).toBeLessThan(1.6);
    expect(found.score).toBeGreaterThan(0.9);
  }
  // A place that is already right is left where it is.
  const kept = refineMatch(first, second, truth, { x: 112, y: 68 }, 26, 12)!;
  const exact = applySimilarity(truth, { x: 112, y: 68 });
  expect(Math.hypot(kept.point.x - exact.x, kept.point.y - exact.y)).toBeLessThan(1.1);
});

it("offers no correction where the surface is flat or the photographs show different things", () => {
  const flat = picture(120, 80, () => 180);
  const first = picture(230, 110, teeth);
  const same: Similarity = { a: 1, b: 0, x: 0, y: 0 };
  expect(refineMatch(flat, first, same, { x: 60, y: 40 }, 12, 6)).toBeNull();
  const noise = picture(230, 110, (p) => 128 + 90 * Math.sin(p.x * 1.7 + p.y * 0.9) * Math.cos(p.y * 0.61));
  expect(refineMatch(first, noise, same, { x: 112, y: 68 }, 12, 6)).toBeNull();
  // Too near the border to compare.
  expect(refineMatch(first, first, same, { x: 3, y: 3 }, 12, 6)).toBeNull();
});
