import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { H, photograph, W } from "../../fixtures/syntheticRetracted";
import { evidenceDir } from "./evidence";

/**
 * The canine and the teeth behind it on a retracted photograph, as drawn: each in its own class's light. Read from
 * the picture itself, zone by zone of each crown's outline: a canine's distal slope turned from the flash is darker
 * than its mesial one; no incisor's band at the cusp of a canine or a premolar; and from the canine to the first
 * molar the light and the colour change tooth by tooth, with no jump at the first molar.
 */
const EVIDENCE_DIR = evidenceDir("side-teeth-light");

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

type Zones = { mesial: number[]; distal: number[]; middle: number[]; cusp: number[] };

test("a canine's distal slope is darker than its mesial one, a canine's or a premolar's cusp has no incisal band, and the row has no jump at the first molar", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).click();
  const records = page.getByRole("region", { name: "Project files" });
  await records.getByLabel("Add retracted photo", { exact: true }).setInputFiles(await retracted(page));
  await records.getByRole("button", { name: "Design smile", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Teeth to design" });
  const chart = dialog.getByRole("group", { name: "Teeth to design", exact: true });
  await chart.getByRole("group", { name: "Upper arch" }).getByRole("button", { name: "5–5", exact: true }).click();
  for (const fdi of [16, 26]) await chart.getByRole("button", { name: `Include FDI ${fdi}` }).click();
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  const photo = page.getByRole("group", { name: "Retracted design photo" });
  await expect(photo.locator(".sd-scene-tooth:not(.is-kept) .sd-scene-stroke")).toHaveCount(12);
  await page.waitForTimeout(1500);

  // Each crown's outline on the screen, before the outlines are hidden.
  const outlines = await photo.locator(".sd-scene-tooth:not(.is-kept)").evaluateAll((nodes) => Object.fromEntries(nodes.map((node) => {
    const stroke = node.querySelector(".sd-scene-stroke") as SVGPathElement;
    const m = stroke.getScreenCTM()!, n = 240, total = stroke.getTotalLength();
    const pts = Array.from({ length: n }, (_, i) => { const p = stroke.getPointAtLength((total * i) / n); const q = new DOMPoint(p.x, p.y).matrixTransform(m); return [q.x, q.y]; });
    return [node.getAttribute("data-fdi")!, pts];
  })));
  const display = page.getByRole("toolbar", { name: "Display" });
  await display.getByRole("button", { name: "Outline", exact: true }).click();
  await page.mouse.move(5, 5);
  await page.waitForTimeout(1000);
  const shot = await page.screenshot();
  fs.writeFileSync(path.join(EVIDENCE_DIR, "retracted-side-teeth.png"), shot);

  // CIELAB of the zones of each crown: across its visible width at mid-height, its mesial and distal thirds; its
  // middle (the middle 40 % of its width over 35–65 % of its length); its cusp (that width over 82–94 %).
  // What its nearer neighbour covers is left out.
  const zones = await page.evaluate(async ({ png, outlines }) => {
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
    const lab = (x: number, y: number) => {
      const o = (Math.round(y) * bitmap.width + Math.round(x)) * 4;
      const lin = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
      const r = lin(data[o]!), gg = lin(data[o + 1]!), b = lin(data[o + 2]!);
      const X = (0.4124 * r + 0.3576 * gg + 0.1805 * b) / 0.95047, Y = 0.2126 * r + 0.7152 * gg + 0.0722 * b, Z = (0.0193 * r + 0.1192 * gg + 0.9505 * b) / 1.08883;
      const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
      return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
    };
    const mean = (labs: number[][]) => labs.length ? [0, 1, 2].map((k) => labs.reduce((s, v) => s + v[k]!, 0) / labs.length) : [NaN, NaN, NaN];
    const out: Record<string, { mesial: number[]; distal: number[]; middle: number[]; cusp: number[] }> = {};
    for (const [fdi, poly] of Object.entries(outlines)) {
      const q = Math.floor(Number(fdi) / 10), k = Number(fdi) % 10, toMesial = q === 1 ? 1 : -1;
      const nearer = Object.entries(outlines).filter(([f]) => Math.floor(Number(f) / 10) === q && Number(f) % 10 < k).map(([, p]) => p);
      const seen = (x: number, y: number) => inside(poly, x, y) && !nearer.some((p) => inside(p, x, y));
      const ys = poly.map((p) => p[1]!), y0 = Math.min(...ys), y1 = Math.max(...ys);
      const zone = { mesial: [] as number[][], distal: [] as number[][], middle: [] as number[][], cusp: [] as number[][] };
      for (let y = Math.ceil(y0); y <= y1; y++) {
        const t = (y - y0) / (y1 - y0);
        const row: number[] = [];
        for (let x = Math.floor(Math.min(...poly.map((p) => p[0]!))); x <= Math.max(...poly.map((p) => p[0]!)); x++) if (seen(x, y)) row.push(x);
        if (row.length < 6) continue;
        const a = row[0]!, b = row[row.length - 1]!, w = b - a;
        for (const x of row) {
          const s = toMesial > 0 ? (x - a) / w : (b - x) / w; // 0 distal … 1 mesial
          if (t > 0.35 && t < 0.65) { if (s < 1 / 3) zone.distal.push(lab(x, y)); else if (s > 2 / 3) zone.mesial.push(lab(x, y)); }
          if (Math.abs(s - 0.5) < 0.2 && t > 0.35 && t < 0.65) zone.middle.push(lab(x, y));
          if (Math.abs(s - 0.5) < 0.2 && t > 0.82 && t < 0.94) zone.cusp.push(lab(x, y));
        }
      }
      out[fdi] = { mesial: mean(zone.mesial), distal: mean(zone.distal), middle: mean(zone.middle), cusp: mean(zone.cusp) };
    }
    return out;
  }, { png: shot.toString("base64"), outlines }) as Record<string, Zones>;
  fs.writeFileSync(path.join(EVIDENCE_DIR, "zones.json"), JSON.stringify(zones, null, 1));

  const chroma = (v: number[]) => Math.hypot(v[1]!, v[2]!);
  for (const side of [1, 2]) {
    const at = (k: number) => zones[`${side}${k}`]!;
    // The canine's distal third, turned from the flash, darker than its mesial third.
    expect(at(3).mesial[0]! - at(3).distal[0]!, `${side}3 mesial over distal`).toBeGreaterThan(3);
    // No incisal band at a canine's or a premolar's cusp: not bluer than its middle (an incisor's translucent
    // band before the dark of the mouth is; which class takes which band is held in `classLook.test.ts`).
    for (const k of [3, 4, 5]) expect(at(k).middle[2]! - at(k).cusp[2]!, `${side}${k} cusp's blue`).toBeLessThan(2.5);
    // From the canine to the first molar: the step between the second premolar and the molar in light and in
    // chroma no larger than the row's other steps between neighbours behind the lateral, and a few units at most.
    const steps = [[3, 4], [4, 5], [5, 6]].map(([p, q]) => ({ dl: at(q!).middle[0]! - at(p!).middle[0]!, dc: chroma(at(q!).middle) - chroma(at(p!).middle) }));
    const largest = Math.max(Math.abs(steps[0]!.dl), Math.abs(steps[1]!.dl));
    expect(Math.abs(steps[2]!.dl), `${side}5|${side}6 light`).toBeLessThan(Math.max(4, largest + 2));
    expect(Math.abs(steps[2]!.dc), `${side}5|${side}6 chroma`).toBeLessThan(Math.max(3, Math.abs(steps[0]!.dc) + 2, Math.abs(steps[1]!.dc) + 2));
  }
});
