import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Tooltip } from "../ui/controls";
import { CHART_TEETH, CHART_VIEWBOX } from "./treatmentChartShapes";
import "./treatmentScopePicker.css";

const ARCHES = [
  { jaw: "upper", label: "Upper arch", word: "Upper", fdis: [17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27] },
  { jaw: "lower", label: "Lower arch", word: "Lower", fdis: [47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37] },
] as const;
const CHART_ORDER: readonly number[] = ARCHES.flatMap((arch) => [...arch.fdis]);
/**
 * A new design: the front six (13–23). The person's own premolars and molars stay on the picture, untouched,
 * until the dentist marks them (as most smile design programs do, the design ends
 * at the canines).
 */
export const DEFAULT_TREATMENT_SCOPE: readonly number[] = ARCHES[0].fdis.filter((id) => id % 10 <= 3);
/** The numbers of an arch stand in one row, clear of its highest neck: a row reads calmer than numbers that ride each tooth. */
const NUMBER_ROW = {
  upper: Math.min(...CHART_TEETH.filter((tooth) => tooth.fdi < 30).map((tooth) => tooth.label[1])),
  lower: Math.max(...CHART_TEETH.filter((tooth) => tooth.fdi > 30).map((tooth) => tooth.label[1])),
} as const;
/** What the chart's drawing does, said once for all its teeth. */
const TEETH_HINT = "Press a tooth, or drag across several, to design it new or leave it as in the photo";
const PRESETS = [
  { label: "3–3", last: 3 },
  { label: "5–5", last: 5 },
] as const;

type Props = {
  readonly value: readonly number[];
  readonly onChange: (fdis: number[]) => void;
  /** If supplied, coverage of the chosen collection. An existing selection can always be cleared. */
  readonly availableFdis?: readonly number[];
};

function inChartOrder(selected: Set<number>) {
  return [...CHART_ORDER.filter((id) => selected.has(id)), ...[...selected].filter((id) => !CHART_ORDER.includes(id))];
}

export function TreatmentScopePicker({ value, onChange, availableFdis }: Props) {
  const scroll = useRef<HTMLDivElement>(null);
  // Which side of the chart a narrow screen shows: the side button of the shown side is lit.
  const [shownSide, setShownSide] = useState<"right" | "left" | "whole" | null>("right");
  useEffect(() => {
    const el = scroll.current;
    if (!el) return;
    const read = () => {
      const max = el.scrollWidth - el.clientWidth;
      setShownSide(max <= 2 ? "whole" : el.scrollLeft <= 2 ? "right" : el.scrollLeft >= max - 2 ? "left" : null);
    };
    read();
    el.addEventListener("scroll", read, { passive: true });
    const sized = new ResizeObserver(read);
    sized.observe(el);
    return () => { el.removeEventListener("scroll", read); sized.disconnect(); };
  }, []);
  const shade = "sd-chart-shade-" + useId().replace(/[^a-zA-Z0-9]/g, "");
  const anchor = useRef<number | null>(null);
  // A press on a tooth and a drag over others paints them all the way the first one went:
  // started on a free tooth it marks, started on a marked one it clears.
  const stroke = useRef<{ mark: boolean; last: number; teeth: Set<number> } | null>(null);
  const selected = new Set(value);
  const available = new Set(availableFdis ?? CHART_ORDER);

  function toggle(id: number, arch: readonly number[], range: boolean) {
    const next = new Set(selected);
    if (range && anchor.current !== null && arch.includes(anchor.current)) {
      const from = arch.indexOf(anchor.current), to = arch.indexOf(id);
      for (const fdi of arch.slice(Math.min(from, to), Math.max(from, to) + 1)) {
        if (available.has(fdi)) next.add(fdi);
      }
    } else if (next.has(id)) next.delete(id);
    else next.add(id);
    anchor.current = id;
    onChange(inChartOrder(next));
  }

  function paintTo(id: number) {
    const drag = stroke.current;
    if (!drag || id === drag.last) return;
    const arch = ARCHES.find((a) => (a.fdis as readonly number[]).includes(id))!.fdis as readonly number[];
    // a quick move skips teeth: those between the last tooth and this one in the same arch go too
    const from = arch.indexOf(drag.last);
    const ids = from < 0 ? [id] : arch.slice(Math.min(from, arch.indexOf(id)), Math.max(from, arch.indexOf(id)) + 1);
    for (const fdi of ids) {
      if (!drag.mark) drag.teeth.delete(fdi);
      else if (available.has(fdi)) drag.teeth.add(fdi);
    }
    drag.last = id;
    anchor.current = id;
    onChange(inChartOrder(drag.teeth));
  }

  function startStroke(event: ReactPointerEvent, id: number, arch: readonly number[]) {
    if (event.button !== 0) return;
    event.preventDefault();
    if (event.shiftKey) { toggle(id, arch, true); return; }
    const mark = !selected.has(id);
    const teeth = new Set(value);
    if (mark) teeth.add(id); else teeth.delete(id);
    stroke.current = { mark, last: id, teeth };
    anchor.current = id;
    onChange(inChartOrder(teeth));
  }

  useEffect(() => {
    const move = (event: PointerEvent) => {
      if (!stroke.current) return;
      const tooth = document.elementFromPoint(event.clientX, event.clientY)?.closest<SVGGElement>(".sd-treatment-scope__tooth[data-fdi]");
      if (tooth && tooth.getAttribute("aria-disabled") !== "true") paintTo(Number(tooth.dataset.fdi));
    };
    const end = () => { stroke.current = null; };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
  });

  function replaceArch(arch: readonly number[], ids: readonly number[]) {
    anchor.current = null;
    const next = new Set(value.filter((id) => !arch.includes(id)));
    for (const id of ids) next.add(id);
    onChange(inChartOrder(next));
  }

  return (
    <div className="sd-treatment-scope" role="group" aria-label="Teeth to design">
      {/* On a narrow screen the chart scrolls; these bring one side of the person's mouth into view, and the one of
          the side on screen is lit. A chart that stands whole has none. */}
      <div className="sd-treatment-scope__sides" role="group" aria-label="Show chart side" hidden={shownSide === "whole"}>
        <Tooltip hint="Bring the person's right side of the chart, 11 to 18, into view" side="bottom">
          <button type="button" className="sd-step-chip" aria-pressed={shownSide === "right"} onClick={() => scroll.current?.scrollTo({ left: 0 })}>
            Right side
          </button>
        </Tooltip>
        <Tooltip hint="Bring the person's left side of the chart, 21 to 28, into view" side="bottom">
          <button
            type="button"
            className="sd-step-chip"
            aria-pressed={shownSide === "left"}
            onClick={() => scroll.current?.scrollTo({ left: scroll.current.scrollWidth })}
          >
            Left side
          </button>
        </Tooltip>
      </div>
      <div className="sd-treatment-scope__scroll" ref={scroll}>
        <div className="sd-treatment-scope__chart">
          {ARCHES.map(({ jaw, label, word, fdis }) => {
            const presets = (
              <div className="sd-treatment-scope__presets">
                <span className="sd-treatment-scope__jaw" aria-hidden="true">{word}</span>
                {PRESETS.map(({ label: preset, last }) => {
                  const ids = fdis.filter((id) => id % 10 <= last);
                  const supported = ids.every((id) => available.has(id));
                  const current = fdis.every((id) => selected.has(id) === ids.includes(id));
                  const hint = current ? `Design none of the ${word.toLowerCase()} teeth`
                    : last === 3 ? `Design the six ${word.toLowerCase()} front teeth, canine to canine`
                    : `Design the ${word.toLowerCase()} teeth from the second premolar on one side to the other`;
                  return (
                    <Tooltip key={preset} hint={hint} side={jaw === "upper" ? "top" : "bottom"}>
                      <button
                        type="button"
                        className="sd-step-chip"
                        aria-pressed={current}
                        disabled={!supported && !current}
                        // A lit set is put off by the same press: no separate Clear beside it.
                        onClick={() => replaceArch(fdis, current ? [] : ids)}
                      >
                        {preset}
                      </button>
                    </Tooltip>
                  );
                })}
              </div>
            );
            // Both arches are drawn in one place, one layer each: the upper and lower teeth are
            // seen from the front in occlusion. A press lands on the visible outline of a tooth.
            const teeth = (
              // The drawing is one anchor: a tip on each small tooth would hide its neighbours.
              <Tooltip hint={TEETH_HINT} side={jaw === "upper" ? "top" : "bottom"}>
              <svg className="sd-treatment-scope__drawing" viewBox={CHART_VIEWBOX}>
                {/* A chosen tooth is filled from its neck to its edge (one colour unless the screen sets two). */}
                <defs>
                  <linearGradient id={`${shade}${jaw}`} x1="0" x2="0" y1={jaw === "upper" ? 0 : 1} y2={jaw === "upper" ? 1 : 0}>
                    <stop offset="0" className="sd-treatment-scope__neck" />
                    <stop offset="1" className="sd-treatment-scope__edge" />
                  </linearGradient>
                </defs>
                {CHART_TEETH.filter((tooth) => (tooth.fdi < 30) === (jaw === "upper")).map((tooth) => {
                  const on = selected.has(tooth.fdi);
                  const disabled = !on && !available.has(tooth.fdi);
                  const press = (range: boolean) => { if (!disabled) toggle(tooth.fdi, fdis, range); };
                  return (
                    <g
                      key={tooth.fdi}
                      role="button"
                      tabIndex={disabled ? -1 : 0}
                      className="sd-treatment-scope__tooth"
                      aria-label={`Include FDI ${tooth.fdi}`}
                      aria-description={TEETH_HINT}
                      aria-pressed={on}
                      aria-disabled={disabled || undefined}
                      data-fdi={tooth.fdi}
                      onPointerDown={(event) => { if (!disabled) startStroke(event, tooth.fdi, fdis); }}
                      onKeyDown={(event: KeyboardEvent) => {
                        if (event.key !== " " && event.key !== "Enter") return;
                        event.preventDefault();
                        press(event.shiftKey);
                      }}
                    >
                      <path d={tooth.d} vectorEffect="non-scaling-stroke" style={on ? { fill: `url(#${shade}${jaw})` } : undefined} />
                      {/* The number takes the press too: a back tooth shows only a sliver from the front. */}
                      <rect className="sd-treatment-scope__number-hit" x={tooth.label[0] - 1.4} y={NUMBER_ROW[jaw] - (jaw === "upper" ? 1.8 : 0.4)} width={2.8} height={2.2} />
                      <text x={tooth.label[0]} y={NUMBER_ROW[jaw]} className="sd-treatment-scope__number">
                        {tooth.fdi}
                      </text>
                    </g>
                  );
                })}
              </svg>
              </Tooltip>
            );
            return (
              <div key={label} role="group" aria-label={label} className="sd-treatment-scope__arch" data-jaw={jaw}>
                {jaw === "upper" ? <>{presets}{teeth}</> : <>{teeth}{presets}</>}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
