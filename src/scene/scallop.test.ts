import { describe, expect, it } from "vitest";
import type { Point } from "../core/view";
import { fitScallop } from "./scallop";

/** A scallop 100 px wide and 30 high between two papilla tips at y = 100: half an ellipse, a little square. */
const arch = (x: number) => 100 - 30 * (1 - Math.abs((x - 50) / 50) ** 2.6) ** (1 / 2.2);
const ends: [Point, Point] = [{ x: 0, y: 100 }, { x: 100, y: 100 }];

/** The largest turn against the arch (a convex function of x never turns back), px of second difference. */
function worstReversal(points: readonly Point[]): number {
  let worst = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1]!, b = points[i]!, c = points[i + 1]!;
    const chord = a.y + ((c.y - a.y) * (b.x - a.x)) / (c.x - a.x);
    worst = Math.max(worst, b.y - chord);
  }
  return worst;
}
const farthest = (points: readonly Point[], truth: (x: number) => number, from = 8, to = 92) =>
  Math.max(...points.filter((p) => p.x >= from && p.x <= to).map((p) => Math.abs(p.y - truth(p.x))));

/** A deterministic scatter in -1..1. */
const scatter = (i: number) => { const v = Math.sin(i * 12.9898) * 43758.5453; return 2 * (v - Math.floor(v)) - 1; };

describe("the arch of a gingival scallop", () => {
  it("follows a clean margin and keeps both ends", () => {
    const fit = fitScallop(arch, ...ends)!;
    expect(fit.points[0]).toEqual(ends[0]);
    expect(fit.points[fit.points.length - 1]).toEqual(ends[1]);
    expect(farthest(fit.points, arch)).toBeLessThan(1.2);
    expect(worstReversal(fit.points)).toBeLessThan(1e-6);
  });

  it("is one arch over a margin that saws", () => {
    const saw = (x: number) => arch(x) + 2.5 * scatter(Math.round(x * 3));
    const fit = fitScallop(saw, ...ends)!;
    expect(worstReversal(fit.points)).toBeLessThan(1e-6);
    expect(farthest(fit.points, arch)).toBeLessThan(2.2);
  });

  it("leaves out a wet highlight that lifts a piece of the line", () => {
    // A fifth of the scallop reads 14 px into the gum, with sharp steps on both sides.
    const lifted = (x: number) => (x > 55 && x < 75 ? arch(x) - 14 : arch(x));
    const fit = fitScallop(lifted, ...ends)!;
    expect(worstReversal(fit.points)).toBeLessThan(1e-6);
    expect(farthest(fit.points, arch)).toBeLessThan(2.5);
  });

  it("leaves out a leap of the line at its end", () => {
    const leaping = (x: number) => (x > 88 ? -200 : arch(x));
    const fit = fitScallop(leaping, ...ends)!;
    expect(farthest(fit.points, arch, 8, 85)).toBeLessThan(2.5);
    expect(Math.min(...fit.points.map((p) => p.y))).toBeGreaterThan(60);
  });

  it("joins two ends at different levels and stays between them and the zenith", () => {
    const tilted = (x: number) => arch(x) + 0.2 * x;
    const fit = fitScallop(tilted, { x: 0, y: 100 }, { x: 100, y: 120 })!;
    expect(farthest(fit.points, tilted)).toBeLessThan(1.5);
    expect(worstReversal(fit.points)).toBeLessThan(1e-6);
  });

  it("is a straight line where the gum hangs below its two ends", () => {
    const fit = fitScallop((x) => 100 + 10 * Math.sin((Math.PI * x) / 100), ...ends)!;
    for (const p of fit.points) expect(p.y).toBeCloseTo(100, 6);
  });

  it("says nothing where the line was not read", () => {
    expect(fitScallop((x) => (x < 70 ? null : arch(x)), ...ends)).toBeNull();
    expect(fitScallop(arch, { x: 5, y: 1 }, { x: 5, y: 2 })).toBeNull();
  });
});
