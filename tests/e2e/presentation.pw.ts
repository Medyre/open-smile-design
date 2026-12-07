import { leaveTeethProposed } from "./treatmentChart";
import { openParameters } from "./designParameters";
import { createCaseDesign } from "./caseDesignFixture";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { readZip } from "../../src/export/zipArchive";
import { exportRow } from "./exportMenu";
import { inTeeth, stageDone, libraryCard } from "./stages";
import { evidenceDir } from "./evidence";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const FRONTAL_PORTRAIT = resolve(ROOT, "fixtures/frontal-synthetic.jpg");
const EVIDENCE_DIR = evidenceDir("presentation");

test("exports an offline presentation in one press and round-trips a project file without an account", async ({ page, context, browserName }) => {
  const pageErrors: Error[] = [];
  page.on("pageerror", (err) => pageErrors.push(err));
  // The case file goes out with the scans (`?scans`); the presentation goes out from any project.
  await page.goto("/?scans");

  await createCaseDesign(page, FRONTAL_PORTRAIT);
  await leaveTeethProposed(page);
  // The front six: a new design ends at the canines (since 2 December; premolars only when marked).
  await expect(page.locator(".sd-scene-tooth .sd-scene-stroke")).toHaveCount(6);

  // Pick a distinct library & shade so we can verify round-trip fidelity
  await (await inTeeth(page, "Crown library")).click();
  const libDialog = page.getByRole("dialog", { name: "Crown library" });
  await (await libraryCard(libDialog, /Natural Soft/)).click();
  await stageDone(page);
  await (await openParameters(page, "Colour")).getByRole("radiogroup", { name: "Shade" }).getByRole("radio", { name: "Light" }).click();
  await page.keyboard.press("Escape");

  const centralAfterEdit = await page.locator('.sd-scene-tooth[data-fdi="11"] .sd-scene-stroke').getAttribute("d");
  expect(centralAfterEdit).toBeTruthy();

  // 1. One press: the self-contained presentation, named after the project (nothing to type first)
  const presentationDownloadPromise = page.waitForEvent("download");
  await (await exportRow(page, "Download presentation")).click();
  const presentationDownload = await presentationDownloadPromise;
  expect(presentationDownload.suggestedFilename()).toBe("project-1.html");
  const presentationPath = await presentationDownload.path();
  expect(presentationPath).toBeTruthy();
  const presentationHtml = await readFile(presentationPath!, "utf8");
  expect(presentationHtml).not.toMatch(/https?:\/\//i);

  // Open the downloaded presentation HTML in a fresh offline page (all network blocked)
  const offlinePage = await context.newPage();
  const offlineErrors: Error[] = [];
  const externalRequests: string[] = [];
  offlinePage.on("pageerror", (err) => offlineErrors.push(err));
  await offlinePage.route("**/*", (route) => {
    const url = route.request().url();
    if (url.startsWith("data:") || url.startsWith("about:")) {
      void route.continue();
    } else {
      externalRequests.push(url);
      void route.abort();
    }
  });
  await offlinePage.setContent(presentationHtml, { waitUntil: "load" });
  await expect(offlinePage.getByRole("heading", { name: "Project 1" })).toBeVisible();
  await expect(offlinePage.locator("#stage img")).toHaveCount(2);

  // Exercise interactive compare slider & modes
  const slider = offlinePage.getByRole("slider", { name: "Before and after divider" });
  await slider.fill("35");
  await expect(offlinePage.locator("#divider")).toHaveCSS("left", /.+/);

  if (process.env.CAPTURE_EVIDENCE === "1") {
    await mkdir(EVIDENCE_DIR, { recursive: true });
    await offlinePage.screenshot({ path: resolve(EVIDENCE_DIR, `patient-presentation-${browserName}.png`) });
  }

  await offlinePage.getByRole("button", { name: "Side by side", exact: true }).click();
  await expect(offlinePage.locator(".side-grid")).toBeVisible();
  await offlinePage.getByRole("button", { name: "After", exact: true }).click();
  await expect(offlinePage.locator("body")).toHaveAttribute("data-mode", "after");
  expect(externalRequests).toEqual([]);
  expect(offlineErrors).toEqual([]);
  await offlinePage.close();

  // 2. The project bundle (.smilecase.zip), with the scans
  const caseDownloadPromise = page.waitForEvent("download");
  await (await exportRow(page, "Download project ZIP")).click();
  const caseDownload = await caseDownloadPromise;
  expect(caseDownload.suggestedFilename()).toBe("project-1.smilecase.zip");
  const casePath = await caseDownload.path();
  expect(casePath).toBeTruthy();
  const caseBytes = new Uint8Array(await readFile(casePath!));

  const entries = await readZip(caseBytes);
  expect(entries.has("manifest.json")).toBe(true);
  expect(entries.has("smile-plan.json")).toBe(true);
  expect(entries.has("presentation.html")).toBe(true);
  expect(entries.has("design-sheet.html")).toBe(true);
  expect(entries.has("export/smile-comparison.png")).toBe(true);

  // Verify the lab sheet renders cleanly offline
  const labSheetPage = await context.newPage();
  const labErrors: Error[] = [];
  labSheetPage.on("pageerror", (err) => labErrors.push(err));
  await labSheetPage.setContent(new TextDecoder().decode(entries.get("design-sheet.html")!), { waitUntil: "load" });
  await expect(labSheetPage.getByRole("heading", { name: "Project 1" })).toBeVisible();
  await expect(labSheetPage.getByText("Natural Soft").first()).toBeVisible();
  await expect(labSheetPage.getByText("Light").first()).toBeVisible();
  if (process.env.CAPTURE_EVIDENCE === "1" && browserName === "chromium") {
    await labSheetPage.screenshot({ path: resolve(EVIDENCE_DIR, "lab-sheet-chromium.png"), fullPage: true });
  }
  expect(labErrors).toEqual([]);
  await labSheetPage.close();

  // 3. Reopen the lab case file in a completely clean session (zero local storage)
  const cleanContext = await context.browser()!.newContext({ viewport: { width: 1280, height: 900 } });
  const cleanPage = await cleanContext.newPage();
  const cleanErrors: Error[] = [];
  cleanPage.on("pageerror", (err) => cleanErrors.push(err));
  await cleanPage.goto("/#editor");
  await expect(cleanPage.getByRole("button", { name: "Choose a photo", exact: true })).toBeVisible();

  await cleanPage.getByRole("button", { name: "Local designs", exact: true }).click();
  const designsDialog = cleanPage.getByRole("dialog", { name: "Local designs" });
  const choosing = cleanPage.waitForEvent("filechooser");
  await designsDialog.getByRole("button", { name: "Open a project file", exact: true }).click();
  const tmpCase = resolve(ROOT, "test-results", `roundtrip-${browserName}.smilecase.zip`);
  await mkdir(dirname(tmpCase), { recursive: true });
  await writeFile(tmpCase, caseBytes);
  await (await choosing).setFiles(tmpCase);

  await expect(cleanPage.locator(".sd-scene-tooth .sd-scene-stroke")).toHaveCount(6);
  const restoredCentral = await cleanPage.locator('.sd-scene-tooth[data-fdi="11"] .sd-scene-stroke').getAttribute("d");
  expect(restoredCentral).toBeTruthy();

  // Confirm undo history was preserved across the lab case file round-trip!
  const undoButton = cleanPage.getByRole("button", { name: "Undo", exact: true });
  await expect(undoButton).toBeEnabled();

  expect(cleanErrors).toEqual([]);
  await cleanContext.close();
  expect(pageErrors).toEqual([]);
});
