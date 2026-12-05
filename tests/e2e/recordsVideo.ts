import type { Page } from "@playwright/test";

/** The browser can record video from a canvas (the Linux WebKit of the test runner has no MediaRecorder; Safari has). */
export const recordsVideo = (page: Page) =>
  page.evaluate(() => typeof MediaRecorder !== "undefined" && typeof HTMLCanvasElement.prototype.captureStream === "function");

/**
 * A video the Export window gave as a file, opened in the page as a muted `<video>` for its frames to be read (the
 * page has no window of its own for it).
 */
export async function openDownloadedVideo(page: Page, bytes: Buffer, name: string) {
  await page.evaluate(([data, type]) => {
    const old = document.getElementById("sd-test-video");
    old?.remove();
    const video = document.createElement("video");
    video.id = "sd-test-video";
    video.muted = true;
    video.playsInline = true;
    video.src = URL.createObjectURL(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type }));
    video.style.cssText = "position:fixed;left:0;top:0;width:64px;height:40px;opacity:0.01;pointer-events:none";
    document.body.append(video);
  }, [bytes.toString("base64"), name.endsWith(".mp4") ? "video/mp4" : "video/webm"] as const);
  return page.locator("#sd-test-video");
}
