/**
 * Colour › Detailed settings below the highlights and the layer, each part parted by a hairline. Every value is a
 * crown's surface (`teeth/optics.ts`), drawn by the crown shader.
 */
import { lchToSrgb, srgbCss, type Lch } from "../core/shade";
import { opalescenceTypeOf, OPTICS_RANGES, opticsOf, type OpalescenceType, type SurfaceCharacter } from "../teeth";
import { Button, Slider } from "../ui/controls";
import { cervicalChromaShown, edgeOf, edgePatch, neckOf, neckPatch, thirdLch } from "./colourThirds";
import { FormChoice } from "./FormFields";

const round1 = (v: number) => Math.round(v * 10) / 10;

/** A slider's end drawn as the colour it leads to (any colour, not held to a tooth's: an amber, a white). */
function Dot({ lch }: { lch: Lch }) {
  return <span className="sd-tooth-dot" aria-hidden="true" style={{ background: srgbCss(lchToSrgb(lch)) }} />;
}

/**
 * The incisal half of a crown, its edge below: where its dentin ends (the line) and the enamel alone below it, the
 * opalescent zone (shaded), for each of the three types.
 */
const EDGE_HALF = "V21.5Q30 27 24.5 27H15.5Q10 27 10 21.5Z";
const OPAL_DRAWINGS: Readonly<Record<OpalescenceType, { readonly dentin: string; readonly zone: string }>> = {
  1: {
    dentin: "M10 14C10.5 24.5 16.2 24.5 16.7 14C17.2 24.5 22.8 24.5 23.3 14C23.8 24.5 29.5 24.5 30 14",
    zone: `M10 14C10.5 24.5 16.2 24.5 16.7 14C17.2 24.5 22.8 24.5 23.3 14C23.8 24.5 29.5 24.5 30 14${EDGE_HALF}`,
  },
  4: { dentin: "M10 17.4H30", zone: `M10 17.4H30${EDGE_HALF}` },
  5: { dentin: "M13.4 3V24.2H26.6V3", zone: `M10 3H13.4V24.2H26.6V3H30${EDGE_HALF}` },
};

function OpalDrawing({ type }: { type: OpalescenceType }) {
  const d = OPAL_DRAWINGS[type];
  return (
    <svg viewBox="0 0 40 30" className="sd-face-drawing sd-crown-drawing" aria-hidden="true">
      <path className="sd-crown-zone" d={d.zone} />
      <path d="M10 3V21.5Q10 27 15.5 27H24.5Q30 27 30 21.5V3" />
      <path className="sd-crown-detail" d={d.dentin} />
    </svg>
  );
}

/** White spots: a torn patch at the distal incisal angle (a small one at the other), scattered soft patches, broken bands. */
const SPOT_PATHS: Readonly<Record<number, string>> = {
  0: "M13.4 18.6c.9-2.3 3.5-2.8 5-1.4c1.4-1 3.4.1 2.9 1.9c1 1.3-.3 3.1-2.1 2.7c-1.1 1.3-3.4 1-3.9-.4c-1.7-.1-2.5-1.6-1.9-2.8zM25.1 20.4c.7-1 2.2-.7 2.4.3c.5 1-.7 1.9-1.6 1.5c-1 0-1.3-1.1-.8-1.8z",
  1: "M13.5 17.8q1.4-2.2 3.3-.7q1.7-1.4 2.7.7M20.8 15.6q1.5-1.5 2.9 0q1.7-.4 1.9 1.3M15.8 21.6q1.6-1.3 3.1.2q1.6-1.1 2.9.4q1.3-.3 1.5 1",
  2: "M12.5 12.6q2-.8 4 0M19.2 12.9q2.5-.9 5 .1M13.6 16.9q2.2-.8 4.4 0M20.6 17.3q2-.7 4 .2M12.8 21.5q2.4-.9 4.8 0M21.9 21.8q1.8-.6 3.5.1",
};

function SpotDrawing({ shape }: { shape: number }) {
  return (
    <svg viewBox="0 0 40 30" className="sd-face-drawing sd-crown-drawing" aria-hidden="true">
      <path d="M10 3V21.5Q10 27 15.5 27H24.5Q30 27 30 21.5V3" />
      <path className="sd-crown-detail" d={SPOT_PATHS[shape]} />
    </svg>
  );
}

/** The three forms of the opalescent zone (`OPALESCENCE_TYPES`): tongues between the mamelons, an even band, the sides. */
const OPAL_OPTIONS = [
  { value: "1", word: "Mamelons", hint: "Show the bluish glow in tongues between the mamelons at the edge" },
  { value: "4", word: "Even band", hint: "Show the bluish glow as an even band along the edge" },
  { value: "5", word: "Sides", hint: "Show the bluish glow along the sides and the edge of the crown" },
] as const;

const SPOT_OPTIONS = [
  { value: "0", word: "Spot", hint: "Lay a torn white patch near an incisal corner" },
  { value: "1", word: "Cloud", hint: "Scatter soft white patches over the crown" },
  { value: "2", word: "Bands", hint: "Lay broken white bands across the crown" },
] as const;

const AMBER: Lch = { l: 74, c: 34, h: 70 };
const WHITE: Lch = { l: 96, c: 2, h: 85 };

/**
 * Colour › Detailed below the highlights and the layer: the neck and the edge, each one value against the middle
 * (`neckPatch`, `edgePatch`); the opalescence (how strong, and then the form of its zone), the halo, and
 * the characterisations (white spots, cracks, the mamelons' colour). A value that only says how something set looks
 * (a spot's form and strength, the cracks' colour, the opalescence's pattern) is shown once that thing is set, the
 * mamelons' colour while there are mamelons (not with the band or the sides). A
 * value no longer offered (the thirds' own chroma and hue, the halo's spikes, a worn rim, a spot's size) stays in
 * effect as it was saved.
 */
export function ColourOptics(props: {
  /** The shade as the sliders show it (a tooth's colour): the middle third. */
  readonly tooth: Lch;
  readonly surface: SurfaceCharacter;
  readonly onSurface: (patch: Partial<SurfaceCharacter>, preview?: boolean) => void;
}) {
  const { tooth, surface, onSurface } = props;
  const o = opticsOf(surface);
  /** A slider of one optical value shown in its own unit: `k` times the stored value. */
  const slide = (key: keyof SurfaceCharacter, label: string, hint: string, value: number, opts: {
    readonly min: number; readonly max: number; readonly step: number; readonly k?: number; readonly unit?: string;
    readonly centred?: boolean; readonly ends?: readonly [Lch, Lch]; readonly endNames?: readonly [string, string];
    readonly proposed?: number; readonly decimals?: number;
  }) => {
    const k = opts.k ?? 1;
    return (
      <Slider key={key} label={label} hint={hint} value={round1(value * k)} min={opts.min} max={opts.max} step={opts.step} unit={opts.unit}
        decimals={opts.decimals} centred={opts.centred} proposed={opts.proposed}
        ends={opts.ends ? [<Dot key="a" lch={opts.ends[0]} />, <Dot key="b" lch={opts.ends[1]} />] : undefined}
        endNames={opts.endNames}
        onPreview={(v) => onSurface({ [key]: v / k }, true)}
        onCommit={(v) => onSurface({ [key]: v / k })} />
    );
  };
  // The neck's and the edge's colour at a value of their slider, as a swatch.
  const neckAt = (t: number) => {
    const p = neckPatch(t, tooth);
    return thirdLch(tooth, p.cervicalLightness, cervicalChromaShown(p.cervicalChroma, tooth), p.cervicalHue);
  };
  const edgeAt = (t: number) => {
    const p = edgePatch(t, tooth);
    return thirdLch(tooth, p.incisalLightness, p.incisalChroma, p.incisalHue);
  };
  // The mamelons are drawn where the dentin ends in lobes: the first form of the opalescent zone, or no opalescence (the
  // crown shader's rule); with a band or the sides there are none to colour.
  const mamelons = o.opalescence <= 0 || o.opalescenceType === 1;
  const neck = Math.round(neckOf(surface.cervicalChroma) * 100);
  const edge = Math.round(edgeOf(o.incisalLightness) * 100);
  return (
    <>
      <fieldset className="sd-form-part">
        <legend className="sd-visually-hidden">Thirds</legend>
        <Slider label="Neck" hint="Make the third at the gum lighter or warmer than the middle" value={neck} min={-100} max={100} step={5} unit="%" centred proposed={0}
          ends={[<Dot key="a" lch={neckAt(-1)} />, <Dot key="b" lch={neckAt(1)} />]} endNames={["lighter", "warmer"]}
          onPreview={(v) => onSurface(neckPatch(v / 100, tooth), true)}
          onCommit={(v) => onSurface(neckPatch(v / 100, tooth))} />
        <Slider label="Edge" hint="Make the incisal third greyer and more see-through or lighter" value={edge} min={-100} max={100} step={5} unit="%" centred proposed={0}
          ends={[<Dot key="a" lch={edgeAt(-1)} />, <Dot key="b" lch={edgeAt(1)} />]} endNames={["greyer", "lighter"]}
          onPreview={(v) => onSurface(edgePatch(v / 100, tooth), true)}
          onCommit={(v) => onSurface(edgePatch(v / 100, tooth))} />
      </fieldset>
      <fieldset className="sd-form-part">
        <legend className="sd-visually-hidden">Opalescence</legend>
        {slide("opalescence", "Opalescence", "Set how strongly the edge glows bluish where light passes through it", o.opalescence, { min: 0, max: 100, step: 1, k: 100, unit: "%" })}
        {o.opalescence > 0 && (
          <FormChoice label="Opalescence type" options={OPAL_OPTIONS} value={String(o.opalescenceType) as (typeof OPAL_OPTIONS)[number]["value"]}
            drawing={(v) => <OpalDrawing type={opalescenceTypeOf(Number(v))} />}
            onChange={(v) => onSurface({ opalescenceType: Number(v) })} />
        )}
        {slide("halo", "Halo", "Set the strength of the bright rim along the incisal edge", o.halo, { min: 0, max: 100, step: 1, k: 100, unit: "%" })}
      </fieldset>
      <fieldset className="sd-form-part">
        <legend className="sd-visually-hidden">Characterisation</legend>
        <FormChoice label="White spots" options={SPOT_OPTIONS} value={o.intensive > 0 ? String(o.intensiveShape) as (typeof SPOT_OPTIONS)[number]["value"] : null}
          drawing={(v) => <SpotDrawing shape={Number(v)} />}
          onChange={(v) => onSurface({ intensiveShape: Number(v), ...(o.intensive > 0 ? {} : { intensive: 0.4 }) })} />
        {o.intensive > 0 && slide("intensive", "Spot strength", "Make the white spots fainter or stronger", o.intensive, { min: 0, max: 100, step: 1, k: 100, unit: "%" })}
        {slide("cracks", "Cracks", "Set how many fine enamel cracks the crowns show", o.cracks, { ...rangeOf("cracks"), step: 1 })}
        {o.cracks > 0 && slide("crackTint", "Crack colour", "Tint the cracks toward amber or toward white", o.crackTint, {
          min: -100, max: 100, step: 5, k: 100, unit: "%", centred: true, ends: [AMBER, WHITE], endNames: ["amber", "white"],
        })}
        {mamelons && slide("mamelonTint", "Mamelon colour", "Tint the mamelons toward amber or toward white", o.mamelonTint, {
          min: -100, max: 100, step: 5, k: 100, unit: "%", centred: true, ends: [AMBER, WHITE], endNames: ["amber", "white"],
        })}
        {(o.intensive > 0 || o.cracks > 0 || (mamelons && o.mamelonTint !== 0)) &&
          <Button hint="Place the spots, cracks and mamelon marks differently" onPress={() => onSurface({ characterSeed: (o.characterSeed + 1) % (OPTICS_RANGES.characterSeed[1] + 1) })}>Vary</Button>}
      </fieldset>
    </>
  );
}

const rangeOf = (key: keyof typeof OPTICS_RANGES) => ({ min: OPTICS_RANGES[key][0], max: OPTICS_RANGES[key][1] });
