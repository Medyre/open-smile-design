import { createCaseDesign } from "./caseDesignFixture";
import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { chooseTreatment } from "./treatmentChart";

const centre = async (tooth: Locator) => {
  const box = (await tooth.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
async function drag(page: Page, from: Locator, to: Locator) {
  const a = await centre(from), b = await centre(to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 3 });   // few steps: the teeth passed over are taken too
  await page.mouse.up();
}

test("a drag over the chart marks the teeth it passes, and a drag from a marked tooth clears them", async ({ page }) => {
  await page.goto("/?scans");
  await createCaseDesign(page, {
    name: "frontal-synthetic.jpg", mimeType: "image/jpeg",
    buffer: await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url)),
  });
  await chooseTreatment(page, async (chart) => {
    const upper = chart.getByRole("group", { name: "Upper arch" });
    const tooth = (fdi: number) => upper.getByRole("button", { name: `Include FDI ${fdi}`, exact: true });
    const marked = () => upper.locator('.sd-treatment-scope__tooth[aria-pressed="true"]').evaluateAll((teeth) => teeth.map((t) => Number(t.getAttribute("data-fdi"))));
    await upper.getByRole("button", { name: "3–3" }).click();
    await expect(upper.locator('.sd-treatment-scope__tooth[aria-pressed="true"]')).toHaveCount(0);
    await drag(page, tooth(13), tooth(23));
    expect(await marked()).toEqual([13, 12, 11, 21, 22, 23]);
    await drag(page, tooth(12), tooth(22));
    expect(await marked()).toEqual([13, 23]);
    // a single press still marks one tooth
    await tooth(11).click();
    expect(await marked()).toEqual([13, 11, 23]);
    // a back tooth shows only a sliver from the front: a press on its number marks it as well
    for (const fdi of [15, 25]) {
      const number = (await tooth(fdi).locator("text").boundingBox())!;
      await page.mouse.click(number.x + number.width / 2, number.y + number.height / 2);
    }
    expect(await marked()).toEqual([15, 13, 11, 23, 25]);
  });
});
