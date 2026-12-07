import type { CSSProperties, ReactNode } from "react";
import { anteriorWidthWeights, type AestheticTargets, type HorizonReference, type WidthProfile } from "../core/aesthetics";
import type { ViewPlan } from "../core/view";
import { measureSmileMetrics } from "../face/metrics";
import { readAestheticObservations, readAestheticTargets } from "../scene/propose";
import { HandPointing } from "@phosphor-icons/react";
import { Action, DetailedSettings, DirectionSign, IconButton, OptionalNumberField, Slider, Tooltip } from "../ui/controls";
import { FaceMeasures, SmileMeasures } from "./SmileMeasures";
import { INCISOR_WIDTH_RANGE_MM } from "./proportions";
import { arrangedRow, lengthUnit, REPORTED_RANGES } from "./windowValues";
import "./aestheticTargetFields.css";

type Props = {
  readonly plan: ViewPlan;
  readonly onApply: (patch: Partial<AestheticTargets>) => void;
};

/**
 * The widths along the row a person chooses between, drawn: central, lateral, canine on each side. Each is a rule
 * of the visible widths; the row a proposal starts with (the average 72 / 58 %) is none of them.
 */
const ROW_WIDTHS: readonly { readonly profile: WidthProfile; readonly name: string; readonly hint: string }[] = [
  { profile: "red", name: "Recurring 70 %", hint: "Make each tooth look 70 % as wide as its neighbour nearer the midline" },
  { profile: "golden", name: "Golden 62 %", hint: "Make each tooth look 62 % as wide as its neighbour nearer the midline" },
  { profile: "two-thirds", name: "Two thirds", hint: "Make the lateral look two thirds as wide as the central and the canine a little narrower still" },
  { profile: "quarters", name: "25 · 15 · 10 %", hint: "Give each central a quarter of the smile's width, each lateral 15 % and each canine 10 %" },
];

function RowDrawing({ lateral, canine }: { lateral: number; canine: number }) {
  // Half the row seen from the front, central to canine, widths as the profile has them.
  const widths = [1, lateral, canine];
  const scale = 54 / 2.3;
  let x = 3;
  return (
    <svg viewBox="0 0 60 22" className="sd-row-drawing" aria-hidden="true">
      {widths.map((w, i) => {
        const width = w * scale;
        const height = i === 0 ? 17 : i === 1 ? 14 : 15;
        const rect = <rect key={i} x={x + 0.4} y={3} width={Math.max(1, width - 0.8)} height={height} rx={Math.min(2.4, width / 3)} />;
        x += width;
        return rect;
      })}
    </svg>
  );
}

/** A small face: its oval, eyes and mouth, with the one line an option is about drawn bright. */
function FaceDrawing({ line }: { line: "eyes" | "mouth" | "between" | "frame" | "facial" | "dental" }) {
  const bright = {
    eyes: <path d="M4 11h32" />,
    mouth: <path d="M4 21h32" />,
    between: <path d="M4 16h32" />,
    frame: <><rect x="3" y="2" width="34" height="26" rx="1.5" /><path d="M3 15h34" /></>,
    facial: <path d="M20 2v26" />,
    dental: <path d="M20 19v5" />,
  }[line];
  return (
    <svg viewBox="0 0 40 30" className="sd-face-drawing" aria-hidden="true">
      <g className="sd-face-drawing-face">
        <ellipse cx="20" cy="15" rx="10" ry="12.5" />
        <circle cx="16" cy="11" r="1" /><circle cx="24" cy="11" r="1" />
        <path d="M15 21q5 3 10 0" />
      </g>
      <g className="sd-face-drawing-line">{bright}</g>
    </svg>
  );
}

const HORIZONS = [
  { value: "interpupillary", name: "Interpupillary line", hint: "Level the design with the line through the pupils", drawing: <FaceDrawing line="eyes" /> },
  { value: "commissural", name: "Commissural line", hint: "Level the design with the line through the corners of the mouth", drawing: <FaceDrawing line="mouth" /> },
  { value: "bisector", name: "Between the eyes and the lips", hint: "Level the design halfway between the eye line and the lip line", drawing: <FaceDrawing line="between" /> },
  { value: "frame", name: "Photo horizon (upright)", hint: "Level the design with the photograph's own horizontal", drawing: <FaceDrawing line="frame" /> },
] as const satisfies readonly { value: HorizonReference; name: string; hint: string; drawing: ReactNode }[];

/** The Face stage's choice of lines, drawn: which is the horizon, which the midline; the face's measures under them. */
export function FaceTargetFields({ plan, onApply }: Props) {
  const target = readAestheticTargets(plan);
  const hasDentalReference = readAestheticObservations(plan).dentalSeam !== null;
  const horizonRef: HorizonReference = target.horizonReference ?? "interpupillary";
  return (
    <section className="sd-aesthetic-targets" aria-label="Design targets">
      <div className="sd-face-choice">
        <span>Horizon</span>
        <DrawnChoice label="Horizon" value={horizonRef} options={HORIZONS}
          onChange={(horizonReference) => onApply({ horizonReference })} />
      </div>
      {/* Without a seam of 11 / 21 read on the photo there is nothing to choose: the facial midline is the midline. */}
      {hasDentalReference && <div className="sd-face-choice">
        <span>Midline</span>
        <DrawnChoice label="Midline" value={target.midlineSource} onChange={(midlineSource) => onApply({ midlineSource })} options={[
          { value: "facial", name: "Facial midline", hint: "Centre the design on the midline of the face", drawing: <FaceDrawing line="facial" /> },
          { value: "dental", name: "Observed 11 / 21 seam", hint: "Centre the design on the seam between the person's own 11 and 21", drawing: <FaceDrawing line="dental" /> },
        ]} />
      </div>}
      <FaceMeasures plan={plan} />
    </section>
  );
}

/**
 * Teeth › Arrange, in the order a design is formed: where the row stands (laid on the photo, the real width of 11
 * that measures it, midline, level, cant), its size, the widths along it and the proportions, then what no slider
 * moves. A distance is in mm once the photograph is measured, else in per cent of a central's width.
 */
export function ArrangeFields({ plan, onApply, onPreview, onRowSize, onPlaceRow, placeRowHint, calibration, detailed }: Props & {
  /** A target while it is dragged (null: the drag is over). */
  readonly onPreview: (patch: Partial<AestheticTargets> | null) => void;
  /** The row's size against the proposal (1: as proposed), held (`preview`) or let go. */
  readonly onRowSize: (scale: number, preview: boolean) => void;
  /** Lay the row by presses on the photograph. */
  readonly onPlaceRow?: () => void;
  /** What those presses are, where they are not the row's three places. */
  readonly placeRowHint?: string;
  /**
   * The real width of the person's 11, which measures the photograph (null: not given). It is laid on their own 11
   * on the photograph: until that is `known` (read, or its sides pressed by hand: `onMark`) it cannot be given.
   */
  readonly calibration?: {
    readonly mm: number | null; readonly onCommit: (mm: number | null) => void;
    readonly known: boolean; readonly onMark?: () => void;
  };
  /** For Detailed settings (a new proposal). */
  readonly detailed?: ReactNode;
}) {
  const target = readAestheticTargets(plan);
  const length = lengthUnit(plan);
  const k = length?.perPx ?? 1;
  const unit = length?.unit ?? "%";
  const cantDeg = target.cantOffsetDeg ?? 0;
  // In a design of lower teeth alone the window is about the lower front row: its proportions as they are, without
  // the upper row's patterns and reported ranges.
  const lowerRow = arrangedRow(plan) === "lower";
  const metrics = measureSmileMetrics(plan, lowerRow ? "lower" : "upper");
  const weights = anteriorWidthWeights(target);
  const shown = (px: number) => Number((px * k).toFixed(unit === "mm" ? 1 : 0));
  const step = unit === "mm" ? 0.1 : 1;
  // The proportions as the photograph measures them now.
  const wl = metrics.centralWidthHeightPct === null ? null : Math.round(metrics.centralWidthHeightPct);
  const lateral = metrics.lateralToCentralPct === null ? null : Math.round(metrics.lateralToCentralPct);
  const canine = metrics.canineToLateralPct === null ? null : Math.round(metrics.canineToLateralPct);
  const ratios = (l: number | null, c: number | null): Partial<AestheticTargets> => ({
    widthProfile: "custom",
    lateralToCentral: (l ?? (weights ? weights.lateral * 100 : 72)) / 100,
    canineToLateral: (c ?? (weights ? (weights.canine / weights.lateral) * 100 : 80)) / 100,
  });
  const span = (value: number, base: number) => Math.max(base, Math.ceil(Math.abs(value)));
  // Three millimetres either way, or as much of a central's width.
  const reach = unit === "mm" ? 3 : 35;
  const size = Math.round((target.rowScale ?? 1) * 100);
  const hasRow = metrics.centralWidthPx !== null;

  return (
    <section className="sd-arrange" aria-label="Design targets">
      {onPlaceRow && (
        <div className="sd-arrange-actions">
          <Action icon={<HandPointing />} onPress={onPlaceRow}
            hint={placeRowHint ?? "Lay the row by pressing the contact of the centrals and the tips of the canines on the photo"}>Place the row</Action>
        </div>
      )}
      {calibration && (
        <div className="sd-calibration">
          <OptionalNumberField label="Real width of 11" unit="mm" decimals={1} disabled={!calibration.known}
            min={INCISOR_WIDTH_RANGE_MM.min} max={INCISOR_WIDTH_RANGE_MM.max}
            value={calibration.mm} onCommit={calibration.onCommit} />
          {calibration.onMark && (
            <IconButton label="Mark the sides of 11" hint="Press the two sides of the person's own 11 on the photo so that its real width can be given" icon={<HandPointing />} size="sm" side="top" onPress={calibration.onMark} />
          )}
        </div>
      )}
      <Slider label="Midline" hint="Move the whole row to the left or to the right" unit={unit} step={step} centred proposed={0}
        min={-span(shown(target.midlineOffsetPx), reach)} max={span(shown(target.midlineOffsetPx), reach)}
        value={shown(target.midlineOffsetPx)}
        ends={[<DirectionSign key="l" to="left" />, <DirectionSign key="r" to="right" />]}
        onPreview={(v) => onPreview({ midlineOffsetPx: v / k })}
        onCommit={(v) => { onPreview(null); onApply({ midlineOffsetPx: v / k }); }} />
      <Slider label="Incisal level" hint="Move the edges of the row up or down" unit={unit} step={step} centred proposed={0}
        min={-span(shown(target.edgeOffsetPx), reach)} max={span(shown(target.edgeOffsetPx), reach)}
        value={shown(target.edgeOffsetPx)}
        ends={[<DirectionSign key="u" to="up" />, <DirectionSign key="d" to="down" />]}
        onPreview={(v) => onPreview({ edgeOffsetPx: v / k })}
        onCommit={(v) => { onPreview(null); onApply({ edgeOffsetPx: v / k }); }} />
      <Slider label="Cant" hint="Tilt the whole row one way or the other" unit="°" step={0.5} decimals={1} centred proposed={0}
        min={-span(cantDeg, 6)} max={span(cantDeg, 6)} value={cantDeg}
        ends={[<DirectionSign key="a" to="ccw" />, <DirectionSign key="b" to="cw" />]}
        onPreview={(v) => onPreview({ cantOffsetDeg: v })}
        onCommit={(v) => { onPreview(null); onApply({ cantOffsetDeg: v }); }} />

      {/* The row larger or smaller as a whole, its proportions kept: against the proposal, in per cent. */}
      {hasRow && (
        <Slider label="Row size" hint="Make the whole row larger or smaller, its proportions kept" unit="%" step={1} proposed={100}
          min={Math.min(80, size)} max={Math.max(125, size)} value={size}
          ends={[<DirectionSign key="s" to="less" />, <DirectionSign key="b" to="more" />]} endNames={["smaller", "larger"]}
          onPreview={(v) => onRowSize(v / 100, true)}
          onCommit={(v) => onRowSize(v / 100, false)} />
      )}

      {!lowerRow && <div className="sd-face-choice">
        <span>Widths along the row</span>
        <div className="sd-row-widths" role="radiogroup" aria-label="Widths along the row">
          {ROW_WIDTHS.map(({ profile, name, hint }) => {
            const w = anteriorWidthWeights({ ...target, widthProfile: profile })!;
            const on = target.widthProfile === profile;
            return (
              <Tooltip key={profile} label={name} hint={hint} side="top">
                <button type="button" role="radio" aria-checked={on} aria-label={name} className="sd-row-width"
                  onClick={() => onApply({ widthProfile: profile })}>
                  <RowDrawing lateral={w.lateral} canine={w.canine} />
                </button>
              </Tooltip>
            );
          })}
        </div>
      </div>}
      {/* The proportions are sliders over the band the literature reports: dragged, they move what they measure. */}
      {wl !== null && (
        <Slider label="Central width / length" hint="Make the centrals wider or narrower against their length" unit="%" step={1} min={Math.min(lowerRow ? 40 : 65, wl)} max={Math.max(100, wl)} value={wl}
          band={lowerRow ? undefined : [REPORTED_RANGES.centralWidthLength.low, REPORTED_RANGES.centralWidthLength.high]}
          onPreview={(v) => onPreview({ widthHeightRatio: v / 100 })}
          onCommit={(v) => { onPreview(null); onApply({ widthHeightRatio: v / 100 }); }} />
      )}
      {lateral !== null && (
        <Slider label="Lateral / central" hint="Make the laterals look wider or narrower against the centrals" unit="%" step={1} min={Math.min(lowerRow ? 75 : 55, lateral)} max={Math.max(lowerRow ? 125 : 90, lateral)} value={lateral}
          band={lowerRow ? undefined : [REPORTED_RANGES.lateralToCentral.low, REPORTED_RANGES.lateralToCentral.high]}
          onPreview={(v) => onPreview(ratios(v, canine))}
          onCommit={(v) => { onPreview(null); onApply(ratios(v, canine)); }} />
      )}
      {canine !== null && (
        <Slider label="Canine / lateral" hint="Make the canines look wider or narrower against the laterals" unit="%" step={1} min={Math.min(60, canine)} max={Math.max(lowerRow ? 115 : 100, canine)} value={canine}
          band={lowerRow ? undefined : [REPORTED_RANGES.canineToLateral.low, REPORTED_RANGES.canineToLateral.high]}
          onPreview={(v) => onPreview(ratios(lateral, v))}
          onCommit={(v) => { onPreview(null); onApply(ratios(lateral, v)); }} />
      )}

      <SmileMeasures plan={plan} />

      {detailed && <DetailedSettings>{detailed}</DetailedSettings>}
    </section>
  );
}

/** A drawn segment for a small choice: the picture is the option, its name and what it does the tooltip. */
export function DrawnChoice<T extends string>({ label, value, options, onChange }: {
  label: string; value: T | null; options: readonly { value: T; name: string; hint: string; drawing: ReactNode; disabled?: boolean }[]; onChange: (value: T) => void;
}) {
  return (
    <div className="sd-drawn-choice" role="radiogroup" aria-label={label} style={{ "--sd-n": options.length } as CSSProperties}>
      {options.map((o) => (
        <Tooltip key={o.value} label={o.name} hint={o.hint} side="top">
          <button type="button" role="radio" aria-checked={value === o.value} aria-label={o.name} className="sd-row-width"
            disabled={o.disabled} onClick={() => onChange(o.value)}>
            {o.drawing}
          </button>
        </Tooltip>
      ))}
    </div>
  );
}
