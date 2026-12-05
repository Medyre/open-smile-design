import type { ScanRecord } from "../core/plan";
import { ScanFormatError, type LoadedScan } from "../scan";

export type ScanLoadRequest = { readonly file: File; readonly jaw: ScanRecord["jaw"] };
export type ScanLoadResult =
  | { readonly ok: true; readonly scan: LoadedScan }
  | { readonly ok: false; readonly error: string };

export function loadScanLocally(file: File, jaw: ScanRecord["jaw"], signal: AbortSignal): Promise<LoadedScan> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const worker = new Worker(new URL("./scanLoader.worker.ts", import.meta.url), { type: "module" });
    const finish = () => {
      worker.terminate();
      signal.removeEventListener("abort", abort);
    };
    const abort = () => {
      finish();
      reject(signal.reason);
    };
    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = ({ data }: MessageEvent<ScanLoadResult>) => {
      finish();
      if (data.ok) resolve(data.scan);
      else reject(new ScanFormatError(data.error));
    };
    worker.onerror = worker.onmessageerror = () => {
      finish();
      reject(new Error("The scan worker stopped."));
    };
    try {
      const request: ScanLoadRequest = { file, jaw };
      worker.postMessage(request);
    } catch (error) {
      finish();
      reject(error);
    }
  });
}
