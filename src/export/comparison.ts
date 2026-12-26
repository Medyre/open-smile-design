import type { WaxupLayer } from "../waxup/projection";
import type { ViewPlan } from "../core/view";
import { loadPhoto, paintScene, scenePalette } from "../scene/paint";

const MAX_PORTRAIT_EDGE = 1600;

/**
 * The before-and-after image: the photograph twice, before on the left and after on the right. For a pair the
 * retracted photograph's before and after stand under the face's, at the same width, so the teeth worked on are
 * seen close as well as in the smile. No interface; only Before and After over their columns.
 */
export async function comparisonPng(plan: ViewPlan, theme: HTMLElement, waxup?: WaxupLayer, retracted?: ViewPlan): Promise<Blob> {
  const face = await pairRow(plan, theme, waxup);
  const teeth = retracted ? await pairRow(retracted, theme) : null;
  const gap = Math.round(face.width / 300);
  const th = teeth ? Math.round((teeth.height * face.width) / teeth.width) : 0;
  // Before and After named over their columns: without them, which side was the proposal had to be guessed (a first
  // look at the picture, 3 December 2026).
  const head = Math.max(24, Math.round(face.width / 36));
  const out = document.createElement("canvas");
  out.width = face.width;
  out.height = head + face.height + (teeth ? gap + th : 0);
  const ctx = out.getContext("2d")!;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `500 ${Math.round(head * 0.5)}px ${getComputedStyle(theme).fontFamily || "sans-serif"}`;
  ctx.fillText("Before", out.width / 4, head / 2);
  ctx.fillText("After", (3 * out.width) / 4, head / 2);
  ctx.drawImage(face, 0, head);
  if (teeth) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(teeth, 0, head + face.height + gap, face.width, th);
  }
  try {
    return await new Promise((resolve, reject) => {
      out.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("The image could not be made. Try Export again."));
      }, "image/png");
    });
  } finally {
    for (const c of [face, teeth, out]) if (c) c.width = c.height = 0;
  }
}

/** One photograph before and after, side by side, as one canvas. */
export async function pairRow(plan: ViewPlan, theme: HTMLElement, waxup?: WaxupLayer): Promise<HTMLCanvasElement> {
  if (!plan.photo) throw new Error("A comparison requires a photo.");
  const image = await loadPhoto(plan.photo.url, false);
  const scale = Math.min(1, MAX_PORTRAIT_EDGE / Math.max(image.w, image.h));
  const w = Math.ceil(image.w * scale);
  const h = Math.ceil(image.h * scale);
  const comparison = document.createElement("canvas");
  const beforeCanvas = document.createElement("canvas");
  const layer = document.createElement("canvas");
  comparison.width = 2 * w;
  comparison.height = h;
  beforeCanvas.width = w;
  beforeCanvas.height = h;

  try {
    const beforeCtx = beforeCanvas.getContext("2d");
    const ctx = comparison.getContext("2d");
    if (!beforeCtx || !ctx) throw new Error("A canvas could not be opened.");

    // Render the scaled portrait once so before and after share identical background pixels.
    beforeCtx.imageSmoothingEnabled = true;
    beforeCtx.imageSmoothingQuality = "high";
    beforeCtx.drawImage(image.levels[0]!, 0, 0, w, h);

    const exactScale = w / image.w;
    const sharedImage = { w: image.w, h: image.h, levels: [image.levels[0]!, beforeCanvas] as const, jpeg: image.jpeg };

    ctx.save();
    ctx.beginPath();
    ctx.rect(w, 0, w, h);
    ctx.clip();
    paintScene({
      ctx,
      layer,
      dpr: 1,
      view: { w: 2 * w, h },
      cam: { s: exactScale, x: w, y: 0 },
      image: sharedImage,
      plan,
      after: true,
      split: null,
      palette: scenePalette(theme),
      waxup: waxup && { layer: waxup },
    });
    ctx.restore();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(beforeCanvas, 0, 0);
    return comparison;
  } catch (cause) {
    comparison.width = comparison.height = 0;
    throw cause;
  } finally {
    beforeCanvas.width = beforeCanvas.height = 0;
    layer.width = layer.height = 0;
  }
}

export function downloadComparison(blob: Blob): void {
  downloadBlob(blob, "smile-comparison.png");
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  try {
    link.click();
  } finally {
    // Give the browser time to start reading the object URL.
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
