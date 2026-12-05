import type { WaxupLayer } from "../waxup/projection";
import type { ViewPlan } from "../core/view";
import { createFaceTrack } from "../face/track";
import { loadPhoto, paintScene, scenePalette, type Palette, type PhotoImage } from "../scene/paint";
import { guidesAt, motionTransform, retargetSmile, type MotionSample } from "./motion";

export const VIDEO_ACCEPT = "video/mp4,video/webm,video/quicktime,.mov,.mp4,.webm";
export const MAX_VIDEO_SECONDS = 15;
const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
const FRAME_EDGE = 640;
const SAMPLE_FPS = 8;
const OUTPUT_FPS = 24;

function videoReady(video: HTMLVideoElement, event: "loadeddata" | "seeked", signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const clean = () => {
      clearTimeout(timeout);
      video.removeEventListener(event, ready);
      video.removeEventListener("error", fail);
      signal.removeEventListener("abort", abort);
    };
    const ready = () => { clean(); resolve(); };
    const fail = () => { clean(); reject(new Error("This video could not be decoded.")); };
    const abort = () => { clean(); reject(signal.reason); };
    const timeout = window.setTimeout(fail, 12_000);
    video.addEventListener(event, ready, { once: true });
    video.addEventListener("error", fail, { once: true });
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
  });
}

function seek(video: HTMLVideoElement, time: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  if (Math.abs(video.currentTime - time) < 0.001 && !video.seeking) return Promise.resolve();
  const seeking = videoReady(video, "seeked", signal);
  video.currentTime = time;
  return seeking;
}

async function trackSamples(video: HTMLVideoElement, w: number, h: number, signal: AbortSignal) {
  const tracker = createFaceTrack(signal);
  try {
    await tracker.start();
    const samples: MotionSample[] = [];
    const lastTime = Math.max(0, video.duration - 0.05);
    for (let i = 0; i <= Math.ceil(lastTime * SAMPLE_FPS); i++) {
      const time = Math.min(i / SAMPLE_FPS, lastTime);
      await seek(video, time, signal);
      const bitmap = await createImageBitmap(video, { resizeWidth: w, resizeHeight: h });
      const face = await tracker.track(bitmap, time * 1000, video.videoWidth, video.videoHeight);
      samples.push({ time, face });
    }
    return samples;
  } finally {
    tracker.close();
  }
}

/**
 * The clip recorded frame by frame: every frame of the output is first sought in the clip and painted, at whatever
 * pace the computer paints, and kept as a picture; the pictures are then laid on the recorded canvas at the clip's
 * own rate. Painted while the clip played in real time instead, a computer slower than the clip left the file a few
 * frames far apart (at worst one). (A recorder paused while each frame is painted would need no pictures kept, but
 * Firefox then records older frames again.)
 */
async function encodeVideo(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  paint: (time: number) => void,
  signal: AbortSignal,
): Promise<Blob> {
  const mime = ["video/mp4", "video/webm;codecs=vp8", "video/webm"].find((kind) => MediaRecorder.isTypeSupported(kind));
  if (!mime) throw new Error("This browser cannot record a comparison video.");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("The browser could not open a video canvas.");
  const count = Math.max(1, Math.round(video.duration * OUTPUT_FPS));
  const pictures: Blob[] = [];
  for (let i = 0; i < count; i++) {
    signal.throwIfAborted();
    const time = Math.min(i / OUTPUT_FPS, video.duration);
    await seek(video, time, signal);
    paint(time);
    pictures.push(await new Promise<Blob>((resolve, reject) => canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("The comparison video could not be encoded."))), "image/jpeg", 0.95)));
  }

  const stream = canvas.captureStream(OUTPUT_FPS);
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 3_000_000 });
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop());
    throw error;
  }
  const parts: Blob[] = [];
  let failed = false;
  recorder.ondataavailable = (event) => { if (event.data.size) parts.push(event.data); };
  recorder.onerror = () => { failed = true; };
  const stopped = new Promise<void>((resolve) => { recorder.onstop = () => resolve(); });
  const until = (at: number) => new Promise<void>((resolve) => window.setTimeout(resolve, Math.max(0, at - performance.now())));
  try {
    let next = createImageBitmap(pictures[0]!);
    const first = await next;
    ctx.drawImage(first, 0, 0);
    first.close();
    const started = new Promise<void>((resolve) => { recorder.onstart = () => resolve(); });
    recorder.start(1000);
    await started;
    const t0 = performance.now();
    for (let i = 1; i <= count; i++) {
      signal.throwIfAborted();
      if (failed) throw new Error("The comparison video could not be encoded.");
      if (i < count) next = createImageBitmap(pictures[i]!);
      const picture = i < count ? await next : null;
      await until(t0 + (i * 1000) / OUTPUT_FPS);
      if (!picture) break;
      ctx.drawImage(picture, 0, 0);
      picture.close();
    }
    recorder.stop();
    await stopped;
    if (failed || parts.length === 0) throw new Error("The comparison video could not be encoded.");
    return new Blob(parts, { type: recorder.mimeType || mime });
  } finally {
    if (recorder.state !== "inactive") recorder.stop();
    stream.getTracks().forEach((track) => track.stop());
  }
}

function compositor(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  layer: HTMLCanvasElement,
  plan: ViewPlan,
  samples: readonly MotionSample[],
  palette: Palette,
  w: number,
  h: number,
  waxup?: WaxupLayer,
) {
  const ctx = canvas.getContext("2d");
  // A playing video can show its next frame between two draws of one paint (Chromium does): each frame is taken
  // once, and the before, the after and the design's light are all drawn from that one picture.
  const still = document.createElement("canvas");
  still.width = video.videoWidth;
  still.height = video.videoHeight;
  const stillCtx = still.getContext("2d");
  if (!ctx || !stillCtx) throw new Error("The browser could not open a video canvas.");
  const image: PhotoImage = { w: video.videoWidth, h: video.videoHeight, levels: [still] };
  const scale = Math.min(w / image.w, h / image.h);
  return (time: number) => {
    stillCtx.drawImage(video, 0, 0);
    const guides = guidesAt(samples, time);
    const transform = waxup && guides ? motionTransform(plan, guides) : null;
    const fitted = guides
      ? waxup
        ? transform && { ...plan, mouthOpening: guides.mouthOpening }
        : retargetSmile(plan, guides)
      : null;
    ctx.save();
    ctx.beginPath();
    ctx.rect(w, 0, w, h);
    ctx.clip();
    paintScene({
      ctx, layer, image, palette, plan: fitted ?? plan,
      dpr: 1, view: { w: 2 * w, h }, cam: { x: w, y: 0, s: scale }, after: fitted !== null, split: null,
      waxup: waxup ? (transform ? { layer: waxup, outputFromUpright: transform } : null) : undefined,
    });
    ctx.restore();
    ctx.drawImage(still, 0, 0, image.w * scale, image.h * scale);
  };
}

export async function comparisonVideo(
  file: File,
  plan: ViewPlan,
  theme: HTMLElement,
  signal: AbortSignal,
  onStep: (label: string) => void,
  waxup?: WaxupLayer,
): Promise<Blob> {
  if (!plan.photo || (!waxup && !plan.teeth.some((tooth) => tooth.state !== "kept"))) throw new Error("Finish a smile design first.");
  if (!file.size || file.size > MAX_VIDEO_BYTES) throw new Error("Choose a video smaller than 100 MB.");
  if (typeof MediaRecorder === "undefined" || !HTMLCanvasElement.prototype.captureStream) {
    throw new Error("This browser cannot record a comparison video.");
  }
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  const canvas = document.createElement("canvas");
  const layer = document.createElement("canvas");
  video.preload = "auto";
  video.muted = true;
  video.playsInline = true;
  try {
    const ready = videoReady(video, "loadeddata", signal);
    video.src = url;
    await ready;
    if (!Number.isFinite(video.duration) || video.duration < 0.5 || video.duration > MAX_VIDEO_SECONDS) {
      throw new Error("Choose a clip between half a second and 15 seconds.");
    }
    const sourcePixels = video.videoWidth * video.videoHeight;
    if (!sourcePixels || sourcePixels > 4096 * 2304) throw new Error("Choose a video up to 4K.");
    const down = Math.min(1, FRAME_EDGE / Math.max(video.videoWidth, video.videoHeight));
    const w = Math.max(2, 2 * Math.floor(video.videoWidth * down / 2));
    const h = Math.max(2, 2 * Math.floor(video.videoHeight * down / 2));
    canvas.width = 2 * w;
    canvas.height = h;

    onStep("Tracking the smile");
    const samples = await trackSamples(video, w, h, signal);
    if (samples.filter((sample) => !!sample.face).length < Math.min(3, samples.length)) {
      throw new Error("The smile could not be tracked. Choose a frontal clip with the teeth visible.");
    }
    const visible = samples.find((sample) => sample.face)?.face;
    if (!visible || !motionTransform(plan, visible)) throw new Error("The design needs valid eye and lip guides.");

    await seek(video, 0, signal);
    onStep("Rendering the comparison");
    return await encodeVideo(video, canvas, compositor(video, canvas, layer, plan, samples, scenePalette(theme), w, h, waxup), signal);
  } finally {
    video.pause();
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
    layer.width = layer.height = canvas.width = canvas.height = 0;
  }
}

const REVEAL_MAX_EDGE = 720;
export const REVEAL_DURATION_MS = 3200;

function easeInOut(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 0.5 - 0.5 * Math.cos(Math.PI * c);
}

/**
 * Split position in [0, 1] across a portrait before/after reveal clip:
 * 0.00–0.16 hold Before (1.0), 0.16–0.56 wipe to After (0.0),
 * 0.56–0.80 hold After (0.0), 0.80–1.00 sweep back to 50/50 split (0.5).
 */
export function revealSplitAt(progress: number): number {
  const p = Math.max(0, Math.min(1, progress));
  if (p <= 0.16) return 1;
  if (p <= 0.56) return 1 - easeInOut((p - 0.16) / 0.40);
  if (p <= 0.80) return 0;
  return 0.5 * easeInOut((p - 0.80) / 0.20);
}

export function pickSupportedVideoMime(): string | null {
  if (typeof MediaRecorder === "undefined" || !HTMLCanvasElement.prototype.captureStream) return null;
  return ["video/mp4", "video/webm;codecs=vp8", "video/webm"].find((kind) => {
    try {
      return MediaRecorder.isTypeSupported(kind);
    } catch {
      return false;
    }
  }) ?? null;
}

export type PortraitRevealSurfaces = {
  readonly before: HTMLCanvasElement;
  readonly after: HTMLCanvasElement;
  readonly width: number;
  readonly height: number;
  readonly dispose: () => void;
};

export async function renderPortraitRevealSurfaces(
  plan: ViewPlan,
  theme: HTMLElement,
  waxup?: WaxupLayer,
): Promise<PortraitRevealSurfaces> {
  if (!plan.photo || (!waxup && !plan.teeth.some((tooth) => tooth.state !== "kept"))) {
    throw new Error("Finish a smile design first.");
  }
  const image = await loadPhoto(plan.photo.url, false);
  const scale = Math.min(1, REVEAL_MAX_EDGE / Math.max(image.w, image.h));
  const width = Math.max(2, 2 * Math.floor((image.w * scale) / 2));
  const height = Math.max(2, 2 * Math.floor((image.h * scale) / 2));

  const before = document.createElement("canvas");
  const after = document.createElement("canvas");
  const layer = document.createElement("canvas");
  before.width = after.width = width;
  before.height = after.height = height;

  try {
    const bCtx = before.getContext("2d");
    const aCtx = after.getContext("2d");
    if (!bCtx || !aCtx) throw new Error("The browser could not open a video canvas.");
    bCtx.imageSmoothingEnabled = true;
    bCtx.imageSmoothingQuality = "high";
    bCtx.drawImage(image.levels[0]!, 0, 0, width, height);

    paintScene({
      ctx: aCtx,
      layer,
      dpr: 1,
      view: { w: width, h: height },
      cam: { s: width / image.w, x: 0, y: 0 },
      image,
      plan,
      after: true,
      split: null,
      palette: scenePalette(theme),
      waxup: waxup && { layer: waxup },
    });
  } finally {
    layer.width = layer.height = 0;
  }

  return {
    before,
    after,
    width,
    height,
    dispose: () => {
      before.width = before.height = 0;
      after.width = after.height = 0;
    },
  };
}

function drawBadge(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, align: "left" | "right", alpha: number) {
  if (alpha <= 0.02) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = "600 13px system-ui, -apple-system, sans-serif";
  const padX = 10;
  const h = 24;
  const w = Math.ceil(ctx.measureText(text).width) + padX * 2;
  const rx = align === "right" ? x - w : x;
  ctx.fillStyle = "rgba(28, 12, 20, 0.72)";
  ctx.beginPath();
  ctx.roundRect(rx, y, w, h, 999);
  ctx.fill();
  ctx.fillStyle = "#f4ebee";
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.fillText(text, rx + w / 2, y + h / 2 + 0.5);
  ctx.restore();
}

export function drawPortraitRevealFrame(
  ctx: CanvasRenderingContext2D,
  surfaces: PortraitRevealSurfaces,
  progress: number,
): void {
  const { before, after, width, height } = surfaces;
  const split = revealSplitAt(progress);
  const splitX = Math.round(split * width);

  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(after, 0, 0);
  if (splitX > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, splitX, height);
    ctx.clip();
    ctx.drawImage(before, 0, 0);
    ctx.restore();
  }

  if (split > 0.008 && split < 0.992) {
    ctx.save();
    ctx.fillStyle = "rgba(255, 250, 252, 0.88)";
    ctx.shadowColor = "rgba(24, 10, 16, 0.55)";
    ctx.shadowBlur = 6;
    ctx.fillRect(splitX - 1, 0, 2, height);
    ctx.restore();
  }

  drawBadge(ctx, "Before", 12, 12, "left", Math.min(1, split * 3));
  drawBadge(ctx, "After", width - 12, 12, "right", Math.min(1, (1 - split) * 3));
}

export async function portraitRevealVideo(
  plan: ViewPlan,
  theme: HTMLElement,
  signal: AbortSignal,
  onStep: (label: string) => void,
  waxup?: WaxupLayer,
): Promise<Blob> {
  const mime = pickSupportedVideoMime();
  if (!mime) throw new Error("This browser cannot record a video file.");

  onStep("Preparing before and after");
  const surfaces = await renderPortraitRevealSurfaces(plan, theme, waxup);
  signal.throwIfAborted();

  const canvas = document.createElement("canvas");
  canvas.width = surfaces.width;
  canvas.height = surfaces.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    surfaces.dispose();
    throw new Error("The browser could not open a video canvas.");
  }

  const stream = canvas.captureStream(OUTPUT_FPS);
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 3_000_000 });
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop());
    surfaces.dispose();
    throw error;
  }

  onStep("Recording reveal video");

  try {
    return await new Promise<Blob>((resolve, reject) => {
      let raf = 0;
      let done = false;
      const parts: Blob[] = [];
      const started = performance.now();

      const clean = () => {
        if (done) return;
        done = true;
        cancelAnimationFrame(raf);
        clearTimeout(deadline);
        signal.removeEventListener("abort", abort);
        stream.getTracks().forEach((track) => track.stop());
      };

      const fail = (reason?: unknown) => {
        if (done) return;
        clean();
        if (recorder.state !== "inactive") recorder.stop();
        reject(reason instanceof Error ? reason : new Error("The reveal video could not be encoded."));
      };

      const abort = () => fail(signal.reason);

      const step = () => {
        if (done) return;
        const elapsed = performance.now() - started;
        const progress = Math.min(1, elapsed / REVEAL_DURATION_MS);
        try {
          drawPortraitRevealFrame(ctx, surfaces, progress);
        } catch (error) {
          fail(error);
          return;
        }
        if (progress >= 1) {
          if (recorder.state !== "inactive") recorder.stop();
          return;
        }
        raf = requestAnimationFrame(step);
      };

      const deadline = window.setTimeout(() => fail(), REVEAL_DURATION_MS + 10_000);
      signal.addEventListener("abort", abort, { once: true });
      recorder.ondataavailable = (event) => {
        if (event.data.size) parts.push(event.data);
      };
      recorder.onerror = () => fail();
      recorder.onstop = () => {
        if (done) return;
        if (parts.length === 0) {
          fail();
          return;
        }
        clean();
        resolve(new Blob(parts, { type: recorder.mimeType || mime }));
      };

      if (signal.aborted) {
        abort();
        return;
      }

      try {
        drawPortraitRevealFrame(ctx, surfaces, 0);
        recorder.start(500);
        raf = requestAnimationFrame(step);
      } catch (error) {
        fail(error);
      }
    });
  } finally {
    surfaces.dispose();
    canvas.width = canvas.height = 0;
  }
}
