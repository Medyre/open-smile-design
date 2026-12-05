/// <reference lib="webworker" />
import type { SourceTriangleMesh } from "../scan";
import { checkSharedWaxupFrame } from "../waxup/sharedFrame";

const worker = self as unknown as DedicatedWorkerGlobalScope;
worker.onmessage = ({ data }: MessageEvent<{ scan: SourceTriangleMesh; waxup: SourceTriangleMesh }>) => {
  try {
    worker.postMessage(checkSharedWaxupFrame(data.scan, data.waxup));
  } catch {
    worker.postMessage(null);
  }
};
