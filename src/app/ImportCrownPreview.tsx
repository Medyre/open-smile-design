import { useEffect, useState } from "react";
import type { Fdi } from "../core/fdi";
import { prepareUserCrown, type PreparedUserCrown, type UserCrownOrientation } from "../library";

export function ImportCrownPreview({ file, fdi, orientation }: { file: File; fdi: Fdi; orientation: UserCrownOrientation }) {
  const [crown, setCrown] = useState<PreparedUserCrown | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setCrown(null); setError("");
    void prepareUserCrown(file, { fdi, orientation, signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setCrown(result);
    }).catch((e: unknown) => {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "This crown could not be previewed.");
    });
    return () => controller.abort();
  }, [file, fdi, orientation.incisal, orientation.palatal, orientation.mmPerUnit, orientation.mirror]);
  if (error) return <p role="alert" className="sd-design-error">{file.name} · {error}</p>;
  if (!crown) return <span role="status">Opening crown preview…</span>;
  const { widthMm, lengthMm, depthMm } = crown.record.dimensions;
  const points = crown.form.outline;
  const left = Math.min(...points.map(p => p.x)), top = Math.min(...points.map(p => p.y));
  const width = Math.max(...points.map(p => p.x)) - left, height = Math.max(...points.map(p => p.y)) - top;
  return <div className="sd-import-preview">
    <svg width="76" height="72" role="img" aria-label={`Frontal crown silhouette for FDI ${fdi}`}
      viewBox={`${left - 0.5} ${top - 0.5} ${width + 1} ${height + 1}`}>
      <polygon points={points.map(p => p.x + "," + p.y).join(" ")} fill="var(--sd-text)" />
    </svg>
    <span>{widthMm.toFixed(1)} × {lengthMm.toFixed(1)} × {depthMm.toFixed(1)} mm</span>
  </div>;
}
