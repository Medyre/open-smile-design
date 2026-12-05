import { readFile } from "node:fs/promises";
import { libraryCard } from "./stages";
import { expect, test, type Page } from "@playwright/test";
import { detailed } from "./designParameters";

/** The scene's painted canvas, small, as numbers. */
const picture = (page: Page) => page.evaluate(() => {
  const c = [...document.querySelectorAll("canvas")].filter((k) => (k as HTMLCanvasElement).dataset.paints && k.getBoundingClientRect().width > 300)
    .sort((a, b) => (b as HTMLCanvasElement).width - (a as HTMLCanvasElement).width)[0] as HTMLCanvasElement;
  const s = document.createElement("canvas"); s.width = Math.round(c.width / 4); s.height = Math.round(c.height / 4);
  s.getContext("2d")!.drawImage(c, 0, 0, s.width, s.height);
  return Array.from(s.getContext("2d")!.getImageData(0, 0, s.width, s.height).data);
});
const changed = (a: number[], b: number[]) => { let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!) > 12) n++; return n; };
const settled = async (page: Page) => { let last = ""; for (let i = 0; i < 20; i++) { await page.waitForTimeout(400); const now = JSON.stringify(await picture(page)); if (now === last) return; last = now; } };

test("a control that moves changes the picture: the row's size after a library, the incisal translucency on a retracted photograph", async ({ page }) => {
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
  const tools = page.getByRole("toolbar", { name: "Tools" });
  const strip = page.getByRole("group", { name: "Teeth stage" });

  // A library chosen marks the crowns as shaped by hand; the row's size still takes the value set.
  await tools.getByRole("button", { name: "Teeth", exact: true }).click();
  await strip.getByRole("button", { name: "Crown library", exact: true }).click();
  await (await libraryCard(page, /Natural Soft/)).first().click();
  await settled(page);
  await strip.getByRole("button", { name: "Arrangement", exact: true }).click();
  const before = await picture(page);
  const width = page.getByRole("button", { name: /^Row size: .*type a value$/ });
  const now = Number.parseFloat((await width.textContent())!);
  await width.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(String(now + 7));
  await page.keyboard.press("Enter");
  await settled(page);
  expect(changed(before, await picture(page))).toBeGreaterThan(50);

  // Incisal translucency from none to all changes the edges.
  await page.keyboard.press("Escape");
  await tools.getByRole("button", { name: "Colour", exact: true }).click();
  const colour = page.getByRole("dialog").last();
  await detailed(colour);
  const set = async (v: number) => {
    await colour.getByRole("button", { name: /^Incisal translucency: .*type a value$/ }).click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type(String(v));
    await page.keyboard.press("Enter");
    await settled(page);
  };
  await set(0);
  const opaque = await picture(page);
  await set(100);
  expect(changed(opaque, await picture(page))).toBeGreaterThan(30);
});
