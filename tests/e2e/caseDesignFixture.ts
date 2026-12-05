import { readFile } from "node:fs/promises";
import { expect, type Locator, type Page } from "@playwright/test";
import { mouthCrop } from "./mouthCrop";

type Photo = Parameters<Locator["setInputFiles"]>[0];

const bytesOf = async (photo: Photo): Promise<Buffer> => {
  if (typeof photo === "string") return readFile(photo);
  if (!Array.isArray(photo) && typeof photo === "object" && "buffer" in photo) return photo.buffer;
  throw new Error("createCaseDesign takes one photo: a path or a file");
};

/**
 * A new project from one photograph, through the same controls a person uses. A design is made on a retracted
 * photograph: a face photo is given its own mouth, cut out and enlarged (`mouthCrop`), as the retracted one, and the
 * program matches the two by itself. A picture the program takes for no face is designed alone.
 */
export async function createCaseDesign(page: Page, photo: Photo) {
  await page.getByRole("button", {name: "New project", exact: true}).click();
  const records = page.getByRole("region", {name: "Project files"});
  await records.getByLabel("Add face photo", {exact: true}).setInputFiles(photo);
  // A picture with neither a face nor teeth in it is shown in both slots: it is taken as the retracted one here.
  await expect(records.locator(".sd-case-filename")).toHaveCount(1, {timeout: 20_000});
  const which = page.getByRole("dialog", {name: /^Which photo is/});
  if (await which.isVisible()) await which.getByRole("button", {name: "Retracted photo"}).click();
  if (await records.locator('.sd-photo-slot[data-role="portrait"][data-filled]').count()) {
    const crop = await mouthCrop(page, await bytesOf(photo));
    await records.getByLabel("Add retracted photo", {exact: true}).setInputFiles({ name: "retracted.png", mimeType: "image/png", buffer: crop });
    await expect(records.locator(".sd-case-filename")).toHaveCount(2, {timeout: 20_000});
  }
  await records.getByRole("button", {name: "Design smile", exact: true}).click();
  // Where the program does not stand by its own match it asks for the match: the design is then made on the
  // retracted photograph alone, as a person in a hurry would choose.
  const chart = page.getByRole("dialog", {name: "Teeth to design"}), alone = page.getByRole("button", {name: "Retracted photo alone", exact: true});
  await expect(chart.or(alone)).toBeVisible({timeout: 20_000});
  if (await alone.isVisible()) await alone.click();
  await expect(chart).toBeVisible({timeout: 15_000});
}
