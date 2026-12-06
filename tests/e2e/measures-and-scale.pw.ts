import { expect, test, type Page } from "@playwright/test";
import { openParameters, slider } from "./designParameters";
import { evidenceDir } from "./evidence";
import { facelessPhoto } from "./faceless";
import { changedTeeth, pagePoint, photoNumbers, toothPaths } from "./photoSpace";
import { dragFrom, outlineOf, zonePoint } from "./toothZones";
import { saveAndReopen } from "./workFile";

/**
 * The scale of the photograph (the real width of 11), the row's size, the design's measures on the photo, the
 * light over what an edit of the form or the colour changed, and a zenith taken sideways.
 */
const EVIDENCE = evidenceDir("measures-and-scale");

async function designed(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).click();
  const records = page.getByRole("region", { name: "Project files" });
  await records.getByLabel("Add retracted photo", { exact: true }).setInputFiles({
    name: "retracted.jpg", mimeType: "image/jpeg", buffer: await facelessPhoto(page),
  });
  await records.getByRole("button", { name: "Design smile", exact: true }).click();
  await page.getByRole("dialog", { name: "Teeth to design" }).getByRole("button", { name: "Done" }).click();
  const photo = page.getByRole("group", { name: "Retracted design photo" });
  await expect(photo.locator(".sd-scene-tooth:not(.is-kept) .sd-scene-stroke")).toHaveCount(6);
  await page.waitForTimeout(1200);
  return photo;
}

/** The sides of the person's own 11 on the synthetic photograph, photo px: 30 px apart. */
const OWN_11 = [{ x: 497, y: 664 }, { x: 527, y: 664 }] as const;

async function pressOnPhoto(page: Page, at: { x: number; y: number }) {
  // The photograph glides into place when a window beside it closes: the press waits until it stands still.
  let point = await pagePoint(page, at);
  for (;;) {
    await page.waitForTimeout(120);
    const next = await pagePoint(page, at);
    const still = Math.abs(next.x - point.x) < 0.5 && Math.abs(next.y - point.y) < 0.5;
    point = next;
    if (still) break;
  }
  await page.mouse.click(point.x, point.y);
  // A person's presses are apart in time; two within a double-press would be one gesture.
  await page.waitForTimeout(400);
}

/** The length shown beside a drag of 11's neck (held), then let go. */
async function dragLabel(page: Page): Promise<string> {
  await page.getByRole("button", { name: "Close Design parameters" }).click().catch(() => {});
  // 11 chosen first (a press on it), then its neck taken.
  const body = await zonePoint(page, 11, "body");
  await page.mouse.click(body.x, body.y);
  await page.waitForTimeout(600);
  const at = await zonePoint(page, 11, "neck");
  await page.mouse.move(at.x - 1, at.y);
  await page.mouse.move(at.x, at.y);
  await dragFrom(page, at, { x: 0, y: -8 }, { release: false });
  const text = (await page.locator(".sd-scene-measure").textContent()) ?? "";
  await page.keyboard.press("Escape");
  await page.mouse.up();
  return text;
}

test("no millimetre until the real width of the person's own 11 is given; then honest ones, kept in the file and taken back by Undo", async ({ page }) => {
  await designed(page);
  const display = page.getByRole("toolbar", { name: "Display" });
  const arrange = await openParameters(page, "Arrangement");
  const width = arrange.getByRole("textbox", { name: "Real width of 11", exact: true });
  await expect(width).toHaveValue("");
  // The reading numbered no tooth on this photograph: the person's 11 is not known, and a width laid on the design's
  // 11 (as wide as the design made it) would measure nothing. The field waits for the sides of 11 pressed by hand.
  await expect(width).toBeDisabled();
  // Until then a distance is a share of a central's width, and nothing in the window says mm.
  await expect(arrange.getByRole("button", { name: /^Midline: 0 %, type a value$/ })).toBeVisible();
  await expect(arrange.getByRole("button", { name: /^Incisal level: 0 %, type a value$/ })).toBeVisible();
  await expect(arrange.getByText(/\bmm\b/)).toHaveText(["mm"]);
  // Beside a drag the length is said to be approximate.
  expect(await dragLabel(page)).toMatch(/^≈ \d+\.\d mm$/);
  // The measures on the photo: proportions and shares, no millimetre.
  await display.getByRole("button", { name: "Measures", exact: true }).click();
  const measures = page.locator("[data-measures]");
  await expect(measures).toBeVisible();
  await expect(measures).not.toContainText("mm");

  // The hand beside the field names itself, over it and whole (a tip in a window is not cut at the scene's edge).
  const mark = (await openParameters(page, "Arrangement")).getByRole("button", { name: "Mark the sides of 11", exact: true });
  await mark.hover();
  const tip = page.locator(".sd-tip", { hasText: "Mark the sides of 11" });
  await expect(tip).toBeVisible();
  const [tipBox, markBox] = [(await tip.boundingBox())!, (await mark.boundingBox())!];
  expect(tipBox.y + tipBox.height).toBeLessThanOrEqual(markBox.y + 1);
  // Over it: centred where the window leaves room, slid along to stay whole where it does not.
  expect(tipBox.x).toBeLessThanOrEqual(markBox.x + markBox.width / 2);
  expect(tipBox.x + tipBox.width).toBeGreaterThanOrEqual(markBox.x + markBox.width / 2);
  expect(tipBox.x + tipBox.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(await tip.evaluate((el) => el.closest(".sd-scene") === null)).toBe(true);
  await page.mouse.move(5, 5);

  // The two sides of 11, pressed on the photograph as it was taken; Cancel first leaves nothing behind.
  const sides = page.getByRole("group", { name: "Sides of 11" });
  const markSides = async () => (await openParameters(page, "Arrangement")).getByRole("button", { name: "Mark the sides of 11", exact: true }).click();
  await markSides();
  await expect(sides).toContainText("Press one side of 11");
  await expect(display.getByRole("button", { name: "Before", exact: true })).toHaveAttribute("aria-pressed", "true");
  await pressOnPhoto(page, OWN_11[0]);
  await expect(sides).toContainText("Press the other side of 11");
  await sides.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(sides).toHaveCount(0);
  await expect((await openParameters(page, "Arrangement")).getByRole("textbox", { name: "Real width of 11", exact: true })).toBeDisabled();
  await markSides();
  await pressOnPhoto(page, OWN_11[0]);
  await pressOnPhoto(page, OWN_11[1]);
  await expect(sides).toHaveCount(0);
  // Back in Arrange, the field can be filled; the sides alone measure nothing.
  const again = await openParameters(page, "Arrangement");
  const field = again.getByRole("textbox", { name: "Real width of 11", exact: true });
  await expect(field).toBeEnabled();
  await expect(field).toHaveValue("");
  await expect(again.getByRole("button", { name: /^Midline: 0 %, type a value$/ })).toBeVisible();

  await field.fill("9");
  await field.press("Enter");
  await expect(field).toHaveValue("9.0");
  await expect(again.getByRole("button", { name: /^Midline: 0\.0 mm, type a value$/ })).toBeVisible();
  await expect(measures).toContainText("mm");
  // Laid on the person's 11 (30 px for 9 mm), not on the design's: the design's 11 measures its own width in mm.
  const xs = (await photoNumbers(page.locator('.sd-scene-tooth[data-fdi="11"] .sd-scene-stroke').last())).filter((_, i) => i % 2 === 0);
  const designedMm = (Math.max(...xs) - Math.min(...xs)) * 9 / 30;
  expect(designedMm).toBeGreaterThan(12);
  const lines = await measures.locator('[data-measure="w11"] tspan').allTextContents();
  const shownMm = Number(/^(\d+\.\d) mm$/.exec(lines.find((line) => line.endsWith(" mm")) ?? "")?.[1]);
  expect(Math.abs(shownMm - designedMm)).toBeLessThan(0.05 * designedMm);
  expect(await dragLabel(page)).toMatch(/^\d+\.\d mm$/);
  await page.screenshot({ path: `${EVIDENCE}/measured.png` });

  // The file keeps the measurement and the sides it is laid on.
  await saveAndReopen(page);
  await expect(page.getByRole("group", { name: "Retracted design photo" })).toBeVisible();
  const reopened = await openParameters(page, "Arrangement");
  await expect(reopened.getByRole("textbox", { name: "Real width of 11", exact: true })).toHaveValue("9.0");
  // Emptied, the measurement is taken back: the scale is an assumption again.
  await reopened.getByRole("textbox", { name: "Real width of 11", exact: true }).fill("");
  await reopened.getByRole("textbox", { name: "Real width of 11", exact: true }).press("Enter");
  await expect(reopened.getByRole("button", { name: /^Midline: 0 %, type a value$/ })).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(reopened.getByRole("textbox", { name: "Real width of 11", exact: true })).toHaveValue("9.0");
  // Undo again (the width), and again (the sides): the field waits for them once more.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(reopened.getByRole("textbox", { name: "Real width of 11", exact: true })).toHaveValue("");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(reopened.getByRole("textbox", { name: "Real width of 11", exact: true })).toBeDisabled();
});

test("Row size makes the row larger as a whole, its proportions kept, in one step", async ({ page }) => {
  await designed(page);
  const arrange = await openParameters(page, "Arrangement");
  // Central width and length are not values of their own any more: one size of the row.
  for (const gone of ["Central width", "Central length", "Photo scale: width of 11"])
    await expect(arrange.getByRole("slider", { name: gone, exact: true })).toHaveCount(0);
  const size = slider(arrange, "Row size");
  await expect(size.track).toHaveValue("100");
  const lateral = await slider(arrange, "Lateral / central").value();
  const widthOf = async (fdi: number) => {
    const q = await outlineOf(page, fdi);
    return Math.max(...q.map((p) => p.x)) - Math.min(...q.map((p) => p.x));
  };
  const before = { 11: await widthOf(11), 12: await widthOf(12) };
  await size.type(110);
  await expect(size.track).toHaveValue("110");
  await expect.poll(async () => (await widthOf(11)) / before[11]).toBeGreaterThan(1.06);
  expect((await widthOf(12)) / before[12]).toBeGreaterThan(1.06);
  expect(Math.abs(await slider(arrange, "Lateral / central").value() - lateral)).toBeLessThanOrEqual(1);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(size.track).toHaveValue("100");
  await expect.poll(async () => Math.abs((await widthOf(11)) - before[11])).toBeLessThan(1);
});

test("Measures puts the design's proportions, zenith steps and tilts on the photo and moves nothing", async ({ page }) => {
  await designed(page);
  const display = page.getByRole("toolbar", { name: "Display" });
  const switchOn = display.getByRole("button", { name: "Measures", exact: true });
  await expect(switchOn).toHaveAttribute("aria-pressed", "false");
  const before = await toothPaths(page);
  await switchOn.click();
  await expect(switchOn).toHaveAttribute("aria-pressed", "true");
  const marks = page.locator("[data-measures]");
  // 13 : 12 : 11 on each side as shares of the central, the centrals' width / length, the zeniths' steps, the tilts.
  await expect(marks.locator('[data-measure="w11"]')).toContainText("1");
  await expect(marks.locator('[data-measure="w11"]')).toContainText(/W\/L \d+ %/);
  await expect(marks.locator('[data-measure="w12"]')).toHaveText(/^0\.\d\d/);
  await expect(marks.locator('[data-measure="w13"]')).toHaveText(/^0\.\d\d/);
  await expect(marks.locator('[data-measure="z12"]')).toHaveText(/^\d+ %$/);
  await expect(marks.locator('[data-measure="t11"]')).toHaveText(/^[+−]\d+\.\d°$/);
  await expect(marks.locator('[data-measure="t21"]')).toBeVisible();
  expect(changedTeeth(before, await toothPaths(page))).toEqual([]);
  await page.screenshot({ path: `${EVIDENCE}/measures.png` });
  // Before is the photographs as taken: no measures over it, and the switch cannot be pressed there.
  await display.getByRole("button", { name: "Before", exact: true }).click();
  await expect(marks).toHaveCount(0);
  await expect(switchOn).toBeDisabled();
  await display.getByRole("button", { name: "After", exact: true }).click();
  await expect(marks).toBeVisible();
  // Off, the picture is left alone.
  await switchOn.click();
  await expect(marks).toHaveCount(0);
});

test("an edit of the form or the colour lights where it changed the picture for a moment; the arrangement does not", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const photo = await designed(page);
  const flash = photo.locator(".sd-scene-flash");
  const form = await openParameters(page, "Form");
  await page.waitForTimeout(1200);
  await form.getByRole("radiogroup", { name: "Shape" }).getByRole("radio", { name: "Square" }).click();
  await expect(flash).toHaveAttribute("data-on", "", { timeout: 4000 });
  expect(Number(await flash.getAttribute("data-cells"))).toBeGreaterThan(10);
  await page.screenshot({ path: `${EVIDENCE}/change-light.png` });
  // It fades and goes by itself.
  await expect(flash).not.toHaveAttribute("data-on", /.*/, { timeout: 4000 });

  // A colour step: lit as well.
  const colour = await openParameters(page, "Colour");
  await page.waitForTimeout(1200);
  await colour.getByRole("radiogroup", { name: "Shade" }).getByRole("radio", { name: "Bleach 2" }).click();
  await expect(flash).toHaveAttribute("data-on", "", { timeout: 4000 });
  // A hand on the picture takes it away at once: nothing flashes under a drag.
  const at = await zonePoint(page, 21, "body");
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await expect(flash).not.toHaveAttribute("data-on", /.*/);
  await page.mouse.up();
  await page.waitForTimeout(2500);

  // The arrangement is no edit of the form or the colour: no light.
  const arrange = await openParameters(page, "Arrangement");
  await page.waitForTimeout(1200);
  await slider(arrange, "Cant").type(2);
  await page.waitForTimeout(1500);
  await expect(flash).not.toHaveAttribute("data-on", /.*/);
});

test("with reduced motion nothing lights and fades over the picture", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const photo = await designed(page);
  const flash = photo.locator(".sd-scene-flash");
  const form = await openParameters(page, "Form");
  await page.waitForTimeout(1200);
  const before = await toothPaths(page);
  await form.getByRole("radiogroup", { name: "Shape" }).getByRole("radio", { name: "Tapered" }).click();
  await expect.poll(async () => changedTeeth(before, await toothPaths(page)).length).toBeGreaterThan(0);
  await page.waitForTimeout(1500);
  await expect(flash).not.toHaveAttribute("data-on", /.*/);
});

test("a zenith is dragged sideways over its crown in Gingiva; nothing else moves; one step back", async ({ page }) => {
  const photo = await designed(page);
  await page.getByRole("toolbar", { name: "Tools" }).getByRole("button", { name: "Gingiva", exact: true }).click();
  const zenith = photo.locator('[data-target="tooth:11:pt:zenith"]');
  await expect(zenith).toBeVisible();
  await page.waitForTimeout(800);
  const before = await toothPaths(page);
  const top = async () => (await outlineOf(page, 11))[0]!;
  const from = await top();
  const box = (await zenith.boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await dragFrom(page, at, { x: 9, y: 0 });
  await expect.poll(async () => changedTeeth(before, await toothPaths(page))).toEqual(["11"]);
  const moved = await top();
  expect(Math.abs(moved.x - from.x)).toBeGreaterThan(3);
  expect(Math.abs(moved.y - from.y)).toBeLessThan(3);
  // No step buttons for what the hand does.
  await expect(page.getByRole("button", { name: "Mesial", exact: true })).toHaveCount(0);
  await expect(page.getByRole("radiogroup", { name: "Necks" }).or(page.getByRole("group", { name: "Gum pattern" })).first()).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(async () => changedTeeth(before, await toothPaths(page))).toEqual([]);
});
