import { useEffect, useState } from "react";
import { createWaxupLayer, type projectWaxup, type WaxupLayer } from "../waxup/projection";

export type WaxupProjectionInput = Parameters<typeof projectWaxup>[0];

type Projection = {
  readonly input: WaxupProjectionInput;
  readonly layer: WaxupLayer | null;
  readonly message: string | null;
};

export function useWaxupProjection(input: WaxupProjectionInput | null) {
  const [result, setResult] = useState<Projection | null>(null);
  useEffect(() => {
    if (!input) {
      setResult(null);
      return;
    }
    let worker: Worker | undefined;
    const stop = () => worker?.terminate();
    const finish = (layer: WaxupLayer | null, message: string | null) => {
      stop();
      setResult({ input, layer, message });
    };
    try {
      worker = new Worker(new URL("./waxupProjection.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = ({ data }: MessageEvent<ReturnType<typeof projectWaxup> | null>) => {
        if (data?.status === "projected") {
          try {
            const layer = createWaxupLayer(data.raster);
            if (layer) {
              finish(layer, null);
              return;
            }
          } catch { /* invalid raster */ }
        }
        finish(null, "The wax-up could not be projected into the mouth opening.");
      };
      worker.onerror = worker.onmessageerror = () => finish(null, "The wax-up projection could not be calculated.");
      worker.postMessage(input);
    } catch {
      finish(null, "The wax-up projection could not be started.");
    }
    return stop;
  }, [input]);

  const current = result?.input === input ? result : null;
  return { layer: current?.layer ?? null, message: current?.message ?? null, pending: !!input && !current };
}
