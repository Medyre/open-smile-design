import { expect, test, type Page } from "@playwright/test";
import { photoNumbers, samePath, shownCamera } from "./photoSpace";
import { inTeeth } from "./stages";
import { facelessPhoto } from "./faceless";

// The row laid by hand on a retracted photograph alone: the contact of the central incisors at their edge,
// then the tip of each canine, pressed on the photograph (the synthetic one's own places, photo pixels).
const CONTACT = { x: 528, y: 681 }, RIGHT_TIP = { x: 461, y: 674 }, LEFT_TIP = { x: 590, y: 671 };

async function press(page: Page, at: { x: number; y: number }) {
  const point = await page.locator(".sd-photo-pane:not([data-hidden]) svg.sd-scene-overlay").first().evaluate((svg, p) => {
    const [s, x, y] = (svg.getAttribute("data-camera") ?? "1 0 0").split(" ").map(Number);
    const box = svg.getBoundingClientRect(), view = (svg as SVGSVGElement).viewBox.baseVal;
    return { x: box.left + ((p.x * s! + x!) * box.width) / view.width, y: box.top + ((p.y * s! + y!) * box.height) / view.height };
  }, at);
  await page.mouse.click(point.x, point.y);
  // A person's presses are apart in time; two within a double-press would be one gesture.
  await page.waitForTimeout(400);
}

/** A tooth's outline in photo pixels, as points. */
async function outlineOf(page: Page, fdi: number) {
  const numbers = await photoNumbers(page.locator(`.sd-photo-pane:not([data-hidden]) .sd-scene-tooth[data-fdi="${fdi}"] .sd-scene-stroke`));
  const points: { x: number; y: number }[] = [];
  for (let i = 0; i + 1 < numbers.length; i += 2) points.push({ x: numbers[i]!, y: numbers[i + 1]! });
  return points;
}

test("three presses lay the row on a retracted photograph alone; Undo takes it back, Cancel and Escape leave it", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).click();
  const records = page.getByRole("region", { name: "Project files" });
  // No face in it: the program takes it for the retracted photograph, wherever it is dropped.
  const bytes = await facelessPhoto(page);
  await records.getByLabel("Add retracted photo", { exact: true }).setInputFiles({ name: "retracted.jpg", mimeType: "image/jpeg", buffer: bytes });
  await records.getByRole("button", { name: "Design smile", exact: true }).click();
  await page.getByRole("dialog", { name: "Teeth to design" }).getByRole("button", { name: "Done" }).click({ timeout: 30_000 });
  const photo = page.getByRole("group", { name: "Retracted design photo" });

  // Never asked for: where the photograph's own reading numbered no upper teeth a standard row stands at the best
  // estimate, and the three places are a tool of Teeth › Arrange.
  const strip = page.getByRole("group", { name: "Place the row" });
  const display = page.getByRole("toolbar", { name: "Display" });
  const shown = (name: string) => display.getByRole("button", { name, exact: true });
  await expect(photo.locator(".sd-scene-tooth .sd-scene-stroke")).toHaveCount(6);
  await expect(strip).toHaveCount(0);
  const start = async () => {
    if (await strip.isVisible()) return;
    await (await inTeeth(page, "Arrangement")).click();
    await page.getByRole("button", { name: "Place the row", exact: true }).click();
    await expect(strip).toBeVisible();
    await expect(shown("Before")).toHaveAttribute("aria-pressed", "true");
    await expect(shown("Before")).toBeDisabled();
    await expect(photo.locator(".sd-scene-tooth")).toHaveCount(0);
    await expect.poll(async () => {
      const [{ s, x, y }, bounds] = await Promise.all([shownCamera(photo), photo.boundingBox()]);
      const side = s * 1024; // the synthetic fixture is square
      return x >= 0 && y >= 0 && x + side <= bounds!.width && y + side <= bounds!.height;
    }).toBe(true);
  };
  const central = () => photoNumbers(photo.locator('.sd-scene-tooth[data-fdi="11"] .sd-scene-stroke'));
  const before = await central();
  const unchanged = () => expect.poll(async () => samePath(await central(), before)).toBe(true);
  const camera = await shownCamera(photo);

  // Cancel restores After and the previous framing after marking on the original.
  await start();
  await expect(page.getByRole("group", { name: "Finish the tool" })).toHaveCount(0);
  await expect(strip).toContainText("Press the contact of the central incisors at their edge");
  const undoPoint = strip.getByRole("button", { name: "Undo point", exact: true });
  await expect(undoPoint).toBeDisabled();
  await press(page, CONTACT);
  await expect(strip).toContainText("Press the tip of a canine");
  await strip.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(strip).toHaveCount(0);
  await expect(shown("After")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => shownCamera(photo)).toEqual(camera);
  await unchanged();

  // Escape restores Compare, including its divider.
  await shown("Compare").click();
  const divider = photo.getByRole("slider", { name: "Before and after" });
  await divider.press("ArrowRight");
  const compareAt = await divider.getAttribute("aria-valuenow");
  await start();
  await press(page, CONTACT);
  await page.keyboard.press("Escape");
  await expect(strip).toHaveCount(0);
  await expect(shown("Compare")).toHaveAttribute("aria-pressed", "true");
  await expect(divider).toHaveAttribute("aria-valuenow", compareAt!);
  await unchanged();

  // A tooth shaped before placement stays where the hand left it (its tilt: `width` below).
  await (await inTeeth(page, "Tooth 22")).click();
  // Its tilt typed in its window (its size is the hand's on the photo).
  const toothWindow = page.getByRole("dialog", { name: "Tooth 22 settings" });
  const width = toothWindow.getByRole("slider", { name: "Tilt", exact: true });
  const proposedWidth = Number(await width.inputValue());
  await toothWindow.getByRole("button", { name: /^Tilt: .*type a value$/ }).click();
  await toothWindow.getByRole("textbox", { name: "Tilt", exact: true }).fill(String(proposedWidth + 4));
  await toothWindow.getByRole("textbox", { name: "Tilt", exact: true }).press("Enter");
  await expect.poll(async () => Number(await width.inputValue())).toBeGreaterThan(proposedWidth);
  const customWidth = await width.inputValue();
  const lateral = () => photoNumbers(photo.locator('.sd-scene-tooth[data-fdi="22"] .sd-scene-stroke'));
  const hand = await lateral();

  // Starting from Before, replace a mistaken point and finish with the result visible.
  await page.getByRole("button", { name: "Close Tooth 22 settings" }).click();
  await shown("Before").click();
  const viewport = (await photo.boundingBox())!;
  const panY = viewport.y + 32;
  // A photograph that fits stays whole in the scene: brought three times nearer, it can be moved until the contact
  // is out of view.
  await page.mouse.move(viewport.x + viewport.width * 0.84, panY);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -110);
  await page.keyboard.up("Control");
  for (let i = 0; i < 3; i++) {
    await page.mouse.move(viewport.x + viewport.width * 0.84, panY);
    await page.mouse.down();
    await page.mouse.move(viewport.x + viewport.width * 0.12, panY);
    await page.mouse.up();
  }
  const contactX = async () => {
    const camera = await shownCamera(photo);
    return CONTACT.x * camera.s + camera.x;
  };
  await expect.poll(contactX).toBeLessThan(0);
  await start();
  await press(page, CONTACT);
  await press(page, RIGHT_TIP);
  await expect(strip).toContainText("Press the tip of the other canine");
  await undoPoint.click();
  await expect(photo.locator(".sd-registration-mark")).toHaveCount(1);
  await expect(strip).toContainText("Press the tip of a canine");
  await photo.focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(photo.locator(".sd-registration-mark")).toHaveCount(0);
  await expect(undoPoint).toBeDisabled();
  await press(page, CONTACT);
  await press(page, LEFT_TIP);
  await expect(strip).toContainText("Press the tip of the other canine");
  await press(page, RIGHT_TIP);
  await expect(strip).toHaveCount(0, { timeout: 15_000 });
  await expect(shown("After")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(contactX).toBeGreaterThan(0);
  expect(await contactX()).toBeLessThan(viewport.width);
  await expect(photo.locator(".sd-scene-tooth .sd-scene-stroke")).toHaveCount(6);
  await expect.poll(async () => samePath(await lateral(), hand)).toBe(true);
  await expect.poll(async () => samePath(await central(), before), { timeout: 10_000 }).toBe(false);
  await page.waitForTimeout(800);
  const tip = (points: { x: number; y: number }[]) => points.reduce((a, p) => (p.y > a.y ? p : a));
  const right = tip(await outlineOf(page, 13)), left = tip(await outlineOf(page, 23));
  expect(Math.hypot(right.x - RIGHT_TIP.x, right.y - RIGHT_TIP.y)).toBeLessThan(8);
  expect(Math.hypot(left.x - LEFT_TIP.x, left.y - LEFT_TIP.y)).toBeLessThan(8);
  // The centrals meet at the pressed contact.
  const c11 = await outlineOf(page, 11), c21 = await outlineOf(page, 21);
  const seam = (Math.max(...c11.map((p) => p.x)) + Math.min(...c21.map((p) => p.x))) / 2;
  expect(Math.abs(seam - CONTACT.x)).toBeLessThan(4);
  expect(Math.abs(Math.max(...c11.map((p) => p.y)) - CONTACT.y)).toBeLessThan(8);
  await (await inTeeth(page, "Tooth settings")).click();
  await expect(width).toHaveValue(customWidth);

  // One step of the history.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await unchanged();
  expect(samePath(await lateral(), hand)).toBe(true);
  await expect(width).toHaveValue(customWidth);
  expect(errors).toEqual([]);
});
