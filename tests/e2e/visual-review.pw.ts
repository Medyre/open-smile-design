import { expect, test, type Page } from "@playwright/test";
import { createCaseDesign } from "./caseDesignFixture";
import { leaveTeethProposed } from "./treatmentChart";
import { inTeeth } from "./stages";

async function openPhoto(page: Page) {
  await page.goto("/");
  await createCaseDesign(page, "fixtures/frontal-synthetic.jpg");
  await leaveTeethProposed(page);
}

test("the shade samples follow the arrow keys and keep one keyboard stop", async ({ page }) => {
  await openPhoto(page);
  await page.getByRole("toolbar", { name: "Tools" }).getByRole("button", { name: "Colour" }).click();
  const ladder = page.getByRole("radiogroup", { name: "Shade" });
  const first = ladder.getByRole("radio").first();
  const last = ladder.getByRole("radio").last();
  await first.click();
  await first.press("ArrowLeft");
  await expect(last).toBeChecked();
  await expect(last).toBeFocused();
  await last.press("ArrowDown");
  await expect(first).toBeChecked();
  await expect(first).toBeFocused();
  await expect(ladder.locator('[tabindex="0"]')).toHaveCount(1);
  for (const choice of await ladder.getByRole("radio").all()) {
    expect(await choice.evaluate(e => e.scrollWidth <= e.clientWidth + 1 && e.clientHeight >= 44)).toBe(true);
  }
});

test("clean preview holds the original, swaps photos and leaves the view intact", async ({ page }) => {
  await openPhoto(page);
  const display = page.getByRole("toolbar", { name: "Display" });
  const view = display.getByRole("button", { name: "View", exact: true });
  const outline = display.getByRole("button", { name: "Outline", exact: true });
  const pressed = await outline.getAttribute("aria-pressed");
  await view.press("Enter");
  await page.getByRole("button", { name: "Smile preview" }).press("Enter");
  const modal = page.getByRole("dialog", { name: "Smile preview" });
  const image = modal.locator("canvas");
  await expect(image).toBeVisible();
  const pixels = () => image.evaluate(el => (el as HTMLCanvasElement).toDataURL());
  const zoom = modal.getByRole("button", {name: "Close view of teeth"});
  const fullWidth = Number(await image.getAttribute("width"));
  await zoom.click();
  await expect(zoom).toHaveAttribute("aria-pressed", "true");
  expect(Number(await image.getAttribute("width"))).toBeLessThan(fullWidth);
  const designed = await pixels();
  await image.hover();
  await page.mouse.down();
  await expect(image).toHaveAttribute("aria-label", "Original photograph");
  const original = await pixels();
  expect(original === designed).toBe(false);
  await page.mouse.up();
  await expect(image).toHaveAttribute("aria-label", "Designed smile");
  expect((await pixels()) === designed).toBe(true);
  await page.keyboard.press("ArrowLeft");
  expect((await pixels()) === original).toBe(true);
  await zoom.click();
  await expect(image).toHaveAttribute("width", String(fullWidth));
  await modal.getByRole("button", { name: "Retracted" }).click();
  await expect(image).toHaveAttribute("width", "680");
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  await expect(outline).toHaveAttribute("aria-pressed", pressed!);
  await expect(view).toBeFocused();
});

test("short phone keeps the row and display visible and the pair control out of the tools", async ({ page }) => {
  await page.setViewportSize({width: 320, height: 615});
  await openPhoto(page);
  await (await inTeeth(page, "Tooth settings")).click();
  await page.keyboard.press("Escape");
  const reach = page.locator(".sd-tooth-scope-quick");
  await expect(reach).toBeVisible();
  const tools = page.getByRole("toolbar", {name: "Tools"});
  expect((await reach.boundingBox())!.x + (await reach.boundingBox())!.width).toBeLessThan((await tools.boundingBox())!.x);
  await tools.getByRole("button", {name:"Colour"}).click();
  const sheet = page.getByRole("dialog", {name:"Design parameters"});
  await expect(sheet).toBeVisible();
  const sheetBox = (await sheet.boundingBox())!;
  const display = (await page.getByRole("toolbar", {name:"Display"}).boundingBox())!;
  expect(sheetBox.y + sheetBox.height).toBeLessThanOrEqual(display.y);
  const tooth = page.locator('.sd-photo-pane:not([data-hidden]) .sd-scene-tooth[data-fdi="11"] .sd-scene-stroke').first();
  await expect.poll(async () => (await tooth.boundingBox())?.width ?? 0).toBeGreaterThan(20);
  const box = (await tooth.boundingBox())!;
  expect(box.y + box.height).toBeLessThan(sheetBox.y);
});
