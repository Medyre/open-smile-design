import { openParameters } from "./designParameters";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { syntheticPortrait } from "../../fixtures/syntheticPortrait";
import { saveAndReopen } from "./workFile";
import { photoNumbers, samePath } from "./photoSpace";
import { inTeeth, stageDone, libraryCard } from "./stages";
import { evidenceDir } from "./evidence";

const EVIDENCE_DIR = evidenceDir("cases");


test("named designs (save, duplicate, rename, delete), clickable revision history, and reopen where left", async ({ page, browserName }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#editor");

  const portrait = Buffer.from(await page.evaluate(syntheticPortrait), "base64");
  await page.locator('input[accept^="image/"]').setInputFiles({
    name: "synthetic-portrait.png",
    mimeType: "image/png",
    buffer: portrait,
  });

  const outlines = page.locator(".sd-scene-tooth .sd-scene-stroke");
  const central11 = page.locator('.sd-scene-tooth[data-fdi="11"] .sd-scene-stroke');
  // The front six: a new design ends at the canines (since 2 December; premolars only when marked).
  await expect(outlines).toHaveCount(6);
  // In the photo's own pixels: the picture moves over while a window stands beside it.
  const initial11 = await photoNumbers(central11);

  // Make two distinct edits to build revision history
  await (await inTeeth(page, "Crown library")).click();
  const lib = page.getByRole("dialog", { name: "Crown library" });
  await (await libraryCard(lib, /Natural Soft/)).click();
  await stageDone(page);
  await (await openParameters(page, "Colour")).getByRole("radiogroup", { name: "Shade" }).getByRole("radio", { name: "Bleach 2" }).click();
  await page.keyboard.press("Escape");
  const edited11 = await photoNumbers(central11);
  expect(samePath(edited11, initial11)).toBe(false);

  // Open Local designs -> save, duplicate, rename, delete
  await page.getByRole("button", { name: "Local designs", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Local designs" });

  await dialog.getByRole("textbox", { name: "Design name" }).fill("Option A");
  await dialog.getByRole("button", { name: "Save a copy", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Option A", exact: true })).toBeVisible();

  // Duplicate Option A -> creates "Option A copy"
  await dialog.getByRole("button", { name: "Duplicate Option A", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Option A copy", exact: true })).toBeVisible();

  // Rename "Option A copy" -> "Option B"
  await dialog.getByRole("button", { name: "Rename Option A copy", exact: true }).click();
  const renameInput = dialog.getByRole("textbox", { name: "New name for Option A copy" });
  await renameInput.fill("Option B");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Option B", exact: true })).toBeVisible();

  // Delete "Option A"
  await dialog.getByRole("button", { name: "Delete Option A", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Option A", exact: true })).toHaveCount(0);

  // Verify revision history list and non-destructive jump
  const historyList = dialog.getByRole("list", { name: "Revision history" });
  await expect(historyList).toBeVisible();
  const stepButtons = historyList.getByRole("button");
  expect(await stepButtons.count()).toBeGreaterThanOrEqual(3);

  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCE_DIR, `cases-history-${browserName}.png`) });

  // Jump back to #1 (Initial proposal) -> outline reverts while future steps stay available
  await historyList.getByRole("button", { name: /#1/ }).click();
  await expect.poll(async () => samePath(await photoNumbers(central11), initial11)).toBe(true);
  // Jump forward again to latest step
  await stepButtons.first().click();
  await expect.poll(async () => samePath(await photoNumbers(central11), edited11)).toBe(true);

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // Set specific workspace state ("where left"): hide Lines, enable Compare split, select Tooth 11
  const display = page.getByRole("toolbar", { name: "Display" });
  await display.getByRole("button", { name: "References", exact: true }).click();
  await display.getByRole("button", { name: "Compare", exact: true }).click();
  await (await inTeeth(page, "Tooth 11")).click();
  await expect(page.getByRole("slider", { name: "Before and after", exact: true })).toBeVisible();

  // Give IndexedDB draft + session state write a brief tick, then reload
  await page.waitForTimeout(250);
  await saveAndReopen(page);

  // Reopens right where left: edited teeth, Compare split active, Lines still hidden, Tooth 11 selected
  await expect(page.getByRole("button", { name: "Choose another photo" })).toBeVisible();
  await expect.poll(async () => samePath(await photoNumbers(central11), edited11)).toBe(true);
  await expect(page.getByRole("slider", { name: "Before and after", exact: true })).toBeVisible();
  await expect(display.getByRole("button", { name: "References", exact: true })).toHaveAttribute("aria-pressed", "false");
  await expect((await inTeeth(page, "Tooth 11"))).toHaveAttribute("aria-pressed", "true");

  expect(errors).toEqual([]);
});
