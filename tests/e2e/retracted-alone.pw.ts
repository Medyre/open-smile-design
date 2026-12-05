import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { exportRow } from "./exportMenu";
import { teethStage, stageDone } from "./stages";
import { facelessPhoto } from "./faceless";

test("a project with a retracted photograph and no portrait is designed on that photograph alone", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).click();
  const records = page.getByRole("region", { name: "Project files" });
  // No face in it: the program takes it for the retracted photograph, wherever it is dropped.
  const bytes = await facelessPhoto(page);
  await records.getByLabel("Add retracted photo", { exact: true }).setInputFiles({ name: "retracted.jpg", mimeType: "image/jpeg", buffer: bytes });
  await expect(records.locator(".sd-case-filename", { hasText: "retracted.jpg" })).toBeVisible();

  // No portrait, so nothing to match: the design opens at once, on the chart of teeth.
  await records.getByRole("button", { name: "Design smile", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Match the photos" })).toHaveCount(0);
  await page.getByRole("dialog", { name: "Teeth to design" }).getByRole("button", { name: "Done" }).click();
  // The program could not number the teeth of this photograph: a standard row stands at the best estimate, and
  // nothing is asked (the three places lay it by hand from Teeth › Arrange, `place-row.pw.ts`).
  await expect(page.getByRole("group", { name: "Retracted design photo" }).locator(".sd-scene-tooth .sd-scene-stroke")).toHaveCount(6);
  await expect(page.getByRole("group", { name: "Place the row" })).toHaveCount(0);

  // One photograph on the screen, with the teeth of the design on it.
  const photo = page.getByRole("group", { name: "Retracted design photo" });
  await expect(photo).toBeVisible();
  await expect(page.getByRole("group", { name: "Photo", exact: true })).toBeHidden();
  // The front six: a new design ends at the canines (since 2 December; premolars only when marked).
  await expect(photo.locator(".sd-scene-tooth .sd-scene-stroke")).toHaveCount(6);
  await expect(page.getByRole("button", { name: "Portrait", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Portrait alone", exact: true })).toHaveCount(0);

  // The stages that need a face are not offered; the references of the face cannot be switched on.
  const tools = page.getByRole("toolbar", { name: "Tools" });
  await expect(tools.getByRole("button", { name: "Teeth", exact: true })).toBeVisible();
  await expect(tools.getByRole("button", { name: "Gingiva", exact: true })).toBeVisible();
  await expect(tools.getByRole("button", { name: "Colour", exact: true })).toBeVisible();
  await expect(tools.getByRole("button", { name: "Face", exact: true })).toHaveCount(0);
  await expect(tools.getByRole("button", { name: "Lips", exact: true })).toHaveCount(0);
  await expect(page.getByRole("toolbar", { name: "Display" }).getByRole("button", { name: "References", exact: true })).toBeDisabled();

  // A tooth is taken and moved on it like on any photograph, and the move is one step.
  await teethStage(page);
  const central = photo.locator('.sd-scene-tooth[data-fdi="11"] .sd-scene-stroke');
  const before = await central.getAttribute("d");
  const box = (await central.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 9, box.y + box.height / 2 + 4, { steps: 4 });
  await page.mouse.up();
  await expect(central).not.toHaveAttribute("d", before!);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(central).toHaveAttribute("d", before!);

  // The before-and-after image goes out.
  await stageDone(page);
  const download = page.waitForEvent("download");
  await (await exportRow(page, "Download before and after")).click();
  expect((await download).suggestedFilename()).toMatch(/\.png$/);
  expect(errors).toEqual([]);
});
