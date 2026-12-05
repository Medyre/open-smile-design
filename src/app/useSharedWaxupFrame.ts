import { useEffect, useState } from "react";
import type { SourceTriangleMesh } from "../scan";
import type { SharedFrameEvidence } from "../waxup/sharedFrame";

type Inspection = {
  readonly scan: SourceTriangleMesh;
  readonly waxup: SourceTriangleMesh;
  readonly evidence: SharedFrameEvidence | null;
};

export function useSharedWaxupFrame(scan: SourceTriangleMesh | null, waxup: SourceTriangleMesh | null, enabled: boolean) {
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const cached = !!scan && !!waxup && inspection?.scan === scan && inspection.waxup === waxup;
  useEffect(() => {
    if (!scan || !waxup) {
      setInspection(null);
      return;
    }
    if (!enabled) {
      if (!cached) setInspection(null);
      return;
    }
    if (cached) return;
    let worker: Worker | undefined;
    const stop = () => worker?.terminate();
    const finish = (evidence: SharedFrameEvidence | null) => {
      stop();
      setInspection({ scan, waxup, evidence });
    };
    try {
      worker = new Worker(new URL("./sharedWaxupFrame.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = ({ data }: MessageEvent<SharedFrameEvidence | null>) => finish(data);
      worker.onerror = worker.onmessageerror = () => finish(null);
      const geometry = ({ frame, positions, indices }: SourceTriangleMesh): SourceTriangleMesh => ({ frame, positions, indices });
      worker.postMessage({ scan: geometry(scan), waxup: geometry(waxup) });
    } catch {
      finish(null);
    }
    return stop;
  }, [scan, waxup, enabled, cached]);
  return { checking: enabled && !!scan && !!waxup && !cached, evidence: cached ? inspection.evidence : null };
}
