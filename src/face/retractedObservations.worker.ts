import { observationsFromPixels, readSize } from "./retractedObservations";

/** Reads a retracted photograph off the page (`detectRetractedObservations`); answers null where it cannot. */
self.onmessage = async (event: MessageEvent<Blob>) => {
  try {
    const bitmap = await createImageBitmap(event.data);
    const { width, height } = bitmap, { w, h } = readSize(width, height);
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) { bitmap.close(); self.postMessage(null); return; }
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();
    self.postMessage(observationsFromPixels(ctx.getImageData(0, 0, w, h).data, w, h, width, height));
  } catch {
    self.postMessage(null);
  }
};
