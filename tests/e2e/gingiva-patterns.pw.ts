import { expect, test, type Page } from "@playwright/test";
import { H, photograph, W } from "../../fixtures/syntheticRetracted";
import { facelessPhoto } from "./faceless";

async function retractedWithGum(page: Page) {
  const pixels = Buffer.from(photograph({ gum: [205, 112, 118], enamel: [232, 220, 198], below: [12, 10, 12] })).toString("base64");
  const png = await page.evaluate(({ pixels, width, height }) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const rgba = Uint8ClampedArray.from(atob(pixels), (c) => c.charCodeAt(0));
    canvas.getContext("2d")!.putImageData(new ImageData(rgba, width, height), 0, 0);
    return canvas.toDataURL("image/png").split(",")[1]!;
  }, { pixels, width: W, height: H });
  return { name: "retracted.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") };
}

/** The gum line's drawn patterns against a margin moved by hand: what is lit, what a press does, what ⌘Z gives back. */
async function openRetracted(page: Page, measured = false) {
  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).click();
  const records = page.getByRole("region", { name: "Project files" });
  const photo = measured ? await retractedWithGum(page)
    : { name: "retracted.jpg", mimeType: "image/jpeg", buffer: await facelessPhoto(page) };
  await records.getByLabel("Add retracted photo", { exact: true }).setInputFiles(photo);
  await expect(records.locator(".sd-case-filename", { hasText: photo.name })).toBeVisible();
  await records.getByRole("button", { name: "Design smile", exact: true }).click();
  await page.getByRole("dialog", { name: "Teeth to design" }).getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("group", { name: "Retracted design photo" }).locator(".sd-scene-tooth .sd-scene-stroke")).toHaveCount(6);
}

const paths = (page: Page) => page.getByRole("group", { name: "Retracted design photo" }).locator(".sd-scene-tooth .sd-scene-stroke").evaluateAll((els) => els.map((e) => e.getAttribute("d")));

test("a gum pattern is named by its shape, goes dark once a hand moves a zenith, and a press over the hand's margins is one step back", async ({ page }) => {
  await openRetracted(page);
  await page.getByRole("toolbar", { name: "Tools" }).getByRole("button", { name: "Gingiva", exact: true }).click();
  const patterns = page.getByRole("group", { name: "Gum pattern" });
  const deep = patterns.getByRole("button", { name: "Deep step", exact: true });
  // Named by what they are, never by a person.
  await expect(patterns.getByRole("button")).toHaveText(["Shallow step", "Deep step", "Near level"]);
  // Focus alone does nothing.
  const before = await paths(page);
  await deep.focus();
  expect(await paths(page)).toEqual(before);
  await deep.press("Space");
  await expect(deep).toHaveAttribute("aria-pressed", "true");
  // A hand on a zenith: the pattern no longer holds and is not lit as if it did.
  const zenith = page.getByRole("button", { name: /Zenith of tooth 12/ }).first();
  await zenith.focus();
  for (let i = 0; i < 12; i++) await page.keyboard.press("ArrowUp");
  await expect(deep).toHaveAttribute("aria-pressed", "false");
  const byHand = await paths(page);
  // Pressing a pattern again is one act over the whole line, and one ⌘Z gives the hand's margins back.
  await deep.click();
  await expect.poll(async () => JSON.stringify(await paths(page))).not.toBe(JSON.stringify(byHand));
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(async () => JSON.stringify(await paths(page))).toBe(JSON.stringify(byHand));
});

test("the photo margin is read-only and local zenith actions leave every other crown in place", async ({ page }) => {
  await openRetracted(page, true);
  await page.getByRole("toolbar", { name: "Tools" }).getByRole("button", { name: "Gingiva", exact: true }).click();
  const photo = page.getByRole("group", { name: "Retracted design photo", exact: true });
  const contours = photo.locator(".sd-scene-tooth");
  const namedPaths = () => contours.evaluateAll((nodes) => Object.fromEntries(nodes.map((node) => [
    node.getAttribute("data-fdi")!, node.querySelector(".sd-scene-stroke")!.getAttribute("d"),
  ])));
  const guide = photo.getByRole("img", { name: "Photographed gum margin" });
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  const before = await namedPaths();
  await page.getByRole("button", { name: "Show photo margin" }).press("Space");
  await expect(guide).toBeVisible();
  expect(await namedPaths()).toEqual(before);
  await expect(undo).toBeDisabled();

  const zenith = photo.locator('[data-target="tooth:11:pt:zenith"]');
  await zenith.press("Enter");
  await expect(zenith).toHaveAttribute("aria-pressed", "true");
  // The zenith goes sideways where the hand (here the keys) takes it: there are no step buttons for it.
  await expect(page.getByRole("button", { name: "Distal", exact: true })).toHaveCount(0);
  await zenith.press("Shift+ArrowRight");
  const settings = page.getByRole("group", { name: "Zenith of tooth 11", exact: true });
  const changed = (older: Record<string, string | null>, newer: Record<string, string | null>) =>
    Object.keys(older).filter((fdi) => older[fdi] !== newer[fdi]);
  await expect.poll(async () => changed(before, await namedPaths())).toEqual(["11"]);
  const byHand = await namedPaths();
  await settings.getByRole("button", { name: "Restore photo margin of 11", exact: true }).click();
  await expect.poll(async () => changed(byHand, await namedPaths())).toEqual(["11"]);
  await expect(guide).toBeVisible();
  await undo.click();
  await expect.poll(namedPaths).toEqual(byHand);
  await undo.click();
  await expect.poll(namedPaths).toEqual(before);
  await zenith.press("Shift+ArrowUp");
  await expect.poll(async () => changed(before, await namedPaths())).toEqual(["11"]);
  await page.getByRole("toolbar", { name: "Display" }).getByRole("button", { name: "View", exact: true }).click();
  const closeView = page.getByRole("button", { name: "Close View settings" });
  await expect.poll(() => closeView.evaluate((button) => {
    const size = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(size.x + size.width / 2, size.y + size.height / 2));
  })).toBe(true);
});
