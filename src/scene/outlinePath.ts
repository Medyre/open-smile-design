/**
 * A tooth's outline, or any chain of cubic curves, as a canvas path.
 */
import type { ToothDesign } from "../core/view";
import { curveThrough, type Cubic } from "./geometry";

export function bezierPath(cubics: readonly Cubic[], closed: boolean): Path2D {
  const path = new Path2D();
  if (cubics.length === 0) return path;
  path.moveTo(cubics[0]!.p0.x, cubics[0]!.p0.y);
  for (const c of cubics) path.bezierCurveTo(c.c1.x, c.c1.y, c.c2.x, c.c2.y, c.p3.x, c.p3.y);
  if (closed) path.closePath();
  return path;
}

export function toothOutlinePath(t: ToothDesign): Path2D {
  return t.form
    ? new Path2D(t.outline.map(({ x, y }, i) => `${i ? "L" : "M"}${x} ${y}`).join("") + "Z")
    : bezierPath(curveThrough(t.outline, true), true);
}
