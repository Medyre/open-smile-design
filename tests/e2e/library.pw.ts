import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import type { SmilePlan } from "../../src/core/plan";
import { toothFrame } from "../../src/scene/teeth2d";
import { readZip } from "../../src/export/zipArchive";
import { openParameters } from "./designParameters";
import { expect, test } from "@playwright/test";
import { crownArchive, fixtureEoff } from "../../fixtures/crownArchive";
import { syntheticPortrait } from "../../fixtures/syntheticPortrait";
import { chooseTreatment } from "./treatmentChart";
import { saveAndReopen } from "./workFile";
import { exportRow } from "./exportMenu";
import { inTeeth } from "./stages";

test("imports an EOFF master from ZIP, mirrors it and reopens the applied library design", async ({ page, context }, testInfo) => {
  const requests: { url: URL; method: string; body: boolean }[] = [];
  context.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol === "http:" || url.protocol === "https:") {
      requests.push({ url, method: request.method(), body: Boolean(request.postDataBuffer()) });
    }
  });
  await page.goto("/?scans#editor");
  // Crown library is a part of the Teeth stage: its button stands in the stage's strip, brought up each time.
  const myLibraries = async () => {
    await (await inTeeth(page, "Crown library")).click();
    await page.getByRole("button", { name: "My libraries", exact: true }).click();
    return page.getByRole("dialog", { name: "My crown libraries" });
  };
  let panel = await myLibraries();
  const choosing = page.waitForEvent("filechooser");
  await panel.getByRole("button", { name: "Choose files or ZIP" }).click();
  const archive = crownArchive("library/teeth/Synthetic example/upperjaw/1.eoff", fixtureEoff());
  await (await choosing).setFiles({ name: "synthetic-library.zip", mimeType: "application/zip", buffer: archive });
  await panel.getByLabel("Side of archive masters").selectOption("right");
  await expect(panel.getByRole("checkbox", { name: "Mirror masters to the other side" })).toBeChecked();
  const name = panel.getByRole("textbox", { name: "Library name" });
  await name.fill("Local example");
  expect((await name.boundingBox())!.width).toBeGreaterThan(150);
  await page.screenshot({ path: testInfo.outputPath("user-library-mapping.png") });
  await panel.getByRole("button", { name: "Save library" }).click();
  await expect(panel.getByRole("button", { name: /Local example/ })).toBeVisible();
  await page.keyboard.press("Escape");

  const portrait = Buffer.from(await page.evaluate(syntheticPortrait), "base64");
  await page.locator('input[accept^="image/"]').setInputFiles({
    name: "synthetic-portrait.png", mimeType: "image/png", buffer: portrait,
  });
  // This case covers the complete upper 15–25 design, including both premolars per side. A new design is the
  // front six (since 2 December the premolars stay the person's own until marked): they are marked here.
  await chooseTreatment(page, async (chart) => {
    await chart.getByRole("group", { name: "Upper arch" }).getByRole("button", { name: "5–5", exact: true }).click();
    for (const fdi of [14, 15, 24, 25]) {
      await expect(chart.getByRole("button", { name: `Include FDI ${fdi}`, exact: true })).toHaveAttribute("aria-pressed", "true");
    }
  });
  const outlines = page.locator(".sd-scene-tooth .sd-scene-stroke");
  const central21 = page.locator('.sd-scene-tooth[data-fdi="21"] .sd-scene-stroke');
  const central11 = page.locator('.sd-scene-tooth[data-fdi="11"] .sd-scene-stroke');
  await expect(outlines).toHaveCount(10);
  const left = await central11.getAttribute("d");
  const right = await central21.getAttribute("d");

  panel = await myLibraries();
  await panel.getByRole("button", { name: /Local example/ }).click();
  await expect(panel).toBeHidden();
  await expect(central11).not.toHaveAttribute("d", left!);
  await expect(central21).not.toHaveAttribute("d", right!);

  await page.getByRole("button", { name: "Local designs", exact: true }).click();
  const designs = page.getByRole("dialog", { name: "Local designs" });
  await designs.getByRole("textbox", { name: "Design name" }).fill("Imported crowns");
  await designs.getByRole("button", { name: "Save a copy" }).click();
  await expect(designs.getByRole("button", { name: "Imported crowns", exact: true })).toBeVisible();
  await saveAndReopen(page);
  await expect(outlines).toHaveCount(10);
  await (await inTeeth(page, "Tooth 11")).click();
  // The imported crown is bent in Form by its edges, not by a shape type of the built-in crowns. (Choosing the tooth
  // opens its window first; Form is opened once it stands.)
  await expect(page.getByRole("dialog", { name: /^Tooth \d+ settings$/ })).toBeVisible();
  const bentForm = await openParameters(page, "Form");
  await bentForm.getByRole("radiogroup", { name: "Apply to" }).getByRole("radio", { name: "Tooth 11", exact: true }).click();
  await expect(bentForm.getByRole("radiogroup", { name: "Incisal edges" })).toBeVisible();
  await expect(bentForm.getByRole("radiogroup", { name: "Shape" })).toHaveCount(0);

  await page.keyboard.press("Escape");
  const pending = page.waitForEvent("download");
  await (await exportRow(page, "Download project ZIP")).click();
  const file = await (await pending).path();
  const bytes = await readFile(file!);
  const files = await readZip(bytes);
  const plan = Buffer.from(files.get("smile-plan.json")!).toString("utf8");
  const master = fixtureEoff();
  const exported = JSON.parse(plan) as SmilePlan;
  const previous = [...exported.history.past].reverse().find((snapshot) =>
    Object.values(snapshot.teeth).length === 10 &&
    Object.values(snapshot.teeth).every((tooth) => tooth.form?.id.startsWith("natural-crown-")));
  expect(previous).toBeDefined();
  const eyes = exported.face.lines.interpupillary!.points;
  const matrix = exported.frames["face<-photo"]!;
  const mmPerUnit = 63 / (Math.hypot(eyes[1]!.x - eyes[0]!.x, eyes[1]!.y - eyes[0]!.y) * Math.hypot(matrix[0], matrix[3]));
  for (const [key, tooth] of Object.entries(exported.teeth)) {
    const fdi = Number(key) as keyof typeof exported.teeth;
    const a = toothFrame(previous!.teeth[fdi]!.outline2d!.points);
    const b = toothFrame(tooth.outline2d!.points);
    expect(Math.max(Math.abs(a.width - b.width), Math.abs(a.length - b.length),
      Math.hypot(a.centre.x - b.centre.x, a.centre.y - b.centre.y)) * mmPerUnit).toBeLessThanOrEqual(0.1);
  }
  expect(plan).not.toContain("Local example");
  expect(plan).not.toContain("Synthetic example");
  expect(plan).not.toContain(createHash("sha256").update(master).digest("hex"));
  expect(plan).not.toMatch(/user-crown-[a-f0-9]{64}/);
  expect([...files.keys()].some((name) => /library|\.eoff/i.test(name))).toBe(false);
  for (const entry of files.values()) expect(Buffer.from(entry).includes(master)).toBe(false);
  const unexpectedRequests = requests.filter(({ url, method, body }) => url.origin !== new URL(page.url()).origin ||
    method !== "GET" || body || (!!url.search && url.search !== "?scans") || /user-crown|synthetic-library|\.eoff/i.test(url.pathname));
  expect(unexpectedRequests.map(({url, method, body}) => ({url: url.href, method, body}))).toEqual([]);

  // Rebind to the local masters when reopening; undo history and the exact
  // authored silhouette remain available without shipping a library.
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Local designs", exact: true }).click();
  const open = page.waitForEvent("filechooser");
  await designs.getByRole("button", { name: "Open a project file", exact: true }).click();
  await (await open).setFiles({ name: "design.smilecase.zip", mimeType: "application/zip", buffer: bytes });
  await expect(designs).toBeHidden();
  await (await inTeeth(page, "Tooth 11")).click();
  // The imported crown is bent in Form by its edges, not by a shape type of the built-in crowns. (Choosing the tooth
  // opens its window first; Form is opened once it stands.)
  await expect(page.getByRole("dialog", { name: /^Tooth \d+ settings$/ })).toBeVisible();
  const importedForm = await openParameters(page, "Form");
  const alone = importedForm.getByRole("radiogroup", { name: "Apply to" }).getByRole("radio", { name: "Tooth 11", exact: true });
  if ((await alone.getAttribute("aria-checked")) !== "true") await alone.click();
  await expect(importedForm.getByRole("radiogroup", { name: "Incisal edges" })).toBeVisible();
  await expect(importedForm.getByRole("radiogroup", { name: "Shape" })).toHaveCount(0);
});
