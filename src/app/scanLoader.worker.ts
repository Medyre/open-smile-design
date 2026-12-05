import { loadScanFile, ScanFormatError } from "../scan";
import type { ScanLoadRequest, ScanLoadResult } from "./scanLoader";

self.onmessage = async ({ data }: MessageEvent<ScanLoadRequest>) => {
  try {
    const scan = await loadScanFile(data.file, data.jaw);
    const result: ScanLoadResult = { ok: true, scan };
    self.postMessage(result, {
      transfer: [scan.mesh.positions.buffer as ArrayBuffer, scan.mesh.indices.buffer as ArrayBuffer],
    });
  } catch (error) {
    const result: ScanLoadResult = {
      ok: false,
      error: error instanceof ScanFormatError ? error.message : "The scan could not be read.",
    };
    self.postMessage(result);
  }
};
