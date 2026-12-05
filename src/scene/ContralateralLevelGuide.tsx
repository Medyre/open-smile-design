import { isFdi, mirrorFdi } from "../core/fdi";
import type { EditScope, ViewPlan } from "../core/view";
import type { Camera } from "./camera";
import { midlineAxis } from "./edit";
import { dot, mul, sub } from "./geometry";
import { toothHandles } from "./targets";
import { toothFrame } from "./teeth2d";

type GuideProps = {
  readonly plan: ViewPlan;
  readonly cam: Camera;
  readonly active: string | null;
  readonly shapeScope?: EditScope;
  readonly temporaryPair?: boolean;
  readonly dragging: boolean;
};

// Distances use the same screen-pixel coordinate system as the handles.
// They govern a visual aid only and never enter the photo or case coordinates.
const APPROACH_PX = 14;
const ALIGNED_PX = 2;

export function contralateralLevel({ plan, cam, active, shapeScope, temporaryPair, dragging }: GuideProps) {
  if (!dragging || temporaryPair || (shapeScope && shapeScope.kind !== "single")) return null;
  // A drag of the edge or the neck (`toothZones.ts`): its level against the twin's.
  const match = /^tooth:(\d{2}):(edge|neck|pt:cusp)$/.exec(active ?? "");
  if (!match) return null;
  const fdi = Number(match[1]);
  if (!isFdi(fdi)) return null;
  const twin = mirrorFdi(fdi);
  const source = plan.teeth.find((tooth) => tooth.fdi === fdi);
  const reference = plan.teeth.find((tooth) => tooth.fdi === twin);
  // A kept tooth shows source pixels; its saved design outline cannot establish the original edge.
  if (!source || source.locked || source.state === "kept" || !reference || reference.state === "kept") return null;
  const points = [source, reference].map((tooth) => {
    if (tooth.outline.length < 3) return undefined;
    const frame = toothFrame(tooth.outline);
    if (!(frame.width > 0 && frame.length > 0)) return undefined;
    return toothHandles(frame, cam).find((handle) => handle.role === (match[2] === "neck" ? "cervical" : "incisal"))?.at;
  });
  const [moving, fixed] = points;
  if (!moving || !fixed) return null;
  const axis = midlineAxis(plan);
  const distance = dot(sub(moving, fixed), axis);
  if (!Number.isFinite(distance) || Math.abs(distance) > APPROACH_PX) return null;
  return { fixed, projected: sub(moving, mul(axis, distance)), aligned: Math.abs(distance) <= ALIGNED_PX };
}

export function ContralateralLevelGuide(props: GuideProps) {
  const guide = contralateralLevel(props);
  if (!guide) return null;
  const { fixed, projected, aligned } = guide;
  const d = `M${fixed.x} ${fixed.y}L${projected.x} ${projected.y}`;
  const stroke = aligned ? "var(--sd-handle-hot)" : "var(--sd-face-line)";
  return (
    <g className="sd-contralateral-level" data-aligned={aligned} aria-hidden="true" pointerEvents="none">
      <path d={d} stroke="var(--sd-overlay-casing)" strokeWidth={3.5} />
      <path d={d} stroke={stroke} strokeWidth={1.5} strokeDasharray={aligned ? undefined : "4 4"} />
      <circle cx={fixed.x} cy={fixed.y} r={3} fill="var(--sd-overlay-casing)" stroke={stroke} strokeWidth={1.5} />
    </g>
  );
}
