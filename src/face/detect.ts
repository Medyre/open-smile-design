import type { Photo } from "../core/view";
import type { FaceDetection } from "./landmarks";

export type { FaceDetection } from "./landmarks";

export type DetectionRequest = Pick<Photo, "widthPx" | "heightPx"> & {
  readonly image: Blob;
  readonly modelUrl: string;
};

/**
 * On the page, one look at a time: MediaPipe sets up its runtime through one global (`ModuleFactory`) and clears it
 * when done, so two set up at once on one page failed ("ModuleFactory not set"). A worker has its own.
 */
let pageQueue: Promise<unknown> = Promise.resolve();
function onPage(request: DetectionRequest): Promise<FaceDetection | null> {
  const next = pageQueue.then(() => import("./detectFace")).then(({ detectFaceIn }) => detectFaceIn(request)).catch(() => null);
  pageQueue = next;
  return next;
}

/** Analyze the existing local photo in a short-lived worker. Unusable images return null. */
export async function detectFace(photo: Photo, signal?: AbortSignal): Promise<FaceDetection | null> {
  if (signal?.aborted || typeof Worker === "undefined") return null;

  try {
    const photoUrl = new URL(photo.url);
    if (photoUrl.protocol !== "blob:" || photoUrl.origin !== location.origin) return null;
    const modelUrl = new URL(`${import.meta.env.BASE_URL}face-detector/face_landmarker.task`, location.href);
    if (modelUrl.origin !== location.origin) return null;
    const response = await fetch(photoUrl, { signal, redirect: "error" });
    if (!response.ok) return null;
    const image = await response.blob();
    if (signal?.aborted) return null;

    const worker = new Worker(new URL("./detect.worker.ts", import.meta.url), { type: "module" });
    return await new Promise<FaceDetection | null>((resolve) => {
      const finish = (result: FaceDetection | null) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        worker.terminate();
        resolve(result);
      };
      const abort = () => finish(null);
      const timer = setTimeout(abort, 15_000);
      signal?.addEventListener("abort", abort, { once: true });
      worker.onmessage = (event: MessageEvent<{ face?: FaceDetection | null; failed?: true }>) => {
        if (!event.data.failed) { finish(event.data.face ?? null); return; }
        // The worker could not look (no WebGL in a worker of this browser): the page looks instead.
        clearTimeout(timer);
        worker.terminate();
        void onPage(request).then((face) => {
          signal?.removeEventListener("abort", abort);
          resolve(signal?.aborted ? null : face);
        });
      };
      worker.onerror = abort;
      worker.onmessageerror = abort;
      const request: DetectionRequest = { image, modelUrl: modelUrl.href, widthPx: photo.widthPx, heightPx: photo.heightPx };
      try {
        worker.postMessage(request);
      } catch {
        abort();
      }
    });
  } catch {
    return null;
  }
}
