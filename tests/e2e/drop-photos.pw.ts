import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { facelessPhoto } from "./faceless";

/**
 * Files dropped, not chosen: the home screen and the whole files screen take photographs and sort them
 * (`project/photoRole.ts`). The drop is scripted with a DataTransfer, as the browser makes it from a real drag.
 */
type Payload = { name: string; mimeType: string; buffer: Buffer };

async function drop(target: Locator, files: Payload[]) {
  const data = files.map((f) => ({ name: f.name, type: f.mimeType, base64: f.buffer.toString("base64") }));
  await target.evaluate((node, data) => {
    const transfer = new DataTransfer();
    for (const f of data) transfer.items.add(new File([Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0))], f.name, { type: f.type }));
    for (const type of ["dragenter", "dragover", "drop"]) node.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }));
  }, data);
}

const portrait = async (): Promise<Payload> => ({ name: "face.jpg", mimeType: "image/jpeg", buffer: await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url)) });
const retracted = async (page: Page): Promise<Payload> => ({ name: "teeth.jpg", mimeType: "image/jpeg", buffer: await facelessPhoto(page) });
const home = (page: Page) => page.getByRole("region", { name: "Projects" });
const files = (page: Page) => page.getByRole("region", { name: "Project files" });
const slotFiles = (page: Page, role: string) => files(page).locator(`[data-role="${role}"] .sd-case-filename`);

test("one retracted photograph dropped on the home screen opens the chart of teeth", async ({ page }) => {
  await page.goto("/");
  await drop(home(page), [await retracted(page)]);
  await expect(page.getByRole("dialog", { name: "Teeth to design" })).toBeVisible({ timeout: 30_000 });
});

test("a portrait and a retracted photograph dropped together on the home screen go on to the matching", async ({ page }) => {
  await page.goto("/");
  await drop(home(page), [await retracted(page), await portrait()]);
  await expect(page.getByRole("heading", { name: "Match the photos" })).toBeVisible({ timeout: 30_000 });
});

test("three photographs dropped on the home screen stay on the files, each in its slot", async ({ page }) => {
  await page.goto("/");
  const second = { ...(await retracted(page)), name: "teeth-2.jpg" };
  await drop(home(page), [await retracted(page), second, await portrait()]);
  await expect(slotFiles(page, "retracted")).toHaveCount(2, { timeout: 30_000 });
  await expect(slotFiles(page, "portrait")).toHaveText("face.jpg");
  await expect(page.getByRole("heading", { name: "Match the photos" })).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Teeth to design" })).toHaveCount(0);
});

test("a PDF dropped on the home screen says it is not a photo, adds nothing and leaves the files to drop on", async ({ page }) => {
  await page.goto("/");
  await drop(home(page), [{ name: "scan.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF\n") }]);
  await expect(page.getByRole("alert")).toHaveText(/is not a photo/, { timeout: 15_000 });
  await expect(files(page).locator(".sd-case-filename")).toHaveCount(0);
});

test("a pair dropped on the face slot lands one in each slot, with nothing left behind", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New project", exact: true }).click();
  await drop(files(page).locator('[data-role="portrait"]'), [await portrait(), await retracted(page)]);
  // The stand-in retracted photograph has no teeth the program numbers: given on the face slot, it is asked about.
  const which = page.getByRole("dialog", { name: "Which photo is teeth.jpg" });
  await which.getByRole("button", { name: "Retracted photo" }).click({ timeout: 30_000 });
  await expect(slotFiles(page, "retracted")).toHaveText("teeth.jpg", { timeout: 30_000 });
  await expect(slotFiles(page, "portrait")).toHaveText("face.jpg");
  await expect(files(page).getByRole("combobox")).toHaveCount(0);
});

test("photographs dropped anywhere on the files screen are taken and sorted", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New project", exact: true }).click();
  await drop(files(page).getByRole("heading", { level: 1 }), [await portrait(), await retracted(page)]);
  await expect(slotFiles(page, "retracted")).toHaveText("teeth.jpg", { timeout: 30_000 });
  await expect(slotFiles(page, "portrait")).toHaveText("face.jpg");
});

test("a picture given as the face photo with neither a face nor teeth in it is shown in both slots to choose", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New project", exact: true }).click();
  const blank = Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 480;
    const g = canvas.getContext("2d")!;
    g.fillStyle = "#8a7766"; g.fillRect(0, 0, 480, 480);
    return canvas.toDataURL("image/png").split(",")[1]!;
  }), "base64");
  await files(page).getByLabel("Add face photo", { exact: true }).setInputFiles({ name: "blank.png", mimeType: "image/png", buffer: blank });
  const which = page.getByRole("dialog", { name: "Which photo is blank.png" });
  await expect(which).toBeVisible({ timeout: 30_000 });
  await which.getByRole("button", { name: "Face photo" }).click();
  await expect(slotFiles(page, "portrait")).toHaveText("blank.png");
  await expect(slotFiles(page, "retracted")).toHaveCount(0);
});

test("a file let go where nothing takes files is refused, not opened in place of the page", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New project", exact: true }).click();
  await files(page).getByLabel("Add retracted photo", { exact: true }).setInputFiles(await retracted(page));
  await files(page).getByRole("button", { name: "Design smile", exact: true }).click();
  const chart = page.getByRole("dialog", { name: "Teeth to design" });
  await expect(chart).toBeVisible({ timeout: 30_000 });
  // The browser opens a dropped file in the tab unless the page says no to both the drag over it and the drop.
  const refused = await chart.evaluate((node) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["%PDF-1.4"], "scan.pdf", { type: "application/pdf" }));
    return ["dragover", "drop"].map((type) => !node.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer })));
  });
  expect(refused).toEqual([true, true]);
  await expect(chart).toBeVisible();
});
