import { createCaseDesign } from "./caseDesignFixture";
import { expect, test } from "@playwright/test";
import { syntheticPortrait } from "../../fixtures/syntheticPortrait";
import { pagePoint, photoNumbers, samePath } from "./photoSpace";
import { chooseTreatment } from "./treatmentChart";
import { saveAndReopen } from "./workFile";
import { inTeeth } from "./stages";
import { slider } from "./designParameters";

// Built on a design made on the drawn portrait alone, its lower arch marked in the portrait's pixels; a design opens
// only on a retracted photograph since 4 December 2026, and the marks go through the pair's match. To be rebuilt
// with the scans (behind `?scans`).
test.fixme("a mixed choice of teeth waits for a lower reference, creates only 46 and 36 and reopens their edits", async ({
  page,
}) => {
  await page.goto("/?scans");
  const photo = Buffer.from(await page.evaluate(syntheticPortrait), "base64");
  await createCaseDesign(page, { name: "synthetic.png", mimeType: "image/png", buffer: photo });
  await chooseTreatment(page, async (chart) => {
    for (const fdi of [36, 46]) await chart.getByRole("button", { name: `Include FDI ${fdi}` }).click();
  });
  const contours = page.locator(".sd-scene-tooth:not(.is-kept)");
  await expect(contours).toHaveCount(6);
  await expect(page.locator('.sd-scene-tooth[data-fdi^="3"],.sd-scene-tooth[data-fdi^="4"]')).toHaveCount(0);
  const mark = page.getByRole("button", { name: "Mark lower arch", exact: true });
  await mark.click();
  // Points of the 640 px photo, put on the page through the scene's camera: the picture has gone to the mouth.
  for (const point of [
    { x: 248, y: 477 },
    { x: 392, y: 477 },
    { x: 320, y: 482 },
  ]) {
    const at = await pagePoint(page, point);
    await page.mouse.click(at.x, at.y);
  }
  // The six upper teeth of the default 13–23 and the two lower ones asked for: 36 and 46, nothing else.
  await expect(contours).toHaveCount(8);
  await expect(page.locator('.sd-scene-tooth[data-fdi^="3"],.sd-scene-tooth[data-fdi^="4"]')).toHaveCount(2);
  const lower = (fdi: number) =>
    contours.locator(`xpath=self::*[@data-fdi='${fdi}']`).locator(".sd-scene-stroke");
  // Compared in photo pixels: the picture moves when a window docks beside it and when the design is reopened.
  const coordinates = () => photoNumbers(lower(36));
  const initial = await coordinates();
  await (await inTeeth(page, "Tooth 36")).click();
  await (await inTeeth(page, "Tooth settings")).click();
  const inspector = page.getByRole("dialog", { name: "Tooth 36 settings" });
  // A tilt typed in the tooth's window.
  const tilt = slider(inspector, "Tilt");
  await tilt.type(await tilt.value() + 4);
  await expect.poll(async () => samePath(await coordinates(), initial)).toBe(false);
  const edited = await coordinates();
  await page.keyboard.press("Escape");
  // Returning to records commits the active geometry before the editor is closed.
  await page.getByRole("button", { name: "Project files", exact: true }).click();
  await expect(page.getByRole("region", { name: "Project files", exact: true })).toBeVisible();
  // A saved file opens on the design saved in it: no Design smile to press.
  await saveAndReopen(page);
  await expect(contours).toHaveCount(8);
  await expect.poll(async () => samePath(await coordinates(), edited)).toBe(true);
  await expect(mark).toHaveCount(0);
});
