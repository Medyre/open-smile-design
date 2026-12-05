import { expect, type Locator, type Page } from "@playwright/test";

/** The chart of treatment teeth that opens after a new photo: choose on it (or keep the default) and close it. */
export async function chooseTreatment(page: Page, choose?: (chart: Locator) => Promise<void>): Promise<void> {
  const dialog = page.getByRole("dialog", { name: "Teeth to design" });
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  if (choose) await choose(dialog.getByRole("group", { name: "Teeth to design", exact: true }));
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(dialog).toBeHidden();
}
