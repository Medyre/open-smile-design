/// <reference lib="webworker" />
import { projectWaxup } from "../waxup/projection";

const worker = self as unknown as DedicatedWorkerGlobalScope;
worker.onmessage = ({ data }: MessageEvent<Parameters<typeof projectWaxup>[0]>) => {
  try {
    const result = projectWaxup(data);
    if (result.status === "projected") {
      worker.postMessage(result, [result.raster.data.buffer as ArrayBuffer]);
    } else worker.postMessage(result);
  } catch {
    worker.postMessage(null);
  }
};
