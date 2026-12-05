/// <reference lib="webworker" />
import type { DetectionRequest } from "./detect";
import { detectFaceIn } from "./detectFace";

/** Answers `{ face }` (null where there is no face), or `{ failed }` where it could not look (no WebGL here). */
const worker = self as unknown as DedicatedWorkerGlobalScope;
worker.onmessage = async ({ data }: MessageEvent<DetectionRequest>) => {
  try {
    worker.postMessage({ face: await detectFaceIn(data) });
  } catch {
    worker.postMessage({ failed: true });
  }
};
