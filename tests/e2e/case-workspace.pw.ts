import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { saveAndReopen } from "./workFile";
import { facelessPhoto } from "./faceless";

const portrait = new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url);
const sampleObj = Buffer.from("v 0 0 0\nv 8 0 0\nv 0 10 0\nf 1 2 3\n");
test("an empty named project, multiple photos and original scans survive reload and invalid replacement", async ({page}) => {
  await page.goto("/?scans");
  await page.getByRole("button", {name:"New project", exact:true}).click();
  const panel = page.getByRole("region", {name:"Project files", exact:true});
  await expect(panel.getByRole("button", {name:"Design smile",exact:true})).toBeDisabled();
  await expect(panel.locator('input[type=file][aria-label^="Add "][accept^="image/"]')).toHaveCount(2);
  // The slots say in words which photographs they take; no guide stands between the person and them.
  await expect(panel.locator('.sd-photo-slot[data-role="retracted"]')).toContainText("Both arches, cheek retractors");
  await expect(panel.getByRole("button", {name:"Capture guide", exact:true})).toHaveCount(0);
  await panel.getByRole("button", {name:"Rename project",exact:true}).click();
  await panel.getByRole("textbox",{name:"Project name"}).fill("Synthetic local case");
  await panel.getByRole("button",{name:"Save",exact:true}).click();
  await expect(panel.getByRole("heading",{name:"Synthetic local case"})).toBeVisible();
  await saveAndReopen(page);
  const card = page.getByRole("button",{name:/Synthetic local case.*files/});
  await expect(panel.getByRole("heading",{name:"Synthetic local case"}).or(card)).toBeVisible();
  if (await card.isVisible()) await card.click();
  await expect(panel.getByRole("heading",{name:"Synthetic local case"})).toBeVisible();
  const data = await readFile(portrait);
  const faceless = await facelessPhoto(page);
  for (const [role, name, buffer] of [["face photo","smile.jpg",data],["retracted photo","retracted.jpg",faceless]] as const) {
    await panel.getByLabel(`Add ${role}`,{exact:true}).setInputFiles({name, mimeType:"image/jpeg",buffer});
    await expect(panel.getByText(name!,{exact:true}).first()).toBeVisible();
  }
  await panel.getByLabel("Add upper dental scan",{exact:true}).setInputFiles({name:"upper.obj",mimeType:"text/plain",buffer:sampleObj});
  await expect(panel.getByText("upper.obj",{exact:true})).toBeVisible();
  await saveAndReopen(page);
  await expect(panel.getByText("upper.obj",{exact:true})).toBeVisible();
  await expect(panel.getByText("retracted.jpg",{exact:true}).first()).toBeVisible();
  await expect(panel.getByRole("button",{name:"Align records"})).toBeEnabled();
  await expect(panel.getByRole("button",{name:"Design smile"})).toBeEnabled();
  await panel.getByLabel("Actions for upper.obj").click();
  const next = page.waitForEvent("filechooser");
  await panel.getByRole("button",{name:"Replace",exact:true}).click();
  await (await next).setFiles({name:"broken.obj",mimeType:"text/plain",buffer:Buffer.from("bogus")});
  await expect(panel.getByRole("alert")).toBeVisible();
  await expect(panel.getByText("upper.obj",{exact:true})).toBeVisible();
  await panel.getByLabel("Actions for upper.obj").click();
  await panel.getByRole("button",{name:"Remove",exact:true}).click();
  await panel.getByRole("button",{name:"Remove file",exact:true}).click();
  await expect(panel.getByText("Removed files (1)",{exact:true})).toBeVisible();
  await panel.getByText("Removed files (1)",{exact:true}).click();
  await panel.getByRole("button",{name:"Restore upper.obj"}).click();
  await expect(panel.getByText("Removed files (1)",{exact:true})).toHaveCount(0);
  await panel.getByRole("button",{name:"Projects",exact:true}).click();
  await page.getByRole("button",{name:/Synthetic local case.*3 files/}).click();
  await expect(panel.getByText("upper.obj",{exact:true})).toBeVisible();
  await expect(panel.getByText("smile.jpg",{exact:true}).first()).toBeVisible();
});
