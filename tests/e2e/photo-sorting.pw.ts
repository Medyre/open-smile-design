import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { facelessPhoto } from "./faceless";
import { leaveTeethProposed } from "./treatmentChart";

/**
 * The way in (DESIGN "Project files and the editor"): New project opens the empty project and no chooser; the
 * program tells a portrait from a retracted photograph itself, and Design smile goes on.
 */
const portrait = () => readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url));

test("New project opens no chooser; a retracted photograph in its slot and Design smile open the chart of teeth", async ({ page }) => {
  await page.goto("/");
  let opened = false;
  page.on("filechooser", () => { opened = true; });
  await page.getByRole("button", { name: "New project", exact: true }).click();
  const files = page.getByRole("region", { name: "Project files" });
  await expect(files.getByLabel("Add retracted photo", { exact: true })).toBeAttached();
  await expect(files.locator('[data-role="portrait"]')).toContainText("Optional");
  expect(opened).toBe(false);
  await files.getByLabel("Add retracted photo", { exact: true }).setInputFiles({ name: "teeth.jpg", mimeType: "image/jpeg", buffer: await facelessPhoto(page) });
  await expect(files.locator(".sd-case-filename")).toHaveCount(1, { timeout: 20_000 });
  const which = page.getByRole("dialog", { name: /^Which photo is/ });
  if (await which.isVisible()) await which.getByRole("button", { name: "Retracted photo" }).click();
  await files.getByRole("button", { name: "Design smile", exact: true }).click();
  const chart = page.getByRole("dialog", { name: "Teeth to design" });
  await expect(chart).toBeVisible({ timeout: 30_000 });
  // The chart is a page over the editor; with the teeth left as proposed the photograph is there.
  await leaveTeethProposed(page);
  await expect(page.getByRole("group", { name: "Retracted design photo" })).toBeVisible();
});

test("a portrait and a retracted photograph chosen together go to their own slots, and Design smile goes on to the matching", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New project", exact: true }).click();
  const files = page.getByRole("region", { name: "Project files" });
  // Given in the wrong order on purpose, both to the retracted slot: the pictures decide, not the order or the slot.
  await files.getByLabel("Add retracted photo", { exact: true }).setInputFiles([
    { name: "teeth.jpg", mimeType: "image/jpeg", buffer: await facelessPhoto(page) },
    { name: "face.jpg", mimeType: "image/jpeg", buffer: await portrait() },
  ]);
  await expect(files.locator('[data-role="portrait"] .sd-case-filename')).toHaveText("face.jpg", { timeout: 30_000 });
  await expect(files.locator('[data-role="retracted"] .sd-case-filename')).toHaveText("teeth.jpg");
  await files.getByRole("button", { name: "Design smile", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Match the photos" })).toBeVisible({ timeout: 30_000 });
});

test("a retracted photograph given to the face slot goes to its own, and the hand can move a photograph the program misjudged", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New project", exact: true }).click();
  const files = page.getByRole("region", { name: "Project files" });
  await files.getByLabel("Add face photo", { exact: true }).setInputFiles({ name: "teeth.jpg", mimeType: "image/jpeg", buffer: await facelessPhoto(page) });
  // No face and (on this stand-in) no teeth the program numbers: it shows the photograph in both slots; Escape
  // leaves it where the program put it, the retracted slot.
  const which = page.getByRole("dialog", { name: "Which photo is teeth.jpg" });
  await expect(which).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Escape");
  await expect(which).toHaveCount(0);
  await expect(files.locator('[data-role="retracted"] .sd-case-filename')).toHaveText("teeth.jpg");
  await expect(files.locator('[data-role="portrait"] .sd-case-filename')).toHaveCount(0);
  // Slots added to by hand do not run ahead: the person is still on the files.
  await expect(files.getByRole("button", { name: "Design smile", exact: true })).toBeEnabled();
  await files.getByLabel("Actions for teeth.jpg").click();
  await files.getByRole("button", { name: "Use as face photo", exact: true }).click();
  await expect(files.locator('[data-role="portrait"] .sd-case-filename')).toHaveText("teeth.jpg");
  await expect(files.locator('[data-role="retracted"] .sd-case-filename')).toHaveCount(0);
});

test("a face photo alone opens no design: Design smile waits, and the retracted photo's slot is lit as the next step", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New project", exact: true }).click();
  const files = page.getByRole("region", { name: "Project files" });
  const bytes = await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url));
  await files.getByLabel("Add face photo", { exact: true }).setInputFiles({ name: "portrait.jpg", mimeType: "image/jpeg", buffer: bytes });
  await expect(files.locator('.sd-photo-slot[data-role="portrait"][data-filled]')).toHaveCount(1, { timeout: 20_000 });
  await expect(files.getByRole("button", { name: "Design smile", exact: true })).toBeDisabled();
  await expect(files.locator('.sd-photo-slot[data-role="retracted"]')).toHaveAttribute("data-next", "");
});

for (const [device, size] of [["a laptop", { width: 1280, height: 720 }], ["a phone", { width: 390, height: 844 }]] as const) {
  test(`a file's menu opens whole inside the window on ${device}`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto("/");
    await page.getByRole("button", { name: "New project", exact: true }).click();
    const files = page.getByRole("region", { name: "Project files" });
    await files.getByLabel("Add retracted photo", { exact: true }).setInputFiles({ name: "teeth.jpg", mimeType: "image/jpeg", buffer: await facelessPhoto(page) });
    await expect(files.locator(".sd-case-filename")).toHaveCount(1, { timeout: 20_000 });
    const which = page.getByRole("dialog", { name: /^Which photo is/ });
    if (await which.isVisible()) await which.getByRole("button", { name: "Retracted photo" }).click();
    await files.locator(".sd-case-file-actions > summary").first().click();
    const actions = files.locator(".sd-case-file-actions[open] button");
    await expect(actions).toHaveCount(3);
    for (const action of await actions.all()) {
      const box = (await action.boundingBox())!;
      expect([box.x >= 0, box.y >= 0, box.x + box.width <= size.width, box.y + box.height <= size.height], await action.innerText()).toEqual([true, true, true, true]);
    }
  });
}
