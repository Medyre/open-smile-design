import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { createCaseDesign } from "./caseDesignFixture";
import { saveAndReopen } from "./workFile";

/**
 * ACCEPTANCE H.2 and K.3–K.4 around a save: right after ⌘S leaving the page
 * does not ask; nothing is written into the browser after a save or an open
 * either; a file that cannot be opened says so in one plain line and the work
 * on screen stays.
 */
const stored = (page: Page) => page.evaluate(async () => ({
  databases: (await indexedDB.databases()).map((db) => db.name),
  local: localStorage.length, session: sessionStorage.length,
  caches: "caches" in window ? (await caches.keys()).length : 0,
}));
const nothing = { databases: [], local: 0, session: 0, caches: 0 };

async function designed(page: Page) {
  await page.goto("/");
  const bytes = await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url));
  await createCaseDesign(page, { name: "portrait.jpg", mimeType: "image/jpeg", buffer: bytes });
  await page.getByRole("dialog", { name: "Teeth to design" }).getByRole("button", { name: "Done" }).click();
  await expect(page.locator('.sd-scene-tooth[data-fdi="11"] .sd-scene-stroke')).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => {
    for (const name of ["showSaveFilePicker", "showOpenFilePicker"]) Object.defineProperty(window, name, { value: undefined, configurable: true });
  });
}

test("right after a save the page is left without a question, and nothing of the work is kept in the browser", async ({ page }) => {
  await designed(page);
  const download = page.waitForEvent("download");
  await page.keyboard.press("ControlOrMeta+s");
  await download;
  expect(await stored(page)).toEqual(nothing);
  const asked: string[] = [];
  page.on("dialog", (dialog) => { asked.push(dialog.type()); void dialog.dismiss(); });
  await page.goto("about:blank");
  expect(asked).toEqual([]);
});

test("the work opened again from its file leaves nothing in the browser", async ({ page }) => {
  await designed(page);
  await saveAndReopen(page);
  await expect(page.locator('.sd-scene-tooth[data-fdi="11"] .sd-scene-stroke').or(page.getByRole("button", { name: "Design smile", exact: true }))).toBeVisible({ timeout: 20_000 });
  expect(await stored(page)).toEqual(nothing);
});

test("a file that cannot be opened says so in one plain line and the work on screen stays", async ({ page }) => {
  await designed(page);
  page.on("dialog", (dialog) => void dialog.accept());
  const chooser = page.waitForEvent("filechooser");
  await page.keyboard.press("ControlOrMeta+o");
  await (await chooser).setFiles({ name: "work.smiledesign", mimeType: "application/zip", buffer: Buffer.from("not a saved file") });
  const line = page.getByRole("alert");
  await expect(line).toHaveCount(1);
  expect((await line.textContent())!.trim().length).toBeGreaterThan(0);
  expect((await line.textContent())!.length).toBeLessThan(140);
  await expect(page.locator('.sd-scene-tooth[data-fdi="11"] .sd-scene-stroke')).toBeVisible();
});

test("looking at saved work is not a change: a view and a tooth chosen ask nothing before another file opens", async ({ page }) => {
  await designed(page);
  await saveAndReopen(page);
  const display = page.getByRole("toolbar", { name: "Display" });
  await display.getByRole("button", { name: "Compare", exact: true }).click();
  await display.getByRole("button", { name: "After", exact: true }).click();
  await page.locator('.sd-scene-tooth[data-fdi="11"] .sd-scene-stroke').locator("visible=true").first().click({ force: true });
  await expect(page.locator(".sd-save[data-unsaved]")).toHaveCount(0);
});
