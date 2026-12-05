import type { Locator, Page } from "@playwright/test";

/**
 * A way of exporting (the image, the presentation, the video, the STL) is one
 * row of the Export window in the top bar: open the window if it is not open
 * and return the row with that name.
 */
export async function exportRow(page: Page, name: string): Promise<Locator> {
  const row = page.getByRole("dialog", { name: "Export", exact: true }).getByRole("button", { name, exact: true });
  if (!(await row.isVisible())) await page.getByRole("button", { name: "Export", exact: true }).click();
  return row;
}
