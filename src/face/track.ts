import type { FaceDetection } from "./landmarks";

export type TrackMessage =
  | { readonly kind: "init"; readonly modelUrl: string }
  | { readonly kind: "frame"; readonly bitmap: ImageBitmap; readonly timeMs: number; readonly widthPx: number; readonly heightPx: number };
export type TrackResult =
  | { readonly kind: "ready" }
  | { readonly kind: "tracked"; readonly face: FaceDetection | null }
  | { readonly kind: "error" };

export function createFaceTrack(signal: AbortSignal) {
  const worker = new Worker(new URL("./track.worker.ts", import.meta.url), { type: "module" });
  let pending: ((err?: unknown, result?: TrackResult) => void) | null = null;
  let stopped = false;

  const close = (reason: unknown = new Error("Face tracking stopped.")) => {
    if (stopped) return;
    stopped = true;
    pending?.(reason);
    signal.removeEventListener("abort", abort);
    worker.terminate();
  };
  const abort = () => close(signal.reason);
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) abort();
  worker.onerror = worker.onmessageerror = () => close(new Error("Face tracking failed."));
  worker.onmessage = ({ data }: MessageEvent<TrackResult>) => {
    if (data.kind === "error") close(new Error("Face tracking failed."));
    else pending?.(undefined, data);
  };

  function request(message: TrackMessage): Promise<TrackResult> {
    if (stopped || pending) {
      if (message.kind === "frame") message.bitmap.close();
      return Promise.reject(signal.reason ?? new Error("Face tracking is unavailable."));
    }
    return new Promise((resolve, reject) => {
      const timeout = window.setTimeout(() => close(new Error("Face tracking timed out.")), 15_000);
      pending = (error, result) => {
        clearTimeout(timeout);
        pending = null;
        if (result) resolve(result);
        else reject(error);
      };
      try {
        worker.postMessage(message, message.kind === "frame" ? [message.bitmap] : []);
      } catch (error) {
        if (message.kind === "frame") message.bitmap.close();
        close(error);
      }
    });
  }
  return {
    close,
    start: () => request({
      kind: "init",
      modelUrl: new URL(`${import.meta.env.BASE_URL}face-detector/face_landmarker.task`, location.href).href,
    }),
    track: async (
      bitmap: ImageBitmap,
      timeMs: number,
      widthPx: number,
      heightPx: number,
    ): Promise<FaceDetection | null> => {
      const response = await request({ kind: "frame", bitmap, timeMs, widthPx, heightPx });
      return response.kind === "tracked" ? response.face : null;
    },
  };
}
