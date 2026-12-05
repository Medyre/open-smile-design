import type { Point, ViewPlan } from "../core/view";
import { midlineAxis } from "./edit";
import { add, curveThrough, dot, mul, sampleCurve } from "./geometry";

/**
 * Protect the original pixels under the selected tooth's transverse span.
 * The span follows the edited facial midline and covers the full aperture in
 * that area, so retained enamel and gingiva both come from the source photo.
 */
export function preservedToothAreas(plan: ViewPlan): Point[][] {
  const kept = plan.teeth.filter((tooth) => tooth.state === "kept");
  if (kept.length === 0 || plan.mouthOpening.length < 3) return [];

  const vertical = midlineAxis(plan);
  const across = { x: vertical.y, y: -vertical.x };
  const mouthLevels = sampleCurve(curveThrough(plan.mouthOpening, true)).map((point) => dot(point, vertical));
  const top = Math.min(...mouthLevels) - 1;
  const bottom = Math.max(...mouthLevels) + 1;
  const at = (x: number, y: number): Point => add(mul(across, x), mul(vertical, y));

  return kept.map((tooth) => {
    const outline = tooth.form ? tooth.outline : sampleCurve(curveThrough(tooth.outline, true));
    const transverse = outline.map((point) => dot(point, across));
    const left = Math.min(...transverse);
    const right = Math.max(...transverse);
    const hasOpposing = plan.teeth.some(other => (other.fdi < 30) !== (tooth.fdi < 30));
    const levels = outline.map(point => dot(point, vertical));
    const start = hasOpposing && tooth.fdi >= 30 ? Math.min(...levels) : top;
    const end = hasOpposing && tooth.fdi < 30 ? Math.max(...levels) : bottom;
    return [at(left, start), at(right, start), at(right, end), at(left, end)];
  });
}
