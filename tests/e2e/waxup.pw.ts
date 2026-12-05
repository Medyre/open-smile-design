import { shownCamera } from "./photoSpace";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { makeSharedFrameSetup, makeWaxupSetup } from "../../fixtures/waxupSetup";
import { projectSourceToPhoto } from "../../src/core/frames";
import { parseScan } from "../../src/scan";
import { fitCamera, toScreen } from "../../src/scene/camera";
import { DEFAULT_SCAN_CAMERA, projectScanPoint, scanView } from "../../src/scene/scanCamera";
import { chooseTreatment } from "./treatmentChart";
import { inTeeth } from "./stages";
import { saveAndReopen } from "./workFile";
import { exportRow } from "./exportMenu";
import { leavesPage } from "./leavesPage";
import { openDownloadedVideo, recordsVideo } from "./recordsVideo";

test("registers a finished wax-up, uses it in still and motion comparison, and restores the project", async ({ page, context }, testInfo) => {
  const sourcePhoto = await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url));
  const liveClip = await readFile(new URL("../../fixtures/frontal-motion.webm", import.meta.url));
  const trial = makeWaxupSetup(1024, 1024);
  const referenceMesh = parseScan(new TextEncoder().encode(trial.obj).buffer, "reference.obj");
  const waxupMesh = parseScan(trial.waxup.slice(0), "trial.stl");
  let external = 0;
  context.on("request", (request) => {
    const url = new URL(request.url());
    if (leavesPage(url)) external++;
  });

  await page.goto("/?scans#editor");
  await page.locator('input[accept^="image/"]').setInputFiles({
    name: "synthetic-portrait.jpg", mimeType: "image/jpeg", buffer: sourcePhoto,
  });
  // This case covers the complete upper 15–25 design, including both premolars per side. A new design is the
  // front six (since 2 December the premolars stay the person's own until marked): they are marked here.
  await chooseTreatment(page, async (chart) => {
    await chart.getByRole("group", { name: "Upper arch" }).getByRole("button", { name: "5–5", exact: true }).click();
    for (const fdi of [14, 15, 24, 25]) {
      await expect(chart.getByRole("button", { name: `Include FDI ${fdi}`, exact: true })).toHaveAttribute("aria-pressed", "true");
    }
  });
  const photo = page.getByRole("group", { name: "Photo", exact: true });
  await expect(photo).toBeVisible();
  // The wax-up stands for the design while it is shown. Select keeps at least one tooth to design, so the review
  // keeps only the premolars, apart from the wax-up's six front crowns: over the centrals any change in the after
  // picture or the video is the wax-up's, and a fall back to the design (or to a design generated for the gap)
  // would leave them as the photograph has them.
  await (await inTeeth(page, "Select teeth to design")).click();
  const select = page.getByRole("dialog", { name: "Teeth to design" });
  for (const fdi of [14, 13, 12, 11, 21, 22, 23, 24]) await select.getByRole("button", { name: `Include FDI ${fdi}`, exact: true }).click();
  await expect(select.locator('.sd-treatment-scope__tooth[aria-pressed="true"]')).toHaveCount(2);
  await select.getByRole("button", { name: "Done", exact: true }).click();
  await expect(select).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(photo.locator(".sd-scene-tooth:not(.is-kept)")).toHaveCount(2);
  await page.getByRole("button", { name: "Add scan", exact: true }).click();
  const scanFile = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Choose STL, PLY or OBJ", exact: true }).click();
  await (await scanFile).setFiles({ name: "reference.obj", mimeType: "text/plain", buffer: Buffer.from(trial.obj) });
  const scan = page.getByRole("group", { name: "Upper scan", exact: true });
  await expect(scan).toHaveAttribute("data-renderer", "ready");
  await page.getByRole("button", { name: "Align photo and scan", exact: true }).click();
  const photoAlignment = page.getByRole("group", { name: "Scan alignment", exact: true });
  for (const { source } of trial.pairs) {
    const rect = (await scan.boundingBox())!;
    const size = { w: rect.width, h: rect.height };
    await scan.click({ position: projectScanPoint(source, referenceMesh.bounds, scanView(DEFAULT_SCAN_CAMERA, size), size)! });
    await expect(photoAlignment.getByRole("status")).toHaveText("Mark the matching point on the photo");
    const photoRect = (await photo.boundingBox())!;
    const camera = await shownCamera(photo);
    await photo.click({ position: toScreen(camera, projectSourceToPhoto(trial.camera, source)) });
  }
  await photoAlignment.getByRole("button", { name: "Fit alignment" }).click();
  await page.getByRole("dialog", { name: "Scan alignment" }).getByRole("button", { name: "Done", exact: true }).click();
  await page.getByRole("button", { name: "Overlay", exact: true }).click();

  await page.getByRole("button", { name: "Add wax-up", exact: true }).click();
  const waxupFile = page.waitForEvent("filechooser");
  await page.getByRole("dialog", { name: "Wax-up" }).getByRole("button", { name: "Choose STL, PLY or OBJ" }).click();
  await (await waxupFile).setFiles({ name: "trial.stl", mimeType: "model/stl", buffer: Buffer.from(trial.waxup) });
  const raw = page.getByRole("group", { name: "Original wax-up", exact: true });
  await expect(raw).toHaveAttribute("data-renderer", "ready");
  const options = page.getByRole("dialog", { name: "Wax-up", exact: true });
  await expect(options.getByText("Checking shared coordinates", { exact: true })).toBeHidden();
  await expect(options.getByText("Matching surface points suggest shared coordinates.", { exact: true })).toHaveCount(0);
  await options.getByRole("button", { name: "Mark matching points" }).click();
  const waxupAlignment = page.getByRole("group", { name: "Wax-up alignment", exact: true });
  for (const pair of trial.pairs.slice(0, 4)) {
    const rawRect = (await raw.boundingBox())!;
    const rawSize = { w: rawRect.width, h: rawRect.height };
    await raw.click({ position: projectScanPoint(pair.waxup, waxupMesh.bounds, scanView(DEFAULT_SCAN_CAMERA, rawSize), rawSize)! });
    await expect(waxupAlignment.getByRole("status")).toHaveText("Mark the same point on the original scan");
    const scanRect = (await scan.boundingBox())!;
    const scanSize = { w: scanRect.width, h: scanRect.height };
    await scan.click({ position: projectScanPoint(pair.source, referenceMesh.bounds, scanView(DEFAULT_SCAN_CAMERA, scanSize), scanSize)! });
    await expect(waxupAlignment.getByRole("status")).toHaveText("Mark a point on the wax-up");
  }
  await waxupAlignment.getByRole("button", { name: "Fit wax-up" }).click();
  await expect(options).toBeVisible();
  expect(Number.parseFloat((await options.locator("dd").first().textContent())!)).toBeLessThan(0.2);
  const exporting = page.waitForEvent("download");
  await options.getByRole("button", { name: "Download aligned wax-up" }).click();
  const stl = await exporting;
  const alignedPath = testInfo.outputPath("aligned-wax-up.stl");
  await stl.saveAs(alignedPath);
  const aligned = parseScan(Uint8Array.from(await readFile(alignedPath)).buffer, "aligned.stl");
  expect(aligned.bounds.center.x - waxupMesh.bounds.center.x).toBeCloseTo(trial.offset.x, 0);
  expect(aligned.bounds.center.y - waxupMesh.bounds.center.y).toBeCloseTo(trial.offset.y, 0);
  expect(aligned.bounds.center.z - waxupMesh.bounds.center.z).toBeCloseTo(trial.offset.z, 0);
  await page.keyboard.press("Escape");

  const bottom = page.getByRole("toolbar", { name: "Display" });
  const original = bottom.getByRole("button", { name: "Original", exact: true });
  await expect(original).toHaveAttribute("aria-pressed", "true");
  await original.click();
  await expect(original).toHaveAttribute("aria-pressed", "false");
  await scan.screenshot({ path: testInfo.outputPath("waxup-3d.png") });
  await bottom.getByRole("button", { name: "Scan", exact: true }).click();
  await expect(photo).toBeVisible();
  // The video is offered where the browser records one (WebKit on Linux does not).
  if (await recordsVideo(page)) await expect((await exportRow(page, "Download video"))).toBeVisible();
  await bottom.getByRole("button", { name: "References", exact: true }).click();
  await expect(bottom.getByRole("button", { name: "Outline", exact: true })).toBeDisabled();
  await bottom.getByRole("button", { name: "Compare", exact: true }).click();
  await photo.screenshot({ path: testInfo.outputPath("waxup-portrait.png") });

  const savingPreview = page.waitForEvent("download");
  await (await exportRow(page, "Download before and after")).click();
  const picture = await savingPreview;
  const pngPath = testInfo.outputPath("waxup-comparison.png");
  await picture.saveAs(pngPath);
  const difference = await page.evaluate(async ([data, headOf]) => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: "image/png" }));
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(image, 0, 0);
    const w = image.width / 2;
    let mouth = 0;
    let outside = 0;
    let centrals = 0;
    // Under the band that names Before and After.
    const head = Math.max(24, Math.round(image.width / headOf)), height = image.height - head;
    const a = ctx.getImageData(0, head, w, height).data;
    const b = ctx.getImageData(w, head, w, height).data;
    for (let index = 0; index < a.length; index += 4) {
      if (a[index] === b[index] && a[index + 1] === b[index + 1] && a[index + 2] === b[index + 2]) continue;
      const x = (index / 4) % w;
      const y = Math.floor(index / 4 / w);
      if (x >= w * 0.36 && x < w * 0.68 && y > height * 0.595 && y < height * 0.71) mouth++;
      else outside++;
      // Over the wax-up's centrals, where no tooth of the design stands.
      if (x >= w * 0.47 && x < w * 0.55 && y > height * 0.6 && y < height * 0.66) centrals++;
    }
    return { mouth, outside, centrals };
  }, [(await readFile(pngPath)).toString("base64"), 36] as const);
  expect(difference.mouth).toBeGreaterThan(250);
  expect(difference.outside).toBe(0);
  expect(difference.centrals).toBeGreaterThan(250);

  if (!(await recordsVideo(page))) {
    // A browser that records no video offers none: no row that would answer with a refusal.
    await page.getByRole("button", { name: "Export", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Export", exact: true }).getByRole("button", { name: "Video from a clip" })).toHaveCount(0);
  } else {
    // One press and the clip chosen: the file comes.
    const videoFile = page.waitForEvent("filechooser");
    const downloadVideo = page.waitForEvent("download", { timeout: 60_000 });
    await (await exportRow(page, "Video from a clip")).click();
    await (await videoFile).setFiles({ name: "synthetic-motion.webm", mimeType: "video/webm", buffer: liveClip });
    const clip = await downloadVideo;
    const saved = testInfo.outputPath(clip.suggestedFilename());
    await clip.saveAs(saved);
    const player = await openDownloadedVideo(page, await readFile(saved), clip.suggestedFilename());
    // A video, before and after side by side at the clip's size (512 square), as long as the clip (1.58 s).
    await expect.poll(() => player.evaluate((video: HTMLVideoElement) => [video.videoWidth, video.videoHeight]), { timeout: 15_000 }).toEqual([1024, 512]);
    const seconds = await player.evaluate(async (video: HTMLVideoElement) => {
      // A recorded file may carry no duration until it is read to its end.
      if (!Number.isFinite(video.duration)) {
        const known = new Promise<void>((resolve) => video.addEventListener("durationchange", () => { if (Number.isFinite(video.duration)) resolve(); }));
        const there = new Promise<void>((resolve) => video.addEventListener("seeked", () => resolve(), { once: true }));
        video.currentTime = 1e6;
        await Promise.all([known, there]);
      }
      return video.duration;
    });
    expect(seconds).toBeGreaterThan(1.1);
    expect(seconds).toBeLessThan(2.4);
    const previewPixels = await player.evaluate(async (video: HTMLVideoElement) => {
      const reached = new Promise<void>((resolve) => video.addEventListener("seeked", () => resolve(), { once: true }));
      video.currentTime = 0.8;
      await reached;
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(video, 0, 0);
      // A pixel changed in any channel: the wax-up's crowns are whiter than the teeth, more in blue than in red.
      const changed = (x: number, y: number, w: number, h: number) => {
        const before = ctx.getImageData(x, y, w, h).data;
        const after = ctx.getImageData(x + video.videoWidth / 2, y, w, h).data;
        let n = 0;
        for (let i = 0; i < before.length; i += 4) {
          if (Math.max(Math.abs(before[i]! - after[i]!), Math.abs(before[i + 1]! - after[i + 1]!), Math.abs(before[i + 2]! - after[i + 2]!)) > 20) n++;
        }
        return n;
      };
      // The mouth, the wax-up's centrals in it (no tooth of the design there), and the eyes, which the after leaves.
      return { mouth: changed(140, 290, 240, 95), centrals: changed(235, 300, 55, 45), eyes: changed(160, 180, 200, 40) };
    });
    expect(previewPixels.mouth).toBeGreaterThan(250);
    expect(previewPixels.centrals).toBeGreaterThan(250);
    // Before and after are one frame of the clip: a face that moved between them would differ everywhere.
    expect(previewPixels.eyes).toBeLessThan(20);
  }
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Local designs", exact: true }).click();
  const designs = page.getByRole("dialog", { name: "Local designs", exact: true });
  await designs.getByRole("textbox", { name: "Design name" }).fill("Wax-up review");
  await designs.getByRole("button", { name: "Save a copy" }).click();
  await expect(designs.getByRole("button", { name: "Wax-up review", exact: true })).toBeVisible();
  await saveAndReopen(page);
  await expect(page.getByRole("button", { name: "Show wax-up", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Wax-up settings", exact: true }).click();
  await expect(options.getByRole("button", { name: "Edit matching points", exact: true })).toBeVisible();
  await expect(options.getByRole("button", { name: "Download aligned wax-up", exact: true })).toBeVisible();
  expect(external).toBe(0);
});

test("checks for shared scan coordinates and keeps the wax-up in that frame when accepted", async ({ page }, testInfo) => {
  const fixture = makeSharedFrameSetup();
  await page.goto("/?scans#editor");
  await page.getByRole("button", { name: "Add scan", exact: true }).click();
  const reference = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Choose STL, PLY or OBJ", exact: true }).click();
  await (await reference).setFiles({ name: "scan.stl", mimeType: "model/stl", buffer: Buffer.from(fixture.scan) });
  const scan = page.getByRole("group", { name: "Upper scan", exact: true });
  await expect(scan).toHaveAttribute("data-renderer", "ready");

  await page.getByRole("button", { name: "Add wax-up", exact: true }).click();
  const choosing = page.waitForEvent("filechooser");
  const settings = page.getByRole("dialog", { name: "Wax-up", exact: true });
  await settings.getByRole("button", { name: "Choose STL, PLY or OBJ", exact: true }).click();
  await (await choosing).setFiles({ name: "setup.stl", mimeType: "model/stl", buffer: Buffer.from(fixture.waxup) });
  await expect(settings.getByRole("status")).toHaveText("Matching surface points suggest shared coordinates.");
  await settings.getByRole("button", { name: "Use the scan's coordinates", exact: true }).click();
  await expect(scan).toHaveAttribute("data-renderer", "ready");
  await page.getByRole("button", { name: "Wax-up settings", exact: true }).click();
  const saving = page.waitForEvent("download");
  await settings.getByRole("button", { name: "Download aligned wax-up" }).click();
  const exported = await saving;
  const filename = testInfo.outputPath("shared-frame-export.stl");
  await exported.saveAs(filename);
  expect((await readFile(filename)).equals(Buffer.from(fixture.waxup))).toBe(true);
});
