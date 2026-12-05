import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { chooseTreatment } from "./treatmentChart";

/**
 * The colour of the designed crowns as the real renderer draws them, measured
 * on the canvas of each photograph (RESEARCH section 6, the parts that need a
 * GPU): a colour picked from a tooth is drawn as that tooth, and a crown in
 * the shade nearest the photo's own teeth is not lighter than they are.
 *
 * "The middle third" is the band 36–64 % down the designed outline, in its
 * middle 40 % across, read as the median of its lightness (the 30th–70th
 * percentile, so a wet highlight does not count as the tooth's colour, as a
 * dentist does not take a shade off a highlight).
 */

type Pane = { cam: number[]; map: number[]; url: string };

const lab = ([R, G, B]: readonly number[]) => {
  const l = (v: number) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const [r, g, b] = [l(R!), l(G!), l(B!)];
  const X = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047, Y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
  const Z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))] as const;
};

/** CIEDE2000 (Sharma, Wu & Dalal 2005). */
function de00(p: readonly number[], q: readonly number[]): number {
  const [L1, a1, b1] = lab(p), [L2, a2, b2] = lab(q);
  const rad = Math.PI / 180;
  const Cb = (Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2;
  const G = 0.5 * (1 - Math.sqrt(Cb ** 7 / (Cb ** 7 + 25 ** 7)));
  const a1p = a1 * (1 + G), a2p = a2 * (1 + G), C1 = Math.hypot(a1p, b1), C2 = Math.hypot(a2p, b2);
  const h1 = (Math.atan2(b1, a1p) / rad + 360) % 360, h2 = (Math.atan2(b2, a2p) / rad + 360) % 360;
  let dh = h2 - h1; if (dh > 180) dh -= 360; else if (dh < -180) dh += 360;
  const dH = 2 * Math.sqrt(C1 * C2) * Math.sin((dh * rad) / 2);
  const Lb = (L1 + L2) / 2, Cp = (C1 + C2) / 2;
  const hb = Math.abs(h1 - h2) > 180 ? (h1 + h2 + 360) / 2 : (h1 + h2) / 2;
  const T = 1 - 0.17 * Math.cos((hb - 30) * rad) + 0.24 * Math.cos(2 * hb * rad) + 0.32 * Math.cos((3 * hb + 6) * rad) - 0.2 * Math.cos((4 * hb - 63) * rad);
  const SL = 1 + (0.015 * (Lb - 50) ** 2) / Math.sqrt(20 + (Lb - 50) ** 2), SC = 1 + 0.045 * Cp, SH = 1 + 0.015 * Cp * T;
  const RT = -2 * Math.sqrt(Cp ** 7 / (Cp ** 7 + 25 ** 7)) * Math.sin(60 * Math.exp(-(((hb - 275) / 25) ** 2)) * rad);
  return Math.sqrt(((L2 - L1) / SL) ** 2 + ((C2 - C1) / SC) ** 2 + (dH / SH) ** 2 + RT * ((C2 - C1) / SC) * (dH / SH));
}

/** The canvas of a photograph pane and how its photo pixels map onto it, once the picture has settled. */
async function readPane(page: Page, pane: Locator): Promise<Pane> {
  let last = "";
  for (let i = 0; i < 20; i++) {
    const sig = await pane.locator("canvas").first().evaluate((c: HTMLCanvasElement) => { const u = c.toDataURL(); return `${u.length}:${u.slice(-160)}`; });
    if (sig === last) break;
    last = sig;
    await page.waitForTimeout(600);
  }
  return pane.evaluate((node) => {
    const svg = node.querySelector("svg.sd-scene-overlay") as SVGSVGElement;
    const canvas = node.querySelector("canvas") as HTMLCanvasElement;
    const cam = (svg.getAttribute("data-camera") ?? "1 0 0").split(" ").map(Number);
    const box = canvas.getBoundingClientRect(), sbox = svg.getBoundingClientRect(), view = svg.viewBox.baseVal;
    return {
      cam,
      map: [sbox.width / view.width * canvas.width / box.width, sbox.height / view.height * canvas.height / box.height,
        (sbox.left - box.left) * canvas.width / box.width, (sbox.top - box.top) * canvas.height / box.height],
      url: canvas.toDataURL("image/png"),
    };
  });
}

/** The outline of a tooth in photo pixels (the Outline switch must be on). */
function outlineOf(pane: Locator, fdi: number): Promise<number[][]> {
  return pane.locator(`.sd-scene-tooth[data-fdi="${fdi}"]`).first().evaluate((node) => {
    const [s, x, y] = (node.closest("svg")?.getAttribute("data-camera") ?? "1 0 0").split(" ").map(Number);
    const nums = (node.querySelector(".sd-scene-stroke")?.getAttribute("d") ?? "").match(/-?\d+(?:\.\d+)?/g)!.map(Number);
    const pts: number[][] = [];
    for (let i = 0; i + 1 < nums.length; i += 2) pts.push([(nums[i]! - x!) / s!, (nums[i + 1]! - y!) / s!]);
    return pts;
  });
}

/** A band of an outline on a pane (the middle third unless told), as described above; or a small patch around a photo point. */
function sample(page: Page, pane: Pane, poly: number[][] | null, at?: { x: number; y: number }, band: readonly [number, number] = [0.36, 0.64]): Promise<number[]> {
  return page.evaluate(async ({ pane, poly, at, band }) => {
    const img = new Image(); img.src = pane.url; await img.decode();
    const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
    const g = c.getContext("2d")!; g.drawImage(img, 0, 0);
    const [s, x, y] = pane.cam as [number, number, number]; const [kx, ky, ox, oy] = pane.map as [number, number, number, number];
    const toCanvas = ([px, py]: number[]) => [(px! * s + x) * kx + ox, (py! * s + y) * ky + oy] as const;
    const lin = (v: number) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    const take: number[][] = [];
    if (at) {
      const [cx, cy] = toCanvas([at.x, at.y]);
      const d = g.getImageData(Math.round(cx) - 3, Math.round(cy) - 3, 7, 7).data;
      for (let i = 0; i < d.length; i += 4) take.push([d[i]!, d[i + 1]!, d[i + 2]!]);
    } else {
      const P = poly!.map(toCanvas);
      const xs = P.map((p) => p[0]), ys = P.map((p) => p[1]);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      const inside = (px: number, py: number) => { let a = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, yi] = P[i]!, [xj, yj] = P[j]!; if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) a = !a; } return a; };
      for (let py = y0 + (y1 - y0) * band[0]!; py < y0 + (y1 - y0) * band[1]!; py++) for (let px = x0 + (x1 - x0) * 0.3; px < x0 + (x1 - x0) * 0.7; px++) {
        if (!inside(px, py)) continue;
        const d = g.getImageData(Math.floor(px), Math.floor(py), 1, 1).data;
        take.push([d[0]!, d[1]!, d[2]!]);
      }
    }
    take.sort((p, q) => (0.2126 * lin(p[0]!) + 0.7152 * lin(p[1]!) + 0.0722 * lin(p[2]!)) - (0.2126 * lin(q[0]!) + 0.7152 * lin(q[1]!) + 0.0722 * lin(q[2]!)));
    const mid = take.slice(Math.floor(take.length * 0.3), Math.max(Math.floor(take.length * 0.3) + 1, Math.floor(take.length * 0.7)));
    return [0, 1, 2].map((k) => mid.reduce((a, p) => a + p[k]!, 0) / mid.length);
  }, { pane, poly, at, band });
}

async function openTwoPhotos(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "New project", exact: true }).click();
  // The synthetic portrait and its own mouth, twice as large: retracted = 2 × (portrait − (345, 585)).
  const original = await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url));
  const crop = await page.evaluate(async (base64) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0))]));
    const canvas = document.createElement("canvas");
    canvas.width = 680; canvas.height = 320;
    canvas.getContext("2d")!.drawImage(bitmap, 345, 585, 340, 160, 0, 0, 680, 320);
    return canvas.toDataURL("image/png").split(",")[1]!;
  }, original.toString("base64"));
  const files = page.getByRole("region", { name: "Project files" });
  await files.getByLabel("Add face photo", { exact: true }).setInputFiles({ name: "portrait.jpg", mimeType: "image/jpeg", buffer: original });
  await files.getByLabel("Add retracted photo", { exact: true }).setInputFiles({ name: "retracted.png", mimeType: "image/png", buffer: Buffer.from(crop, "base64") });
  await expect(page.locator(".sd-case-filename", { hasText: "retracted.png" })).toBeVisible();
  // The program matches this pair by itself and goes past the matching screen to the chart.
  await files.getByRole("button", { name: "Design smile", exact: true }).click();
  await chooseTreatment(page);
  await expect(page.getByRole("group", { name: "Retracted design photo" })).toBeVisible();
}

const display = (page: Page, name: string) => page.getByRole("toolbar", { name: "Display" }).getByRole("button", { name, exact: true });

async function setOutline(page: Page, on: boolean) {
  const button = display(page, "Outline");
  if ((await button.getAttribute("aria-pressed") === "true") !== on) await button.click();
}

test("a colour picked from a tooth is drawn as that tooth, in the portrait and in the retracted photograph", async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await openTwoPhotos(page);
  const panes = page.locator(".sd-photo-pane");
  if (await display(page, "References").getAttribute("aria-pressed") === "true") await display(page, "References").click();

  const colour = page.getByRole("dialog", { name: "Design parameters" });
  const results: string[] = [];
  for (const index of [0, 1]) {
    await page.getByRole("toolbar", { name: "Tools" }).getByRole("button", { name: "Colour", exact: true }).click();
    // The Colour stage gives the room to the retracted photograph and keeps the other as a thumbnail: to take a
    // colour from the portrait, bring it forward first, as a person does (a press on a hidden pane lands on the other).
    if (await panes.nth(index).getAttribute("data-hidden")) {
      await page.locator(".sd-pane-thumb").click();
      await expect(panes.nth(index)).not.toHaveAttribute("data-hidden", /.*/);
    }
    // Press the photo's own 11 at the middle of its designed outline (drawn on the photograph in the room only).
    await setOutline(page, true);
    const poly = await outlineOf(panes.nth(index), 11);
    await setOutline(page, false);
    const xs = poly.map((p) => p[0]!), ys = poly.map((p) => p[1]!);
    const at = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: Math.min(...ys) + (Math.max(...ys) - Math.min(...ys)) * 0.5 };
    await colour.getByRole("button", { name: "Pick colour from photo" }).click();
    await expect(colour).toBeHidden();
    const before = await readPane(page, panes.nth(index));
    const pressed = await sample(page, before, null, at);
    const point = await panes.nth(index).locator("svg.sd-scene-overlay").evaluate((svg, p) => {
      const [s, x, y] = (svg.getAttribute("data-camera") ?? "1 0 0").split(" ").map(Number);
      const box = svg.getBoundingClientRect(), view = (svg as SVGSVGElement).viewBox.baseVal;
      return { x: box.left + ((p.x * s! + x!) * box.width) / view.width, y: box.top + ((p.y * s! + y!) * box.height) / view.height };
    }, at);
    await page.mouse.click(point.x, point.y);
    await expect(colour).toBeVisible();
    await expect(colour.getByRole("radiogroup", { name: "Shade" }).getByRole("radio", { checked: true })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await display(page, "After").click();
    // The photograph pressed is looked at again where it stands in the room (a hidden one draws no outlines).
    if (await panes.nth(index).getAttribute("data-hidden")) {
      await page.locator(".sd-pane-thumb").click();
      await expect(panes.nth(index)).not.toHaveAttribute("data-hidden", /.*/);
    }
    const drawn = await sample(page, await readPane(page, panes.nth(index)), poly);
    const error = de00(pressed, drawn);
    results.push(`${index ? "retracted" : "portrait"}: pressed ${pressed.map(Math.round)} drawn ${drawn.map(Math.round)} ΔE00 ${error.toFixed(2)}`);
    expect(error, results.join("; ")).toBeLessThanOrEqual(3);
  }
  test.info().annotations.push({ type: "pick", description: results.join("; ") });
  expect(errors).toEqual([]);
});

test("on the retracted photograph a crown in the shade of the photo's own teeth is not lighter than they are", async ({ page }) => {
  test.setTimeout(120_000);
  await openTwoPhotos(page);
  const pane = page.locator(".sd-photo-pane").nth(1);
  await setOutline(page, true);
  const poly = await outlineOf(pane, 11);
  await setOutline(page, false);
  await display(page, "Before").click();
  const own = await sample(page, await readPane(page, pane), poly);
  // The shade of the photo's own central, taken where the program reads it.
  const xs = poly.map((p) => p[0]!), ys = poly.map((p) => p[1]!);
  const at = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
  const colour = page.getByRole("dialog", { name: "Design parameters" });
  await page.getByRole("toolbar", { name: "Tools" }).getByRole("button", { name: "Colour", exact: true }).click();
  await colour.getByRole("button", { name: "Pick colour from photo" }).click();
  await expect(colour).toBeHidden();
  // The picture moves back when the window goes: press only once it stands still.
  await readPane(page, pane);
  const point = await pane.locator("svg.sd-scene-overlay").evaluate((svg, p) => {
    const [s, x, y] = (svg.getAttribute("data-camera") ?? "1 0 0").split(" ").map(Number);
    const box = svg.getBoundingClientRect(), view = (svg as SVGSVGElement).viewBox.baseVal;
    return { x: box.left + ((p.x * s! + x!) * box.width) / view.width, y: box.top + ((p.y * s! + y!) * box.height) / view.height };
  }, at);
  await page.mouse.click(point.x, point.y);
  await expect(colour).toBeVisible();
  // The colour taken from the photo, not a preset.
  await expect(colour.getByRole("radiogroup", { name: "Shade" }).getByRole("radio", { checked: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await display(page, "After").click();
  const drawn = await sample(page, await readPane(page, pane), poly);
  test.info().annotations.push({ type: "own shade", description: `own ${own.map(Math.round)} drawn ${drawn.map(Math.round)} ΔL* ${(lab(drawn)[0] - lab(own)[0]).toFixed(2)}` });
  // Not lighter, but for the wet highlights a crown carries in its middle third (1.5 L*).
  expect(lab(drawn)[0] - lab(own)[0]).toBeLessThanOrEqual(1.5);
});

test("the neck of a crown is its tooth's own colour on every step of the ladder: no red band at the gum", async ({ page }) => {
  // No red on the warm colour variants near the gum: it is not there in a mouth. The cervical band (5–20 % down the outline) against the middle third of the same crown, per step:
  // its hue no more than 10° towards orange (its key turns it 8° as a natural central's neck, with the hold's 2°: at
  // the middle's own hue the darker neck read khaki-olive on Warm), its chroma no more than the key's most, 10 C*
  // above (a natural central's neck: +7.7 on 10.7; before the key, 6; before that, 13–16° towards red and up to +13).
  test.setTimeout(150_000);
  await openTwoPhotos(page);
  const pane = page.locator(".sd-photo-pane").nth(1);
  await page.getByRole("toolbar", { name: "Tools" }).getByRole("button", { name: "Colour", exact: true }).click();
  await setOutline(page, true);
  const polys = [await outlineOf(pane, 11), await outlineOf(pane, 12)];
  await setOutline(page, false);
  const colour = page.getByRole("dialog", { name: "Design parameters" });
  const lch = (rgb: readonly number[]) => { const [l, a, b] = lab(rgb); return { l, c: Math.hypot(a, b), h: (Math.atan2(b, a) * 180) / Math.PI }; };
  const rows: string[] = [];
  for (const step of ["Bleach 2", "Natural", "Warm", "Deep"]) {
    await colour.getByRole("radiogroup", { name: "Shade" }).getByRole("radio", { name: step, exact: true }).click();
    await page.waitForTimeout(400);
    const read = await readPane(page, pane);
    for (const [i, poly] of polys.entries()) {
      const neck = lch(await sample(page, read, poly, undefined, [0.05, 0.2]));
      const middle = lch(await sample(page, read, poly));
      rows.push(`${step} ${i ? 12 : 11}: neck h ${neck.h.toFixed(1)} C ${neck.c.toFixed(1)}, middle h ${middle.h.toFixed(1)} C ${middle.c.toFixed(1)}`);
      expect(neck.h - middle.h, rows.join("; ")).toBeGreaterThanOrEqual(-10);
      expect(neck.c - middle.c, rows.join("; ")).toBeLessThanOrEqual(10);
    }
  }
  test.info().annotations.push({ type: "necks", description: rows.join("; ") });
});

test("the eyedropper shows the circle it takes under the pointer, the same part of the tooth at any zoom; Escape takes nothing", async ({ page }) => {
  test.setTimeout(120_000);
  await openTwoPhotos(page);
  const pane = page.locator(".sd-photo-pane").nth(1);
  await setOutline(page, true);
  const poly = await outlineOf(pane, 11);
  await setOutline(page, false);
  const colour = page.getByRole("dialog", { name: "Design parameters" });
  await page.getByRole("toolbar", { name: "Tools" }).getByRole("button", { name: "Colour", exact: true }).click();
  const checked = () => colour.getByRole("radiogroup", { name: "Shade" }).locator('[aria-checked="true"], [data-near]')
    .evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  const stepBefore = await checked();
  await colour.getByRole("button", { name: "Pick colour from photo" }).click();
  await expect(colour).toBeHidden();
  await readPane(page, pane);
  const xs = poly.map((p) => p[0]!), ys = poly.map((p) => p[1]!);
  const middle = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
  const onPage = () => pane.locator("svg.sd-scene-overlay").evaluate((svg, p) => {
    const [s, x, y] = (svg.getAttribute("data-camera") ?? "1 0 0").split(" ").map(Number);
    const box = svg.getBoundingClientRect(), view = (svg as SVGSVGElement).viewBox.baseVal;
    return { x: box.left + ((p.x * s! + x!) * box.width) / view.width, y: box.top + ((p.y * s! + y!) * box.height) / view.height, s: s! };
  }, middle);
  const ring = pane.locator("svg.sd-shade-ring");
  // Before the pointer is on the photograph the ring rests at the middle of the scene, where Enter takes from the
  // keyboard; then it follows the pointer, brought there in steps as a hand moves.
  await expect(ring).toHaveAttribute("data-ring", /.+/);
  const resting = (await ring.getAttribute("data-ring"))!;
  const at = await onPage();
  await page.mouse.move(at.x - 120, at.y + 90);
  await page.mouse.move(at.x, at.y, { steps: 12 });
  await expect(ring).toHaveAttribute("data-ring", /.+/);
  await expect(ring).not.toHaveAttribute("data-ring", resting);
  const first = (await ring.getAttribute("data-ring"))!.split(" ").map(Number);
  await expect(pane.locator(".sd-shade-ring-swatch")).toHaveAttribute("data-colour", /^rgb\(/);
  // Nearer at the tooth (as a pinch: WebKit's test wheel reads as a trackpad scroll, which moves the picture): the
  // ring grows with the picture, so it covers the same part of the tooth.
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -60);
  await page.keyboard.up("Control");
  await page.waitForTimeout(600);
  const zoomed = await onPage();
  await page.mouse.move(zoomed.x, zoomed.y, { steps: 6 });
  await expect.poll(async () => Number((await ring.getAttribute("data-ring"))?.split(" ")[2])).not.toBe(first[2]);
  const second = (await ring.getAttribute("data-ring"))!.split(" ").map(Number);
  expect(second[2]! / first[2]!).toBeCloseTo(zoomed.s / at.s, 2);
  // Escape: the window comes back, the colour as it was, the ring gone.
  await page.keyboard.press("Escape");
  await expect(colour).toBeVisible();
  expect(await checked()).toEqual(stepBefore);
  await expect(ring).toHaveCount(0);
});
