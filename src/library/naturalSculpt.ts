/**
 * The finer shape of a built-in crown (`teeth/morphology.ts`) as a bend of its
 * mesh: every vertex moved in the crown's own frame (x across, y from the neck
 * to the edge, z towards the palate) by how far each field stands from the
 * value the library crown has. Nothing moves at the neutral values. The bend
 * does not depend on z, so the outline is bent by the same map as the mesh.
 */
import { CLASS_MORPH, isIncisorClass, typeShares, typeWidthRatio, widthProfile, type MorphField } from "../teeth/morphology";
import { toothClassOf } from "../teeth/classes";

export type MorphValues = Readonly<Record<MorphField, number>>;

const clamp01 = (t: number) => Math.max(0, Math.min(1, t));

/**
 * y → y with everything above `y0` pressed to `keep` of its height, the bend
 * rounded over ±`soft` (its slope goes from 1 to `keep` along a parabola).
 */
function press(y: number, y0: number, keep: number, soft: number): number {
  const d = y - y0;
  if (d <= -soft) return y;
  if (d >= soft) return y0 + keep * d;
  return y0 - soft + (d + soft) - ((1 - keep) * (d + soft) ** 2) / (4 * soft);
}

/**
 * The map that takes a crown with the shape `from` to the shape `to`, or
 * null when they are the same. `distalSign` is +1 where distal is +x.
 */
export function morphDeformer(
  fdi: number, from: MorphValues, to: MorphValues, widthMm: number, lengthMm: number, distalSign: 1 | -1,
): ((x: number, y: number) => readonly [number, number]) | null {
  const changed = (Object.keys(to) as MorphField[]).filter((k) => Math.abs(to[k] - from[k]) > 1e-9);
  if (!changed.length) return null;
  const cls = toothClassOf(fdi);
  const c = CLASS_MORPH[cls];
  const incisor = isIncisorClass(cls);
  const W = widthMm, L = lengthMm, half = W / 2;
  // Above the shoulders of a cusp its slopes are the cusp's: its width follows the shoulders'.
  const shoulder = Math.min(c.mesialAngleAt, c.distalAngleAt);
  const zoneStart = incisor ? 0.6 : shoulder - 0.2;
  const edgeEdge = incisor ? 0.85 : 0.55;

  const typeFrom = typeShares(from), typeTo = typeShares(to);
  const profileChanged = changed.some((k) => k === "shapeOval" || k === "shapeRect" || k === "shapeTri"
    || k === "cervicalWidthRatio" || k === "maxWidthPosition");
  const dAsym = to.mdAsymmetry - from.mdAsymmetry;
  const dCurve = to.edgeCurvature - from.edgeCurvature;
  const dLobes = to.edgeIrregularity - from.edgeIrregularity;
  const dShift = incisor ? 0 : to.cuspTipShift - from.cuspTipShift;
  const corners = ([["mesial", -distalSign, c.mesialAngleAt, from.mesialAngleRadius, to.mesialAngleRadius],
    ["distal", distalSign, c.distalAngleAt, from.distalAngleRadius, to.distalAngleRadius]] as const)
    .filter(([, , , r0, r1]) => Math.abs(r1 - r0) > 1e-9)
    .map(([, sign, at, r0, r1]) => ({
      // The angle stands a little inside the greatest width.
      x: sign * 0.46 * W, y: at * L, reach: (2 * Math.max(r0, r1) + 0.04) * W, move: 0.45 * (r1 - r0) * W, sign,
    }));
  // A cusp opened or closed about the level of its shoulders: its height over them goes as 1 / tan(half angle).
  const angleScale = incisor || c.cuspAngleDeg === null
    ? 1
    : Math.tan((from.cuspAngleDeg * Math.PI) / 360) / Math.tan((to.cuspAngleDeg * Math.PI) / 360);
  // Wear grinds the edge flat: the top `band` of the length at full wear, pressed to 15 % of its height.
  const band = incisor ? 0.1 : cls === "canine" ? 0.12 : 0.08;
  const wear = to.wear - from.wear;
  const ground = band * L * Math.max(0, wear);
  const keep = 0.15;

  return (x, y) => {
    const t = clamp01(y / L);
    const xn = Math.max(-1, Math.min(1, x / half));
    const xm = -distalSign * xn; // mesial positive
    const edgeWeight = clamp01((t - zoneStart) / (1 - zoneStart)) ** 2;
    let nx = x, dy = 0;
    if (profileChanged || dAsym !== 0) {
      const tp = incisor ? t : Math.min(t, shoulder);
      let ratio = (typeWidthRatio(typeTo, tp) / typeWidthRatio(typeFrom, tp))
        * (widthProfile(tp, to.cervicalWidthRatio, to.maxWidthPosition, edgeEdge) / widthProfile(tp, from.cervicalWidthRatio, from.maxWidthPosition, edgeEdge));
      // The distal side converges to the neck more than the mesial one.
      if (xm < 0) ratio *= 1 - dAsym * 0.15 * (1 - clamp01(t / from.maxWidthPosition)) ** 2;
      ratio = Math.max(0.55, Math.min(1.5, ratio));
      nx = x * ratio;
      // A wider part never stands out past the crown's greatest width.
      if (Math.abs(nx) > Math.abs(x)) nx = Math.sign(x) * (Math.abs(x) + Math.min(Math.abs(nx) - Math.abs(x), 0.9 * Math.max(0, half - Math.abs(x))));
    }
    if (dCurve !== 0) {
      // An incisor's edge bows (its angles rise or fall against its middle); a cusp's slopes bulge or hollow.
      dy += incisor
        ? -dCurve * 0.06 * W * xn * xn * edgeWeight
        : dCurve * 0.05 * L * Math.sin(Math.PI * Math.abs(xn)) * edgeWeight;
    }
    if (dLobes !== 0 && incisor) {
      // Two notches between three lobes, a third of the half-width either side of the middle.
      const notch = (u: number) => Math.exp(-((u / 0.11) ** 2));
      dy -= dLobes * 0.035 * L * (notch(xn - 0.33) + notch(xn + 0.33)) * clamp01((t - 0.88) / 0.12) ** 2;
    }
    if (dAsym !== 0) {
      // The distal angle lower, the edge falling from mesial to distal.
      dy -= dAsym * L * (0.08 * clamp01(-xm) ** 2 + 0.03 * (1 - xm) / 2) * edgeWeight;
    }
    let dx = 0;
    for (const k of corners) {
      const d2 = ((x - k.x) ** 2 + (y - k.y) ** 2) / (k.reach * k.reach);
      if (d2 >= 1) continue;
      const m = (k.move * (1 - d2) ** 2) / Math.SQRT2;
      dx -= k.sign * m;
      dy -= m;
    }
    if (dShift !== 0) dx += -distalSign * dShift * W * clamp01((t - zoneStart) / (1 - zoneStart)) ** 1.5 * Math.max(0, 1 - xn * xn);
    let ny = y + dy;
    if (angleScale !== 1) ny = press(ny, shoulder * L, angleScale, 0.03 * L);
    if (ground > 0) ny = press(ny, L - ground / (1 - keep), keep, 0.02 * L);
    return [nx + dx, ny];
  };
}
