import { createCaseDesign } from "./caseDesignFixture";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { chooseTreatment } from "./treatmentChart";
import { openParameters } from "./designParameters";
import { photoNumbers, samePath } from "./photoSpace";

test("a drag off the teeth frames them; a corner of their frame scales them together; the wheel held moves the photograph", async ({ page }) => {
  await page.goto("/?scans");
  await createCaseDesign(page, {
    name: "frontal-synthetic.jpg", mimeType: "image/jpeg",
    buffer: await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url)),
  });
  await chooseTreatment(page);
  const tooth = (fdi: number) => page.locator(`.sd-scene-tooth[data-fdi="${fdi}"] path`).last();
  await expect(tooth(12)).toBeVisible();
  const b12 = (await tooth(12).boundingBox())!, b22 = (await tooth(22).boundingBox())!;
  const top = Math.min(b12.y, b22.y) - 12, bottom = Math.max(b12.y + b12.height, b22.y + b22.height) + 12;
  await page.mouse.move(b12.x - 4, top);
  await page.mouse.down();
  await page.mouse.move(b22.x + b22.width + 4, bottom, { steps: 6 });
  await expect(page.locator(".sd-scene-marquee").first()).toBeVisible();
  await page.mouse.up();
  await expect(page.locator(".sd-scene-marquee")).toHaveCount(0);
  const se = page.locator('[data-target="group:se"]').first();
  await expect(se).toBeVisible();
  await expect(page.locator('.sd-scene-overlay').first().locator('[data-target^="group:"]')).toHaveCount(8);

  const width = async (fdi: number) => (await tooth(fdi).boundingBox())!.width;
  const before = { 11: await width(11), 12: await width(12), 13: await width(13) };
  const at = (await se.locator("circle").first().boundingBox())!;
  const x = at.x + at.width / 2, y = at.y + at.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 30, y + 20, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => width(11)).toBeGreaterThan(before[11] * 1.04);
  expect((await width(12)) / before[12]).toBeGreaterThan(1.04);
  // a tooth outside the frame is left as it was
  expect(Math.abs((await width(13)) - before[13])).toBeLessThan(1);
  // Shift and a press on a tooth takes it into the group: the frame now reaches over 13 too
  const frameWidth = async () => (await page.locator(".sd-scene-group-frame").first().boundingBox())!.width;
  const narrow = await frameWidth();
  const c13 = (await tooth(13).boundingBox())!;
  await page.keyboard.down("Shift");
  // On 13 where 12 does not overlap it (the lateral stands in front of the canine's mesial part).
  await page.mouse.click(c13.x + c13.width * 0.25, c13.y + c13.height / 2);
  await page.keyboard.up("Shift");
  await expect.poll(frameWidth).toBeGreaterThan(narrow + 10);
  // the wheel held down moves the photograph and chooses nothing
  const camera = () => page.locator(".sd-scene-overlay").first().getAttribute("data-camera");
  const was = await camera();
  const photo = page.getByRole("group", { name: /^(Photo|Retracted design photo)$/ }).locator("visible=true");
  const v = (await photo.boundingBox())!;
  await page.mouse.move(v.x + v.width * 0.5, v.y + 30);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(v.x + v.width * 0.4, v.y + 40, { steps: 4 });
  await page.mouse.up({ button: "middle" });
  await expect.poll(camera).not.toBe(was);
  await expect(page.locator(".sd-scene-group-frame").first()).toBeVisible();
  // The row's form changes reach the teeth chosen together, and none beside them.
  // Outlines are read in the photograph's own pixels: the picture moves over when the Form window opens beside it,
  // and may still be gliding from the wheel-held move.
  const paths = async () => Object.fromEntries(await Promise.all([11, 12, 13, 21, 22, 23].map(async (fdi) => [fdi, await photoNumbers(tooth(fdi))] as const)));
  const formBefore = await paths();
  const form = await openParameters(page, "Form");
  const edges = form.getByRole("radiogroup", { name: "Incisal edges" });
  await edges.getByRole("radio", { checked: false }).first().click();
  await expect.poll(async () => samePath((await paths())[11], formBefore[11])).toBe(false);
  const after = await paths();
  // (13, 12, 11, 21 and 22 are chosen; 23 is not.)
  expect(samePath(after[23], formBefore[23]), "tooth 23 is not chosen").toBe(true);
});
