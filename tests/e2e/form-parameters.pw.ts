import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { detailed, openParameters, slider } from "./designParameters";
import { evidenceDir } from "./evidence";
import { facelessPhoto } from "./faceless";
import { inTeeth } from "./stages";
import { saveAndReopen } from "./workFile";

/**
 * Teeth › Form on the built-in crowns: one crown, its form from numbers. Every control changes the outline of the
 * teeth it reaches, one ⌘Z takes it back, Apply to sends it to the chosen tooth or to the row, and a saved file
 * opens with the values it was saved with.
 */
const EVIDENCE = evidenceDir("form-parameters");

async function designOnRetracted(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: "New project", exact: true }).click();
  await page.getByLabel("Add retracted photo", { exact: true }).setInputFiles({
    name: "retracted.jpg", mimeType: "image/jpeg", buffer: await facelessPhoto(page),
  });
  await page.getByRole("button", { name: "Design smile", exact: true }).click();
  await page.getByRole("dialog", { name: "Teeth to design" }).getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.locator(".sd-scene-tooth .sd-scene-stroke")).toHaveCount(6);
}

const outline = (page: Page, fdi: number) => page.locator(`.sd-scene-tooth[data-fdi="${fdi}"] .sd-scene-stroke`).first();
const d = (page: Page, fdi: number) => outline(page, fdi).getAttribute("d");
/** The outline's form, whatever its place and size on screen: its points in its own box, to a hundredth. */
const shapeOf = async (page: Page, fdi: number) => {
  const n = ((await d(page, fdi)) ?? "").match(/-?[\d.]+/g)!.map(Number);
  const xs = n.filter((_, i) => i % 2 === 0), ys = n.filter((_, i) => i % 2 === 1);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return xs.map((x, i) => `${((x - x0) / (x1 - x0)).toFixed(2)},${((ys[i]! - y0) / (y1 - y0)).toFixed(2)}`).join(" ");
};

/** The scene's painted canvas, small, as numbers. */
const picture = (page: Page) => page.evaluate(() => {
  const c = [...document.querySelectorAll("canvas")].filter((k) => (k as HTMLCanvasElement).dataset.paints && k.getBoundingClientRect().width > 300)
    .sort((a, b) => (b as HTMLCanvasElement).width - (a as HTMLCanvasElement).width)[0] as HTMLCanvasElement;
  const s = document.createElement("canvas"); s.width = Math.round(c.width / 4); s.height = Math.round(c.height / 4);
  s.getContext("2d")!.drawImage(c, 0, 0, s.width, s.height);
  return Array.from(s.getContext("2d")!.getImageData(0, 0, s.width, s.height).data);
});
const changed = (a: number[], b: number[]) => { let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!) > 12) n++; return n; };
const settled = async (page: Page) => { let last = ""; for (let i = 0; i < 20; i++) { await page.waitForTimeout(400); const now = JSON.stringify(await picture(page)); if (now === last) return; last = now; } };

/** A control changes the outline of `fdi`; one Undo puts it back. */
async function changesAndUndoes(page: Page, fdi: number, act: () => Promise<void>, what: string) {
  const before = await d(page, fdi);
  await act();
  await expect.poll(() => d(page, fdi), { message: `${what} changes tooth ${fdi}` }).not.toBe(before);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => d(page, fdi), { message: `Undo takes ${what} back` }).toBe(before);
}

/** A slider's value moved to the other side of its track. */
async function moveFar(form: Locator, name: string) {
  const s = slider(form, name);
  const track = s.track;
  const [now, lo, hi] = await Promise.all([s.value(), track.getAttribute("min").then(Number), track.getAttribute("max").then(Number)]);
  await s.type(now - lo > hi - now ? lo + (hi - lo) * 0.1 : hi - (hi - lo) * 0.1);
}

test("every control of Teeth › Form changes the crowns it reaches, and one Undo takes it back", async ({ page }) => {
  test.setTimeout(240_000);
  await designOnRetracted(page);
  const form = await openParameters(page, "Form");
  await expect(form.getByRole("radiogroup", { name: "Shape" })).toBeVisible();
  // The row's crowns are the library's own: no type is lit, the age reads adult.
  await expect(form.getByRole("radiogroup", { name: "Shape" }).getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(form.getByRole("button", { name: /^Age: Adult, type a value$/ })).toBeVisible();
  fs.mkdirSync(EVIDENCE, { recursive: true });
  await form.screenshot({ path: path.join(EVIDENCE, "form-window.png") });

  for (const type of ["Oval", "Square", "Tapered"]) {
    await changesAndUndoes(page, 11, () => form.getByRole("radiogroup", { name: "Shape" }).getByRole("radio", { name: type }).click(), type);
  }
  // The age changes the outline and the painted crowns.
  await settled(page);
  const adult = await picture(page);
  await changesAndUndoes(page, 11, async () => {
    await slider(form, "Age").type(0);
    await expect(form.getByRole("button", { name: /^Age: Young, type a value$/ })).toBeVisible();
    await settled(page);
    expect(changed(adult, await picture(page)), "the young row is painted otherwise").toBeGreaterThan(50);
  }, "Age");
  await changesAndUndoes(page, 11, () => form.getByRole("radiogroup", { name: "Incisal edges" }).getByRole("radio", { name: "Soft" }).click(), "Incisal edges");
  // The transition lines stand on view, drawn.
  expect(await form.getByRole("radiogroup", { name: "Transition lines" }).isVisible()).toBe(true);

  const more = await detailed(form);
  for (const name of ["Edge curve", "Mesial angle rounding", "Distal angle rounding", "Wear", "Neck width", "Widest point", "Mesial contact", "Distal contact"]) {
    await changesAndUndoes(page, 11, () => moveFar(more, name), name);
  }
  // Where the crown is widest is said by the drawn ends: nearer the neck, nearer the edge.
  for (const end of ["nearer the neck", "nearer the edge"]) await expect(more.getByRole("button", { name: `Widest point: ${end}`, exact: true })).toBeVisible();
  // A cusp's numbers are the canine's.
  await changesAndUndoes(page, 13, () => moveFar(more, "Cusp angle"), "Cusp angle");
  // What another control already sets is not offered again: the shares of the shape types (Shape), the lobes (Age), the
  // lines' width (Transition lines), their course and sharpness, the halves' asymmetry, the cusp's tip (the hand on it).
  for (const gone of ["Oval form", "Square form", "Tapered form", "Lobes", "Line width", "Line taper", "Line sharpness", "M/D asymmetry", "Cusp tip"])
    await expect(form.getByRole("slider", { name: gone, exact: true })).toHaveCount(0);
});

test("Apply to sends a form to the chosen tooth or to the row, and the saved file opens with it", async ({ page }) => {
  test.setTimeout(180_000);
  await designOnRetracted(page);
  await (await inTeeth(page, "Tooth 11")).click();
  const form = await openParameters(page, "Form");
  const scope = form.getByRole("radiogroup", { name: "Apply to" });
  await scope.getByRole("radio", { name: "Tooth 11", exact: true }).click();

  const before = { 11: await d(page, 11), 21: await d(page, 21), 12: await d(page, 12) };
  await form.getByRole("radiogroup", { name: "Shape" }).getByRole("radio", { name: "Tapered" }).click();
  await expect.poll(() => d(page, 11)).not.toBe(before[11]);
  expect(await d(page, 21), "the twin does not follow by itself").toBe(before[21]);
  expect(await d(page, 12)).toBe(before[12]);
  await expect(form.getByRole("radiogroup", { name: "Shape" }).getByRole("radio", { name: "Tapered" })).toHaveAttribute("aria-checked", "true");

  // The row: every tooth takes it, the chosen one keeps the type its own hand gave it.
  await scope.getByRole("radio", { name: "All teeth", exact: true }).click();
  const tapered11 = await d(page, 11);
  await slider(form, "Age").type(20);
  await expect.poll(() => d(page, 21)).not.toBe(before[21]);
  await expect.poll(() => d(page, 12)).not.toBe(before[12]);
  const more = await detailed(form);
  await slider(more, "Wear").type(60);
  await slider(more, "Distal contact").type(45);
  await expect.poll(() => d(page, 11)).not.toBe(tapered11);
  const shown = { age: await slider(form, "Age").value(), wear: await slider(more, "Wear").value(), contact: await slider(more, "Distal contact").value() };
  expect(shown).toEqual({ age: 20, wear: 60, contact: 45 });
  await scope.getByRole("radio", { name: "Tooth 11", exact: true }).click();
  await expect(form.getByRole("radiogroup", { name: "Shape" }).getByRole("radio", { name: "Tapered" })).toHaveAttribute("aria-checked", "true");
  const saved = { 11: await shapeOf(page, 11), 21: await shapeOf(page, 21) };

  await saveAndReopen(page);
  await expect(outline(page, 11)).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => shapeOf(page, 21)).toBe(saved[21]);
  await expect.poll(() => shapeOf(page, 11)).toBe(saved[11]);
  const reopened = await openParameters(page, "Form");
  await expect(reopened.getByRole("button", { name: /^Age: Young, type a value$/ })).toBeVisible();
  const again = await detailed(reopened);
  expect({ age: await slider(reopened, "Age").value(), wear: await slider(again, "Wear").value(), contact: await slider(again, "Distal contact").value() })
    .toEqual(shown);
});
