import { expect, test, type Page } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCaseDesign } from "./caseDesignFixture";
import { evidenceDir } from "./evidence";
import { inTeeth, stageDone } from "./stages";

/*
 * Every button and switch says what it does: one short sentence, its accessible description, shown beside it when
 * the mouse rests on it — whole inside the window, and not over the control itself. The sentence names no clinic
 * and says nothing about what was done. Walked on the synthetic portrait through the screens a person meets.
 */

/** Words of a medical setting, or of a result promised: none in a hint (AGENTS.md, rule 7). */
const FORBIDDEN = /\b(patients?|treat(ment|ments|ed|ing)?|clinic(al|ian|ians|s)?|diagnos\w*|laborator(y|ies)|labs?|therap\w*|surg\w*|prescri\w*|cure[sd]?|medical|disease\w*|doctors?|dentists?|guarantee\w*)\b/i;
/** A sentence about what was done, not what a press does. */
const REPORT = /\b(was|were|has been|have been|successfully)\b/i;

type Control = { readonly probe: number | null; readonly name: string; readonly hint: string; readonly disabled: boolean };

/**
 * The buttons, switches and sliders on screen, each with its description; a probe number marks the element the tip
 * is held by (the control itself, the drawing or words it stands in, a slider's name). The photo's own handles and
 * the parts of a slider (its value, its end steps) are the work and the slider, not controls of their own.
 */
async function controlsOnScreen(page: Page): Promise<Control[]> {
  return page.evaluate(() => {
    document.querySelectorAll("[data-hint-probe]").forEach((el) => el.removeAttribute("data-hint-probe"));
    const found: { probe: number | null; name: string; hint: string; disabled: boolean }[] = [];
    let n = 0;
    for (const el of document.querySelectorAll<HTMLElement>("button, [role='button'], [role='radio'], [role='switch'], summary, input[type='file'], input.sd-slider-input")) {
      const box = el.getBoundingClientRect();
      if (box.width === 0 || box.height === 0 || el.closest("[hidden], [inert], [aria-hidden='true'], .sd-visually-hidden")) continue;
      // Inside a closed disclosure a control keeps a box but is not drawn; so does the editor under the page that asks the teeth.
      if (!el.checkVisibility({ visibilityProperty: true })) continue;
      if (box.bottom < 0 || box.right < 0 || box.top > innerHeight || box.left > innerWidth) continue;
      if (el.closest(".sd-scene-overlay") || el.matches(".sd-slider-end, .sd-slider-value")) continue;
      const name = (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
      const hint = (el.getAttribute("aria-description") ?? "").trim();
      const anchor = el.matches(".sd-slider-input") ? el.closest(".sd-slider")?.querySelector(".sd-tip-anchor > .sd-slider-label") ?? null
        : el.parentElement?.classList.contains("sd-tip-anchor") ? el
        : el.querySelector(".sd-tip-anchor")?.firstElementChild ?? el.closest(".sd-tip-anchor")?.firstElementChild ?? null;
      let probe: number | null = null;
      if (anchor) {
        probe = anchor.hasAttribute("data-hint-probe") ? Number(anchor.getAttribute("data-hint-probe")) : n++;
        anchor.setAttribute("data-hint-probe", String(probe));
      }
      const disabled = (el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true" || !!el.closest("fieldset:disabled");
      found.push({ probe, name, hint, disabled });
    }
    return found;
  });
}

/** The finer settings of the windows on screen, opened. */
async function openDetails(page: Page) {
  const closed = page.locator(".sd-window details:not([open]) > summary");
  for (let i = 0; i < 4 && (await closed.count()) > 0; i++) await closed.first().click();
}

const table: { screen: string; name: string; hint: string }[] = [];
const hovered = new Set<string>();

/** Every control on screen has its sentence; each sentence not seen yet is shown on hover, whole and beside it. */
async function checkScreen(page: Page, screen: string) {
  // The pointer off every control, so that no tip is left over from the step before.
  await page.mouse.move(1, 1);
  await expect(page.locator(".sd-tip")).toHaveCount(0);
  const controls = await controlsOnScreen(page);
  expect(controls.length, `${screen}: controls on screen`).toBeGreaterThan(0);
  const problems: string[] = [];
  for (const c of controls) {
    if (!table.some((row) => row.name === c.name && row.hint === c.hint)) table.push({ screen, name: c.name, hint: c.hint });
    if (!c.hint) { problems.push(`no hint: ${c.name}`); continue; }
    if (c.probe === null) problems.push(`no tip: ${c.name}`);
    if (!/^[A-Z]/.test(c.hint) || /[.!?;:](\s|$)/.test(c.hint) || c.hint.length > 110) problems.push(`not one short sentence: ${c.hint}`);
    if (FORBIDDEN.test(c.hint)) problems.push(`forbidden word: ${c.hint}`);
    if (REPORT.test(c.hint)) problems.push(`says what was done: ${c.hint}`);
  }
  expect(problems, screen).toEqual([]);

  const viewport = page.viewportSize()!;
  for (const c of controls) {
    if (c.disabled || c.probe === null || hovered.has(c.hint)) continue;
    hovered.add(c.hint);
    const target = page.locator(`[data-hint-probe="${c.probe}"]`);
    await target.hover({ timeout: 3_000 });
    const tip = page.locator(".sd-tip");
    await expect(tip, `${screen}: tip of ${c.name}`).toHaveCount(1);
    await expect(tip, `${screen}: tip of ${c.name}`).toContainText(c.hint);
    const [tipBox, targetBox] = [(await tip.boundingBox())!, (await target.boundingBox())!];
    expect(tipBox.x, `${screen}: ${c.name} tip inside the window`).toBeGreaterThanOrEqual(0);
    expect(tipBox.y, `${screen}: ${c.name} tip inside the window`).toBeGreaterThanOrEqual(0);
    expect(tipBox.x + tipBox.width, `${screen}: ${c.name} tip inside the window`).toBeLessThanOrEqual(viewport.width);
    expect(tipBox.y + tipBox.height, `${screen}: ${c.name} tip inside the window`).toBeLessThanOrEqual(viewport.height);
    const over = tipBox.x < targetBox.x + targetBox.width - 1 && targetBox.x < tipBox.x + tipBox.width - 1
      && tipBox.y < targetBox.y + targetBox.height - 1 && targetBox.y < tipBox.y + tipBox.height - 1;
    expect(over, `${screen}: ${c.name} tip clear of the control`).toBe(false);
    await page.mouse.move(1, 1);
    await expect(tip).toHaveCount(0);
  }
}

test("every button, switch and slider says in one sentence what it does, beside it on hover", async ({ page }) => {
  test.setTimeout(480_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto("/");
  await expect(page.getByRole("button", { name: "New project", exact: true })).toBeVisible();
  await checkScreen(page, "Home");
  await page.getByRole("button", { name: "New project", exact: true }).click();
  await expect(page.getByRole("region", { name: "Project files" })).toBeVisible();
  await checkScreen(page, "Project files, empty");

  await page.goto("/");
  const portrait = await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url));
  await createCaseDesign(page, { name: "portrait.jpg", mimeType: "image/jpeg", buffer: portrait });
  await page.waitForTimeout(500);
  await checkScreen(page, "Teeth to design");
  await page.getByRole("dialog", { name: "Teeth to design" }).getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByRole("toolbar", { name: "Tools" })).toBeVisible();
  await page.waitForTimeout(800);
  await checkScreen(page, "Editor");

  // Teeth: its parts, each with its finer settings open.
  for (const part of ["Select teeth to design", "Crown library", "Arrangement", "Form", "Tooth settings"]) {
    await (await inTeeth(page, part)).click();
    await page.waitForTimeout(300);
    await openDetails(page);
    await checkScreen(page, `Teeth › ${part}`);
  }
  // The row laid by hand and the sides of 11, from Arrange, where the photographs offer them.
  for (const [tool, strip] of [["Place the row", "Place the row"], ["Mark the sides of 11", "Sides of 11"]] as const) {
    await (await inTeeth(page, "Arrangement")).click();
    const button = page.getByRole("dialog", { name: "Design parameters" }).getByRole("button", { name: tool, exact: true });
    if (!(await button.isVisible()) || (await button.isDisabled())) continue;
    await button.click();
    await expect(page.getByRole("group", { name: strip })).toBeVisible();
    await checkScreen(page, tool);
    await page.getByRole("group", { name: strip }).getByRole("button", { name: "Cancel", exact: true }).click();
  }
  await stageDone(page);

  for (const stage of ["Face", "Lips", "Gingiva", "Colour"]) {
    await page.getByRole("toolbar", { name: "Tools" }).getByRole("button", { name: stage, exact: true }).click();
    await page.waitForTimeout(300);
    await openDetails(page);
    await checkScreen(page, stage);
    await stageDone(page);
  }

  // The bottom's windows and Export.
  const display = page.getByRole("toolbar", { name: "Display" });
  for (const name of ["Layers", "View"]) {
    await display.getByRole("button", { name, exact: true }).click();
    await checkScreen(page, name);
    await display.getByRole("button", { name, exact: true }).click();
  }
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Export", exact: true })).toBeVisible();
  await checkScreen(page, "Export");
  await page.keyboard.press("Escape");

  // The project's files with their photographs, a file's menu open, and the matching of the photographs.
  await page.getByRole("button", { name: "Project files", exact: true }).click();
  const records = page.getByRole("region", { name: "Project files" });
  await expect(records.locator(".sd-case-filename")).toHaveCount(2);
  await records.locator(".sd-case-file-actions > summary").first().click();
  await checkScreen(page, "Project files");
  await records.locator(".sd-case-file-actions > summary").first().click();
  await records.getByRole("button", { name: "Align records", exact: true }).click();
  await expect(page.getByRole("region", { name: "Align records" })).toBeVisible();
  await page.waitForTimeout(500);
  await checkScreen(page, "Align records");

  expect(errors).toEqual([]);
  // One row for the controls that share a sentence on a screen (the teeth of the chart, a window's Close).
  const rows = new Map<string, { screen: string; names: string[]; hint: string }>();
  for (const row of table) {
    const key = row.screen + "\n" + row.hint;
    rows.get(key)?.names.push(row.name) ?? rows.set(key, { screen: row.screen, names: [row.name], hint: row.hint });
  }
  const lines = [...rows.values()].map((row) => `| ${row.screen} | ${row.names.join(", ").replace(/\|/g, "/")} | ${row.hint} |`);
  await writeFile(path.join(evidenceDir("control-hints"), "hints.md"),
    ["| Screen | Control | Hint |", "| --- | --- | --- |", ...lines, ""].join("\n"));
  test.info().annotations.push({ type: "hints", description: `${table.length} controls, ${hovered.size} tips shown` });
});
