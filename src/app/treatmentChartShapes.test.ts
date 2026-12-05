import { expect, it } from "vitest";
import { CHART_TEETH, CHART_VIEWBOX } from "./treatmentChartShapes";

it("draws every chartable tooth once, with its number inside the drawing", () => {
  const fdis = CHART_TEETH.map((tooth) => tooth.fdi);
  const expected = [11, 12, 13, 14, 15, 16, 17].flatMap((n) => [n, n + 10, n + 20, n + 30]);
  expect([...fdis].sort((a, b) => a - b)).toEqual([...expected].sort((a, b) => a - b));
  const [x, y, w, h] = CHART_VIEWBOX.split(" ").map(Number) as [number, number, number, number];
  for (const tooth of CHART_TEETH) {
    expect(tooth.d).toMatch(/^M[\d.]+ [\d.]+(L[\d.]+ [\d.]+)+Z/);
    expect(tooth.label[0]).toBeGreaterThan(x);
    expect(tooth.label[0]).toBeLessThan(x + w);
    expect(tooth.label[1]).toBeGreaterThan(y);
    expect(tooth.label[1]).toBeLessThan(y + h);
  }
  // upper numbers stand above lower ones at the front
  const at = (fdi: number) => CHART_TEETH.find((tooth) => tooth.fdi === fdi)!.label;
  expect(at(11)[1]).toBeLessThan(at(41)[1]);
});

it("puts the canines' gingival zeniths level with the centrals' and the laterals' about a millimetre lower", () => {
  const top = (fdi: number) => Math.min(...[...CHART_TEETH.find((tooth) => tooth.fdi === fdi)!.d.matchAll(/[ML][\d.]+ ([\d.]+)/g)].map((m) => Number(m[1])));
  for (const [central, lateral, canine] of [[11, 12, 13], [21, 22, 23]] as const) {
    expect(Math.abs(top(canine) - top(central))).toBeLessThan(0.15);
    expect(top(lateral) - top(central)).toBeGreaterThan(0.7);
    expect(top(lateral) - top(central)).toBeLessThan(1.3);
  }
});

const points = (fdi: number) =>
  [...CHART_TEETH.find((tooth) => tooth.fdi === fdi)!.d.matchAll(/[ML]([\d.]+) ([\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])] as const);

it("lets the upper gum line fall from the canine to the molars, never rising again", () => {
  const top = (fdi: number) => Math.min(...points(fdi).map(([, y]) => y));
  for (const quadrant of [10, 20]) {
    // the visible top: a tooth partly behind the one in front of it may come out level with the next
    for (let kind = 4; kind <= 7; kind++) expect(top(quadrant + kind)).toBeGreaterThanOrEqual(top(quadrant + kind - 1) - 0.02);
    expect(top(quadrant + 7) - top(quadrant + 3)).toBeGreaterThan(1.5);
  }
});

it("narrows the upper canines towards the neck, as a canine is seen from the front", () => {
  for (const fdi of [13, 23]) {
    const pts = points(fdi);
    const ys = pts.map(([, y]) => y), top = Math.min(...ys), bottom = Math.max(...ys);
    // the outline's width across a row: from its crossings with the horizontal line at that height
    const widthAt = (share: number) => {
      const y = top + share * (bottom - top), xs: number[] = [];
      pts.forEach(([ax, ay], i) => {
        const [bx, by] = pts[(i + 1) % pts.length]!;
        if ((ay <= y) !== (by <= y)) xs.push(ax + ((y - ay) * (bx - ax)) / (by - ay));
      });
      return Math.max(...xs) - Math.min(...xs);
    };
    expect(widthAt(0.12)).toBeLessThan(0.8 * widthAt(0.5));
  }
});
