import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { inTeeth } from "./stages";
import { facelessPhoto } from "./faceless";

/**
 * Premolars marked after the first proposal of the front six stand behind their canines, in the upper row.
 * Laid by their own reading alone (the front teeth, already fitted, left out of it), they came out on the lower
 * incisors of a real photograph.
 */

/** Each designed upper tooth's outline in photo pixels: its middle and its extent. */
async function crowns(page: Page) {
  return page.locator('[aria-label="Retracted design photo"] .sd-scene-tooth:not(.is-kept)').evaluateAll((nodes) =>
    Object.fromEntries(nodes.map((node) => {
      const svg = node.closest("svg")!;
      const [s, x, y] = (svg.getAttribute("data-camera") ?? "1 0 0").split(" ").map(Number) as [number, number, number];
      const nums = (node.querySelector(".sd-scene-stroke")?.getAttribute("d") ?? "").match(/-?\d+(?:\.\d+)?/g)!.map(Number);
      const xs: number[] = [], ys: number[] = [];
      for (let i = 0; i + 1 < nums.length; i += 2) { xs.push((nums[i]! - x) / s); ys.push((nums[i + 1]! - y) / s); }
      return [node.getAttribute("data-fdi"), { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2, top: Math.min(...ys), bottom: Math.max(...ys) }];
    })));
}

test("premolars marked after the front six stand behind their canines, in the upper row", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).click();
  const records = page.getByRole("region", { name: "Project files" });
  // No face in it: the program takes it for the retracted photograph, wherever it is dropped.
  const bytes = await facelessPhoto(page);
  await records.getByLabel("Add retracted photo", { exact: true }).setInputFiles({ name: "retracted.jpg", mimeType: "image/jpeg", buffer: bytes });
  await records.getByRole("button", { name: "Design smile", exact: true }).click();
  // The first proposal: the front six.
  await page.getByRole("dialog", { name: "Teeth to design" }).getByRole("button", { name: "Done" }).click();
  const photo = page.getByRole("group", { name: "Retracted design photo" });
  await expect(photo.locator(".sd-scene-tooth:not(.is-kept) .sd-scene-stroke")).toHaveCount(6);

  // Then the first premolars marked in the chart.
  await (await inTeeth(page, "Select teeth to design")).click();
  const chart = page.getByRole("group", { name: "Teeth to design", exact: true });
  for (const fdi of [14, 24]) await chart.getByRole("button", { name: `Include FDI ${fdi}` }).click();
  await page.getByRole("dialog", { name: "Teeth to design" }).getByRole("button", { name: "Done" }).click();
  await expect(photo.locator(".sd-scene-tooth:not(.is-kept) .sd-scene-stroke")).toHaveCount(8);

  const c = await crowns(page);
  for (const [premolar, canine, side] of [["14", "13", -1], ["24", "23", 1]] as const) {
    const p = c[premolar]!, k = c[canine]!;
    // Distal of its canine (the person's right is the photo's left).
    expect(side * (p.x - k.x)).toBeGreaterThan(0);
    // In the upper row: its middle between the canine's neck and its tip, not down on the lower teeth.
    expect(p.y).toBeGreaterThan(k.top);
    expect(p.y).toBeLessThan(k.bottom);
  }
});
