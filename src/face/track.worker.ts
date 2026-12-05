/// <reference lib="webworker" />
import type { TrackMessage, TrackResult } from "./track";
import { mapDetection, openFaceRuntime } from "./faceRuntime";

const worker = self as unknown as DedicatedWorkerGlobalScope;
let detector: Awaited<ReturnType<typeof openFaceRuntime>> | undefined;

worker.onmessage = async ({ data }: MessageEvent<TrackMessage>) => {
  let result: TrackResult;
  try {
    if (data.kind === "init") {
      detector = await openFaceRuntime(data.modelUrl, "VIDEO");
      result = { kind: "ready" };
    } else {
      if (!detector) throw new Error("Tracker has not started.");
      const detection = detector.detectForVideo(data.bitmap, data.timeMs);
      result = { kind: "tracked", face: mapDetection(detection, data) };
    }
  } catch {
    result = { kind: "error" };
  } finally {
    if (data.kind === "frame") data.bitmap.close();
  }
  worker.postMessage(result);
};
