import { leaveTeethProposed } from "./treatmentChart";
import { openParameters, slider } from "./designParameters";
import { createCaseDesign } from "./caseDesignFixture";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { exportRow } from "./exportMenu";
import { inTeeth, stageDone, showPortrait, libraryCard } from "./stages";
import { leavesPage } from "./leavesPage";
import { openDownloadedVideo, recordsVideo } from "./recordsVideo";

test("tracks a moving local clip and gives a playable before-and-after video at one press", async ({ page, context }, testInfo) => {
  const requests: URL[] = [];
  context.on("request", (request) => requests.push(new URL(request.url())));
  await page.goto("/");
  test.skip(!(await recordsVideo(page)), "this browser records no video (its window says so)");
  const portrait = await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url));
  await createCaseDesign(page, {
    name: "frontal-synthetic.jpg", mimeType: "image/jpeg", buffer: portrait,
  });
  await leaveTeethProposed(page);
  // The facial references stand on the portrait of the pair (the retracted photograph keeps the room).
  await showPortrait(page);
  await expect(page.locator('.sd-scene-face-line[data-origin="detected"]')).toHaveCount(5);
  // A well-aligned, photo-matched default can resemble the original smile.
  // Give the tracked comparison a deliberate, visible design change.
  await (await inTeeth(page, "Crown library")).click();
  const library = page.getByRole("dialog", { name: "Crown library" });
  await (await libraryCard(library, /Natural Soft/)).click();
  await stageDone(page);
  const colour = await openParameters(page, "Colour");
  await colour.getByRole("radiogroup", { name: "Shade" }).getByRole("radio", { name: "Bleach 2" }).click();
  await slider(await openParameters(page, "Arrangement"), "Row size").step(5);
  await page.keyboard.press("Escape");
  // One press, the clip chosen, and the file comes (its frames are read below from the file itself).
  const choice = page.waitForEvent("filechooser");
  const waitingDownload = page.waitForEvent("download", { timeout: 60_000 });
  await (await exportRow(page, "Video from a clip")).click();
  const input = await readFile(new URL("../../fixtures/frontal-motion.webm", import.meta.url));
  await (await choice).setFiles({ name: "frontal-motion.webm", mimeType: "video/webm", buffer: input });
  const download = await waitingDownload;
  expect(download.suggestedFilename()).toMatch(/-clip\.(mp4|webm)$/);
  const saved = testInfo.outputPath(download.suggestedFilename());
  await download.saveAs(saved);
  expect((await readFile(saved)).length).toBeGreaterThan(10000);
  const player = await openDownloadedVideo(page, await readFile(saved), download.suggestedFilename());
  await expect.poll(() => player.evaluate((video: HTMLVideoElement) => video.videoWidth)).toBe(1024);
  await expect.poll(() => player.evaluate((video: HTMLVideoElement) => video.readyState)).toBeGreaterThanOrEqual(2);

  const frames = await player.evaluate(async (video: HTMLVideoElement) => {
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d")!;
    // A seeked event can precede presentation of the newly decoded picture in
    // Firefox. Sample the actual presented frames during ordinary playback.
    const captureAt = (time: number) => new Promise<readonly [Uint8ClampedArray, Uint8ClampedArray]>((resolve, reject) => {
      let frameId: number;
      const onEnd = () => {
        video.cancelVideoFrameCallback(frameId);
        reject(new Error(`Playback ended before the frame at ${time}s`));
      };
      const onFrame: VideoFrameRequestCallback = (_, frame) => {
        if (frame.mediaTime < time) { frameId = video.requestVideoFrameCallback(onFrame); return; }
        video.removeEventListener("ended", onEnd);
        ctx.drawImage(video, 0, 0);
        const half = canvas.width / 2;
        resolve([ctx.getImageData(0, 0, half, canvas.height).data, ctx.getImageData(half, 0, half, canvas.height).data]);
      };
      video.addEventListener("ended", onEnd, {once: true});
      frameId = video.requestVideoFrameCallback(onFrame);
    });
    video.muted = true;
    const initial = captureAt(0.25);
    await video.play();
    const [first] = await initial;
    const [before, after] = await captureAt(0.95);
    video.pause();
    let motion = 0;
    let simulated = 0;
    for (let y = 290; y < 390; y++) {
      for (let x = 160; x < 370; x++) {
        const i = (y * 512 + x) * 4;
        if (Math.abs(first[i]! - before[i]!) > 25) motion++;
        if (Math.max(...[0, 1, 2].map((c) => Math.abs(before[i + c]! - after[i + c]!))) > 25) simulated++;
      }
    }
    return { motion, simulated };
  });
  expect(frames.motion).toBeGreaterThan(400);
  expect(frames.simulated).toBeGreaterThan(300);
  expect(requests.some((url) => /track\.worker/.test(url.pathname))).toBe(true);
  expect(requests.filter((url) => leavesPage(url))).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath("video-preview.png") });
});
