/**
 * Every parameter the design is made from, in one window, grouped as the
 * clinician thinks about them (landmarks, arrangement, form, gingiva, colour).
 * Each row says where its value came from: found on the photo, set by hand,
 * or proposed by the program from averages. Parameters the drawing does not
 * use are not offered here.
 */
import { Check, Eyedropper } from "@phosphor-icons/react";
import { useId, useSyncExternalStore, type ReactNode } from "react";
import { CHART_TEETH } from "./treatmentChartShapes";
import { DEFAULT_SHADE, encodeLch, LCH_RANGE, lchToSrgb, presetOf, SHADE_PRESETS, shadeLch, srgbCss, stepOf, toothLch, warmthLch, warmthOf, type Lch } from "../core/shade";
import type { ToothShade, ViewPlan } from "../core/view";
import { PATTERN_ZENITH_DROP, type GingivalPattern } from "../scene/gingivalLine";
import type { GingivalMode } from "../scene/fitGingivalMargins";
import { MAX_HIGHLIGHT_STRENGTH, type SurfaceCharacter } from "../teeth";
import { Action, Button, DetailedSettings, Segmented, Slider, Tooltip } from "../ui/controls";
import { nearestShadeStep } from "./windowValues";
import { drawnDefaultShade, watchDrawnShade } from "../scene/drawnShade";
import { ColourOptics } from "./ColourOptics";
import "./designParameters.css";

export type ParameterGroup = "landmarks" | "arrangement" | "form" | "gingiva" | "colour";

const round1 = (v: number) => Math.round(v * 10) / 10;

/** The line a gum pattern makes over the six front teeth: zeniths of the laterals and canines below the centrals'. */
function GumDrawing({ pattern }: { pattern: GingivalPattern }) {
  // Half the row from the midline, the zeniths' steps drawn three and a half times deeper to be seen at this size.
  const widths = [1, 0.72, 0.58];
  const scale = 54 / widths.reduce((s, w) => s + w, 0);
  const pos = [1, 2, 3];
  const papilla = 17;
  let x = 3;
  let line = "";
  let teeth = "";
  widths.forEach((w, i) => {
    const width = w * scale;
    const zenith = 3 + (PATTERN_ZENITH_DROP[pattern][pos[i]!] ?? 0) * 16 * 3.5;
    const control = 2 * zenith - papilla;
    line += `${i === 0 ? `M${x.toFixed(1)} ${papilla}` : ""} Q${(x + width / 2).toFixed(1)} ${control.toFixed(1)} ${(x + width).toFixed(1)} ${papilla}`;
    teeth += `M${(x + width).toFixed(1)} ${papilla} V21 `;
    x += width;
  });
  return (
    <svg viewBox="0 0 60 22" className="sd-gum-drawing" aria-hidden="true">
      <path className="sd-gum-teeth" d={teeth} />
      <path d={line} />
    </svg>
  );
}

const GUM_PATTERNS = [
  { value: "calamita", name: "Shallow step", hint: "Set the laterals' zeniths a little below those of the centrals and canines" },
  { value: "w", name: "Deep step", hint: "Set the laterals' zeniths well below those of the centrals and canines" },
  { value: "v", name: "Near level", hint: "Set the zeniths of centrals, laterals and canines almost on one line" },
] as const satisfies readonly { value: GingivalPattern; name: string; hint: string }[];

/** A slider's end drawn as the tooth colour it leads to. */
function ToothDot({ lch }: { lch: Lch }) {
  return <span className="sd-tooth-dot" aria-hidden="true" style={{ background: srgbCss(lchToSrgb(lch)) }} />;
}

// Use the chart's central incisor for every sample. Its centre is the actual preset colour;
// the narrow lateral shadows and incisal band stay identical from step to step.
const central = CHART_TEETH.find(t => t.fdi === 11)!;
function Swatch({ lch }: { lch: Lch }) {
  const id = useId();
  const body = srgbCss(lchToSrgb(lch));
  const neck = srgbCss(lchToSrgb({ l: lch.l - 4, c: lch.c + 5, h: lch.h - 4 }));
  const edge = srgbCss(lchToSrgb({ l: lch.l - 12, c: 2.5, h: 250 }));
  return (
    <svg className="sd-shade-swatch" aria-hidden="true" viewBox="25.4 0.9 8.75 10.15">
      <defs>
        <linearGradient id={id + "-body"} x2="0" y2="1">
          <stop stopColor={neck} />
          <stop offset=".37" stopColor={body} />
          <stop offset=".75" stopColor={body} />
          <stop offset="1" stopColor={edge} />
        </linearGradient>
        <linearGradient id={id + "-sides"}>
          <stop stopOpacity=".26" />
          <stop offset=".19" stopOpacity="0" />
          <stop offset=".31" stopColor="white" stopOpacity=".15" />
          <stop offset=".46" stopColor="white" stopOpacity="0" />
          <stop offset=".7" stopOpacity="0" />
          <stop offset="1" stopOpacity=".22" />
        </linearGradient>
      </defs>
      <path d={central.d} fill={`url(#${id}-body)`} />
      <path d={central.d} fill={`url(#${id}-sides)`} />
    </svg>
  );
}

export type DesignParametersProps = {
  readonly plan: ViewPlan;
  /** The displayed picture. A paired design is edited in portrait coordinates even on the other photo. */
  readonly shadePhoto: ViewPlan["photo"];
  readonly group: ParameterGroup;
  readonly onGroup: (group: ParameterGroup) => void;
  /** The arrangement fields (midline, incisal level, proportions, central width / height). */
  readonly arrangement: ReactNode;
  /** The Face stage: which line is the horizon and which the midline. */
  readonly face: ReactNode;
  /** Teeth › Form (`FormFields`). */
  readonly form: ReactNode;
  readonly onEditOnPhoto: () => void;
  readonly libraryName: string;
  readonly onOpenLibrary: () => void;
  readonly surface: SurfaceCharacter;
  readonly toothSurface?: SurfaceCharacter;
  readonly onScaleLength: (factor: number) => void;
  readonly onScaleWidth: (factor: number) => void;
  readonly onSurface: (patch: Partial<SurfaceCharacter>, onlyFdi?: number | null, preview?: boolean) => void;
  /** The selected tooth, when one is; colour can then go to it alone. */
  readonly activeFdi: number | null;
  readonly shadeOnlyTooth: boolean;
  readonly onShadeOnlyTooth: (value: boolean) => void;
  readonly onShade: (shade: ToothShade, onlyFdi: number | null) => void;
  readonly onPickShade?: (onlyFdi: number | null) => void;
  readonly gingiva?: {
    readonly mode: GingivalMode;
    readonly onMode?: (mode: GingivalMode) => void;
    readonly pattern: GingivalPattern | null;
    readonly onPattern?: (pattern: GingivalPattern) => void;
    readonly reference?: { readonly shown: boolean; readonly toggle: () => void };
    /** The zenith chosen on the photograph (it is moved there, up, down and sideways): put back on the photo's gum. */
    readonly tooth?: {
      readonly fdi: number;
      readonly restore?: () => void;
    };
    readonly preview?: { readonly pattern?: GingivalPattern; readonly teeth: readonly string[]; readonly apply: () => void; readonly cancel: () => void };
  };
};

/** What each step of the shade ladder gives the teeth. */
const SHADE_HINTS: Readonly<Record<string, string>> = {
  "bleach-2": "Colour the designed teeth in the brightest bleached white",
  "bleach-1": "Colour the designed teeth in a bleached white",
  light: "Colour the designed teeth in a light natural shade",
  natural: "Colour the designed teeth in an average natural shade",
  medium: "Colour the designed teeth a little darker and warmer than average",
  warm: "Colour the designed teeth in a warm, yellowish shade",
  deep: "Colour the designed teeth in the darkest, warmest shade",
};

/** A crown hides the tooth under it; a veneer is thin, and the tooth in the photo shows through it. */
const RESTORATION_OPTIONS = [
  { value: "crown", word: "Opaque", hint: "Draw the new teeth so that nothing of the old tooth shows through" },
  { value: "veneer", word: "Thin", hint: "Draw the new teeth as a thin layer that lets the old tooth show through" },
] as const;

/** Where the necks stand: on the gum line the design gives them, or on the photograph's own gum. */
const GINGIVAL_MODES = [
  { value: "plasty", word: "Designed", hint: "Stand the necks of the new teeth on the designed gum line" },
  { value: "existing", word: "As in the photo", hint: "Stand the necks of the new teeth on the person's own gum line in the photo" },
] as const satisfies readonly { value: GingivalMode; word: string; hint: string }[];

function GingivaControls({ mode, onMode, pattern, onPattern, reference, tooth, preview }: NonNullable<DesignParametersProps["gingiva"]>) {
  const selected = mode === "existing" ? null : pattern;
  return (
    <section aria-label="Gingiva" className="sd-param-group sd-gingiva-panel">
      {preview && <div className="sd-gingiva-preview">
        <p role="status">Zeniths outside the photo ({preview.teeth.join(", ")}).</p>
        <div className="sd-gingiva-preview-actions">
          <Button tone="accent" hint="Lay the gum pattern even where some zeniths fall outside the photo" onPress={preview.apply}>Apply anyway</Button>
          <Button hint="Leave the gum line unchanged" onPress={preview.cancel}>Cancel preview</Button>
        </div>
      </div>}
      {reference && (
        <Tooltip hint={reference.shown ? "Hide the person's own gum line" : "Draw the person's own gum line from the photo over the design"} side="top">
          <button type="button" className="sd-gingiva-reference" aria-pressed={reference.shown} onClick={reference.toggle}>
            <span className="sd-gingiva-reference-sample" aria-hidden="true" />
            <span>Show photo margin</span>
            {reference.shown && <Check aria-hidden="true" />}
          </button>
        </Tooltip>
      )}
      {!preview && tooth?.restore && (
        <div className="sd-gingiva-tooth" role="group" aria-label={"Zenith of tooth " + tooth.fdi}>
          <Button hint={`Put the zenith of ${tooth.fdi} back on the person's own gum line`} onPress={tooth.restore}>Restore photo margin of {tooth.fdi}</Button>
        </div>
      )}
      {onPattern && <div className="sd-gingiva-preset-field">
        <span className="sd-field-label">Gum pattern</span>
        <div className="sd-gingiva-presets" role="group" aria-label="Gum pattern">
          {GUM_PATTERNS.map(({ value, name, hint }) => (
            <Tooltip key={value} hint={hint} side="top">
              <button type="button" className="sd-gingiva-preset" aria-pressed={selected === value}
                data-preview={preview?.pattern === value || undefined} onClick={() => onPattern(value)}>
                <GumDrawing pattern={value} />
                <span>{name}</span>
                {selected === value && <Check className="sd-gingiva-preset-check" aria-hidden="true" />}
              </button>
            </Tooltip>
          ))}
        </div>
      </div>}
      {onMode && <Segmented label="Necks" options={GINGIVAL_MODES} value={mode} onChange={onMode} />}
    </section>
  );
}

export function DesignParameters(props: DesignParametersProps) {
  const { plan, group } = props;
  const designed = plan.teeth.filter((t) => t.state !== "kept" && (!plan.treatmentFdis || plan.treatmentFdis.includes(t.fdi as never)));
  const onlyTooth = props.shadeOnlyTooth && props.activeFdi !== null;
  const target = onlyTooth && props.activeFdi !== null ? designed.find((t) => t.fdi === props.activeFdi) : designed[0];
  const shade = target?.shade;
  const drawnDefault = useSyncExternalStore(watchDrawnShade, () =>
    !shade && group === "colour" ? drawnDefaultShade(props.shadePhoto) : undefined);
  const lch = drawnDefault ?? shadeLch(shade);
  // The step the teeth stand on: the chosen one, or the step the drawn default was laid on; none for a colour off the ladder.
  const preset = drawnDefault ? stepOf(drawnDefault) : presetOf(shade ?? DEFAULT_SHADE);
  // A colour that is no step (the drawn default, a hand-set or picked colour) lights the step it stands nearest to.
  const near = nearestShadeStep(lch);
  // What the sliders show and move: the colour held to a tooth's (a stored pick may stand outside their ranges).
  const tooth = toothLch(lch);
  const send = (next: ToothShade) => props.onShade(next, onlyTooth ? props.activeFdi : null);
  const opticalSurface = onlyTooth ? props.toothSurface ?? props.surface : props.surface;
  const sendSurface = (patch: Partial<SurfaceCharacter>, preview = false) =>
    props.onSurface(patch, onlyTooth ? props.activeFdi : null, preview);

  return (
    <div className="sd-params" data-group={group}>

      {group === "landmarks" && (
        <section aria-label="Landmarks" className="sd-param-group">
          {props.face}
        </section>
      )}

      {group === "arrangement" && (
        <section aria-label="Arrangement" className="sd-param-group">
          {props.arrangement}
        </section>
      )}

      {group === "form" && props.form}

      {group === "gingiva" && props.gingiva && <GingivaControls {...props.gingiva} />}

      {group === "colour" && (
        <section aria-label="Colour" className="sd-param-group">
          {props.activeFdi !== null && (
            <Segmented label="Apply to" value={onlyTooth ? "tooth" : "all"}
              options={[
                { value: "all", word: "All teeth", hint: "Change the colour of every designed tooth together" },
                { value: "tooth", word: `Tooth ${props.activeFdi}`, hint: "Change the colour of the chosen tooth only" },
              ]}
              onChange={(v) => props.onShadeOnlyTooth(v === "tooth")} />
          )}
          <div className="sd-shade-ladder" role="radiogroup" aria-label="Shade">
            {SHADE_PRESETS.map((p) => (
              <Tooltip key={p.id} side="top"
                hint={!preset && near.id === p.id ? `${SHADE_HINTS[p.id] ?? "Colour the designed teeth in this step"}, the step nearest to their colour now` : SHADE_HINTS[p.id] ?? "Colour the designed teeth in this step"}>
                <button type="button" role="radio" className="sd-shade-step"
                  aria-checked={preset?.id === p.id} aria-label={p.name}
                  tabIndex={(preset ?? near).id === p.id ? 0 : -1}
                  onKeyDown={(event) => {
                    if (event.altKey || event.ctrlKey || event.metaKey) return;
                    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1
                      : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
                    if (!step) return;
                    event.preventDefault();
                    event.stopPropagation();
                    const buttons = event.currentTarget.closest('[role="radiogroup"]')!.querySelectorAll<HTMLButtonElement>('[role="radio"]');
                    const next = buttons[(Array.from(buttons).indexOf(event.currentTarget) + step + buttons.length) % buttons.length]!;
                    next.focus();
                    next.click();
                  }}
                  data-near={!preset && near.id === p.id ? "" : undefined}
                  onClick={() => send(p.id)}>
                  <Swatch lch={p.lch} />
                  <span>{p.name}</span>
                  {preset?.id === p.id && <Check aria-hidden="true" weight="bold" />}
                </button>
              </Tooltip>
            ))}
          </div>
          {props.onPickShade && (
            <Action icon={<Eyedropper />} onPress={() => props.onPickShade?.(onlyTooth ? props.activeFdi : null)}
              hint="Press a tooth on the photo to give the design its colour">Pick colour from photo</Action>
          )}
          {/* Every colour these set is a tooth's (`toothLch`); each end shows the tooth it leads to. */}
          <Slider label="Lightness" hint="Make the teeth darker or lighter, measured as L* from 0 black to 100 white" unit="L*" value={round1(tooth.l)} min={LCH_RANGE.l[0]} max={LCH_RANGE.l[1]} step={0.5} decimals={1}
            ends={[<ToothDot key="d" lch={toothLch({ ...tooth, l: LCH_RANGE.l[0] })} />, <ToothDot key="l" lch={toothLch({ ...tooth, l: LCH_RANGE.l[1] })} />]}
            endNames={["darker", "lighter"]}
            onCommit={(l) => send(encodeLch(toothLch({ ...tooth, l })))} />
          <Slider label="Warmth" hint="Make the teeth cooler and bluish-white or warmer and yellowish" value={Math.round(warmthOf(tooth) * 100)} min={0} max={100} step={2} unit="%"
            ends={[<ToothDot key="c" lch={toothLch({ l: tooth.l, ...warmthLch(0) })} />, <ToothDot key="w" lch={toothLch({ l: tooth.l, ...warmthLch(1) })} />]}
            endNames={["cooler", "warmer"]}
            onCommit={(w) => send(encodeLch(toothLch({ l: tooth.l, ...warmthLch(w / 100) })))} />
          <DetailedSettings>
            <Slider label="Incisal translucency" hint="Let more or less of the dark mouth show through the edges" value={Math.round(opticalSurface.translucency * 100)}
              unit="%" min={0} max={100} step={1}
              onPreview={(v) => sendSurface({ translucency: v / 100 }, true)}
              onCommit={(v) => sendSurface({ translucency: v / 100 })} />
            <Slider label="Highlights" hint="Make the light reflected by the enamel weaker or stronger" value={Math.round((opticalSurface.highlightStrength ?? 1) * 100)}
              unit="%" min={0} max={MAX_HIGHLIGHT_STRENGTH * 100} step={1} proposed={100}
              onPreview={(v) => sendSurface({ highlightStrength: v / 100 }, true)}
              onCommit={(v) => sendSurface({ highlightStrength: v / 100 })} />
            <Segmented label="Layer" options={RESTORATION_OPTIONS} value={opticalSurface.veneer === 1 ? "veneer" : "crown"}
              onChange={(kind) => sendSurface({ veneer: kind === "veneer" ? 1 : 0 })} />
            <ColourOptics tooth={tooth} surface={opticalSurface} onSurface={sendSurface} />
          </DetailedSettings>
        </section>
      )}
    </div>
  );
}
