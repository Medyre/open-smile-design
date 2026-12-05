import { readFile } from "node:fs/promises";
import { expect, test, type Locator } from "@playwright/test";

/** The canvas pixel at a point of the page, and its alpha. */
async function pixel(pane: Locator, at: { x: number; y: number }) {
  return pane.locator("canvas").first().evaluate((c: HTMLCanvasElement, p) => {
    const r = c.getBoundingClientRect();
    const d = c.getContext("2d")!.getImageData(Math.round((p.x - r.left) * c.width / r.width), Math.round((p.y - r.top) * c.height / r.height), 1, 1).data;
    return [d[0]!, d[1]!, d[2]!, d[3]!];
  }, at);
}

test("the scene's layers: the gum's fit, the photograph and the teeth are switched off each on its own", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).click();
  const records = page.getByRole("region", { name: "Project files" });
  const original = await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url));
  const crop = await page.evaluate(async (base64) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0))]));
    const canvas = document.createElement("canvas");
    canvas.width = 1700; canvas.height = 800;
    canvas.getContext("2d")!.drawImage(bitmap, 345, 585, 340, 160, 0, 0, 1700, 800);
    return canvas.toDataURL("image/jpeg", 0.92).split(",")[1]!;
  }, original.toString("base64"));
  await records.getByLabel("Add retracted photo", { exact: true }).setInputFiles({ name: "retracted.jpg", mimeType: "image/jpeg", buffer: Buffer.from(crop, "base64") });
  await records.getByRole("button", { name: "Design smile", exact: true }).click();
  await page.getByRole("dialog", { name: "Teeth to design" }).getByRole("button", { name: "Done" }).click();
  const pane = page.getByRole("group", { name: "Retracted design photo" });
  await expect(pane.locator(".sd-scene-tooth:not(.is-kept) .sd-scene-stroke")).toHaveCount(6);

  await page.getByRole("toolbar", { name: "Display" }).getByRole("button", { name: "Layers", exact: true }).click();
  const layers = page.getByRole("dialog", { name: "Layers" });
  const layer = (name: string) => layers.getByRole("button", { name, exact: true });
  for (const name of ["Photo", "Teeth", "Gum fit"]) await expect(layer(name)).toBeVisible();

  // The gum's layer: with it the designed gum is laid between the crowns; without it, none.
  const gum = pane.locator("[data-designed-gum] path");
  expect(await gum.count()).toBeGreaterThan(0);
  await layer("Gum fit").click();
  await expect(gum).toHaveCount(0);
  await layer("Gum fit").click();
  await expect.poll(() => gum.count()).toBeGreaterThan(0);

  // The photograph's layer: off, the scene's ground shows round the crowns, and the crowns stay.
  const photoBox = (await pane.boundingBox())!;
  const corner = { x: photoBox.x + 12, y: photoBox.y + photoBox.height / 2 };
  const crown = (await pane.locator('.sd-scene-tooth[data-fdi="11"] .sd-scene-stroke').boundingBox())!;
  const middle = { x: crown.x + crown.width / 2, y: crown.y + crown.height / 2 };
  expect((await pixel(pane, corner))[3]).toBe(255);
  const drawn = await pixel(pane, middle);
  await layer("Photo").click();
  await expect.poll(async () => (await pixel(pane, corner))[3]).toBe(0);
  expect((await pixel(pane, middle))[3]).toBe(255);
  await layer("Photo").click();
  await expect.poll(async () => (await pixel(pane, corner))[3]).toBe(255);

  // The teeth's layer: off, the photograph shows as it was taken where a crown stood.
  await layer("Teeth").click();
  await expect.poll(async () => JSON.stringify(await pixel(pane, middle))).not.toBe(JSON.stringify(drawn));
  await layer("Teeth").click();
  await expect.poll(async () => JSON.stringify(await pixel(pane, middle))).toBe(JSON.stringify(drawn));
});
