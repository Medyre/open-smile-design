import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { photoNumbers } from "./photoSpace";
import { mouthCrop } from "./mouthCrop";
import { showPortrait } from "./stages";

/**
 * ACCEPTANCE J, awkward input, on the files screen of a new project: a file
 * that is not a photo (a PDF, a video) and a picture the browser cannot open
 * (HEIC) each give one plain line and add nothing; a 20 kB thumbnail works and
 * says nothing; a photo without a face opens the hand path with one line; of
 * two faces the larger is designed without a question.
 */
async function newProject(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "New project", exact: true }).click();
  return page.getByRole("region", { name: "Project files" });
}

const cases = [
  { what: "a PDF", file: { name: "scan.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n") }, says: /is not a photo/ },
  { what: "a video", file: "video", says: /is not a photo/ },
  { what: "a HEIC picture", file: { name: "IMG_0001.HEIC", mimeType: "image/heic", buffer: Buffer.from("\0\0\0\x18ftypheic\0\0\0\0mif1heic" + "\0".repeat(256), "binary") }, says: /Save it as JPEG or PNG/ },
] as const;

for (const { what, file, says } of cases) {
  test(`${what} dropped for the face photo gives one plain line and adds nothing`, async ({ page }) => {
    const files = await newProject(page);
    const payload = file === "video"
      ? { name: "clip.webm", mimeType: "video/webm", buffer: await readFile(new URL("../../fixtures/frontal-motion.webm", import.meta.url)) }
      : file;
    await files.getByLabel("Add face photo", { exact: true }).setInputFiles(payload);
    const line = page.getByRole("alert");
    await expect(line).toHaveCount(1);
    await expect(line).toHaveText(says);
    expect((await line.textContent())!.length).toBeLessThan(140);
    await expect(files.locator(".sd-case-filename")).toHaveCount(0);
    await expect(files.getByRole("button", { name: "Design smile", exact: true })).toBeDisabled();
  });
}

test("a 20 kB thumbnail is designed like any photo and nothing is said about its size", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const files = await newProject(page);
  // A retracted photograph (the synthetic face's own mouth) saved as a thumbnail.
  const original = await mouthCrop(page, await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url)));
  const thumbnail = Buffer.from(await page.evaluate(async (base64) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))]));
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = Math.round((256 * bitmap.height) / bitmap.width);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob: Blob = await new Promise((resolve) => canvas.toBlob((b) => resolve(b!), "image/jpeg", 0.75));
    let text = "";
    for (const byte of new Uint8Array(await blob.arrayBuffer())) text += String.fromCharCode(byte);
    return btoa(text);
  }, original.toString("base64")), "base64");
  expect(thumbnail.length).toBeLessThanOrEqual(20_000);
  await files.getByLabel("Add retracted photo", { exact: true }).setInputFiles({ name: "thumbnail.jpg", mimeType: "image/jpeg", buffer: thumbnail });
  await expect(files.locator(".sd-case-filename")).toHaveCount(1, { timeout: 20_000 });
  const which = page.getByRole("dialog", { name: /^Which photo is/ });
  if (await which.isVisible()) await which.getByRole("button", { name: "Retracted photo" }).click();
  await files.getByRole("button", { name: "Design smile", exact: true }).click();
  const chart = page.getByRole("dialog", { name: "Teeth to design" });
  await expect(chart).toBeVisible({ timeout: 15_000 });
  await chart.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.locator('.sd-scene-tooth[data-fdi="11"] .sd-scene-stroke')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(errors).toEqual([]);
});

/** The synthetic portrait drawn into a new picture: alone on a plain ground ("none" draws no face), or beside a second, smaller copy of itself. */
async function composed(page: Page, kind: "none" | "two"): Promise<{ buffer: Buffer; faceWidth: number }> {
  const original = await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url));
  const out = await page.evaluate(async ({ base64, kind }) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))]));
    const canvas = document.createElement("canvas");
    const g = canvas.getContext("2d")!;
    if (kind === "none") {
      canvas.width = 800; canvas.height = 800;
      g.fillStyle = "#8a7766"; g.fillRect(0, 0, 800, 800);
    } else {
      canvas.width = Math.round(bitmap.width * 1.85); canvas.height = bitmap.height;
      g.fillStyle = "#504840"; g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(bitmap, 0, 0);
      g.drawImage(bitmap, bitmap.width + 20, Math.round(bitmap.height * 0.1), Math.round(bitmap.width * 0.8), Math.round(bitmap.height * 0.8));
    }
    const blob: Blob = await new Promise((resolve) => canvas.toBlob((b) => resolve(b!), "image/png"));
    let text = "";
    for (const byte of new Uint8Array(await blob.arrayBuffer())) text += String.fromCharCode(byte);
    return { base64: btoa(text), faceWidth: bitmap.width };
  }, { base64: original.toString("base64"), kind });
  return { buffer: Buffer.from(out.base64, "base64"), faceWidth: out.faceWidth };
}

async function designFrom(page: Page, buffer: Buffer, asked = false, retracted?: Buffer) {
  const files = await newProject(page);
  await files.getByLabel("Add face photo", { exact: true }).setInputFiles({ name: "photo.png", mimeType: "image/png", buffer });
  await expect(files.locator(".sd-case-filename")).toHaveCount(1, { timeout: 20_000 });
  if (retracted) {
    await files.getByLabel("Add retracted photo", { exact: true }).setInputFiles({ name: "retracted.png", mimeType: "image/png", buffer: retracted });
    await expect(files.locator(".sd-case-filename")).toHaveCount(2, { timeout: 20_000 });
  }
  // Neither a face nor teeth: the program cannot place it and shows it in both slots; the retracted one is pressed.
  const which = page.getByRole("dialog", { name: "Which photo is photo.png" });
  await expect(which).toHaveCount(asked ? 1 : 0);
  if (asked) await which.getByRole("button", { name: "Retracted photo" }).click();
  await files.getByRole("button", { name: "Design smile", exact: true }).click();
  const chart = page.getByRole("dialog", { name: "Teeth to design" });
  await expect(chart).toBeVisible({ timeout: 20_000 });
  await chart.getByRole("button", { name: "Done", exact: true }).click();
}

test("a photo without a face, even given as the face photo, is taken as the retracted photograph and a standard row stands on it, nothing asked", async ({ page }) => {
  await page.goto("/");
  await designFrom(page, (await composed(page, "none")).buffer, true);
  // Nothing of a face to read: the stages of the face are not offered, and no face line is drawn.
  await expect(page.getByRole("toolbar", { name: "Tools" }).getByRole("button", { name: "Face", exact: true })).toHaveCount(0);
  await expect(page.locator('.sd-scene-face-line[data-origin="detected"]')).toHaveCount(0);
  // No teeth read on it either: a standard row stands at the best estimate, and nothing is asked (Place the row
  // in Teeth › Arrange moves it).
  await expect(page.getByRole("group", { name: "Retracted design photo" }).locator(".sd-scene-tooth:not(.is-kept) .sd-scene-stroke")).toHaveCount(6);
  await expect(page.getByRole("group", { name: "Place the row" })).toHaveCount(0);
});

test("of two faces in a photo the larger is designed, and nothing is asked", async ({ page }) => {
  await page.goto("/");
  const { buffer, faceWidth } = await composed(page, "two");
  // The retracted photograph: the larger face's own mouth.
  await designFrom(page, buffer, false, await mouthCrop(page, await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url))));
  await showPortrait(page);
  await expect(page.locator('.sd-scene-tooth[data-fdi="11"] .sd-scene-stroke').locator("visible=true")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.sd-scene-face-line[data-origin="detected"]').first()).toBeAttached();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("toolbar", { name: "Tools" }).getByRole("button", { name: "Face", exact: true })).toHaveAttribute("aria-pressed", "false");
  // The designed central stands on the larger face (photo pixels 0 … its width), not between the two.
  const xs = (await photoNumbers(page.locator('.sd-scene-tooth[data-fdi="11"] .sd-scene-stroke').locator("visible=true").first())).filter((_, i) => i % 2 === 0);
  expect(Math.max(...xs)).toBeLessThan(faceWidth * 0.75);
  expect(Math.min(...xs)).toBeGreaterThan(faceWidth * 0.25);
});
