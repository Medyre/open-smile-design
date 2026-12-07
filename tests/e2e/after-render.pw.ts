import { leaveTeethProposed } from "./treatmentChart";
import { detailed, openParameters, slider } from "./designParameters";
import { createCaseDesign } from "./caseDesignFixture";
import fs from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { exportRow } from "./exportMenu";
import { recordsVideo } from "./recordsVideo";
import { inTeeth, stageDone, showPortrait, libraryCard } from "./stages";
import { evidenceDir } from "./evidence";

const EVIDENCE_DIR = evidenceDir("after-render");

test("natural after render with soft mouth edge, shade/translucency, before/after split, and portrait reveal video", async ({ page, browserName }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");

  const portrait = await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url));
  await createCaseDesign(page, {
    name: "frontal-synthetic.jpg",
    mimeType: "image/jpeg",
    buffer: portrait,
  });
  await leaveTeethProposed(page);

  // Portrait-to-proposal runs automatically with zero clicks
  // The facial references stand on the portrait of the pair (the retracted photograph keeps the room).
  await showPortrait(page);
  await expect(page.locator('.sd-scene-face-line[data-origin="detected"]')).toHaveCount(5, { timeout: 15_000 });
  // The front six: a new design ends at the canines (since 2 December; premolars only when marked).
  await expect(page.locator(".sd-scene-tooth .sd-scene-stroke")).toHaveCount(6);

  // Select Natural Soft with the Light shade and Opalescent translucency
  await (await inTeeth(page, "Crown library")).click();
  const lib = page.getByRole("dialog", { name: "Crown library" });
  await (await libraryCard(lib, /Natural Soft/)).click();
  await stageDone(page);
  const colour = await openParameters(page, "Colour");
  await detailed(colour);
  await colour.getByRole("radiogroup", { name: "Shade" }).getByRole("radio", { name: "Light" }).click();
  await slider(colour, "Incisal translucency").type(74);
  await page.keyboard.press("Escape");

  // Hide guides & tooth outlines to inspect pure photorealistic After render
  const display = page.getByRole("toolbar", { name: "Display" });
  // References stand on the portrait; with the retracted photograph in the room there are none to hide.
  const references = display.getByRole("button", { name: "References", exact: true });
  if (await references.isEnabled() && await references.getAttribute("aria-pressed") === "true") await references.click();
  await display.getByRole("button", { name: "Outline", exact: true }).click();

  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCE_DIR, `after-natural-${browserName}.png`) });

  // Switch to interactive Before / After split view
  await display.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(page.getByRole("slider", { name: "Before and after", exact: true })).toBeVisible();
  await page.screenshot({ path: path.join(EVIDENCE_DIR, `before-after-split-${browserName}.png`) });

  // A short before-and-after video from the portrait, at one press: the file comes, nothing to choose first.
  if (await recordsVideo(page)) {
    const downloadPromise = page.waitForEvent("download", { timeout: 60_000 });
    await (await exportRow(page, "Download video")).click();
    // The wait names what is being made.
    await expect(page.getByRole("status").filter({ hasText: /video|before and after/i }).first()).toBeVisible();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/-before-after\.(mp4|webm)$/);
  } else {
    await page.getByRole("button", { name: "Export", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Export", exact: true }).getByRole("button", { name: "Download video" })).toHaveCount(0);
    await page.keyboard.press("Escape");
  }

  expect(errors).toEqual([]);
});
