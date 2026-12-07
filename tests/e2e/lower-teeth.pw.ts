import { expect, test, type Locator, type Page } from "@playwright/test";
import { H, photograph, W } from "../../fixtures/syntheticRetracted";
import { detailed, openParameters, slider } from "./designParameters";
import { exportRow } from "./exportMenu";
import { stageDone, teethStage } from "./stages";
import { saveAndReopen } from "./workFile";

/** The synthetic retracted photograph with lower teeth under the upper edges, as a file to give the page. */
async function retractedWithLowerTeeth(page: Page) {
  const pixels = Buffer.from(photograph({ gum: [205, 112, 118], enamel: [232, 220, 198], below: "lower" })).toString("base64");
  const png = await page.evaluate(({ pixels, width, height }) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")!.putImageData(new ImageData(Uint8ClampedArray.from(atob(pixels), (c) => c.charCodeAt(0)), width, height), 0, 0);
    return canvas.toDataURL("image/png").split(",")[1]!;
  }, { pixels, width: W, height: H });
  return { name: "retracted.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") };
}

const LOWER = ["31", "32", "33", "41", "42", "43"], UPPER = ["11", "12", "13", "21", "22", "23"];

/** A new project on the photograph, its design opened with the chart's choice made. */
async function design(page: Page, choose: (chart: Locator) => Promise<void>): Promise<Locator> {
  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).click();
  const records = page.getByRole("region", { name: "Project files" });
  await records.getByLabel("Add retracted photo", { exact: true }).setInputFiles(await retractedWithLowerTeeth(page));
  await expect(records.locator(".sd-case-filename", { hasText: "retracted.png" })).toBeVisible();
  await records.getByRole("button", { name: "Design smile", exact: true }).click();
  const chart = page.getByRole("dialog", { name: "Teeth to design" });
  await expect(chart).toBeVisible({ timeout: 30_000 });
  await choose(chart);
  await chart.getByRole("button", { name: "Done", exact: true }).click();
  await expect(chart).toBeHidden();
  return page.getByRole("group", { name: "Retracted design photo" });
}

const designed = (photo: Locator) => photo.locator(".sd-scene-tooth:not(.is-kept)");
const fdis = async (photo: Locator) => (await designed(photo).evaluateAll((nodes) => nodes.map((n) => n.getAttribute("data-fdi")!))).sort();
const stroke = (photo: Locator, fdi: string) => photo.locator(`.sd-scene-tooth[data-fdi="${fdi}"] .sd-scene-stroke`);
const paths = async (photo: Locator, ids: readonly string[]) => Promise.all(ids.map((fdi) => stroke(photo, fdi).getAttribute("d")));

/** Every designed tooth's box against tooth 11's (left, top, width, height in widths of 11): the design without the view. */
async function rowShape(photo: Locator): Promise<number[]> {
  const boxes = await Promise.all([...UPPER, ...LOWER].map(async (fdi) => (await stroke(photo, fdi).boundingBox())!));
  const unit = boxes[0]!;
  return boxes.flatMap((b) => [(b.x - unit.x) / unit.width, (b.y - unit.y) / unit.width, b.width / unit.width, b.height / unit.width]);
}

test("lower teeth chosen in the chart are designed and edited as the upper ones, in one design with them", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const photo = await design(page, async (chart) => {
    await chart.getByRole("group", { name: "Lower arch" }).getByRole("button", { name: "3–3", exact: true }).click();
  });
  // Both rows stand at once: nothing is pressed on the photograph and nothing is asked.
  await expect(designed(photo)).toHaveCount(12);
  expect(await fdis(photo)).toEqual([...UPPER, ...LOWER].sort());
  await expect(page.getByRole("button", { name: "Match lower teeth" })).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Place the row" })).toHaveCount(0);

  // The lower row stands under the upper one, each lower tooth on its own side of the midline.
  const boxOf = async (fdi: string) => (await stroke(photo, fdi).boundingBox())!;
  const u11 = await boxOf("11"), l41 = await boxOf("41"), l31 = await boxOf("31"), l43 = await boxOf("43"), l33 = await boxOf("33");
  expect(l41.y + l41.height).toBeGreaterThan(u11.y + u11.height);
  expect(l41.x).toBeLessThan(l31.x);
  expect(l43.x).toBeLessThan(l41.x);
  expect(l33.x).toBeGreaterThan(l31.x);

  // It is painted: with the outlines off, After differs from Before inside a lower crown.
  const display = page.getByRole("toolbar", { name: "Display" });
  const outline = display.getByRole("button", { name: "Outline", exact: true });
  if ((await outline.getAttribute("aria-pressed")) === "true") await outline.click();
  const picture = async () => (await page.screenshot({ clip: { x: Math.round(l41.x), y: Math.round(l41.y), width: Math.round(l41.width), height: Math.round(l41.height) } })).toString("base64");
  const after = await picture();
  // Between two lower crowns, under their contact, the person's own tooth does not show: the photograph's gum is
  // continued there (enamel is nearly grey, gum is red well over green).
  const between = { x: Math.round((l41.x + l41.width + l31.x) / 2) - 1, y: Math.round(l41.y + 0.82 * l41.height), width: 3, height: 3 };
  const shot = (await page.screenshot({ clip: between })).toString("base64");
  const [red, green] = await page.evaluate(async (png) => {
    const img = new Image(); img.src = "data:image/png;base64," + png; await img.decode();
    const c = document.createElement("canvas"); c.width = 3; c.height = 3; const g = c.getContext("2d")!; g.drawImage(img, 0, 0);
    const d = g.getImageData(1, 1, 1, 1).data; return [d[0]!, d[1]!];
  }, shot);
  expect(red - green).toBeGreaterThan(40);
  await display.getByRole("button", { name: "Before", exact: true }).click();
  await expect.poll(picture).not.toBe(after);
  await display.getByRole("button", { name: "After", exact: true }).click();
  await outline.click();
  await expect(designed(photo)).toHaveCount(12);

  // A lower tooth is taken and moved like an upper one; the move is one step and touches no other tooth.
  await teethStage(page);
  const others = [...UPPER, ...LOWER].filter((fdi) => fdi !== "41");
  const before = await stroke(photo, "41").getAttribute("d"), rest = await paths(photo, others);
  const box = await boxOf("41");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 7, box.y + box.height / 2 - 4, { steps: 4 });
  await page.mouse.up();
  await expect(stroke(photo, "41")).not.toHaveAttribute("d", before!);
  expect(await paths(photo, others)).toEqual(rest);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(stroke(photo, "41")).toHaveAttribute("d", before!);

  // Its window is an upper tooth's: it stands upright (a tilt of a few degrees, not half a turn) and the tilt moves it.
  const strip = await teethStage(page);
  // 41 is the chosen tooth since the press on it (a second press on a chosen tooth puts it back).
  const chosen = strip.getByRole("button", { name: "Tooth 41", exact: true });
  if ((await chosen.getAttribute("aria-pressed")) !== "true") await chosen.click();
  await page.getByRole("group", { name: "Teeth stage" }).getByRole("button", { name: "Tooth settings", exact: true }).click();
  const tooth = page.getByRole("dialog", { name: "Tooth 41 settings" });
  const tilt = slider(tooth, "Tilt");
  expect(Math.abs(await tilt.value())).toBeLessThan(15);
  await tilt.type((await tilt.value()) + 4);
  await expect(stroke(photo, "41")).not.toHaveAttribute("d", before!);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(stroke(photo, "41")).toHaveAttribute("d", before!);

  // The form of the row is both rows': a slider of Form reshapes lower crowns too.
  const form = await openParameters(page, "Form");
  const lowerBefore = await paths(photo, LOWER);
  const curve = slider(await detailed(form), "Edge curve");
  await curve.type((await curve.value()) + 6);
  for (const [i, d] of (await paths(photo, LOWER)).entries()) expect(d, LOWER[i]).not.toBe(lowerBefore[i]);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => paths(photo, LOWER)).toEqual(lowerBefore);

  // Row size is the size of both rows.
  const arrange = await openParameters(page, "Arrangement");
  const upperBefore = await paths(photo, UPPER);
  await slider(arrange, "Row size").type(104);
  for (const [i, d] of (await paths(photo, LOWER)).entries()) expect(d, LOWER[i]).not.toBe(lowerBefore[i]);
  for (const [i, d] of (await paths(photo, UPPER)).entries()) expect(d, UPPER[i]).not.toBe(upperBefore[i]);
  const sized = await rowShape(photo);

  // The work comes back from its file with the lower teeth as they were left.
  await saveAndReopen(page);
  const again = page.getByRole("group", { name: "Retracted design photo" });
  await expect(designed(again)).toHaveCount(12, { timeout: 30_000 });
  // (Where on the screen the photograph stands is the view's; the teeth are compared with one another.)
  await expect.poll(async () => (await rowShape(again)).map((v, i) => Math.abs(v - sized[i]!) < 0.01).every(Boolean)).toBe(true);

  // The before-and-after picture goes out.
  await stageDone(page);
  const download = page.waitForEvent("download");
  await (await exportRow(page, "Download before and after")).click();
  expect((await download).suggestedFilename()).toMatch(/\.png$/);
  expect(errors).toEqual([]);
});

test("a design of lower teeth alone is laid and measured on its own row", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const photo = await design(page, async (chart) => {
    await chart.getByRole("group", { name: "Lower arch" }).getByRole("button", { name: "3–3", exact: true }).click();
    // The upper front six are lit in a new design: the press puts them off.
    await chart.getByRole("group", { name: "Upper arch" }).getByRole("button", { name: "3–3", exact: true }).click();
  });
  await expect(designed(photo)).toHaveCount(6);
  expect(await fdis(photo)).toEqual(LOWER);

  // Arrangement is about the lower row: its proportions move its teeth; the upper row's patterns are not offered.
  const arrange = await openParameters(page, "Arrangement");
  await expect(arrange.getByRole("radiogroup", { name: "Widths along the row" })).toHaveCount(0);
  const before = await paths(photo, LOWER);
  const lateral = slider(arrange, "Lateral / central");
  const was = await lateral.value();
  await lateral.type(was + 8);
  expect(await lateral.value()).toBeGreaterThan(was);
  const laid = await paths(photo, LOWER);
  expect(laid[LOWER.indexOf("42")]).not.toBe(before[LOWER.indexOf("42")]);
  expect(laid[LOWER.indexOf("41")]).toBe(before[LOWER.indexOf("41")]);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => paths(photo, LOWER)).toEqual(before);

  await slider(arrange, "Row size").type(104);
  for (const [i, d] of (await paths(photo, LOWER)).entries()) expect(d, LOWER[i]).not.toBe(before[i]);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  const ratio = slider(arrange, "Central width / length");
  await ratio.type((await ratio.value()) + 6);
  expect((await paths(photo, LOWER))[LOWER.indexOf("41")]).not.toBe(before[LOWER.indexOf("41")]);

  // The measures are the lower row's: a width under each lower tooth.
  await page.getByRole("toolbar", { name: "Display" }).getByRole("button", { name: "Measures", exact: true }).click();
  for (const fdi of LOWER) await expect(photo.locator(`[data-measures] text[data-measure="w${fdi}"]`)).toHaveCount(1);
  await expect(photo.locator('[data-measures] text[data-measure="w41"]')).toContainText("W/L");
  expect(errors).toEqual([]);
});
