import { createCaseDesign } from "./caseDesignFixture";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { chooseTreatment } from "./treatmentChart";
import { exportRow } from "./exportMenu";
import { inTeeth, toggleParameters } from "./stages";

test("a 12 + 22 design preserves every original pixel between the lateral incisors in the exported PNG", async ({ page }) => {
  await page.goto("/?scans");
  await createCaseDesign(page, {
    name: "frontal-synthetic.jpg", mimeType: "image/jpeg",
    buffer: await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url)),
  });
  await chooseTreatment(page, async (chart) => {
    const upper = chart.getByRole("group", { name: "Upper arch" });
    // The lit 3–3 put off by its own press clears the upper teeth.
    await upper.getByRole("button", { name: "3–3" }).click();
    for (const fdi of [12, 22]) await upper.getByRole("button", { name: `Include FDI ${fdi}` }).click();
  });
  await expect(page.locator(".sd-scene-tooth")).toHaveCount(2);
  await expect((await inTeeth(page, "Tooth 11"))).toHaveCount(0);
  const download = page.waitForEvent("download");
  await (await exportRow(page, "Download before and after")).click();
  const png = await readFile((await (await download).path())!);
  const runs = await page.evaluate(async ([encoded, headOf]) => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob(encoded), ch => ch.charCodeAt(0))]));
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(image, 0, 0);
    image.close();
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const half = canvas.width / 2;
    const runs: { start: number; end: number; pixels: number }[] = [];
    for (let x = 0; x < half; x++) {
      let changed = 0;
      // The portrait's row, under the band that names Before and After (the square portrait is half the width high;
      // the retracted photograph's row stands under it).
      const head = Math.max(24, Math.round(canvas.width / headOf));
      for (let y = head; y < Math.min(canvas.height, head + half); y++) {
        const i = (y * canvas.width + x) * 4, j = i + half * 4;
        if (pixels[i] !== pixels[j] || pixels[i+1] !== pixels[j+1] || pixels[i+2] !== pixels[j+2]) changed++;
      }
      if (!changed) continue;
      const previous = runs.at(-1);
      if (previous && previous.end === x - 1) {
        previous.end = x;
        previous.pixels += changed;
      } else runs.push({ start: x, end: x, pixels: changed });
    }
    return runs;
  }, [png.toString("base64"), 36] as const);
  expect(runs).toHaveLength(2);
  for (const run of runs) expect(run.pixels).toBeGreaterThan(25);
  expect(runs[1]!.start - runs[0]!.end).toBeGreaterThan(10);
});

test("a person chooses a range in the chart and, on a portrait alone, places the row by the centrals' edge on the photo", async ({ page }) => {
  // A design with a portrait and its retracted photograph places the row by three presses (place-row.pw.ts); on a
  // portrait alone (the bare editor) the same action is one press, where 11 and 21 should meet at the edge.
  await page.goto("/?scans#editor");
  const choosing = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Choose a photo" }).click();
  await (await choosing).setFiles({
    name: "frontal-synthetic.jpg", mimeType: "image/jpeg",
    buffer: await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url)),
  });
  await chooseTreatment(page, async (chart) => {
    const upper = chart.getByRole("group", { name: "Upper arch" });
    // The lit 3–3 put off by its own press clears the upper teeth.
    await upper.getByRole("button", { name: "3–3" }).click();
    // a back tooth shows a narrow part between its neighbours: chosen from the keyboard here
    await upper.getByRole("button", { name: "Include FDI 15" }).press("Space");
    await upper.getByRole("button", { name: "Include FDI 25" }).press("Shift+Space");
    await expect(upper.locator('.sd-treatment-scope__tooth[aria-pressed="true"]')).toHaveCount(10);
  });
  await toggleParameters(page);
  // One action lays the row on the photo; there is no second one for the same first press.
  await expect(page.getByRole("button", { name: "Mark the 11 / 21 edge on the photo" })).toHaveCount(0);
  await page.getByRole("button", { name: "Place the row", exact: true }).click();
  const mark = page.locator('.sd-registration-mark').filter({ hasText: "Target" }).locator("circle");
  // The window closes for the press and the photograph takes its place back: a person presses once it stands still.
  let box = (await mark.boundingBox())!;
  await expect.poll(async () => {
    const before = box;
    await page.waitForTimeout(150);
    box = (await mark.boundingBox())!;
    return Math.hypot(box.x - before.x, box.y - before.y);
  }).toBeLessThan(0.5);
  await page.mouse.click(box.x + box.width / 2 + 5, box.y + box.height / 2 + 3);
  await expect(page.getByRole("region", { name: "Design targets" })).toBeVisible();
  expect(Number(await page.getByRole("slider", { name: "Midline", exact: true }).inputValue())).toBeGreaterThan(0);
});
