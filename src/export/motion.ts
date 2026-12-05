import { transformPoint2, type Matrix3 } from "../core/frames";
import type { FaceLine, Point, ViewPlan } from "../core/view";
import type { FaceDetection } from "../face/landmarks";
import { add, dot, len, mul, perp, sub } from "../scene/geometry";

export type MotionSample = { readonly time: number; readonly face: FaceDetection | null };

type MotionGuides = Pick<FaceDetection, "lines" | "mouthOpening">;

function basis(lines: readonly FaceLine[]) {
  const eyes = lines.find((line) => line.key === "interpupillary")?.points;
  const lip = lines.find((line) => line.key === "upperLip")?.points;
  const ends = lines.find((line) => line.key === "commissural")?.points;
  if (!eyes?.[0] || !eyes[1] || !lip?.length || !ends?.[0] || !ends[1]) return null;
  const across = sub(ends[1], ends[0]);
  const distance = len(across);
  const eyeWidth = len(sub(eyes[1], eyes[0]));
  if (!(distance > 1 && eyeWidth > 1)) return null;
  const along = mul(across, 1 / distance);
  const down = perp(along);
  const middle = mul(add(ends[0], ends[1]), 0.5);
  const lipCenter = lip[Math.floor(lip.length / 2)]!;
  const origin = add(middle, mul(down, dot(sub(lipCenter, middle), down)));
  return { origin, along, down, eyeWidth };
}

/** Relative similarity from the reference portrait into the decoded video frame. */
export function motionTransform(plan: ViewPlan, frame: MotionGuides): Matrix3 | null {
  const before = basis(plan.lines);
  const after = basis(frame.lines);
  if (!before || !after || frame.mouthOpening.length < 3) return null;
  const k = after.eyeWidth / before.eyeWidth;
  const a = k * (after.along.x * before.along.x + after.down.x * before.down.x);
  const b = k * (after.along.x * before.along.y + after.down.x * before.down.y);
  const c = k * (after.along.y * before.along.x + after.down.y * before.down.x);
  const d = k * (after.along.y * before.along.y + after.down.y * before.down.y);
  return [a, b, after.origin.x - a * before.origin.x - b * before.origin.y,
    c, d, after.origin.y - c * before.origin.x - d * before.origin.y, 0, 0, 1];
}

/** Keep the design's authored dimensions relative to facial scale. The tracked inner lip masks each frame. */
export function retargetSmile(plan: ViewPlan, frame: MotionGuides): ViewPlan | null {
  const transform = motionTransform(plan, frame);
  if (!transform) return null;
  const map = (point: Point): Point => transformPoint2(transform, point);
  return {
    ...plan,
    lines: frame.lines,
    mouthOpening: frame.mouthOpening,
    teeth: plan.teeth.map((tooth) => ({ ...tooth, outline: tooth.outline.map(map) })),
  };
}

function mixPoints(a: readonly Point[], b: readonly Point[], amount: number): readonly Point[] {
  if (a.length !== b.length) return a;
  return a.map((point, i) => ({
    x: point.x + (b[i]!.x - point.x) * amount,
    y: point.y + (b[i]!.y - point.y) * amount,
  }));
}

/** Interpolate stable adjacent observations. A gap in tracking stays a gap. */
export function guidesAt(samples: readonly MotionSample[], time: number): MotionGuides | null {
  const index = samples.findIndex((sample) => sample.time >= time);
  if (index === 0) return samples[0]!.face;
  if (index === -1) return samples.at(-1)?.face ?? null;
  const a = samples[index - 1]!;
  const b = samples[index]!;
  if (!a.face || !b.face) return (time < (a.time + b.time) / 2 ? a.face : b.face);
  const mix = (time - a.time) / (b.time - a.time);
  return {
    lines: a.face.lines.map((line) => {
      const next = b.face!.lines.find((item) => item.key === line.key);
      return next ? { ...line, points: mixPoints(line.points, next.points, mix) } : line;
    }),
    mouthOpening: mixPoints(a.face.mouthOpening, b.face.mouthOpening, mix),
  };
}
