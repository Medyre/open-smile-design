import { describe, expect, it } from "vitest";
import type { Point, ToothDesign } from "../core/view";
import { designedGum, gumLevelAt, OVER_LINE } from "./designedGum";

/** A crown as a rounded box, top at `top`, from x0 to x1, `length` long: the zenith first, like the program's. */
function crown(fdi: number, x0: number, x1: number, top: number, length: number): ToothDesign {
  const pts: Point[] = [];
  const cx = (x0 + x1) / 2, rx = (x1 - x0) / 2, ry = length / 2, cy = top + ry;
  for (let k = 0; k < 64; k++) {
    const t = -Math.PI / 2 + (2 * Math.PI * k) / 64;
    // A superellipse: square shoulders, so neighbours touch along a stretch, as crowns do.
    const c = Math.cos(t), s = Math.sin(t);
    pts.push({ x: cx + rx * Math.sign(c) * Math.abs(c) ** 0.4, y: cy + ry * Math.sign(s) * Math.abs(s) ** 0.6 });
  }
  // Its gum planned by hand: only such a crown gets a margin of designed gum (`designedGum`).
  return { fdi, outline: pts, state: "designed", form: { params: { "gum.planned": 1 } } } as unknown as ToothDesign;
}

const inside = (p: Point, poly: readonly Point[]) => {
  let a = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [pi, pj] = [poly[i]!, poly[j]!];
    if ((pi.y > p.y) !== (pj.y > p.y) && p.x < ((pj.x - pi.x) * (p.y - pi.y)) / (pj.y - pi.y) + pi.x) a = !a;
  }
  return a;
};

describe("the designed gum's shape", () => {
  const gum = [{ x: 0, y: 100 }, { x: 400, y: 100 }];

  it("comes down beside a canine's distal shoulder that stands under the gum, from the gum line to its side, and not beside an incisor", () => {
    // A 13 (photo left) whose rounded shoulder stands below the gum: the old neck showed there as a pale tab.
    const canine = { ...crown(13, 100, 180, 104, 120), outline: crown(13, 100, 180, 104, 120).outline.map((p) => ({ x: p.x, y: p.x < 120 ? p.y + (120 - p.x) * 0.8 : p.y })) };
    const regions = designedGum([canine], gum).filter((r) => r.kind === "shoulder");
    expect(regions.some((r) => inside({ x: 98, y: 106 }, r.outline))).toBe(true);
    // Not beyond its reach, nor further over the gum line than a margin (`OVER_LINE` of its length, 120).
    expect(regions.some((r) => inside({ x: 80, y: 106 }, r.outline) || inside({ x: 105, y: 100 - 120 * OVER_LINE - 2 }, r.outline))).toBe(false);
    // An incisor's shoulder is the papilla's business.
    const incisor = { ...canine, fdi: 12 } as ToothDesign;
    expect(designedGum([incisor], gum).filter((r) => r.kind === "shoulder").some((r) => inside({ x: 98, y: 106 }, r.outline))).toBe(false);
  });

  it("is nothing without a gum read on the photograph", () => {
    expect(designedGum([crown(11, 200, 280, 100, 100)], undefined)).toEqual([]);
  });

  it("brings the gum down over a crown moved down by hand as over one planned in the Gingiva stage", () => {
    const plain = { ...crown(11, 200, 280, 112, 100), form: { params: {} } } as unknown as ToothDesign;
    expect(designedGum([plain], gum).filter((r) => r.kind === "margin")).toHaveLength(1);
  });

  it("covers the band between the photograph's gum and a crown whose neck the design put lower, and nothing over a crown that reaches the gum", () => {
    const regions = designedGum([crown(11, 200, 280, 112, 100), crown(21, 280, 360, 96, 110)], gum);
    const margins = regions.filter((r) => r.kind === "margin");
    // The crown that reaches above the gum is covered only at its rounded shoulders, where its top dips under the gum.
    expect(margins.some((r) => r.fdis[0] === 21 && inside({ x: 320, y: 99 }, r.outline))).toBe(false);
    expect(margins.filter((r) => r.fdis[0] === 11)).toHaveLength(1);
    const band = margins.find((r) => r.fdis[0] === 11)!.outline;
    // Between the gum line and the crown's top: above the crown, below the gum but for a little over the photograph's
    // wet margin (`OVER_LINE` of the crown's length, 100 here, over a line read a little low; 6 % over the wet margin
    // where the band is deep).
    expect(Math.min(...band.map((p) => p.y))).toBeGreaterThanOrEqual(100 - Math.max(6, 100 * OVER_LINE) - 1e-6);
    expect(Math.min(...band.filter((p) => Math.abs(p.x - 240) < 5).map((p) => p.y))).toBeGreaterThan(100 - 100 * OVER_LINE - 1);
    // Over the middle of the crown the band ends at its top (its shoulders, rounded, go lower).
    expect(Math.max(...band.filter((p) => Math.abs(p.x - 240) < 20).map((p) => p.y))).toBeLessThanOrEqual(113);
    expect(inside({ x: 240, y: 106 }, band)).toBe(true);
    expect(inside({ x: 240, y: 100 - 100 * OVER_LINE - 2 }, band)).toBe(false);
    expect(inside({ x: 240, y: 120 }, band)).toBe(false);
  });

  it("draws no gum over a crown sunk deeper than about a third of its length below the photograph's gum: that would be the gum stretched", () => {
    // As deep as the line of zeniths takes a proposed neck down (a third of its length at most), the gum comes down.
    expect(designedGum([crown(11, 200, 280, 134, 100)], gum).filter((r) => r.kind === "margin")).toHaveLength(1);
    expect(designedGum([crown(11, 200, 280, 138, 100)], gum).filter((r) => r.kind === "margin")).toHaveLength(0);
  });

  it("fills the embrasure between two touching crowns from their contact up to the gum, between their facing sides", () => {
    const a = crown(11, 200, 281, 100, 100), b = crown(12, 120, 201, 104, 90);
    const papillae = designedGum([a, b], gum).filter((r) => r.kind === "papilla");
    expect(papillae).toHaveLength(1);
    const shape = papillae[0]!.outline;
    expect(papillae[0]!.fdis).toEqual([11, 12]);
    // Below the gum but for a little over the line read (never over the higher crown), above the
    // contact; nothing of it inside either crown (but its hairline along their sides).
    expect(Math.min(...shape.map((p) => p.y))).toBeGreaterThanOrEqual(100 - OVER_LINE * 95 - 1e-6);
    expect(Math.min(...shape.map((p) => p.y))).toBeLessThanOrEqual(100);
    // Deep in a crown: the crown on both sides of the point, a pixel away.
    const deep = (x: number, y: number) => [a, b].some((t) => inside({ x: x - 1, y }, t.outline) && inside({ x: x + 1, y }, t.outline));
    let open = 0, covered = 0;
    for (let y = 100.5; y < 200; y += 1) for (let x = 180; x < 220; x += 0.5) {
      if (inside({ x, y }, shape)) { covered++; if (deep(x, y)) open++; }
    }
    expect(covered).toBeGreaterThan(0);
    expect(open).toBe(0);
  });

  it("comes down between two crowns a hand moved a little apart, to a rounded tip, and not between two far apart", () => {
    // 12 narrowed by hand: 1.6 px (2 % of the narrower width) between it and 11; then 40 px.
    const a = crown(11, 200, 281, 100, 100), near = crown(12, 120, 198.4, 104, 90), far = crown(12, 120, 160, 104, 90);
    const shape = designedGum([a, near], gum).find((r) => r.kind === "papilla")!.outline;
    expect(shape).toBeDefined();
    // From over the gum line down into the gap, not to the crowns' edges.
    const ys = shape.map((p) => p.y);
    expect(Math.min(...ys)).toBeLessThanOrEqual(100);
    expect(Math.max(...ys)).toBeGreaterThan(130);
    expect(Math.max(...ys)).toBeLessThan(100 + 0.4 * 95 + 2);
    expect(inside({ x: 199.2, y: 120 }, shape)).toBe(true);
    expect(designedGum([a, far], gum).filter((r) => r.kind === "papilla")).toHaveLength(0);
  });

  it("lays a collar over the gum line over a crown whose neck stands on it, as high as beside a shoulder below it", () => {
    const seated = crown(11, 200, 280, 100.5, 100);
    const collar = designedGum([seated], gum).filter((r) => r.kind === "margin");
    expect(collar.some((r) => inside({ x: 240, y: 99 }, r.outline))).toBe(true);
    expect(collar.some((r) => inside({ x: 240, y: 100 - 100 * OVER_LINE + 0.5 }, r.outline))).toBe(true);
    expect(collar.some((r) => inside({ x: 240, y: 100 - 100 * OVER_LINE - 1 }, r.outline))).toBe(false);
    expect(collar.some((r) => inside({ x: 202, y: 100 - 100 * OVER_LINE + 0.5 }, r.outline))).toBe(true);
  });

  it("reads the gum line between its points and holds it flat beyond them", () => {
    const line = [{ x: 10, y: 50 }, { x: 30, y: 70 }];
    expect(gumLevelAt(line, 20)).toBeCloseTo(60);
    expect(gumLevelAt(line, 0)).toBe(50);
    expect(gumLevelAt(line, 99)).toBe(70);
    expect(gumLevelAt(undefined, 5)).toBeNull();
  });
});
