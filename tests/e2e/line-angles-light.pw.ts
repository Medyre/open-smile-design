import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { H, photograph, W } from "../../fixtures/syntheticRetracted";
import { openParameters } from "./designParameters";
import { evidenceDir } from "./evidence";

/**
 * The line angles as the picture shows them, read zone by zone inside each crown's outline on a retracted
 * photograph: a canine's light falls steadily from its ridge to its distal edge (a rounded roof, not a fold); a
 * premolar's highlight is a band that widens from its cusp to its neck (a barrel); wider line angles widen an
 * incisor's light face without moving its outline.
 */
const EVIDENCE_DIR = evidenceDir("line-angles-light");
const ROWS = 24, COLS = 20;

async function retracted(page: Page) {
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

/**
 * L* of each crown on a grid: ROWS bands down its length (0 the neck, ROWS − 1 the edge) by COLS bands across what
 * is seen of it (0 distal, COLS − 1 mesial), each the mean of its pixels; NaN where nothing of it is seen.
 */
async function grids(page: Page, shot: Buffer, outlines: Record<string, number[][]>): Promise<Record<string, number[][]>> {
  return page.evaluate(async ({ png, outlines, ROWS, COLS }) => {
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
    const lightness = (x: number, y: number) => {
      const o = (y * bitmap.width + x) * 4;
      const lin = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
      const Y = 0.2126 * lin(data[o]!) + 0.7152 * lin(data[o + 1]!) + 0.0722 * lin(data[o + 2]!);
      return Y > 0.008856 ? 116 * Math.cbrt(Y) - 16 : 903.3 * Y;
    };
    const out: Record<string, number[][]> = {};
    for (const [fdi, poly] of Object.entries(outlines)) {
      const q = Math.floor(Number(fdi) / 10), k = Number(fdi) % 10, toMesial = q === 1 ? 1 : -1;
      const nearer = Object.entries(outlines).filter(([f]) => Math.floor(Number(f) / 10) === q && Number(f) % 10 < k).map(([, p]) => p);
      const ys = poly.map((p) => p[1]!), y0 = Math.min(...ys), y1 = Math.max(...ys);
      const xs = poly.map((p) => p[0]!), x0 = Math.floor(Math.min(...xs)), x1 = Math.ceil(Math.max(...xs));
      const sum = Array.from({ length: ROWS }, () => new Array<number>(COLS).fill(0));
      const count = Array.from({ length: ROWS }, () => new Array<number>(COLS).fill(0));
      for (let y = Math.ceil(y0); y <= y1; y++) {
        const row: number[] = [];
        for (let x = x0; x <= x1; x++) if (inside(poly, x, y) && !nearer.some((p) => inside(p, x, y))) row.push(x);
        if (row.length < 6) continue;
        // Two pixels in from what is seen of the outline: its antialiased edge is the photograph's.
        const a = row[0]! + 2, b = row[row.length - 1]! - 2, w = b - a;
        const r = Math.min(ROWS - 1, Math.floor(((y - y0) / (y1 - y0)) * ROWS));
        for (const x of row) {
          if (x < a || x > b) continue;
          const s = toMesial > 0 ? (x - a) / w : (b - x) / w;
          const c = Math.min(COLS - 1, Math.floor(s * COLS));
          sum[r]![c]! += lightness(x, y); count[r]![c]! += 1;
        }
      }
      out[fdi] = sum.map((row, r) => row.map((v, c) => (count[r]![c]! ? v / count[r]![c]! : NaN)));
    }
    return out;
  }, { png: shot.toString("base64"), outlines, ROWS, COLS });
}

/** The mean of a grid's columns over rows [r0, r1). */
const across = (grid: number[][], r0: number, r1: number) =>
  Array.from({ length: COLS }, (_, c) => { const v = grid.slice(r0, r1).map((row) => row[c]!).filter(Number.isFinite); return v.reduce((s, x) => s + x, 0) / v.length; });

test("a canine's light falls steadily from its ridge to its distal edge, a premolar's highlight widens to its neck, and wider line angles widen an incisor's light face", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).click();
  const records = page.getByRole("region", { name: "Project files" });
  await records.getByLabel("Add retracted photo", { exact: true }).setInputFiles(await retracted(page));
  await records.getByRole("button", { name: "Design smile", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Teeth to design" });
  await dialog.getByRole("group", { name: "Teeth to design", exact: true }).getByRole("group", { name: "Upper arch" })
    .getByRole("button", { name: "5–5", exact: true }).click();
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  const photo = page.getByRole("group", { name: "Retracted design photo" });
  await expect(photo.locator(".sd-scene-tooth:not(.is-kept) .sd-scene-stroke")).toHaveCount(10);
  await page.waitForTimeout(1500);

  const outlines = await photo.locator(".sd-scene-tooth:not(.is-kept)").evaluateAll((nodes) => Object.fromEntries(nodes.map((node) => {
    const stroke = node.querySelector(".sd-scene-stroke") as SVGPathElement;
    const m = stroke.getScreenCTM()!, n = 240, total = stroke.getTotalLength();
    const pts = Array.from({ length: n }, (_, i) => { const p = stroke.getPointAtLength((total * i) / n); const q = new DOMPoint(p.x, p.y).matrixTransform(m); return [q.x, q.y]; });
    return [node.getAttribute("data-fdi")!, pts];
  })));
  const display = page.getByRole("toolbar", { name: "Display" });
  await display.getByRole("button", { name: "Outline", exact: true }).click();
  const look = async (name: string) => {
    await page.mouse.move(5, 5);
    await page.waitForTimeout(1000);
    const shot = await page.screenshot();
    fs.writeFileSync(path.join(EVIDENCE_DIR, `${name}.png`), shot);
    const measured = await grids(page, shot, outlines);
    fs.writeFileSync(path.join(EVIDENCE_DIR, `${name}.json`), JSON.stringify(measured));
    return measured;
  };
  const balanced = await look("balanced");

  for (const side of [1, 2]) {
    // The canine at mid-height: from its brightest column to its distal edge the light only falls (a step back up
    // of half an L* at most, the grain of the surface), by a few L* in all, and nowhere by a fold's jump.
    const canine = across(balanced[`${side}3`]!, Math.round(ROWS * 0.35), Math.round(ROWS * 0.65));
    const peak = canine.indexOf(Math.max(...canine));
    expect(peak, `${side}3 its light highest on the mesial side of its middle`).toBeGreaterThanOrEqual(COLS / 2 - 2);
    for (let c = peak; c > 0; c--) expect(canine[c - 1]! - canine[c]!, `${side}3 column ${c - 1}`).toBeLessThan(0.5);
    expect(canine[peak]! - canine[0]!, `${side}3 fall to the distal edge`).toBeGreaterThan(4);
    // (Drawn with the library canine's own ridge lit at the arch's whole turn, its distal third was a dark plateau
    // that rose by 4.3 L* a twentieth at the fold.)
    const steepest = Math.max(...canine.slice(1, peak + 1).map((v, c) => Math.abs(v - canine[c]!)));
    expect(steepest, `${side}3 steepest step between neighbouring twentieths`).toBeLessThan(3.5);

    // The first premolar: the columns within 1.5 L* of a band's brightest, as a share of what is seen of it, more
    // near the neck than near the cusp.
    const premolar = balanced[`${side}4`]!;
    const band = (r0: number, r1: number) => {
      const shares = premolar.slice(r0, r1).map((row) => {
        const v = row.filter(Number.isFinite), top = Math.max(...v);
        return v.filter((x) => x >= top - 1.5).length / v.length;
      });
      return shares.reduce((s, x) => s + x, 0) / shares.length;
    };
    expect(band(Math.round(ROWS * 0.2), Math.round(ROWS * 0.35)), `${side}4 highlight near the neck over near the cusp`)
      .toBeGreaterThan(band(Math.round(ROWS * 0.6), Math.round(ROWS * 0.75)) + 0.02);
  }

  // The same crowns with wide line angles and with slim ones: the centrals' light face (the columns at mid-height
  // within 4 L* of the brightest) is wider with wide lines, the outline the same.
  const lightFace = (g: Record<string, number[][]>) => ["11", "21"].map((fdi) => {
    const row = across(g[fdi]!, Math.round(ROWS * 0.35), Math.round(ROWS * 0.65));
    const top = Math.max(...row);
    return row.filter((v) => v >= top - 4).length;
  });
  const lines = async (name: "Slim" | "Wide") => {
    // The transition lines stand on view in Form.
    const form = await openParameters(page, "Form");
    await form.getByRole("radiogroup", { name: "Transition lines" }).getByRole("radio", { name, exact: true }).click();
    await page.keyboard.press("Escape");
    return look(name.toLowerCase());
  };
  const slim = lightFace(await lines("Slim"));
  const wide = lightFace(await lines("Wide"));
  for (const [i, fdi] of ["11", "21"].entries()) expect(wide[i]!, `${fdi} light face, wide over slim`).toBeGreaterThan(slim[i]! + 1);
});
