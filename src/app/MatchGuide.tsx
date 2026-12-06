import { MATCH_FEATURES, type MatchFeature } from "../face/matchAnchors";
import { Tooltip } from "../ui/controls";
import { CHART_TEETH } from "./treatmentChartShapes";

/** What the program asks for, in the words a person would use for the place. */
export const MATCH_FEATURE_NAMES: Record<MatchFeature, string> = {
  midline: "Between the central incisors",
  "right-canine": "Between the right lateral and canine",
  "left-canine": "Between the left lateral and canine",
  "right-lateral": "Between the right central and lateral",
  "left-lateral": "Between the left central and lateral",
};

type Point = { x: number; y: number };
type Drawn = { teeth: { fdi: number; d: string }[]; dots: Record<MatchFeature, Point>; viewBox: string };

/** The six front teeth of one jaw from the module's own chart, and where on them each place lies. */
function draw(jaw: "upper" | "lower"): Drawn {
  const upper = jaw === "upper";
  const q = upper ? [1, 2] : [4, 3];
  const outline = (fdi: number) => {
    const tooth = CHART_TEETH.find((t) => t.fdi === fdi)!;
    const points = [...tooth.d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => ({ x: +m[1]!, y: +m[2]! }));
    return { fdi, d: tooth.d, points };
  };
  type Tooth = ReturnType<typeof outline>;
  const teeth = [q[0]! * 10 + 3, q[0]! * 10 + 2, q[0]! * 10 + 1, q[1]! * 10 + 1, q[1]! * 10 + 2, q[1]! * 10 + 3].map(outline);
  const [canineR, lateralR, centralR, centralL, lateralL, canineL] = teeth as [Tooth, Tooth, Tooth, Tooth, Tooth, Tooth];
  const xs = (t: Tooth) => t.points.map((p) => p.x);
  // The cutting edge is the lowest part of an upper tooth and the highest of a lower one.
  const towardsEdge = (a: number, b: number) => (upper ? Math.max(a, b) : Math.min(a, b));
  const awayFromEdge = (a: number, b: number) => (upper ? Math.min(a, b) : Math.max(a, b));
  const edgeAt = (t: Tooth, x: number) => {
    const width = Math.max(...xs(t)) - Math.min(...xs(t));
    return t.points.filter((p) => Math.abs(p.x - x) < 0.3 * width).reduce((y, p) => towardsEdge(y, p.y), upper ? -Infinity : Infinity);
  };
  const between = (a: Tooth, b: Tooth): Point => {
    const x = (Math.max(...xs(a)) + Math.min(...xs(b))) / 2;
    return { x, y: awayFromEdge(edgeAt(a, x), edgeAt(b, x)) };
  };
  const all = teeth.flatMap((t) => t.points);
  const x0 = Math.min(...all.map((p) => p.x)) - 2,
    x1 = Math.max(...all.map((p) => p.x)) + 2,
    y0 = Math.min(...all.map((p) => p.y)) - 2,
    y1 = Math.max(...all.map((p) => p.y)) + 2;
  return {
    teeth,
    dots: {
      midline: between(centralR, centralL),
      "right-canine": between(canineR, lateralR),
      "left-canine": between(lateralL, canineL),
      "right-lateral": between(lateralR, centralR),
      "left-lateral": between(centralL, lateralL),
    },
    viewBox: `${x0} ${y0} ${x1 - x0} ${y1 - y0}`,
  };
}
const DRAWN = { upper: draw("upper"), lower: draw("lower") };

/** What a press on a place in the guide does. */
const GUIDE_HINT = "Press a place to mark it next on both photos";

/**
 * The front teeth with the places to mark: the one asked for now is lit, the
 * marked ones are filled. A press on a place asks for it next.
 */
export function MatchGuide({
  jaw,
  asked,
  done,
  onAsk,
}: {
  jaw: "upper" | "lower";
  asked: MatchFeature;
  done: ReadonlySet<MatchFeature>;
  onAsk: (feature: MatchFeature) => void;
}) {
  const { teeth, dots, viewBox } = DRAWN[jaw];
  return (
    <span className="sd-record-guide">
      {/* One tip for the drawing: a tip on each small place would hide the next one. */}
      <Tooltip hint={GUIDE_HINT} side="bottom">
      <svg viewBox={viewBox} role="group" aria-label="Points to mark">
        {teeth.map((tooth) => (
          <path key={tooth.fdi} className="sd-record-guide-tooth" d={tooth.d} />
        ))}
        {MATCH_FEATURES.map((feature) => {
          const at = dots[feature];
          const state = feature === asked ? "asked" : done.has(feature) ? "done" : "open";
          return (
            <g
              key={feature}
              className="sd-record-guide-dot"
              data-state={state}
              role="button"
              tabIndex={0}
              aria-label={MATCH_FEATURE_NAMES[feature]}
              aria-description={GUIDE_HINT}
              aria-current={feature === asked || undefined}
              onClick={() => onAsk(feature)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                onAsk(feature);
              }}
            >
              <circle className="sd-record-guide-hit" cx={at.x} cy={at.y} r="2.6" />
              {state === "asked" && <circle className="sd-record-guide-halo" cx={at.x} cy={at.y} r="2.1" />}
              <circle className="sd-record-guide-mark" cx={at.x} cy={at.y} r={state === "asked" ? 1.15 : 0.85} />
            </g>
          );
        })}
      </svg>
      </Tooltip>
      <span className="sd-record-guide-name">{MATCH_FEATURE_NAMES[asked]}</span>
    </span>
  );
}
