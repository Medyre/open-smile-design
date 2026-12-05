import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { crownOutlines, syntheticRetracted } from "./crownZones";
import { evidenceDir } from "./evidence";

/**
 * Where the new crowns meet on a retracted photograph, as drawn: between two neighbours the gingival embrasure is a
 * pink papilla down to their contact, narrowing as it goes, and none of the old teeth (the synthetic photograph's
 * enamel) shows there; a lateral moved by hand away from its central leaves no old enamel between them (the papilla
 * over the gap, the dark below it); and the gum over a canine has no straight line drawn in it.
 */
const EVIDENCE_DIR = evidenceDir("joints-on-photo");

/** What a pixel of the picture is: the photograph's gum (pink), enamel (light, not pink) or dark. */
type Kinds = { gum: number; enamel: number; dark: number; n: number };

/** Counts the kinds of the pixels between two neighbouring outlines (outside both) in each row from y0 to y1. */
async function between(page: Page, shot: Buffer, a: number[][], b: number[][], y0: number, y1: number): Promise<{ rows: { y: number; width: number; gum: number }[]; all: Kinds }> {
  return page.evaluate(async ({ png, a, b, y0, y1 }) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], { type: "image/png" }));
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width; canvas.height = bitmap.height;
    const g = canvas.getContext("2d")!;
    g.drawImage(bitmap, 0, 0);
    const data = g.getImageData(0, 0, bitmap.width, bitmap.height).data;
    const span = (poly: number[][], y: number): [number, number] | null => {
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < poly.length; i++) {
        const [x0, ya] = poly[i]!, [x1, yb] = poly[(i + 1) % poly.length]!;
        if ((ya! - y) * (yb! - y) > 0 || ya === yb) continue;
        const x = x0! + ((y - ya!) / (yb! - ya!)) * (x1! - x0!);
        lo = Math.min(lo, x); hi = Math.max(hi, x);
      }
      return hi >= lo ? [lo, hi] : null;
    };
    const left = (a[0]![0]! + a[a.length >> 1]![0]!) < (b[0]![0]! + b[b.length >> 1]![0]!) ? a : b, right = left === a ? b : a;
    const all = { gum: 0, enamel: 0, dark: 0, n: 0 };
    const rows: { y: number; width: number; gum: number }[] = [];
    for (let y = Math.ceil(y0); y <= Math.floor(y1); y++) {
      const l = span(left, y), r = span(right, y);
      if (!l || !r) continue;
      // Two pixels in from each outline: their antialiased edges are the crowns'.
      const xa = Math.ceil(l[1] + 2), xb = Math.floor(r[0] - 2);
      let gum = 0;
      for (let x = xa; x <= xb; x++) {
        const o = (y * bitmap.width + x) * 4, R = data[o]!, G = data[o + 1]!, B = data[o + 2]!;
        all.n++;
        if (R - G > 45 && B > G - 15) { all.gum++; gum++; } else if (R + G + B > 480 && G - B < 45) all.enamel++; else if (R + G + B < 180) all.dark++;
      }
      rows.push({ y, width: Math.max(0, xb - xa + 1), gum });
    }
    return { rows, all };
  }, { png: shot.toString("base64"), a, b, y0, y1 });
}

const top = (poly: number[][]) => Math.min(...poly.map((p) => p[1]!));
const bottom = (poly: number[][]) => Math.max(...poly.map((p) => p[1]!));

async function picture(page: Page, photo: Locator, name: string) {
  const display = page.getByRole("toolbar", { name: "Display" });
  const outline = display.getByRole("button", { name: "Outline", exact: true });
  const outlines = await crownOutlines(photo);
  if ((await outline.getAttribute("aria-pressed")) === "true") await outline.click();
  await page.mouse.move(5, 5);
  await page.waitForTimeout(1200);
  const shot = await page.screenshot();
  fs.writeFileSync(path.join(EVIDENCE_DIR, name), shot);
  await outline.click();
  await page.waitForTimeout(300);
  return { outlines, shot };
}

test("between new crowns a pink papilla comes down to the contact and no old tooth shows, a lateral moved away included", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).click();
  const records = page.getByRole("region", { name: "Project files" });
  await records.getByLabel("Add retracted photo", { exact: true }).setInputFiles(await syntheticRetracted(page));
  await records.getByRole("button", { name: "Design smile", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Teeth to design" });
  await dialog.getByRole("group", { name: "Teeth to design", exact: true }).getByRole("group", { name: "Upper arch" }).getByRole("button", { name: "5–5", exact: true }).click();
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  const photo = page.getByRole("group", { name: "Retracted design photo" });
  await expect(photo.locator(".sd-scene-tooth:not(.is-kept) .sd-scene-stroke")).toHaveCount(10);
  await page.waitForTimeout(1500);

  // The first design: between each two front neighbours, from the higher crown's top down to their contact.
  const first = await picture(page, photo, "proposal.png");
  for (const [m, d] of [[11, 21], [11, 12], [21, 22]] as const) {
    const a = first.outlines[m]!, b = first.outlines[d]!;
    const y0 = Math.min(top(a), top(b)), y1 = Math.min(bottom(a), bottom(b));
    const { rows, all } = await between(page, first.shot, a, b, y0, y0 + 0.35 * (y1 - y0));
    test.info().annotations.push({ type: `${m}|${d}`, description: JSON.stringify(all) });
    // No old tooth between the new crowns.
    expect(all.enamel / Math.max(1, all.n)).toBeLessThan(0.008);
    // The papilla: gum, and narrower towards the contact.
    expect(all.gum / Math.max(1, all.n)).toBeGreaterThan(0.85);
    const open = rows.filter((r) => r.width > 0);
    if (open.length >= 6) {
      const third = Math.floor(open.length / 3);
      const mean = (rs: typeof open) => rs.reduce((s, r) => s + r.width, 0) / rs.length;
      expect(mean(open.slice(0, third))).toBeGreaterThan(mean(open.slice(-third)));
    }
  }

  // The gum over the left canine: no row across its middle stands apart from the one above it (a straight edge).
  {
    const c = first.outlines[13]!;
    const xs = c.map((p) => p[0]!), x0 = Math.min(...xs), x1 = Math.max(...xs), y = top(c);
    const step = await page.evaluate(async ({ png, x0, x1, y }) => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(png), (ch) => ch.charCodeAt(0))], { type: "image/png" }));
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width; canvas.height = bitmap.height;
      const g = canvas.getContext("2d")!;
      g.drawImage(bitmap, 0, 0);
      const data = g.getImageData(0, 0, bitmap.width, bitmap.height).data;
      const w = x1 - x0, rowMean = (yy: number) => {
        let s = 0, n = 0;
        for (let x = Math.round(x0 + 0.15 * w); x <= Math.round(x1 - 0.15 * w); x++) { const o = (yy * bitmap.width + x) * 4; s += data[o]! + data[o + 1]! + data[o + 2]!; n++; }
        return s / n / 3;
      };
      let most = 0;
      for (let yy = Math.round(y - 0.4 * w); yy < Math.round(y - 3); yy++) most = Math.max(most, Math.abs(rowMean(yy + 1) - rowMean(yy)));
      return most;
    }, { png: first.shot.toString("base64"), x0, x1, y });
    test.info().annotations.push({ type: "13 gum step", description: step.toFixed(1) });
    expect(step).toBeLessThan(8);
  }

  // The lateral moved by hand half a millimetre away from its central: the space between them shows no old tooth.
  const lateral = photo.locator('.sd-scene-tooth[data-fdi="12"]:not(.is-kept) .sd-scene-stroke');
  const box = (await lateral.boundingBox())!;
  const centralBox = (await photo.locator('.sd-scene-tooth[data-fdi="11"]:not(.is-kept) .sd-scene-stroke').boundingBox())!;
  const shift = Math.max(4, Math.round(0.06 * centralBox.width));
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5 - shift, box.y + box.height * 0.5, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(1500);
  const moved = await picture(page, photo, "lateral-moved.png");
  const a = moved.outlines[11]!, b = moved.outlines[12]!;
  const y0 = Math.max(top(a), top(b)), y1 = Math.min(bottom(a), bottom(b));
  const { all } = await between(page, moved.shot, a, b, y0, y0 + 0.7 * (y1 - y0));
  test.info().annotations.push({ type: "11|12 moved", description: JSON.stringify(all) });
  expect(all.n).toBeGreaterThan(20);
  expect(all.enamel / all.n).toBeLessThan(0.025);
  expect(all.gum).toBeGreaterThan(0);
});
