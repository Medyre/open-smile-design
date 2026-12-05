import type { Locator, Page } from "@playwright/test";
import { H, photograph, W } from "../../fixtures/syntheticRetracted";

/** The synthetic retracted photograph (gum, enamel, the dark of the mouth below), as a file to give the page. */
export async function syntheticRetracted(page: Page) {
  const pixels = Buffer.from(photograph({ gum: [205, 112, 118], enamel: [232, 220, 198], below: [12, 10, 12] })).toString("base64");
  const png = await page.evaluate(({ pixels, width, height }) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")!.putImageData(new ImageData(Uint8ClampedArray.from(atob(pixels), (c) => c.charCodeAt(0)), width, height), 0, 0);
    return canvas.toDataURL("image/png").split(",")[1]!;
  }, { pixels, width: W, height: H });
  return { name: "retracted.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") };
}

/** Each designed crown's outline in page pixels, by FDI. */
export async function crownOutlines(photo: Locator): Promise<Record<string, number[][]>> {
  return photo.locator(".sd-scene-tooth:not(.is-kept)").evaluateAll((nodes) => Object.fromEntries(nodes.map((node) => {
    const stroke = node.querySelector(".sd-scene-stroke") as SVGPathElement;
    const m = stroke.getScreenCTM()!, n = 240, total = stroke.getTotalLength();
    const pts = Array.from({ length: n }, (_, i) => { const p = stroke.getPointAtLength((total * i) / n); const q = new DOMPoint(p.x, p.y).matrixTransform(m); return [q.x, q.y]; });
    return [node.getAttribute("data-fdi")!, pts];
  })));
}

/** A crown's grid: `rows` bands from its neck (0) to its edge, `cols` bands across what is seen of it (0 distal, last mesial), CIELAB of each. */
export type LabGrid = [number, number, number][][];

/**
 * CIELAB on a grid inside each crown's outline in a screenshot (a nearer crown's outline in the same quadrant
 * hides a further one's); the mean of each cell, NaN where nothing of it is seen. Two pixels in from what is seen
 * of the outline (its antialiased edge is the photograph's).
 */
export async function labGrids(page: Page, shot: Buffer, outlines: Record<string, number[][]>, rows: number, cols: number): Promise<Record<string, LabGrid>> {
  return page.evaluate(async ({ png, outlines, rows, cols }) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], { type: "image/png" }));
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width; canvas.height = bitmap.height;
    const g = canvas.getContext("2d")!;
    g.drawImage(bitmap, 0, 0);
    const data = g.getImageData(0, 0, bitmap.width, bitmap.height).data;
    const inside = (poly: number[][], x: number, y: number) => {
      let hit = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, yi] = poly[i]!, [xj, yj] = poly[j]!;
        if ((yi! > y) !== (yj! > y) && x < ((xj! - xi!) * (y - yi!)) / (yj! - yi!) + xi!) hit = !hit;
      }
      return hit;
    };
    const lin = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
    const lab = (x: number, y: number): [number, number, number] => {
      const o = (y * bitmap.width + x) * 4;
      const r = lin(data[o]!), gg = lin(data[o + 1]!), b = lin(data[o + 2]!);
      const X = (0.4124564 * r + 0.3575761 * gg + 0.1804375 * b) / 0.95047, Y = 0.2126729 * r + 0.7151522 * gg + 0.072175 * b;
      const Z = (0.0193339 * r + 0.119192 * gg + 0.9503041 * b) / 1.08883;
      return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
    };
    const out: Record<string, [number, number, number][][]> = {};
    for (const [fdi, poly] of Object.entries(outlines)) {
      const q = Math.floor(Number(fdi) / 10), k = Number(fdi) % 10, toMesial = q === 1 || q === 4 ? 1 : -1;
      const nearer = Object.entries(outlines).filter(([f2]) => Math.floor(Number(f2) / 10) === q && Number(f2) % 10 < k).map(([, p]) => p);
      const upper = q <= 2;
      const ys = poly.map((p) => p[1]!), y0 = Math.min(...ys), y1 = Math.max(...ys);
      const xs = poly.map((p) => p[0]!), x0 = Math.floor(Math.min(...xs)), x1 = Math.ceil(Math.max(...xs));
      const sum = Array.from({ length: rows }, () => Array.from({ length: cols }, () => [0, 0, 0, 0]));
      for (let y = Math.ceil(y0); y <= y1; y++) {
        const row: number[] = [];
        for (let x = x0; x <= x1; x++) if (inside(poly, x, y) && !nearer.some((p) => inside(p, x, y))) row.push(x);
        if (row.length < 6) continue;
        const a = row[0]! + 2, b = row[row.length - 1]! - 2, w = b - a;
        const t = upper ? (y - y0) / (y1 - y0) : (y1 - y) / (y1 - y0);
        const r = Math.min(rows - 1, Math.floor(t * rows));
        for (const x of row) {
          if (x < a || x > b) continue;
          const s = toMesial > 0 ? (x - a) / w : (b - x) / w;
          const c = Math.min(cols - 1, Math.floor(s * cols));
          const v = lab(x, y), cell = sum[r]![c]!;
          cell[0] += v[0]; cell[1] += v[1]; cell[2] += v[2]; cell[3] += 1;
        }
      }
      out[fdi] = sum.map((row) => row.map((c) => (c[3] ? [c[0]! / c[3], c[1]! / c[3], c[2]! / c[3]] : [NaN, NaN, NaN]) as [number, number, number]));
    }
    return out;
  }, { png: shot.toString("base64"), outlines, rows, cols });
}

/** The mean CIELAB of a grid's cells over rows [r0, r1) and columns [c0, c1). */
export function zone(grid: LabGrid, r0: number, r1: number, c0 = 0, c1 = grid[0]!.length): [number, number, number] {
  const cells = grid.slice(r0, r1).flatMap((row) => row.slice(c0, c1)).filter((v) => Number.isFinite(v[0]));
  return [0, 1, 2].map((i) => cells.reduce((s, v) => s + v[i]!, 0) / cells.length) as [number, number, number];
}

export const chromaOf = (v: readonly number[]) => Math.hypot(v[1]!, v[2]!);

/** The largest difference of any cell's CIELAB between two readings of the same crowns. */
export function largestChange(a: Record<string, LabGrid>, b: Record<string, LabGrid>): number {
  let most = 0;
  for (const [fdi, grid] of Object.entries(a)) grid.forEach((row, r) => row.forEach((v, c) => {
    const w = b[fdi]?.[r]?.[c];
    if (!w || !Number.isFinite(v[0]) || !Number.isFinite(w[0])) return;
    most = Math.max(most, Math.hypot(v[0] - w[0], v[1] - w[1], v[2] - w[2]));
  }));
  return most;
}
