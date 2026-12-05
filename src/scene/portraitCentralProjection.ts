import type { Point, ToothDesign } from "../core/view";
import { add, curveThrough, dot, mul, norm, sampleCurve } from "./geometry";
import type { ToothFrame } from "./teeth2d";

export const EDGE_SAMPLE_X = [0.25, 0.75] as const;

function intersections(points: readonly Point[], coordinate: number, axis: "x" | "y"): number[] {
  const other = axis === "x" ? "y" : "x";
  const values: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!, b = points[(i + 1) % points.length]!;
    if ((a[axis] <= coordinate && coordinate < b[axis]) || (b[axis] <= coordinate && coordinate < a[axis])) {
      const t = (coordinate - a[axis]) / (b[axis] - a[axis]);
      values.push(a[other] + t * (b[other] - a[other]));
    }
  }
  return values;
}

/** Projects the labial body separately from the gingival zenith. Moving the
 * cervical collar should not rotate the body or the central incisal chord. */
export function portraitCentralProjection(tooth: ToothDesign, horizon: Point, padX: number) {
  const outline = tooth.form ? tooth.outline : sampleCurve(curveThrough(tooth.outline, true), 6);
  if (outline.length < 4) return null;
  const faceDown = { x: -horizon.y, y: horizon.x };
  const frontal = outline.map((point) => ({ x: dot(point, horizon), y: dot(point, faceDown) }));
  const ys = frontal.map((p) => p.y);
  const edge = Math.max(...ys);
  const height = edge - Math.min(...ys);
  if (height < 2) return null;
  const bodyCentre = (depth: number) => {
    const xs = intersections(frontal, edge - height * depth, "y");
    return (Math.min(...xs) + Math.max(...xs)) * 0.5;
  };
  const tilt = bodyCentre(0.22) - bodyCentre(0.44);
  if (!Number.isFinite(tilt)) return null;
  const u = norm(add(mul(faceDown, height * 0.22), mul(horizon, tilt)));
  const v = { x: u.y, y: -u.x };
  const local = outline.map((point) => ({ x: dot(point, v), y: dot(point, u) }));
  const x = local.map((p) => p.x);
  const xMin = Math.min(...x), xMax = Math.max(...x);
  const y = local.map((p) => p.y);
  const yMin = Math.min(...y), yMax = Math.max(...y);
  const width = xMax - xMin, length = yMax - yMin;
  if (width < 2 || length < 2) return null;
  const mid = (xMin + xMax) * 0.5;
  const frame: Pick<ToothFrame, "zenith" | "u" | "v" | "vMin" | "vMax" | "length" | "width"> = {
    zenith: add(mul(v, mid), mul(u, yMin)),
    u, v, vMin: -width * 0.5, vMax: width * 0.5, length, width,
  };
  const incisal = EDGE_SAMPLE_X.map((t) => {
    const transverse = mid + (t - 0.5) * width * padX;
    return Math.max(...intersections(local, transverse, "x")) - yMin;
  });
  return incisal.every(Number.isFinite) ? { frame, incisal } : null;
}
