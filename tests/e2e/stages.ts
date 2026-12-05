import { expect, type Locator, type Page } from "@playwright/test";

/**
 * The editor works by stages on the right rail: Face, Lips, Teeth, Gingiva,
 * Colour. The Teeth stage carries a strip at the head of its window with its
 * parts (Select teeth to design, Crown library, Arrangement, Form, Tooth
 * settings) and the teeth of the design (Tooth 11 …); the measurements stand in Arrangement.
 */
const stageButton = (page: Page, name: string) =>
  page.getByRole("toolbar", { name: "Tools" }).getByRole("button", { name, exact: true });

/** The strip of the Teeth stage, brought up if it is not on screen. */
export async function teethStage(page: Page): Promise<Locator> {
  const strip = page.getByRole("group", { name: "Teeth stage" });
  if (!(await strip.isVisible())) await stageButton(page, "Teeth").click();
  await strip.waitFor();
  return strip;
}

/**
 * A button of the Teeth stage: one of its parts or one of its teeth. In the 3D
 * scan view the same buttons stand on the rails, so the locator answers in
 * both places; the stage is brought up when neither shows the button.
 */
export async function inTeeth(page: Page, name: string): Promise<Locator> {
  const button = page.locator('.sd-objects, .sd-tools, [aria-label="Teeth stage"]').getByRole("button", { name, exact: true }).first();
  if (!(await button.isVisible())) await teethStage(page);
  return button;
}

/** The window of design parameters as the old one button opened it: on Arrangement; pressed again it goes away. */
export async function toggleParameters(page: Page): Promise<void> {
  const dialog = page.getByRole("dialog", { name: "Design parameters" });
  if (await dialog.isVisible()) await dialog.getByRole("button", { name: "Close Design parameters" }).click();
  else await (await inTeeth(page, "Arrangement")).click();
}

/**
 * Leave the stage that is on. Face and Lips are short corrections with Done; Teeth, Gingiva and Colour are windows
 * with nothing to finish (an edit is made at once): their window is put away.
 */
export async function stageDone(page: Page): Promise<void> {
  const finish = page.getByRole("group", { name: "Finish the tool" });
  if (await finish.isVisible()) {
    await finish.getByRole("button", { name: "Done", exact: true }).click();
    return;
  }
  const close = page.locator('[role="dialog"]').getByRole("button", { name: /^Close / });
  if (await close.count()) await close.first().click();
}

/** The portrait of a matched pair in the room (the retracted photograph keeps it by default): its thumbnail pressed. */
export async function showPortrait(page: Page): Promise<void> {
  const thumb = page.locator('.sd-pane-thumb[data-photo="portrait"]');
  if (await thumb.count()) await thumb.click();
  await expect(page.locator('.sd-photo-pane:not([data-hidden]) .sd-scene-face-line').first()).toBeVisible();
}

/** A card of the crown library: Natural 1 stands whole, the other sets and forms under Variants, opened when needed. */
export async function libraryCard(scope: Page | Locator, name: string | RegExp): Promise<Locator> {
  const variants = scope.locator("details.sd-library-variants").first();
  if (await variants.count() && (await variants.getAttribute("open")) === null) await variants.locator("summary").click();
  return scope.getByRole("button", typeof name === "string" ? { name, exact: true } : { name });
}
