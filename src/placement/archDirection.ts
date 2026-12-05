import { transformPoint2, type Matrix3, type PhotoCamera, type Point3 } from "../core/frames";
import type { ToothDesign, ViewPlan } from "../core/view";
import { pickScan, sourceRayThroughPhoto, type LoadedScan } from "../scan";
import { dot, sub } from "../scene/geometry";
import { toothFrame } from "../scene/teeth2d";

/** Lift all three user marks onto their own jaw once. A missing observation
 * leaves axial orientation unspecified and available for manual editing. */
export function observedArchDirection(
  plan: ViewPlan,
  scan: LoadedScan,
  camera: PhotoCamera,
  rawFromUpright: Matrix3,
) {
  const marks = plan.landmarks ?? [];
  const prefix = `arch-${scan.record.jaw}-`;
  const lastMid = [...marks]
    .reverse()
    .find((m) => m.origin === "hand" && m.id.startsWith(prefix) && m.id.endsWith("-incisalMidpoint"));
  if (!lastMid) return null;
  const key = lastMid.id.slice(0, -"incisalMidpoint".length);
  const right = marks.find((m) => m.id === key + "right" && m.origin === "hand")?.point;
  const left = marks.find((m) => m.id === key + "left" && m.origin === "hand")?.point;
  if (!right || !left) return null;
  const mid = lastMid.point;
  const hit = (p: typeof mid) =>
    pickScan(scan.mesh, sourceRayThroughPhoto(camera, transformPoint2(rawFromUpright, p)))?.point;
  const l = hit(left),
    r = hit(right),
    m = hit(mid);
  if (!l || !r || !m) return null;
  const across = sub(left, right);
  const toLeft = dot(sub(left, mid), across),
    toRight = dot(sub(mid, right), across);
  if (!(toLeft > 0 && toRight > 0)) return null;
  return (tooth: ToothDesign): Point3 => {
    const t = dot(sub(toothFrame(tooth.outline).centre, mid), across);
    const u = Math.max(-1, Math.min(1, t / (t < 0 ? toRight : toLeft)));
    // Tangent of the source-space parabola through the three observed points.
    const component = (axis: keyof Point3) => (l[axis] - r[axis]) / 2 + u * (l[axis] + r[axis] - 2 * m[axis]);
    return { x: component("x"), y: component("y"), z: component("z") };
  };
}
