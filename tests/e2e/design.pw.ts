import { detailed, openParameters, slider } from "./designParameters";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { orientedPhoto } from "../../fixtures/orientedPhoto";
import { syntheticPortrait } from "../../fixtures/syntheticPortrait";
import { saveAndReopen } from "./workFile";
import { exportRow } from "./exportMenu";
import { inTeeth, toggleParameters, teethStage, stageDone } from "./stages";
import { changedTeeth, photoX, toothPaths } from "./photoSpace";
import { leavesPage } from "./leavesPage";
import { comparisonHead } from "./comparisonImage";

async function choosePortrait(page: Page): Promise<void> {
  const png = Buffer.from(await page.evaluate(syntheticPortrait), "base64");
  const choosing = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Choose a photo" }).click();
  await (await choosing).setFiles({ name: "synthetic-portrait.png", mimeType: "image/png", buffer: png });
  await expect(page.locator('.sd-scene-tooth[data-fdi="11"]')).toBeVisible();
}

test("edits a photo, cancels a second edit and downloads the comparison locally", async ({ page }, testInfo) => {
  const externalRequests: string[] = [];
  const errors: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (leavesPage(url)) {
      externalRequests.push(url.origin);
    }
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/#editor");
  await choosePortrait(page);

  const tools = page.getByRole("toolbar", { name: "Tools" });
  const lines = tools.getByRole("button", { name: "Face", exact: true });
  await lines.click();
  const handle = page.locator('[data-target="line:midline:0"]');
  const start = await handle.getAttribute("aria-label");
  expect(start).toBeTruthy();
  // In photo pixels: the picture moves over while the stage's window stands beside it.
  const pos = () => photoX(handle.locator("circle").first());
  const near = (to: number) => async () => Math.abs((await pos()) - to) < 0.05;
  const before = await pos();
  await handle.press("Shift+ArrowRight");
  await expect.poll(near(before)).toBe(false);
  const edited = await pos();
  await page.getByRole("button", { name: "Done", exact: true }).click();

  await lines.click();
  await handle.press("Shift+ArrowRight");
  await expect.poll(near(edited)).toBe(false);
  await page.keyboard.press("Escape");
  await lines.click();
  await expect.poll(near(edited)).toBe(true);
  await page.getByRole("button", { name: "Done", exact: true }).click();

  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await lines.click();
  await expect.poll(pos).toBe(before);
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("button", { name: "Redo", exact: true }).click();

  const display = page.getByRole("toolbar", { name: "Display" });
  await display.getByRole("button", { name: "References", exact: true }).click();
  await display.getByRole("button", { name: "Outline", exact: true }).click();
  const compare = display.getByRole("button", { name: "Compare", exact: true });
  await compare.click();
  const divider = page.getByRole("slider", { name: "Before and after" });
  await expect(divider).toHaveAttribute("aria-valuenow", "50");
  const dividerPath = divider.locator("path").first();
  const initialDivider = await dividerPath.getAttribute("d");
  await divider.press("ArrowRight");
  await expect(dividerPath).not.toHaveAttribute("d", initialDivider!);
  await expect(divider).toHaveAttribute("aria-valuenow", "51");
  await divider.press("End");
  await expect(divider).toHaveAttribute("aria-valuenow", "100");
  await divider.press("Home");
  await expect(divider).toHaveAttribute("aria-valuenow", "0");
  await compare.click();
  await compare.click();
  await expect(divider).toHaveAttribute("aria-valuenow", "50");
  await page.screenshot({ path: testInfo.outputPath("comparison-screen.png") });

  const downloaded = page.waitForEvent("download");
  await (await exportRow(page, "Download before and after")).press("Enter");
  const download = await downloaded;
  expect(download.suggestedFilename()).toBe("smile-comparison.png");
  const output = testInfo.outputPath("smile-comparison.png");
  await download.saveAs(output);
  const png = (await readFile(output)).toString("base64");
  const result = await page.evaluate(async ([base64, head]) => {
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(bitmap, 0, 0);
    // Under the band that names Before and After.
    const half = bitmap.width / 2;
    const left = ctx.getImageData(0, head, half, bitmap.height - head).data;
    const right = ctx.getImageData(half, head, half, bitmap.height - head).data;
    let changedInsideMouth = 0;
    let changedOutsideMouth = 0;
    for (let i = 0; i < left.length; i += 4) {
      if (left[i] === right[i] && left[i + 1] === right[i + 1] && left[i + 2] === right[i + 2]) continue;
      const x = (i / 4) % half;
      const y = Math.floor(i / 4 / half);
      if (x >= 235 && x <= 405 && y >= 450 && y <= 505) changedInsideMouth++;
      else changedOutsideMouth++;
    }
    return { width: bitmap.width, height: bitmap.height - head, changedInsideMouth, changedOutsideMouth };
  }, [png, comparisonHead(1280)] as const);
  expect(result).toMatchObject({ width: 1280, height: 640, changedOutsideMouth: 0 });
  expect(result.changedInsideMouth).toBeGreaterThan(500);
  expect(externalRequests).toEqual([]);
  expect(errors).toEqual([]);
});

test("refits proposed teeth to the guides and keeps a hand-edited tooth", async ({ page }) => {
  await page.goto("/#editor");
  await choosePortrait(page);
  const tools = page.getByRole("toolbar", { name: "Tools" });
  const done = page.getByRole("button", { name: "Done", exact: true });

  await tools.getByRole("button", { name: "Face", exact: true }).click();
  // Face takes the hand on its references alone: the midline is moved.
  await page.locator('[data-target="line:midline:0"]').press("Shift+ArrowRight");
  await done.click();

  await teethStage(page);
  await (await inTeeth(page, "Tooth 11")).click();
  await (await inTeeth(page, "Tooth settings")).click();
  // A tilt typed in the tooth's window: 11 is shaped by hand (⌥ is for drags; the scope is the pair).
  const tilt = slider(page.getByRole("dialog", { name: "Tooth 11 settings" }), "Tilt");
  await tilt.type(await tilt.value() + 4);
  await stageDone(page);

  // In photo pixels: the picture moves over when the window of the stage opens beside it.
  const before = await toothPaths(page);
  await toggleParameters(page);
  await detailed(page.getByRole("dialog", { name: "Design parameters" }));
  await page.getByRole("button", { name: "Propose again, keeping hand edits" }).click();

  // The tooth shaped by hand (11) stays; the proposed ones are fitted again.
  await expect.poll(async () => changedTeeth(before, await toothPaths(page)).length).toBeGreaterThan(0);
  expect(changedTeeth(before, await toothPaths(page))).not.toContain("11");

  await toggleParameters(page);
  await detailed(page.getByRole("dialog", { name: "Design parameters" }));
  await expect(page.getByRole("button", { name: "Propose again, keeping hand edits" })).toBeDisabled();
});

test("preserves the orientation of a rotated JPEG in the preview and export", async ({ page }, testInfo) => {
  await page.goto("/#editor");
  const jpg = Buffer.from(await page.evaluate(orientedPhoto), "base64");
  await page.locator('input[accept^="image/"]').setInputFiles({ name: "quadrants.jpg", mimeType: "image/jpeg", buffer: jpg });
  const photo = page.getByRole("button", { name: "Choose another photo" }).locator("img");
  await expect.poll(() => photo.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight]))
    .toEqual([240, 320]);
  const downloaded = page.waitForEvent("download");
  await (await exportRow(page, "Download before and after")).click();
  const output = testInfo.outputPath("oriented-comparison.png");
  await (await downloaded).saveAs(output);
  const png = (await readFile(output)).toString("base64");
  const exported = await page.evaluate(async ([base64, head]) => {
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(bitmap, 0, 0);
    const quadrants = [[60, 80], [180, 80], [60, 260], [180, 260]].map(([x, y]) =>
      Array.from(ctx.getImageData(x!, y! + head, 1, 1).data).slice(0, 3).map((channel) => channel > 120),
    );
    return { dimensions: [bitmap.width, bitmap.height - head], quadrants };
  }, [png, comparisonHead(480)] as const);
  expect(exported).toEqual({
    dimensions: [480, 320],
    quadrants: [[false, false, true], [true, false, false], [true, true, false], [false, true, false]],
  });
});

test("keeps original pixels for a selected tooth and previews the shade of its neighbour", async ({ page }, testInfo) => {
  await page.goto("/#editor");
  await choosePortrait(page);
  // The whole tooth path from the keyboard, the stage included: WebKit does not focus a button a mouse presses.
  const teethStageButton = page.getByRole("toolbar", { name: "Tools" }).getByRole("button", { name: "Teeth", exact: true });
  await teethStageButton.press("Enter");
  const settings = (await inTeeth(page, "Tooth settings"));
  const sampleComparison = async (name: string) => {
    const downloaded = page.waitForEvent("download");
    await (await exportRow(page, "Download before and after")).press("Enter");
    const output = testInfo.outputPath(name);
    await (await downloaded).saveAs(output);
    const png = (await readFile(output)).toString("base64");
    return page.evaluate(async ([base64, head]) => {
      const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(bitmap, 0, 0);
      // Under the band that names Before and After.
      const pixel = (x: number) => Array.from(ctx.getImageData(x, 476 + head, 1, 1).data);
      const half = bitmap.width / 2;
      return { before11: pixel(309), after11: pixel(309 + half), before21: pixel(331), after21: pixel(331 + half) };
    }, [png, comparisonHead(1280)] as const);
  };
  const initial = await sampleComparison("full-design.png");
  expect(initial.after11).not.toEqual(initial.before11);

  await teethStageButton.press("Enter");
  const tooth11 = (await inTeeth(page, "Tooth 11"));
  await tooth11.press("Enter");
  // Choosing the tooth opens its own part, its first choice under the keyboard.
  await expect(settings).toHaveAttribute("aria-pressed", "true");
  const dialog = page.getByRole("dialog", { name: "Tooth 11 settings" });
  // The window holds what the hand does not do on the photo: no second place for the twin, nor for keeping the tooth.
  await expect(dialog.getByRole("slider", { name: "Tilt", exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "21 follows" })).toHaveCount(0);
  await expect(dialog.getByRole("radio", { name: "Keep original" })).toHaveCount(0);
  // A tooth is left as it is in Select, the chart of the teeth to design, from the keyboard.
  await (await inTeeth(page, "Select teeth to design")).press("Enter");
  const chart = page.getByRole("dialog", { name: "Teeth to design" });
  await chart.getByRole("button", { name: "Include FDI 11" }).press("Space");
  await chart.getByRole("button", { name: "Done", exact: true }).press("Enter");
  await expect(chart).toBeHidden();
  // Escape puts the stage's window away, the strip with it; focus goes back to the stage on the rail.
  await page.keyboard.press("Escape");

  const kept = await sampleComparison("selective-design.png");
  expect(kept.after11).toEqual(kept.before11);
  expect(kept.after21).not.toEqual(kept.before21);
  await (await inTeeth(page, "Tooth 21")).click();
  const colour = await openParameters(page, "Colour");
  await colour.getByRole("radiogroup", { name: "Apply to" }).getByRole("radio", { name: "Tooth 21" }).click();
  await colour.getByRole("radiogroup", { name: "Shade" }).getByRole("radio", { name: "Warm" }).click();
  await page.keyboard.press("Escape");
  const warm = await sampleComparison("selective-warm.png");
  expect(warm.after11).toEqual(warm.before11);
  expect(warm.after21).not.toEqual(kept.after21);
});

test("detects landmarks on a frontal portrait with local model assets", async ({ page, context }, testInfo) => {
  const requests: URL[] = [];
  context.on("request", (request) => requests.push(new URL(request.url())));
  await page.goto("/#editor");
  const portrait = await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url));
  await page.locator('input[accept^="image/"]').setInputFiles({
    name: "frontal-synthetic.jpg",
    mimeType: "image/jpeg",
    buffer: portrait,
  });
  await expect(page.locator('.sd-scene-face-line[data-origin="detected"]')).toHaveCount(5, { timeout: 20_000 });
  expect(requests.some((url) => url.pathname.endsWith("/face-detector/face_landmarker.task"))).toBe(true);
  expect(requests.some((url) => url.pathname.endsWith(".wasm"))).toBe(true);
  expect(requests.filter((url) => leavesPage(url))).toEqual([]);
  await expect((await inTeeth(page, "Tooth 11"))).toBeVisible();

  const tools = page.getByRole("toolbar", { name: "Tools" });
  await tools.getByRole("button", { name: "Lips", exact: true }).click();
  await expect(page.locator('.sd-scene-mouth[data-origin="detected"]')).toBeVisible();
  await page.getByRole("button", { name: "Done", exact: true }).click();

  await page.screenshot({ path: testInfo.outputPath("portrait-landmarks.png") });
  const display = page.getByRole("toolbar", { name: "Display" });
  await display.getByRole("button", { name: "References", exact: true }).click();
  await display.getByRole("button", { name: "Outline", exact: true }).click();
  await display.getByRole("button", { name: "Compare", exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath("portrait-comparison.png") });
});

test("reopens the current draft and keeps saved designs from a previous photo", async ({ page }) => {
  await page.goto("/#editor");
  await choosePortrait(page);
  const tools = page.getByRole("toolbar", { name: "Tools" });
  const lines = tools.getByRole("button", { name: "Face", exact: true });
  const handle = page.getByRole("button", { name: "Point 1 of the facial midline" }).locator("circle").first();
  const handlePosition = () => photoX(handle);
  await lines.click();
  const original = await handlePosition();
  await page.getByRole("button", { name: "Point 1 of the facial midline" }).press("Shift+ArrowRight");
  const edited = await handlePosition();
  expect(edited).toBeGreaterThan(original);
  await page.getByRole("button", { name: "Done", exact: true }).click();

  const designs = page.getByRole("button", { name: "Local designs" });
  await designs.click();
  const modal = page.getByRole("dialog", { name: "Local designs" });
  await modal.getByRole("textbox", { name: "Design name" }).fill("Contour option A");
  await modal.getByRole("button", { name: "Save a copy" }).click();
  await expect(modal.getByRole("button", { name: "Contour option A", exact: true })).toBeVisible();
  await saveAndReopen(page);
  await expect(page.getByRole("button", { name: "Choose another photo" })).toBeVisible();
  await lines.click();
  expect(await handlePosition()).toBeCloseTo(edited, 1);
  await page.getByRole("button", { name: "Done", exact: true }).click();

  const jpg = Buffer.from(await page.evaluate(orientedPhoto), "base64");
  await page.locator('input[accept^="image/"]').setInputFiles({ name: "second-record.jpg", mimeType: "image/jpeg", buffer: jpg });
  const photo = page.getByRole("button", { name: "Choose another photo" }).locator("img");
  await expect.poll(() => photo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(240);
  await designs.click();
  await modal.getByRole("button", { name: "Contour option A", exact: true }).click();
  await expect(modal).toBeHidden();
  await lines.click();
  expect(await handlePosition()).toBeCloseTo(edited, 1);
  await page.getByRole("button", { name: "Done", exact: true }).click();

  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await lines.click();
  expect(await handlePosition()).toBeCloseTo(original, 8);
});
