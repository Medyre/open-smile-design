import { leaveTeethProposed } from "./treatmentChart";
import { createCaseDesign } from "./caseDesignFixture";
import fs from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { exportRow } from "./exportMenu";
import { evidenceDir } from "./evidence";
import { showPortrait } from "./stages";

const EVIDENCE_DIR = evidenceDir("after-v2");

test("default natural after render with gingiva, closed contacts, photo-matched enamel, and before/after export", async ({
  page,
  browserName,
}) => {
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

  // Portrait-to-proposal runs automatically with zero clicks using the default natural library
  // The facial references stand on the portrait of the pair (the retracted photograph keeps the room).
  await showPortrait(page);
  await expect(page.locator('.sd-scene-face-line[data-origin="detected"]')).toHaveCount(5, { timeout: 15_000 });
  // The front six: a new design ends at the canines (since 2 December; premolars only when marked).
  await expect(page.locator(".sd-scene-tooth .sd-scene-stroke")).toHaveCount(6);

  // Wait for natural STL crowns to render on the canvas
  await page.waitForTimeout(800);

  const proposalDir = evidenceDir("B");
  fs.mkdirSync(proposalDir, { recursive: true });
  await page.screenshot({ path: path.join(proposalDir, `proposal-${browserName}.png`) });

  const display = page.getByRole("toolbar", { name: "Display" });
  // References stand on the portrait; with the retracted photograph in the room there are none to hide.
  const references = display.getByRole("button", { name: "References", exact: true });
  if (await references.isEnabled() && await references.getAttribute("aria-pressed") === "true") await references.click();
  await display.getByRole("button", { name: "Outline", exact: true }).click();
  const after = display.getByRole("button", { name: "After", exact: true });
  if (await after.getAttribute("aria-pressed") !== "true") await after.click();
  await expect(after).toHaveAttribute("aria-pressed", "true");

  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCE_DIR, `after-${browserName}.png`) });

  // Capture interactive Before/After split view
  await display.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(page.getByRole("slider", { name: "Before and after", exact: true })).toBeVisible();
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(EVIDENCE_DIR, `before-after-split-${browserName}.png`) });

  // Export the side-by-side Before / After comparison PNG
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    (await exportRow(page, "Download before and after")).click(),
  ]);
  const target = path.join(EVIDENCE_DIR, `before-after-${browserName}.png`);
  await download.saveAs(target);
  expect(fs.statSync(target).size).toBeGreaterThan(20_000);
  // Keep a native-pixel crop of the same publishable portrait for close review.
  const { crop, lipChange, crownChange } = await page.evaluate(async (encoded) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))], { type: "image/png" }));
    const canvas = document.createElement("canvas");
    const width = 340, height = 160;
    canvas.width = width * 2;
    canvas.height = height;
    const ctx = canvas.getContext("2d")!;
    const halfWidth = bitmap.width / 2;
    const title = Math.max(24, Math.round(bitmap.width / 36));
    for (const half of [0, 1]) {
      ctx.drawImage(bitmap, half * halfWidth + 345, title + 585, width, height, half * width, 0, width, height);
    }
    const crop = canvas.toDataURL("image/png").split(",")[1]!;
    // The second image in this project is a detail of the same photograph
    // (mouthCrop). Both lips are still present. The canine tips used to fall
    // over the lower lip in this row of the export alone.
    const detailHeight = Math.round(halfWidth * height / width);
    canvas.width = bitmap.width;
    canvas.height = detailHeight;
    ctx.drawImage(bitmap, 0, detailHeight - bitmap.height);
    bitmap.close();
    const change = (x: number, y: number, w: number, h: number) => {
      const part = (dx: number) => ctx.getImageData(dx + x, y, w, h).data;
      const left = part(0), right = part(halfWidth);
      let sum = 0;
      for (let i = 0; i < left.length; i++) sum += Math.abs(right[i]! - left[i]!);
      return sum / (w * h);
    };
    return { crop, lipChange: Math.max(change(341, 281, 16, 8), change(736, 286, 16, 8)),
      crownChange: change(416, 204, 42, 35) };
  }, (await readFile(target)).toString("base64"));
  expect(lipChange, "lower lip under both canine tips").toBeLessThan(3);
  expect(crownChange, "enamel within the lip opening").toBeGreaterThan(4);
  const closeUpDir = evidenceDir("C");
  fs.mkdirSync(closeUpDir, { recursive: true });
  fs.writeFileSync(path.join(closeUpDir, `mouth-${browserName}.png`), Buffer.from(crop, "base64"));

  expect(errors).toEqual([]);
});
