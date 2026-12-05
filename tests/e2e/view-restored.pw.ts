import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { createCaseDesign } from "./caseDesignFixture";

// The way a design was looked at comes back from the saved file with it: Before / Compare / After, Outline,
// References, and the two choices in View. The choices belong to the view, outside the design history.
test("Black and white, Mirror photo and Compare come back from the saved file", async ({ page }) => {
  await page.goto("/");
  const bytes = await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url));
  await createCaseDesign(page, { name: "portrait.jpg", mimeType: "image/jpeg", buffer: bytes });
  await page.getByRole("dialog", { name: "Teeth to design" }).getByRole("button", { name: "Done", exact: true }).click();

  const bar = page.getByRole("toolbar", { name: "Display" });
  const view = bar.getByRole("button", { name: "View", exact: true });
  const options = page.getByRole("dialog", { name: "View settings" });
  const value = options.getByRole("button", { name: "Black and white", exact: true });
  const mirror = options.getByRole("button", { name: "Mirror photo", exact: true });
  const outline = bar.getByRole("button", { name: "Outline", exact: true });
  await expect(options).toHaveCount(0);
  await view.press("Enter");
  await expect(value).toHaveAttribute("aria-pressed", "false");
  await expect(mirror).toHaveAttribute("aria-pressed", "false");
  await value.click();
  await mirror.click();
  await expect(value).toHaveAttribute("aria-pressed", "true");
  await expect(mirror).toHaveAttribute("aria-pressed", "true");
  await mirror.press("Escape");
  await expect(options).toHaveCount(0);
  await expect(view).toBeFocused();
  await bar.getByRole("button", { name: "Compare", exact: true }).click();
  if (await outline.getAttribute("aria-pressed") === "true") await outline.click();
  await expect(page.locator(".sd-scene[data-mirror]").locator("visible=true").first()).toBeVisible();
  // Choosing these is no step of the history.
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();

  // ⌘S, then the page again, then the file opened from the home screen's "Open a saved file".
  await page.waitForTimeout(500);
  const plainFiles = () => page.evaluate(() => {
    for (const name of ["showSaveFilePicker", "showOpenFilePicker"]) Object.defineProperty(window, name, { value: undefined, configurable: true });
  });
  await plainFiles();
  const download = page.waitForEvent("download");
  await page.keyboard.press("ControlOrMeta+s");
  const saved = (await (await download).path())!;
  page.on("dialog", dialog => void dialog.accept());
  await page.reload();
  await page.getByRole("button", { name: "Open a saved file", exact: true }).waitFor();
  await plainFiles();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Open a saved file", exact: true }).click();
  await (await chooser).setFiles(saved);
  // The saved file opens on the design saved in it, with no further press.
  await view.click({ timeout: 30_000 });
  await expect(value).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
  await expect(mirror).toHaveAttribute("aria-pressed", "true");
  await mirror.press("Escape");
  await expect(outline).toHaveAttribute("aria-pressed", "false");
  await expect(bar.getByRole("button", { name: "Compare", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".sd-scene[data-mirror]").locator("visible=true").first()).toBeVisible();
});
