import { createCaseDesign } from "./caseDesignFixture";
import { expect, test } from "@playwright/test";
import { ONE_CROWN } from "../../fixtures/crownArchive";
import { syntheticPortrait } from "../../fixtures/syntheticPortrait";
import { inTeeth, showPortrait, toggleParameters, libraryCard } from "./stages";
import { chooseTreatment, leaveTeethProposed } from "./treatmentChart";
import { readFile } from "node:fs/promises";
import { slider } from "./designParameters";

test("both arches have independent presets of teeth to design and a noncontiguous choice can be reopened for editing", async ({
  page,
}) => {
  await page.goto("/?scans");
  // The photo comes first; the chart of treatment teeth opens over the first proposal.
  await expect(page.getByRole("group", { name: "Teeth to design", exact: true })).toHaveCount(0);
  const portrait = Buffer.from(await page.evaluate(syntheticPortrait), "base64");
  await createCaseDesign(page, { name: "synthetic.png", mimeType: "image/png", buffer: portrait });
  const dialog = page.getByRole("dialog", { name: "Teeth to design" });
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  const chart = dialog.getByRole("group", { name: "Teeth to design", exact: true });
  const upper = chart.getByRole("group", { name: "Upper arch" }),
    lower = chart.getByRole("group", { name: "Lower arch" });
  const done = dialog.getByRole("button", { name: "Done", exact: true });
  const chartBox = await chart.boundingBox();
  expect(chartBox!.width).toBeGreaterThan(380);
  const selection = () => chart.locator('.sd-treatment-scope__tooth[aria-pressed="true"] .sd-treatment-scope__number').allTextContents();
  // A new design is the front six: the premolars stay the person's own until they are marked.
  await expect.poll(selection).toEqual(["13", "12", "11", "21", "22", "23"]);
  await expect(chart.getByRole("button", { name: "Include FDI 14" })).toHaveAttribute("aria-pressed", "false");
  await expect(chart.getByRole("button", { name: /^(Front|6–6|7–7)$/ })).toHaveCount(0);
  await upper.getByRole("button", { name: "5–5" }).click();
  await expect.poll(selection).toHaveLength(10);
  await lower.getByRole("button", { name: "5–5" }).click();
  await expect.poll(selection).toHaveLength(20);
  await lower.getByRole("button", { name: "3–3" }).click();
  await expect(chart.getByRole("button", { name: "Include FDI 44" })).toHaveAttribute("aria-pressed", "false");
  await expect.poll(selection).toHaveLength(16);
  // No Clear: a lit set is put off by pressing it again.
  await expect(chart.getByRole("button", { name: "Clear" })).toHaveCount(0);
  await lower.getByRole("button", { name: "3–3" }).click();
  await upper.getByRole("button", { name: "5–5" }).click();
  await expect(done).toBeDisabled();
  for (const id of [12, 22]) await chart.getByRole("button", { name: `Include FDI ${id}` }).press("Space");
  await expect.poll(selection).toEqual(["12", "22"]);
  await done.click();
  await expect(page.locator(".sd-scene-tooth:not(.is-kept)")).toHaveCount(2);
  await (await inTeeth(page, "Select teeth to design")).click();
  await expect.poll(selection).toEqual(["12", "22"]);
  await upper.getByRole("button", { name: "3–3" }).click();
  await done.click();
  await (await inTeeth(page, "Select teeth to design")).click();
  await expect.poll(selection).toEqual(["13", "12", "11", "21", "22", "23"]);
});

test("the widths along the row are drawn choices on view, W/H stays separate and the four sets stand in catalogue order", async ({
  page,
}) => {
  await page.goto("/?scans");
  const portrait = Buffer.from(await page.evaluate(syntheticPortrait), "base64");
  await createCaseDesign(page, { name: "synthetic.png", mimeType: "image/png", buffer: portrait });
  await leaveTeethProposed(page);
  await toggleParameters(page);
  const target = page.getByRole("region", { name: "Design targets" });
  // The widths along the row are four drawings on view (no average among them: a proposal's own widths are none of
  // the rules); a press changes the laterals.
  const widths = target.getByRole("radiogroup", { name: "Widths along the row" });
  await expect(widths).toBeVisible();
  await expect(widths.getByRole("radio")).toHaveCount(4);
  await expect(widths.getByRole("radio", { name: "Golden 62 %" })).toBeVisible();
  await expect(widths.getByRole("radio", { name: "Natural widths" })).toHaveCount(0);
  const lateral = page.locator('.sd-scene-tooth[data-fdi="12"] .sd-scene-stroke');
  const beforeWidths = await lateral.getAttribute("d");
  await widths.getByRole("radio", { name: "Two thirds" }).click();
  await expect(widths.getByRole("radio", { name: "Two thirds" })).toHaveAttribute("aria-checked", "true");
  await expect(lateral).not.toHaveAttribute("d", beforeWidths!);
  // The ratios themselves are sliders over their reported bands, as the photograph measures them (two thirds: about 66 %).
  const lateralRatio = slider(target, "Lateral / central");
  expect(Math.abs(await lateralRatio.value() - 66)).toBeLessThanOrEqual(4);
  // Dragged (here typed), the lateral / central ratio moves the laterals.
  const beforeRatio = await lateral.getAttribute("d");
  await lateralRatio.type(75);
  await expect(lateral).not.toHaveAttribute("d", beforeRatio!);
  // The centrals' width / length is a slider of its own.
  const ratio = slider(target, "Central width / length");
  await ratio.type(87);
  await expect.poll(async () => Math.abs(await ratio.value() - 87)).toBeLessThanOrEqual(3);
  await page.keyboard.press("Escape");
  await (await inTeeth(page, "Tooth 13")).click();
  await (await inTeeth(page, "Crown library")).click();
  const gallery = page.getByRole("dialog", { name: "Crown library" });
  await libraryCard(gallery, "Natural 1");
  const cards = gallery.locator(".sd-collection-grid").getByRole("button");
  const checkedBefore = await cards.and(gallery.locator('[aria-pressed="true"]')).textContent();
  // The sets that read differently on a photograph, in the catalogue's own order: four of them, one chosen.
  expect(await gallery.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await expect(cards).toHaveCount(4);
  expect(checkedBefore).toContain("Natural");
  await expect(cards.and(gallery.locator('[aria-pressed="true"]'))).toHaveCount(1);
});

test("signed incisal and midline targets move the visible upper design while source guides stay fixed", async ({
  page,
}) => {
  await page.goto("/?scans");
  // The facial references stand on a portrait: the synthetic face with its own mouth as the retracted photograph.
  const portrait = await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url));
  await createCaseDesign(page, { name: "frontal-synthetic.jpg", mimeType: "image/jpeg", buffer: portrait });
  await chooseTreatment(page);
  await showPortrait(page);
  await toggleParameters(page);
  const panel = page.getByRole("region", { name: "Design targets" });
  await slider(panel, "Central width / length").type(87);
  const outline = page.locator('.sd-scene-tooth[data-fdi="11"] .sd-scene-stroke');
  const paths = () =>
    page
      .locator(".sd-scene-face-line .sd-scene-stroke")
      .evaluateAll((nodes) => nodes.map((element) => element.getAttribute("d")));
  const guides = await paths();
  const original = await outline.boundingBox();
  // In per cent of a central's width while the photograph is not measured (no millimetre made from an assumption).
  await expect(panel.getByRole("button", { name: /^Midline: 0 %, type a value$/ })).toBeVisible();
  await slider(panel, "Midline").type(12);
  await expect.poll(async () => (await outline.boundingBox())!.x).toBeGreaterThan(original!.x + 1);
  const beforeEdge = await outline.boundingBox();
  await slider(panel, "Incisal level").type(12);
  await expect.poll(async () => (await outline.boundingBox())!.y).toBeGreaterThan(beforeEdge!.y + 1);
  const lateral = page.locator('.sd-scene-tooth[data-fdi="12"] .sd-scene-stroke');
  const beforeRed = await lateral.getAttribute("d");
  await panel.getByRole("radiogroup", { name: "Widths along the row" }).getByRole("radio", { name: "Recurring 70 %" }).click();
  await expect(lateral).not.toHaveAttribute("d", beforeRed!);
  expect(guides.length).toBeGreaterThan(0);
  expect(await paths()).toEqual(guides);
});

test("compares saved local OBJ masters by their assigned FDI and mesh dimensions", async ({ page }) => {
  await page.goto("/?scans");
  const portrait = Buffer.from(await page.evaluate(syntheticPortrait), "base64");
  await createCaseDesign(page, { name: "synthetic.png", mimeType: "image/png", buffer: portrait });
  await leaveTeethProposed(page);
  await (await inTeeth(page, "Tooth 13")).click();
  const openGallery = { click: async () => (await inTeeth(page, "Crown library")).click() };
  await openGallery.click();
  await page.getByRole("button", { name: "My libraries", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "My crown libraries" });
  for (const [name, depth] of [
    ["Shallow fixture", "3"],
    ["Deep fixture", "7"],
  ]) {
    const choosing = page.waitForEvent("filechooser");
    await panel.getByRole("button", { name: "Choose files or ZIP" }).click();
    await (
      await choosing
    ).setFiles({
      name: "FDI-13.obj",
      mimeType: "text/plain",
      buffer: Buffer.from(ONE_CROWN.replace("v 1 2 7", `v 1 2 ${depth}`)),
    });
    await panel.getByRole("list", { name: "Tooth mapping" }).getByRole("combobox").selectOption("13");
    await panel.getByRole("textbox", { name: "Library name" }).fill(name!);
    await panel.getByRole("button", { name: "Save library" }).click();
    await expect(panel.getByRole("button", { name: new RegExp(name!) })).toBeVisible();
  }
  await page.keyboard.press("Escape");
  await openGallery.click();
  await page.getByRole("combobox", { name: "Order imported libraries" }).selectOption("depthMm");
  const rows = page.getByRole("list", { name: "Imported device libraries" }).getByRole("button");
  await expect(rows.nth(0)).toContainText("Shallow fixture");
  await expect(rows.nth(0)).toContainText("8.0 × 10.0 × 3.0 mm");
  await expect(rows.nth(1)).toContainText("Deep fixture");
  await expect(rows.nth(1)).toContainText("8.0 × 10.0 × 7.0 mm");
});

// A picture without a face is taken for the retracted photograph (`project/photoRole.ts`): no face stages, and
// where no teeth are read either, a standard row stands once the chart is put away, and nothing is asked.
test("a photo without a face still offers the chart first, then a standard row, nothing asked", async ({ page }) => {
  await page.goto("/?scans");
  const blank = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 480;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#8a8a86";
    ctx.fillRect(0, 0, 480, 480);
    return canvas.toDataURL("image/png").split(",")[1]!;
  });
  await createCaseDesign(page, { name: "no-face.png", mimeType: "image/png", buffer: Buffer.from(blank, "base64") });
  const lines = page.locator(".sd-tools").getByRole("button", { name: "Face", exact: true });
  const placing = page.getByRole("group", { name: "Place the row" });
  const dialog = page.getByRole("dialog", { name: "Teeth to design" });
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await expect(placing).toHaveCount(0);
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(lines).toHaveCount(0);
  await expect(placing).toHaveCount(0);
});
