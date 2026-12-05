import type { Point, ToothDesign } from "../core/view";
import { add, sub, mul, dot } from "./geometry";
import { toothFrame } from "./teeth2d";

export type CrownAnchors = readonly [Point, Point, Point, Point];

export function outlineAnchors(tooth: ToothDesign): CrownAnchors {
  const f = toothFrame(tooth.outline);
  return [f.zenith, add(f.zenith, mul(f.u, f.length)), add(f.zenith, mul(f.v, f.vMin)), add(f.zenith, mul(f.v, f.vMax))];
}
function axes([neck, edge, a, b]: CrownAnchors) {
  const long = sub(edge, neck);
  const height = Math.hypot(long.x, long.y);
  if (!(height >= 2)) return null;
  const u = mul(long, 1 / height);
  const v = { x: u.y, y: -u.x };
  const x1 = dot(sub(a, neck), v), x2 = dot(sub(b, neck), v);
  const left = Math.min(x1, x2), right = Math.max(x1, x2);
  if (!(left < -0.5 && right > 0.5)) return null;
  return { neck, height, u, v, left, right };
}

/** Map the cervical origin, long-axis length, and each transverse half-width independently.
 * The same mapping in reverse restores the source frame when a photo registration changes. */
export function mapCrownOutline(outline: readonly Point[], from: CrownAnchors, to: CrownAnchors) {
  const a = axes(from), b = axes(to);
  if (!a || !b || dot(a.u, b.u) <= 0) return null;
  return outline.map(point => {
    const d = sub(point, a.neck);
    const x = dot(d, a.v), y = dot(d, a.u);
    return add(b.neck, add(mul(b.v, x * (x < 0 ? b.left / a.left : b.right / a.right)), mul(b.u, y * b.height / a.height)));
  });
}
