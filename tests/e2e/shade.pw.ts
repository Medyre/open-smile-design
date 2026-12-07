import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { createCaseDesign } from "./caseDesignFixture";
import { detailed, openParameters } from "./designParameters";
import { chooseTreatment } from "./treatmentChart";
import { exportRow } from "./exportMenu";
import { pagePoint } from "./photoSpace";
import { inTeeth } from "./stages";

/** Mean CIELAB L* of the exported "after" picture where it differs from the "before": the drawn crowns. */
async function exportedCentralLightness(page: Page): Promise<number> {
  const download = page.waitForEvent("download");
  await (await exportRow(page, "Download before and after")).click();
  const png = await readFile((await (await download).path())!);
  return page.evaluate(async (b64) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: "image/png" }));
    const half = Math.floor(bitmap.width / 2);
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(bitmap, 0, 0);
    const before = ctx.getImageData(0, 0, half, bitmap.height).data;
    const after = ctx.getImageData(half, 0, half, bitmap.height).data;
    const lin = (v: number) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    let sum = 0, n = 0;
    for (let i = 0; i < after.length; i += 4) {
      const d = Math.abs(after[i]! - before[i]!) + Math.abs(after[i + 1]! - before[i + 1]!) + Math.abs(after[i + 2]! - before[i + 2]!);
      if (d < 18) continue;
      const Y = 0.2126 * lin(after[i]!) + 0.7152 * lin(after[i + 1]!) + 0.0722 * lin(after[i + 2]!);
      if (Y < 0.3) continue; // enamel, not the shadows between the crowns
      sum += 116 * Math.cbrt(Y) - 16; n++;
    }
    return sum / Math.max(1, n);
  }, png.toString("base64"));
}

test("the shade ladder and the LCh sliders colour the drawn crowns and the exported picture", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await createCaseDesign(page, { name: "frontal-synthetic.jpg", mimeType: "image/jpeg",
    buffer: await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url)) });
  await chooseTreatment(page);

  const colour = await openParameters(page, "Colour");
  const ladder = colour.getByRole("radiogroup", { name: "Shade" });
  // Seven steps of the tool's own, from bleached to deep; none carries a commercial guide's name.
  await expect(ladder.getByRole("radio")).toHaveCount(7);
  // The design opens on one step, lit: the step nearest the person's own teeth made a little lighter.
  await expect(ladder.getByRole("radio", { checked: true })).toHaveCount(1);

  await ladder.getByRole("radio", { name: "Bleach 2" }).click();
  await page.keyboard.press("Escape");
  const light = await exportedCentralLightness(page);

  const again = await openParameters(page, "Colour");
  await again.getByRole("radiogroup", { name: "Shade" }).getByRole("radio", { name: "Deep" }).click();
  // Deep is the dark end of Lightness: the button that leads further says it has nothing more to give.
  await expect(again.getByRole("button", { name: "Lightness: darker", exact: true })).toHaveAttribute("aria-disabled", "true");
  await expect(again.getByRole("button", { name: "Lightness: lighter", exact: true })).not.toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");
  const deep = await exportedCentralLightness(page);
  // The darker step is darker on the exported picture.
  expect(light - deep).toBeGreaterThan(4);

  // A hand-set lightness becomes the tool's own colour and keeps its chroma and hue.
  const sliders = await openParameters(page, "Colour");
  const l = sliders.getByRole("slider", { name: "Lightness" });
  await l.focus();
  for (let i = 0; i < 6; i++) await l.press("ArrowRight");
  await expect(sliders.getByRole("radiogroup", { name: "Shade" }).getByRole("radio", { checked: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("the photo eyedropper samples the original and applies an undoable shade to the selected crown", async ({ page }) => {
  await page.goto("/");
  await createCaseDesign(page, { name: "frontal-synthetic.jpg", mimeType: "image/jpeg",
    buffer: await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url)) });
  await chooseTreatment(page);
  await (await inTeeth(page, "Tooth 11")).click();

  const colour = await openParameters(page, "Colour");
  const applyTo = colour.getByRole("radiogroup", { name: "Apply to" });
  await applyTo.getByRole("radio", { name: "Tooth 11" }).click();
  const eyedropper = colour.getByRole("button", { name: "Pick colour from photo" });
  // The step the design opened on (nearest the person's own teeth, a little lighter).
  const start = (await colour.getByRole("radiogroup", { name: "Shade" }).getByRole("radio", { checked: true }).getAttribute("aria-label"))!;
  // The photograph the colour is taken from: the retracted one of the pair.
  const photo = page.getByRole("group", { name: /^(Photo|Retracted source photo)$/ }).locator("visible=true");
  const reference = page.getByRole("group", { name: "Sample enamel colour" });

  await eyedropper.press("Enter");
  await expect(photo).toBeFocused();
  await expect(reference).toContainText("tooth 11");
  await page.keyboard.press("Escape");
  await expect(eyedropper).toBeVisible();
  await expect(colour.getByRole("radio", { name: start, exact: true })).toBeChecked();

  await eyedropper.click();
  // The fixture shows original enamel here, to the left of the central incisal contact (the 1024 px square
  // portrait: 2 % left of its centre, 14.4 % below it), taken on the retracted photograph, its mouth cut from
  // (345, 585) and enlarged twice (`mouthCrop`).
  const enamel = await pagePoint(page, { x: (512 - 0.02 * 1024 - 345) * 2, y: (512 + 0.144 * 1024 - 585) * 2 });
  await page.mouse.click(enamel.x, enamel.y);
  await expect(colour.getByRole("radiogroup", { name: "Shade" }).getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(applyTo.getByRole("radio", { name: "Tooth 11" })).toHaveAttribute("aria-checked", "true");
  await applyTo.getByRole("radio", { name: "All teeth" }).click();
  await expect(colour.getByRole("radio", { name: start, exact: true })).toBeChecked();
  await applyTo.getByRole("radio", { name: "Tooth 11" }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect((await openParameters(page, "Colour")).getByRole("radio", { name: start, exact: true })).toBeChecked();

  await applyTo.getByRole("radio", { name: "All teeth" }).click();
  await eyedropper.press("Enter");
  await expect(photo).toBeFocused();
  await expect(reference).toContainText("all teeth");
  // One arrow press moves the crosshair in the middle of the scene by 8 scene units:
  // count the presses from where it is to the same enamel point of the photo.
  const presses = await page.locator("svg.sd-scene-overlay").first().evaluate((svg, target) => {
    const [scale, x, y] = svg.getAttribute("data-camera")!.split(" ").map(Number);
    const view = (svg as SVGSVGElement).viewBox.baseVal;
    return {
      x: Math.round((target.x * scale! + x! - view.width / 2) / 8),
      y: Math.round((target.y * scale! + y! - view.height / 2) / 8),
    };
  }, { x: (512 - 0.02 * 1024 - 345) * 2, y: (512 + 0.144 * 1024 - 585) * 2 });
  for (let i = 0; i < Math.abs(presses.x); i++) await photo.press(presses.x < 0 ? "ArrowLeft" : "ArrowRight");
  for (let i = 0; i < Math.abs(presses.y); i++) await photo.press(presses.y < 0 ? "ArrowUp" : "ArrowDown");
  await photo.press("Enter");
  await expect(colour.getByRole("radiogroup", { name: "Shade" }).getByRole("radio", { checked: true })).toHaveCount(0);
  await applyTo.getByRole("radio", { name: "Tooth 11" }).click();
  await expect(colour.getByRole("radiogroup", { name: "Shade" }).getByRole("radio", { checked: true })).toHaveCount(0);
});

test("a veneer takes its colour from the tooth under it, a crown does not; the choice is one control and one undo step", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await createCaseDesign(page, { name: "frontal-synthetic.jpg", mimeType: "image/jpeg",
    buffer: await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url)) });
  await chooseTreatment(page);

  const colour = await openParameters(page, "Colour");
  // Crown or veneer is under Detailed settings.
  await detailed(colour);
  const restoration = colour.getByRole("radiogroup", { name: "Layer" });
  await expect(restoration.getByRole("radio")).toHaveCount(2);
  await expect(restoration.getByRole("radio", { name: "Opaque" })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  const crown = await exportedCentralLightness(page);

  const again = await openParameters(page, "Colour");
  await detailed(again);
  await again.getByRole("radiogroup", { name: "Layer" }).getByRole("radio", { name: "Thin" }).click();
  await page.keyboard.press("Escape");
  const veneer = await exportedCentralLightness(page);
  // The fixture's own teeth are darker and yellower than the default shade: through a veneer that shows.
  expect(crown - veneer).toBeGreaterThan(0.2);
  expect(crown - veneer).toBeLessThan(8);

  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await detailed(await openParameters(page, "Colour"));
  await expect((await openParameters(page, "Colour")).getByRole("radiogroup", { name: "Layer" })
    .getByRole("radio", { name: "Opaque" })).toHaveAttribute("aria-checked", "true");
  expect(errors).toEqual([]);
});

/** Where a point of one photograph is on the page now, read through that pane's own camera. */
function pointOn(pane: import("@playwright/test").Locator, photo: { x: number; y: number }) {
  return pane.locator("svg.sd-scene-overlay").evaluate((svg, p) => {
    const [s, x, y] = (svg.getAttribute("data-camera") ?? "1 0 0").split(" ").map(Number);
    const box = svg.getBoundingClientRect();
    const view = (svg as SVGSVGElement).viewBox.baseVal;
    return { x: box.left + ((p.x * s! + x!) * box.width) / view.width, y: box.top + ((p.y * s! + y!) * box.height) / view.height };
  }, photo);
}

test("with two photographs, the Colour stage picks the colour of a tooth pressed in either one; Escape and Cancel change nothing; one undo takes it back", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.getByRole("button", { name: "New project", exact: true }).click();
  // The synthetic portrait and its own mouth, twice as large: retracted = 2 × (portrait − (345, 585)).
  const original = await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url));
  const crop = await page.evaluate(async (base64) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0))]));
    const canvas = document.createElement("canvas");
    canvas.width = 680;
    canvas.height = 320;
    canvas.getContext("2d")!.drawImage(bitmap, 345, 585, 340, 160, 0, 0, 680, 320);
    return canvas.toDataURL("image/png").split(",")[1]!;
  }, original.toString("base64"));
  const files = page.getByRole("region", { name: "Project files" });
  await files.getByLabel("Add face photo", { exact: true }).setInputFiles({ name: "portrait.jpg", mimeType: "image/jpeg", buffer: original });
  await files.getByLabel("Add retracted photo", { exact: true }).setInputFiles({ name: "retracted.png", mimeType: "image/png", buffer: Buffer.from(crop, "base64") });
  await expect(page.locator(".sd-case-filename", { hasText: "retracted.png" })).toBeVisible();
  // The program matches this pair by itself and goes past the matching screen to the chart.
  await files.getByRole("button", { name: "Design smile", exact: true }).click();
  await page.getByRole("dialog", { name: "Teeth to design" }).getByRole("button", { name: "Done", exact: true }).click({ timeout: 30000 });
  const retracted = page.getByRole("group", { name: "Retracted design photo" });
  await expect(retracted).toBeVisible();

  // The real path: the Colour stage on the right rail, then its button, pressed with the mouse.
  await page.getByRole("toolbar", { name: "Tools" }).getByRole("button", { name: "Colour", exact: true }).click();
  const colour = page.getByRole("dialog", { name: "Design parameters" });
  const pick = colour.getByRole("button", { name: "Pick colour from photo" });
  const checked = colour.getByRole("radiogroup", { name: "Shade" }).getByRole("radio", { checked: true });
  const lightness = colour.getByRole("slider", { name: "Lightness" });
  await expect(checked).toHaveCount(1);
  const start = (await checked.textContent())!;
  const bottom = page.getByRole("toolbar", { name: "Display" });
  const panes = page.locator(".sd-photo-pane .sd-scene");

  const startPicking = async () => {
    await pick.click();
    await expect(colour).toBeHidden();
    // The pointer says it: a crosshair over the photographs (the retracted one has the room, the portrait is a
    // thumbnail away). Nothing is drawn over them, and the switches say so.
    expect(await panes.evaluateAll((nodes) => nodes.map((node) => (node as HTMLElement).style.cursor))).toEqual(["crosshair", "crosshair"]);
    await expect(bottom.getByRole("button", { name: "Outline", exact: true })).toHaveAttribute("aria-pressed", "false");
    await expect(bottom.getByRole("button", { name: "Outline", exact: true })).toBeDisabled();
  };

  // Escape and Cancel leave without a change.
  await startPicking();
  await page.keyboard.press("Escape");
  await expect(colour).toBeVisible();
  await expect(checked).toHaveText(start);
  await startPicking();
  await page.getByRole("group", { name: "Sample enamel colour" }).getByRole("button", { name: "Cancel" }).click();
  await expect(checked).toHaveText(start);

  // A press on enamel of the retracted photograph (to the left of the central contact).
  await startPicking();
  const enamel = { x: 512 - 0.02 * 1024, y: 512 + 0.144 * 1024 };
  const inRetracted = await pointOn(page.locator(".sd-photo-pane").nth(1), { x: 2 * (enamel.x - 345), y: 2 * (enamel.y - 585) });
  await page.mouse.click(inRetracted.x, inRetracted.y);
  await expect(colour).toBeVisible();
  await expect(checked).toHaveCount(0);
  const fromRetracted = Number(await lightness.inputValue());
  expect(Math.abs(fromRetracted - 91.6)).toBeGreaterThan(1);
  await expect(bottom.getByRole("button", { name: "Outline", exact: true })).toBeEnabled();

  // One undo step takes the pick back.
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(checked).toHaveText(start);

  // The same in the portrait: the stage works on the retracted photograph, and the portrait's thumbnail brings it.
  await startPicking();
  await page.getByRole("button", { name: "Portrait", exact: true }).click();
  await expect(page.getByRole("group", { name: "Photo", exact: true })).toBeVisible();
  const inPortrait = await pointOn(page.locator(".sd-photo-pane").nth(0), enamel);
  await page.mouse.click(inPortrait.x, inPortrait.y);
  await expect(colour).toBeVisible();
  await expect(checked).toHaveCount(0);
  expect(errors).toEqual([]);
});
