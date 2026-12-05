import { describe, expect, it } from "vitest";
import { mendCentralMargin, gumLevelAt, traceGumLine, type GumLineSeed } from "./gumLine";

const W = 420, H = 200, PITCH = 84;
const TEETH = [0, 1, 2, 3, 4].map((i) => ({ left: i * PITCH, right: (i + 1) * PITCH }));

/** A scalloped margin: a zenith over each tooth, a papilla tip between two teeth. */
function margin(x: number): number {
  const t = (x % PITCH) / PITCH;
  return 60 + 34 * Math.pow(Math.abs(2 * t - 1), 1.6);
}

type Rgb = readonly [number, number, number];

function photograph(gum: Rgb, enamel: Rgb, decorate?: (x: number, y: number) => Rgb | null): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const m = margin(x);
      // One pixel of mixing at the margin, a little noise that depends only on the place.
      const t = Math.max(0, Math.min(1, y + 0.5 - m));
      const noise = ((x * 7 + y * 13) % 9) - 4;
      const c = decorate?.(x, y) ?? ([0, 1, 2].map((k) => gum[k]! * (1 - t) + enamel[k]! * t) as unknown as Rgb);
      const i = 4 * (y * W + x);
      rgba[i] = c[0] + noise; rgba[i + 1] = c[1] + noise; rgba[i + 2] = c[2] + noise; rgba[i + 3] = 255;
    }
  }
  return rgba;
}

const seeds = (from: number, to: number): GumLineSeed[] => TEETH.slice(from, to).map((t) => ({
  x: (t.left + t.right) / 2, left: t.left, right: t.right, neckY: 62, crownHeight: 100,
}));

function worst(line: readonly { x: number; y: number }[], x0: number, x1: number): number {
  let w = 0;
  for (let x = x0; x <= x1; x++) {
    const y = gumLevelAt(line, x + 0.5);
    expect(y).not.toBeNull();
    w = Math.max(w, Math.abs(y! - margin(x + 0.5)));
  }
  return w;
}

describe("the gingival margin read across a row", () => {
  it("follows the scallops and the papillae of a pink gum over ivory enamel within a pixel and a half", () => {
    const line = traceGumLine(photograph([205, 118, 122], [228, 216, 196]), W, H, seeds(1, 4));
    expect(line).not.toBeNull();
    expect(worst(line!.points, PITCH, 4 * PITCH - 1)).toBeLessThan(1.5);
  });

  it("tells a pale gum from a yellow enamel by their difference on this photograph", () => {
    // Lit flat by a ring flash: the gum is nearly as pale as the enamel, and both pass a fixed test for enamel.
    const line = traceGumLine(photograph([232, 196, 190], [236, 222, 188]), W, H, seeds(1, 4));
    expect(line).not.toBeNull();
    // The two colours are close, and the line is drawn where the gum has clearly ended: half a pixel later.
    expect(worst(line!.points, PITCH, 4 * PITCH - 1)).toBeLessThan(2);
  });

  it("is not lifted by a wet highlight on the gum, apart from the crown or joined to it by a thin rim", () => {
    const glint = (x: number, y: number): Rgb | null => {
      // A round highlight in the gum over the third tooth, and a bright rim two pixels thick just above the margin of the second.
      if (Math.hypot(x - 2.5 * PITCH, y - 38) < 7) return [250, 248, 246];
      if (x > 1.25 * PITCH && x < 1.75 * PITCH && y > margin(x) - 5 && y < margin(x) - 3) return [250, 248, 246];
      return null;
    };
    const line = traceGumLine(photograph([205, 118, 122], [228, 216, 196], glint), W, H, seeds(1, 4));
    expect(line).not.toBeNull();
    expect(worst(line!.points, PITCH, 4 * PITCH - 1)).toBeLessThan(1.5);
  });

  it("goes on behind the last tooth that was found while the margin stays clear", () => {
    const line = traceGumLine(photograph([205, 118, 122], [228, 216, 196]), W, H, seeds(1, 3))!;
    // Seeded on the second and third tooth only; the fourth is read as well.
    expect(line.points[line.points.length - 1]!.x).toBeGreaterThan(3.9 * PITCH);
    expect(worst(line.points, PITCH, 4 * PITCH - 2)).toBeLessThan(1.5);
  });

  it("gives no line when the photograph does not separate gum from enamel", () => {
    expect(traceGumLine(photograph([220, 210, 200], [222, 212, 199]), W, H, seeds(1, 4))).toBeNull();
  });
});

describe("the margin over the centrals where it was not read", () => {
  // A row of four scallops in central widths of 100: 12 (60 wide), 11, 21, 22; zeniths at y = 100 (laterals 104), papillae hanging 45.
  const c11 = { left: 200, right: 300 }, c21 = { left: 300, right: 400 }, l12 = { left: 140, right: 200 }, l22 = { left: 400, right: 460 };
  const scallop = (x: number, s: { left: number; right: number }, zenith: number) => {
    const t = Math.abs(x - (s.left + s.right) / 2) / ((s.right - s.left) / 2);
    return zenith + 45 * (1 - Math.pow(1 - Math.pow(Math.min(1, t), 2.4), 1 / 2.4));
  };
  const spanAt = (x: number) => (x < 200 ? l12 : x < 300 ? c11 : x < 400 ? c21 : l22);
  const read = (over: (x: number, y: number) => number) =>
    Array.from({ length: 321 }, (_, i) => { const x = 140 + i; return { x, y: over(x, scallop(x, spanAt(x), x < 200 || x >= 400 ? 104 : 100)) }; });
  const at = (line: readonly { x: number; y: number }[], x: number) => line.find((p) => p.x === x)!.y;

  it("leaves a line alone that has its papilla between the centrals", () => {
    const line = read((_x, y) => y);
    expect(mendCentralMargin(line, c11, c21, l12, l22)).toEqual(line);
  });

  it("draws the centrals' scallops at the laterals' level where the line ran along the top of a pale gum", () => {
    // The gum over both centrals read 35 too high, and over their contact with it: no papilla between them.
    const line = read((x, y) => (x > 215 && x < 385 ? 65 : y));
    const mended = mendCentralMargin(line, c11, c21, l12, l22);
    // Zeniths at the level the laterals give (104 less the step between the two), not at the pale zone's top.
    expect(Math.abs(at(mended, 250) - 100)).toBeLessThan(2);
    expect(Math.abs(at(mended, 350) - 100)).toBeLessThan(2);
    // A papilla hangs between them again, and the laterals' part is as it was read.
    expect(at(mended, 300) - at(mended, 250)).toBeGreaterThan(30);
    expect(at(mended, 170)).toBe(at(line, 170));
    expect(at(mended, 430)).toBe(at(line, 430));
    // One arch per central: it rises to its zenith and falls, with no step.
    for (let x = 201; x < 250; x++) expect(at(mended, x)).toBeLessThanOrEqual(at(mended, x - 1) + 1e-9);
    for (let x = 251; x <= 300; x++) expect(at(mended, x)).toBeGreaterThanOrEqual(at(mended, x - 1) - 1e-9);
  });

  it("does the same where the line ran inside worn crowns, and takes the lower of two laterals that disagree", () => {
    const line = read((x, y) => (x > 205 && x < 395 ? 130 : x >= 400 ? y - 12 : y));
    const mended = mendCentralMargin(line, c11, c21, l12, l22);
    expect(Math.abs(at(mended, 250) - 100)).toBeLessThan(2);
  });

  it("leaves the line as read when no lateral says where the centrals' margin is", () => {
    const line = read((x, y) => (x > 215 && x < 385 ? 65 : y));
    expect(mendCentralMargin(line, c11, c21)).toEqual(line);
  });
});
