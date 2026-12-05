import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { savedStores } from "./workFile";

/** The synthetic portrait and its own mouth, twice as large and darker: reference = 345 + x / 2, 585 + y / 2. */
async function openStep(page: Page, by: "design" | "align" = "align") {
  await page.goto("/");
  await page.getByRole("button", { name: "New project", exact: true }).click();
  const original = await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url));
  const crop = await page.evaluate(async (base64) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0))]));
    const canvas = document.createElement("canvas");
    canvas.width = 680;
    canvas.height = 320;
    const ctx = canvas.getContext("2d")!;
    ctx.filter = "brightness(0.88)";
    ctx.drawImage(bitmap, 345, 585, 340, 160, 0, 0, 680, 320);
    bitmap.close();
    return canvas.toDataURL("image/png").split(",")[1]!;
  }, original.toString("base64"));
  const files = page.getByRole("region", { name: "Project files" });
  await files.getByLabel("Add face photo", { exact: true }).setInputFiles({ name: "portrait.jpg", mimeType: "image/jpeg", buffer: original });
  await files.getByLabel("Add retracted photo", { exact: true }).setInputFiles({ name: "retracted.png", mimeType: "image/png", buffer: Buffer.from(crop, "base64") });
  await expect(page.locator(".sd-case-filename", { hasText: "retracted.png" })).toBeVisible();
  // Design smile goes past a match the program stands by; Align opens the matching to check or mark it.
  if (by === "design") await files.getByRole("button", { name: "Design smile", exact: true }).click();
  else await files.getByRole("button", { name: "Align records", exact: true }).click();
}
type P = { x: number; y: number };
/** Where a point of the photo is on the screen now. */
const onScreen = (photo: Locator, p: P) =>
  photo.evaluate((node, at) => {
    const q = new DOMPoint(at.x, at.y).matrixTransform((node as SVGSVGElement).getScreenCTM()!);
    return { x: q.x, y: q.y };
  }, p);
/** The pins of a pane, in the photo's own pixels. */
const pinsOf = (photo: Locator) =>
  photo.locator(".sd-record-pin").evaluateAll((pins) =>
    pins.map((pin) => {
      const [, x, y] = pin.getAttribute("transform")!.match(/translate\(([-\d.]+) ([-\d.]+)\)/)!;
      return { x: Number(x), y: Number(y) };
    }),
  );

test("a retracted photo is matched to the portrait before the design opens, and the matched pair opens it at once", async ({ page }) => {
  await openStep(page, "design");
  const files = page.getByRole("region", { name: "Project files" });
  // Unmatched, and the program stands by its own match: Design smile saves it and opens the design, past the
  // matching screen.
  const chart = page.getByRole("dialog", { name: "Teeth to design" });
  await expect(chart).toBeVisible({ timeout: 30000 });
  await expect(page.getByRole("heading", { name: "Match the photos" })).toHaveCount(0);
  await chart.getByRole("button", { name: "Done", exact: true }).click();
  // Both photographs, no switch and no captions over them.
  await expect(page.getByRole("group", { name: "Retracted design photo" })).toBeVisible();
  await expect(page.locator(".sd-pane-caption, .sd-paired-toolbar")).toHaveCount(0);

  // Align on the files is the way back to the match: its points, the same in both photographs, nothing written.
  await page.getByRole("button", { name: "Project files", exact: true }).click();
  await files.getByRole("button", { name: "Align records", exact: true }).click();
  const moving = page.getByRole("group", { name: "Moving record", exact: true });
  const reference = page.getByRole("group", { name: "Reference record", exact: true });
  await expect(moving.locator(".sd-record-pin")).toHaveCount(5, { timeout: 25000 });
  await expect(reference.locator(".sd-record-pin")).toHaveCount(5);
  // No numbers about the points or the fit, and no fields: the one input there is the overlay's opacity slider,
  // which shows its own value in per cent.
  await expect(page.locator('.sd-record-pin text, .sd-record-tools output:not(.sd-record-opacity-value), .sd-record-tools input:not([type="range"])')).toHaveCount(0);
  // The whole step stands in the window.
  expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(1);

  // Two fingers or a wheel bring the picture near; a held button moves it and marks nothing.
  const pins = await moving.locator(".sd-record-pin").count();
  const box = (await moving.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const fitted = await moving.getAttribute("viewBox");
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -40);
  await expect(moving).not.toHaveAttribute("viewBox", fitted!);
  const near = await moving.getAttribute("viewBox");
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.4);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.6, { steps: 6 });
  await page.mouse.up();
  await expect(moving).not.toHaveAttribute("viewBox", near!);
  await expect(moving.locator(".sd-record-pin")).toHaveCount(pins);

  // Matched already: back in the files, Design smile opens the design at once.
  await page.getByRole("button", { name: /^Back/ }).click();
  await files.getByRole("button", { name: "Design smile", exact: true }).click();
  await expect(page.getByRole("group", { name: "Retracted design photo" })).toBeVisible({ timeout: 30000 });
  await expect(page.getByRole("heading", { name: "Match the photos" })).toHaveCount(0);
});

test("the match is marked by hand: each place is named, either photo comes first, and from three pairs on one press marks both", async ({ page }, testInfo) => {
  await openStep(page);
  const moving = page.getByRole("group", { name: "Moving record", exact: true });
  const reference = page.getByRole("group", { name: "Reference record", exact: true });
  await expect(moving.locator(".sd-record-pin")).toHaveCount(5, { timeout: 25000 });
  await page.getByRole("button", { name: "Mark by hand", exact: true }).click();
  await expect(page.locator(".sd-record-pin")).toHaveCount(0);
  const asked = page.locator(".sd-record-instruction");
  const next = page.getByRole("button", { name: "Save alignment", exact: true });
  await expect(asked).toHaveText("Between the central incisors");
  await expect(next).toBeDisabled();

  const press = async (photo: Locator, p: P) => {
    const at = await onScreen(photo, p);
    await page.mouse.move(at.x, at.y, { steps: 3 });
    await page.mouse.down();
    await page.mouse.up();
  };
  const inReference = (p: P) => ({ x: 345 + p.x / 2, y: 585 + p.y / 2 });
  const places = {
    midline: { x: 364, y: 188 },
    rightCanine: { x: 250, y: 166 },
    leftCanine: { x: 472, y: 166 },
    rightLateral: { x: 296, y: 176 },
    leftLateral: { x: 434, y: 180 },
  };
  const near = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y);

  // Where a press would mark, a loupe shows the place nearer.
  const first = await onScreen(reference, inReference(places.midline));
  await page.mouse.move(first.x, first.y, { steps: 3 });
  await expect(page.locator(".sd-record-loupe")).toHaveCount(1);
  // Either photograph may come first: here the reference, and the other one waits for the same place.
  await page.mouse.down();
  await page.mouse.up();
  await expect(reference.locator(".sd-record-pin.is-pending")).toHaveCount(1);
  await expect(page.getByLabel("Moving view")).toHaveAttribute("data-awaited", "");
  await expect(asked).toHaveText("Between the central incisors");
  // A second press in the same photograph puts the waiting point there; it does not add one.
  await press(reference, { x: 536, y: 671 });
  await expect(reference.locator(".sd-record-pin")).toHaveCount(1);
  await press(reference, inReference(places.midline));
  await expect.poll(async () => near((await pinsOf(reference))[0]!, inReference(places.midline))).toBeLessThan(0.8);
  await press(moving, places.midline);
  await expect(page.locator(".sd-record-pin")).toHaveCount(2);
  await expect(page.locator(".sd-record-pin.is-pending")).toHaveCount(0);

  await expect(asked).toHaveText("Between the right lateral and canine");
  await press(moving, places.rightCanine);
  await press(reference, inReference(places.rightCanine));
  await expect(next).toBeDisabled();
  await expect(asked).toHaveText("Between the left lateral and canine");
  await press(moving, places.leftCanine);
  await press(reference, inReference(places.leftCanine));
  await expect(page.locator(".sd-record-pin")).toHaveCount(6);
  await expect(next).toBeEnabled();

  // From three pairs on the program puts the match itself: one press marks both photographs.
  await expect(asked).toHaveText("Between the right central and lateral");
  await press(moving, places.rightLateral);
  await expect(reference.locator(".sd-record-pin")).toHaveCount(4);
  await expect(page.locator(".sd-record-pin.is-fresh")).toHaveCount(2);
  const truth = inReference(places.rightLateral);
  const offered = (await pinsOf(reference))[3]!;
  expect(near(offered, truth)).toBeLessThan(2);
  await expect(asked).toHaveText("Between the left central and lateral");
  await page.screenshot({ path: testInfo.outputPath("match-by-hand.png") });
  // A press beside the offered match puts it there, and ⌘Z takes that back.
  await press(reference, { x: truth.x + 4, y: truth.y - 3 });
  await expect(reference.locator(".sd-record-pin")).toHaveCount(4);
  await expect.poll(async () => near((await pinsOf(reference))[3]!, { x: truth.x + 4, y: truth.y - 3 })).toBeLessThan(0.8);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => near((await pinsOf(reference))[3]!, offered)).toBeLessThan(0.01);

  // A marked place of the drawing shows its pair on both photographs; a pin under the pointer lights its pair.
  await page.getByRole("button", { name: "Between the central incisors", exact: true }).click();
  await expect(page.locator(".sd-record-pin.is-selected")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(page.locator(".sd-record-pin.is-selected")).toHaveCount(0);
  await moving.locator(".sd-record-pin").nth(1).hover();
  await expect(reference.locator(".sd-record-pin.is-hot")).toHaveCount(1);

  // The last place from the other photograph; with all five marked nothing more is asked.
  await press(reference, inReference(places.leftLateral));
  await expect(moving.locator(".sd-record-pin")).toHaveCount(5);
  expect(near((await pinsOf(moving))[4]!, places.leftLateral)).toBeLessThan(4);
  await expect(asked).toHaveText("");
  await expect(page.locator(".sd-record-pin.is-odd")).toHaveCount(0);

  // A pin is dragged under the loupe; nothing is added, and ⌘Z puts it back.
  const pin = await onScreen(reference, (await pinsOf(reference))[4]!);
  await page.mouse.move(pin.x, pin.y);
  await page.mouse.down();
  await page.mouse.move(pin.x + 30, pin.y + 6, { steps: 5 });
  await expect(page.locator(".sd-record-loupe")).toHaveCount(1);
  await page.mouse.up();
  await expect(page.locator(".sd-record-pin")).toHaveCount(10);
  await expect.poll(async () => near((await pinsOf(reference))[4]!, inReference(places.leftLateral))).toBeGreaterThan(4);
  // A point put on the wrong tooth is the one the others contradict: it is shown as such in both photographs.
  await page.mouse.move(pin.x + 30, pin.y + 6);
  await page.mouse.down();
  await page.mouse.move(pin.x + 110, pin.y + 6, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator(".sd-record-pin.is-odd")).toHaveCount(2);
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => near((await pinsOf(reference))[4]!, inReference(places.leftLateral))).toBeLessThan(4);
  await expect(page.locator(".sd-record-pin.is-odd")).toHaveCount(0);

  await next.click();
  await page.getByRole("region", { name: "Project files" }).getByRole("button", { name: "Design smile", exact: true }).click();
  const chart = page.getByRole("dialog", { name: "Teeth to design" });
  await expect(chart).toBeVisible({ timeout: 30000 });
  await chart.getByRole("button", { name: "Done", exact: true }).click();
  const [link] = (await savedStores(page))["smile-design-cases"]!.cases![0]!.value.registrations as { uprightReferenceFromMoving: readonly number[] }[];
  const m = link!.uprightReferenceFromMoving;
  expect(m[0]).toBeCloseTo(0.5, 1);
  expect(Math.abs(m[2]! - 345)).toBeLessThan(3);
  expect(Math.abs(m[5]! - 585)).toBeLessThan(3);
});

test("a slider fades the laid-over photograph from none to all; it holds while the points change and is not part of the work", async ({ page, browserName }, testInfo) => {
  await openStep(page);
  const moving = page.getByRole("group", { name: "Moving record", exact: true });
  const reference = page.getByRole("group", { name: "Reference record", exact: true });
  await expect(moving.locator(".sd-record-pin")).toHaveCount(5, { timeout: 25000 });
  // Saved as it stands: what follows changes only how the photographs are looked at.
  await page.evaluate(() => {
    for (const name of ["showSaveFilePicker", "showOpenFilePicker"]) Object.defineProperty(window, name, { value: undefined, configurable: true });
  });
  for (let attempt = 0; ; attempt++) {
    const download = page.waitForEvent("download", { timeout: 3000 }).catch(() => null);
    await page.keyboard.press("ControlOrMeta+s");
    if (await download) break;
    expect(attempt).toBeLessThan(6);
  }

  const slider = page.getByRole("slider", { name: "Overlay opacity" });
  const overlay = reference.locator("image.sd-record-overlay");
  // The program's match shows its points first; the overlay is one press away.
  await expect(overlay).toHaveCount(0);
  await page.getByRole("button", { name: "Overlay", exact: true }).click();
  await expect(slider).toBeEnabled();
  await expect(slider).toHaveValue("0.5");
  await expect(overlay).toHaveAttribute("opacity", "0.5");
  // It stands under the photographs, beside the overlay's switch, and lies on neither of them.
  const pane = (await page.getByLabel("Reference view").boundingBox())!;
  const at = (await slider.boundingBox())!;
  expect(at.y).toBeGreaterThanOrEqual(pane.y + pane.height);

  // The keyboard reaches it from the overlay's switch, its focus is seen, and the arrow keys move it.
  await page.getByRole("button", { name: "Overlay", exact: true }).focus();
  // (Safari moves to every control with Option+Tab; plain Tab there reaches only text fields.)
  await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
  await expect(slider).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(slider).toHaveValue("0.4");
  await expect(overlay).toHaveAttribute("opacity", "0.4");
  expect(await slider.evaluate((node) => getComputedStyle(node).outlineStyle)).not.toBe("none");
  // From the portrait alone to the retracted photograph alone.
  await slider.fill("0");
  await expect(overlay).toHaveAttribute("opacity", "0");
  await slider.fill("1");
  await expect(overlay).toHaveAttribute("opacity", "1");

  // With the overlay put away the slider brings it back.
  await page.getByRole("button", { name: "Overlay", exact: true }).click();
  await expect(overlay).toHaveCount(0);
  await slider.fill("0.7");
  await expect(overlay).toHaveAttribute("opacity", "0.7");

  // A pin moved, and ⌘Z: the points change and go back, the fading stays as set.
  const pinAt = (await reference.locator(".sd-record-pin").nth(0).evaluate((pin) => {
    const [, x, y] = pin.getAttribute("transform")!.match(/translate\(([-\d.]+) ([-\d.]+)\)/)!;
    return { x: Number(x), y: Number(y) };
  }));
  const pin = await onScreen(reference, pinAt);
  await page.mouse.move(pin.x, pin.y);
  await page.mouse.down();
  await page.mouse.move(pin.x + 12, pin.y + 4, { steps: 4 });
  await page.mouse.up();
  await expect(overlay).toHaveAttribute("opacity", "0.7");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await pinsOf(reference))[0]!.x).toBeCloseTo(pinAt.x, 1);
  await expect(slider).toHaveValue("0.7");
  await expect(overlay).toHaveAttribute("opacity", "0.7");
  await page.screenshot({ path: testInfo.outputPath("match-opacity.png") });
  // Marked anew: nothing is laid over until the points fit, and then at the same opacity.
  await page.getByRole("button", { name: "Mark by hand", exact: true }).click();
  await expect(slider).toBeDisabled();
  await expect(slider).toHaveValue("0.7");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(overlay).toHaveAttribute("opacity", "0.7");

  // None of it is unsaved work: leaving does not ask.
  const asked: string[] = [];
  page.on("dialog", (dialog) => {
    asked.push(dialog.type());
    void dialog.dismiss();
  });
  await page.evaluate(() => {
    location.href = "about:blank";
  });
  await page.waitForURL("about:blank");
  expect(asked).toEqual([]);
});

test("where no match is found, one press designs on the retracted photograph alone and keeps the portrait for later", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New project", exact: true }).click();
  const files = page.getByRole("region", { name: "Project files" });
  const portrait = await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url));
  // A retracted photograph with nothing in it to match: a plain ground.
  const plain = Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 640; canvas.height = 320;
    const g = canvas.getContext("2d")!;
    g.fillStyle = "#7a5a55"; g.fillRect(0, 0, 640, 320);
    return canvas.toDataURL("image/png").split(",")[1]!;
  }), "base64");
  await files.getByLabel("Add face photo", { exact: true }).setInputFiles({ name: "portrait.jpg", mimeType: "image/jpeg", buffer: portrait });
  await files.getByLabel("Add retracted photo", { exact: true }).setInputFiles({ name: "teeth.png", mimeType: "image/png", buffer: plain });
  await expect(page.locator(".sd-case-filename", { hasText: "teeth.png" })).toBeVisible();
  await files.getByRole("button", { name: "Design smile", exact: true }).click();
  // No match of its own: no sentence that it failed; the way on stands beside Continue, and the places to mark are asked.
  const alone = page.getByRole("button", { name: "Retracted photo alone", exact: true });
  await expect(alone).toBeVisible({ timeout: 30000 });
  await expect(page.getByText(/no match|could not|unable/i)).toHaveCount(0);
  await expect(page.locator(".sd-record-instruction")).toHaveText("Between the central incisors");
  await alone.click();
  const chart = page.getByRole("dialog", { name: "Teeth to design" });
  await expect(chart).toBeVisible({ timeout: 30000 });
  await chart.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByRole("group", { name: "Retracted design photo" })).toBeVisible();
  // The portrait stays in the project: Align matches it later.
  await page.getByRole("button", { name: "Project files", exact: true }).click();
  await expect(files.locator(".sd-case-filename", { hasText: "portrait.jpg" })).toBeVisible();
});
