import type { CSSProperties } from "react";
import type { ViewPlan } from "../core/view";
import { measureSmileMetrics } from "../face/metrics";
import { measureSmileExposure } from "../scene/gingivalLine";
import { onScale, REPORTED_RANGES, type ReportedRange } from "./windowValues";
import "./smileMeasures.css";

/**
 * One proportion on a short scale: the band where the literature reports it
 * (`windowValues.ts` names the source), the present value as a dot that moves
 * while the design changes. Nothing is called ideal; the band speaks for itself.
 */
export function ProportionScale({ label, value, range, min, max, unit = "%" }: {
  label: string; value: number; range?: ReportedRange; min: number; max: number; unit?: string;
}) {
  const style = {
    "--sd-at": onScale(value, min, max),
    "--sd-lo": range ? onScale(range.low, min, max) : 0,
    "--sd-hi": range ? onScale(range.high, min, max) : 0,
  } as CSSProperties;
  const inside = range ? value >= range.low && value <= range.high : undefined;
  return (
    <div className="sd-scale" role="group" aria-label={label}>
      <span className="sd-scale-name">{label}</span>
      <span className="sd-scale-value">{value.toFixed(0)}{unit}</span>
      <span className="sd-scale-track" style={style} aria-hidden="true">
        {range && <span className="sd-scale-band" />}
        <span className="sd-scale-dot" data-inside={inside === undefined ? undefined : inside ? "" : undefined} />
      </span>
    </div>
  );
}

/**
 * What a smile is judged by and no slider of Arrange moves, at its foot: the buccal corridors on their scale, the
 * smile line, and the change of the incisal edge once the photograph is measured. The proportions the sliders move
 * stand above them (`ArrangeFields`); the face's angles are the Face stage's (`FaceMeasures`).
 */
export function SmileMeasures({ plan }: { plan: ViewPlan }) {
  const metrics = measureSmileMetrics(plan);
  const exposure = measureSmileExposure(plan);
  const rows: [string, string][] = [];
  const pct = (v: number) => `${v.toFixed(0)}%`;
  if (exposure.tjanCategory && exposure.centralExposurePct !== null)
    rows.push(["Smile line", `${exposure.tjanCategory[0]!.toUpperCase()}${exposure.tjanCategory.slice(1)} · ${pct(exposure.centralExposurePct)}`]);
  if (metrics.centralIncisalShift !== null && metrics.centralIncisalShift.unit === "mm")
    rows.push(["Incisal edge change", `${metrics.centralIncisalShift.value >= 0 ? "+" : ""}${metrics.centralIncisalShift.value.toFixed(1)} mm`]);
  const corridors = exposure.leftCorridorPct !== null && exposure.rightCorridorPct !== null;
  if (!corridors && !rows.length) return null;
  return (
    <div className="sd-measures-all" role="group" aria-label="Measured on the photo">
      {corridors && (
        <ProportionScale label="Buccal corridors" value={(exposure.leftCorridorPct! + exposure.rightCorridorPct!) / 2}
          range={REPORTED_RANGES.buccalCorridor} min={0} max={30} />
      )}
      {rows.length > 0 && <MeasureRows rows={rows} />}
    </div>
  );
}

/**
 * The face as the portrait measures it, under the Face stage's lines: the tilt of the eyes' line, its angle to the
 * lips' line, and how far the centrals' contact stands from the facial midline (in mm once the photograph is
 * measured, else in per cent of a central's width).
 */
export function FaceMeasures({ plan }: { plan: ViewPlan }) {
  const metrics = measureSmileMetrics(plan);
  const rows: [string, string][] = [];
  if (metrics.interpupillaryCantDeg !== null) rows.push(["Eye line tilt", `${metrics.interpupillaryCantDeg.toFixed(1)}°`]);
  if (metrics.horizonDivergenceDeg !== null) rows.push(["Eye line to lip line", `${metrics.horizonDivergenceDeg.toFixed(1)}°`]);
  const offset = metrics.midlineOffset;
  if (offset && offset.unit === "mm") rows.push(["Midline offset", `${offset.value.toFixed(1)} mm`]);
  else if (offset && metrics.centralWidthPx) rows.push(["Midline offset", `${Math.round((offset.value / metrics.centralWidthPx) * 100)}%`]);
  if (!rows.length) return null;
  return <div className="sd-measures-all" role="group" aria-label="Measured on the photo"><MeasureRows rows={rows} /></div>;
}

function MeasureRows({ rows }: { rows: readonly (readonly [string, string])[] }) {
  return (
    <dl className="sd-measures">
      {rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
    </dl>
  );
}
