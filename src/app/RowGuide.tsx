import { CHART_TEETH } from "./treatmentChartShapes";
import "./recordAlignment.css";

type Point = { x: number; y: number };
/** The three places that lay the row, in the order they are asked: the centrals' contact, then either canine's tip. */
export type RowPlace = "midline" | "right" | "left";

const outline = (fdi: number) => {
  const tooth = CHART_TEETH.find((t) => t.fdi === fdi)!;
  const points = [...tooth.d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => ({ x: +m[1]!, y: +m[2]! }));
  return { fdi, d: tooth.d, points };
};
const TEETH = [13, 12, 11, 21, 22, 23].map(outline);
const lowest = (points: readonly Point[]) => points.reduce((a, p) => (p.y > a.y ? p : a));
const xs = (fdi: number) => TEETH.find((t) => t.fdi === fdi)!.points.map((p) => p.x);
const contactX = (Math.max(...xs(11)) + Math.min(...xs(21))) / 2;
const DOTS: Record<RowPlace, Point> = {
  midline: { x: contactX, y: Math.max(...TEETH.filter((t) => t.fdi === 11 || t.fdi === 21).flatMap((t) => t.points.filter((p) => Math.abs(p.x - contactX) < 3).map((p) => p.y))) },
  right: lowest(TEETH[0]!.points),
  left: lowest(TEETH[5]!.points),
};
const ALL = TEETH.flatMap((t) => t.points);
const VIEWBOX = (() => {
  const x0 = Math.min(...ALL.map((p) => p.x)) - 2, x1 = Math.max(...ALL.map((p) => p.x)) + 2;
  const y0 = Math.min(...ALL.map((p) => p.y)) - 2, y1 = Math.max(...ALL.map((p) => p.y)) + 2;
  return `${x0} ${y0} ${x1 - x0} ${y1 - y0}`;
})();

/** The six front teeth with the places that lay the row: the ones asked for now are lit, the pressed ones filled. */
export function RowGuide({ asked, done }: { asked: readonly RowPlace[]; done: readonly RowPlace[] }) {
  return (
    <svg className="sd-row-guide" viewBox={VIEWBOX} aria-hidden="true">
      {TEETH.map((tooth) => <path key={tooth.fdi} className="sd-record-guide-tooth" d={tooth.d} />)}
      {(Object.keys(DOTS) as RowPlace[]).map((place) => {
        const at = DOTS[place];
        const state = asked.includes(place) ? "asked" : done.includes(place) ? "done" : "open";
        return (
          <g key={place} className="sd-record-guide-dot" data-state={state}>
            {state === "asked" && <circle className="sd-record-guide-halo" cx={at.x} cy={at.y} r="2.1" />}
            <circle className="sd-record-guide-mark" cx={at.x} cy={at.y} r={state === "asked" ? 1.15 : 0.85} />
          </g>
        );
      })}
    </svg>
  );
}
