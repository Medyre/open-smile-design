import { expect, test, type Locator, type Page } from "@playwright/test";
import { facelessPhoto } from "./faceless";
import { changedTeeth, shownCamera, toothPaths } from "./photoSpace";
import { inTeeth } from "./stages";

const outline = (photo: Locator, fdi: number) => photo.locator(`.sd-scene-tooth[data-fdi="${fdi}"] .sd-scene-stroke`);
const undo = (page: Page) => page.getByRole("button", { name: "Undo", exact: true });

async function openRetracted(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "New project", exact: true }).click();
  const files = page.getByRole("region", { name: "Project files" });
  await files.getByLabel("Add retracted photo", { exact: true }).setInputFiles({
    name: "retracted.jpg", mimeType: "image/jpeg", buffer: await facelessPhoto(page),
  });
  await files.getByRole("button", { name: "Design smile", exact: true }).click();
  await page.getByRole("dialog", { name: "Teeth to design" }).getByRole("button", { name: "Done" }).click({ timeout: 30_000 });
  const photo = page.getByRole("group", { name: "Retracted design photo" });
  await expect(outline(photo, 23)).toBeVisible();
  return photo;
}

async function centreOf(target: Locator) {
  const box = (await target.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function drag(page: Page, from: { x: number; y: number }, dx: number, dy: number) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx, from.y + dy);
  await page.mouse.up();
}

/** The photograph moved by hand in the Teeth stage: the wheel held down (a plain drag off the teeth draws a frame). */
async function pan(page: Page, from: { x: number; y: number }, dx: number, dy: number) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(from.x + dx, from.y + dy);
  await page.mouse.up({ button: "middle" });
}

test("a first tooth drag edits the tooth alone; Pair is one press over the scene, and Alt takes the other way for one drag", async ({ page }) => {
  const photo = await openRetracted(page);
  const scope = page.getByRole("radiogroup", { name: "Tooth edit scope" });
  const mate = photo.locator(".sd-scene-tooth.is-shape-target[data-fdi='21']");
  const before = await toothPaths(page);
  const central = await centreOf(outline(photo, 11));
  await expect(scope).toHaveCount(0);
  await page.mouse.move(central.x, central.y);
  await expect(mate).toHaveCount(0);
  await expect(photo.locator("[data-target='tooth:11:pt:tilt']")).toHaveCount(0);

  // The tooth pressed alone by default.
  await drag(page, central, 13, 6);
  await expect.poll(async () => changedTeeth(before, await toothPaths(page))).toEqual(["11"]);
  await expect(scope.getByRole("radio", { name: "Single" })).toBeChecked();
  await undo(page).click();
  await expect.poll(async () => changedTeeth(before, await toothPaths(page))).toEqual([]);

  await scope.getByRole("radio", { name: "Pair" }).click();
  await page.mouse.move(central.x, central.y);
  await expect(mate).toBeVisible();
  await drag(page, central, 13, 6);
  await expect.poll(async () => changedTeeth(before, await toothPaths(page))).toEqual(["11", "21"]);
  await undo(page).click();
  await expect(scope.getByRole("radio", { name: "Pair" })).toBeChecked();

  // Alt through one drag: the tooth alone while Pair stands.
  await page.keyboard.down("Alt");
  await drag(page, central, 13, 6);
  await page.keyboard.up("Alt");
  await expect.poll(async () => changedTeeth(before, await toothPaths(page))).toEqual(["11"]);
  await expect(scope.getByRole("radio", { name: "Pair" })).toBeChecked();
});

test("the canine cusp grip changes length and can be used with the keyboard", async ({ page }) => {
  const photo = await openRetracted(page);
  await (await inTeeth(page, "Tooth 23")).click();
  await expect(page.getByRole("dialog", { name: "Tooth 23 settings" })).toBeVisible();
  // Its length is the hand's on the photo (the window holds no size): read as the outline's height on the screen.
  const length = async () => (await photo.locator('.sd-scene-tooth[data-fdi="23"] .sd-scene-stroke').first().boundingBox())!.height;
  const grip = photo.getByRole("button", { name: "Length at the cusp of tooth 23" });
  await expect(grip).toBeVisible();
  await expect(photo.getByRole("img", { name: "Tilt of tooth 23" })).toBeVisible();
  await page.waitForTimeout(600);
  const original = await length();

  const shapes = await toothPaths(page);
  const tip = await centreOf(grip);
  await drag(page, tip, 0, 12);
  await expect.poll(length).toBeGreaterThan(original + 4);
  await expect.poll(async () => changedTeeth(shapes, await toothPaths(page))).toEqual(["23"]);
  await undo(page).click();
  await expect.poll(async () => Math.abs(await length() - original)).toBeLessThan(0.5);
  await grip.press("Shift+ArrowDown");
  await expect.poll(length).toBeGreaterThan(original + 0.5);
});

test("the phone Tooth panel leaves the whole photo visible and restores the framing", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const photo = await openRetracted(page);
  await page.getByRole("button", { name: "Whole photo", exact: true }).click();
  // Wait for the fitted photo to be painted before saving the camera to compare against.
  await expect.poll(() => photo.locator("svg.sd-scene-overlay").evaluate((svg) => {
    const clip = svg.querySelector<SVGRectElement>(":scope > clipPath > rect")!;
    const view = (svg as SVGSVGElement).viewBox.baseVal;
    const x = clip.x.baseVal.value, y = clip.y.baseVal.value;
    return x >= -1 && y >= -1 && x + clip.width.baseVal.value <= view.width + 1
      && y + clip.height.baseVal.value <= view.height + 1;
  })).toBe(true);
  const before = await shownCamera(photo);
  await (await inTeeth(page, "Tooth 23")).click();
  const inspector = page.getByRole("dialog", { name: "Tooth 23 settings" });
  await expect(inspector).toBeVisible();
  await expect(inspector.getByRole("slider", { name: "Turn about long axis", exact: true })).toBeHidden();
  const top = (await inspector.boundingBox())!.y;
  const imageBottom = () => photo.locator("svg.sd-scene-overlay").evaluate((svg) => {
    const clip = svg.querySelector<SVGRectElement>(":scope > clipPath > rect")!;
    const box = svg.getBoundingClientRect();
    const view = (svg as SVGSVGElement).viewBox.baseVal;
    return box.y + (clip.y.baseVal.value + clip.height.baseVal.value) * box.height / view.height;
  });
  await expect.poll(imageBottom).toBeLessThan(top);
  const opened = await shownCamera(photo);
  expect(opened.s).toBeGreaterThan(before.s * 0.75);
  await inspector.getByRole("button", { name: "Close Tooth 23 settings" }).click();
  await expect.poll(() => shownCamera(photo)).toEqual(before);
});

test("the desktop Tooth panel reveals the chosen tooth without losing the hand-set zoom or pan", async ({ page }) => {
  const photo = await openRetracted(page);
  const tooth = outline(photo, 23);
  const centre = await centreOf(tooth);
  await page.mouse.move(centre.x, centre.y);
  const cameraAtRest = await shownCamera(photo);
  await page.mouse.wheel(0, -180);
  // Dispatch is asynchronous. Measure the new position only after the paint
  // has consumed the wheel, otherwise the pan can also carry the wheel delta.
  await expect.poll(() => shownCamera(photo)).not.toEqual(cameraAtRest);
  const box = (await photo.boundingBox())!;
  // The tooth is taken to the right edge and up to where the window stands, whatever the zoom one wheel step makes
  // (it differs between browsers): a tooth below the window is not under it and is rightly left where it is.
  const wanted = { x: box.x + box.width - 150, y: box.y + 200 };
  const current = await centreOf(tooth);
  await pan(page, { x: box.x + box.width * 0.25, y: box.y + box.height * 0.75 }, wanted.x - current.x, wanted.y - current.y);
  await expect.poll(async () => (await centreOf(tooth)).x).toBeGreaterThan(box.x + box.width - 260);
  await expect.poll(async () => (await centreOf(tooth)).y).toBeLessThan(box.y + 260);
  const before = await shownCamera(photo);
  await (await inTeeth(page, "Tooth 23")).click();
  const inspector = page.getByRole("dialog", { name: "Tooth 23 settings" });
  await expect(inspector).toBeVisible();
  const window = (await inspector.boundingBox())!;
  const left = window.x;
  expect((await tooth.boundingBox())!.y).toBeLessThan(window.y + window.height);
  await expect.poll(async () => {
    const visible = (await tooth.boundingBox())!;
    return visible.x + visible.width;
  }).toBeLessThan(left);
  expect((await shownCamera(photo)).s).toBeCloseTo(before.s, 8);

  await photo.focus();
  await page.keyboard.press("Escape");
  await expect(inspector).toHaveCount(0);
  await expect.poll(() => shownCamera(photo)).toEqual(before);
});
