import type { Point, ToothDesign } from "../core/view";
import { add, curveThrough, dot, mul, sampleCurve } from "./geometry";
import type { ToothFrame } from "./teeth2d";

type Crown = { readonly tooth: ToothDesign; readonly frame: ToothFrame };

/** Find the cervical space under a proximal contact. An open proximal
 * gap does not supply a contact or justify creating a tall papilla. */
export function papillaTipBetween(
  left: Crown, right: Crown, across: Point, down: Point, contactDepth: number,
): Point | null {
  const transform = ({ tooth }: Crown) => {
    const outline = tooth.form ? tooth.outline : sampleCurve(curveThrough(tooth.outline, true), 5);
    return outline.map((p) => ({ x: dot(p, across), y: dot(p, down) }));
  };
  const a = transform(left), b = transform(right);
  const innerX = (outline: readonly Point[], y: number, isLeft: boolean) => {
    let boundary = isLeft ? -Infinity : Infinity;
    for (let i = 0; i < outline.length; i++) {
      const one = outline[i]!, two = outline[(i + 1) % outline.length]!;
      if (Math.min(one.y, two.y) > y || Math.max(one.y, two.y) <= y) continue;
      const x = one.x + (two.x - one.x) * (y - one.y) / (two.y - one.y);
      boundary = isLeft ? Math.max(boundary, x) : Math.min(boundary, x);
    }
    return boundary;
  };
  const start = (dot(left.frame.zenith, down) + dot(right.frame.zenith, down)) * 0.5;
  const height = (left.frame.length + right.frame.length) * 0.5;
  const width = Math.min(left.frame.width, right.frame.width);
  if (height < 2 || width < 2) return null;
  const examineUntil = Math.min(0.71, contactDepth - 0.04);
  let nearest: { readonly y: number; readonly gap: number } | undefined;
  for (let fraction = 0.30; fraction <= examineUntil; fraction += 0.025) {
    const y = start + height * fraction;
    const gap = innerX(b, y, false) - innerX(a, y, true);
    if (!Number.isFinite(gap)) continue;
    if (!nearest || gap <= nearest.gap) nearest = { y, gap };
    if (gap <= width * 0.025) break;
  }
  if (!nearest || nearest.gap > width * 0.085) return null;
  const y = Math.max(start + height * 0.26, nearest.y - height * 0.025);
  const x = (innerX(a, y, true) + innerX(b, y, false)) * 0.5;
  return Number.isFinite(x) ? add(mul(across, x), mul(down, y)) : null;
}
