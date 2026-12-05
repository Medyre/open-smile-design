import { multiplyMatrix4, type Matrix3, type Matrix4, type Point3 } from "../core/frames";
import type { PlanTooth } from "../core/plan";

export type CrownPose = NonNullable<PlanTooth["pose3d"]> & {
  readonly origin?: "proposed" | "hand";
};

export type SourcePoseValues = {
  readonly translationMm: Point3;
  /** Extrinsic rotations about source X, then Y, then Z. Values are in degrees. */
  readonly rotationDeg: Point3;
};

export const ZERO: Point3 = { x: 0, y: 0, z: 0 };

export function rigidMatrix(rotation: Matrix3, translation: Point3): Matrix4 {
  return [
    rotation[0], rotation[1], rotation[2], translation.x,
    rotation[3], rotation[4], rotation[5], translation.y,
    rotation[6], rotation[7], rotation[8], translation.z,
    0, 0, 0, 1,
  ];
}

function rotationDeg({ x, y, z }: Point3): Matrix3 {
  if (![x, y, z].every(Number.isFinite)) throw new RangeError("Expected finite rotation angles");
  const radians = Math.PI / 180;
  const [sx, sy, sz] = [x, y, z].map((value) => Math.sin(value * radians)) as [number, number, number];
  const [cx, cy, cz] = [x, y, z].map((value) => Math.cos(value * radians)) as [number, number, number];
  return [
    cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx,
    sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx,
    -sy, cy * sx, cy * cx,
  ];
}

function setTranslation(matrix: Matrix4, { x, y, z }: Point3): Matrix4 {
  if (![x, y, z].every(Number.isFinite)) throw new RangeError("Expected a finite source position");
  return [
    matrix[0], matrix[1], matrix[2], x,
    matrix[4], matrix[5], matrix[6], y,
    matrix[8], matrix[9], matrix[10], z,
    0, 0, 0, 1,
  ];
}

/** Reads absolute source coordinates from the persisted pose without rounding. */
export function readCrownPose({ "source<-tooth": m }: CrownPose): SourcePoseValues {
  const degrees = 180 / Math.PI;
  const cy = Math.hypot(m[0], m[4]);
  const free = cy > 1e-12;
  return {
    translationMm: { x: m[3], y: m[7], z: m[11] },
    rotationDeg: {
      x: free ? Math.atan2(m[9], m[10]) * degrees : 0,
      y: Math.atan2(-m[8], cy) * degrees,
      z: Math.atan2(free ? m[4] : -m[1], free ? m[0] : m[5]) * degrees,
    },
  };
}

export function applyPoseEdit(
  pose: CrownPose,
  sourcePose: Partial<SourcePoseValues> | undefined,
  translationMm: Point3 | undefined,
  anglesDeg: Point3 | undefined,
): CrownPose {
  if (!sourcePose && !translationMm && !anglesDeg) return pose;
  if (sourcePose && (translationMm || anglesDeg)) {
    throw new RangeError("Choose either an absolute pose or a relative pose edit");
  }

  const before = pose["source<-tooth"];
  const position = readCrownPose(pose).translationMm;
  const rotated = anglesDeg ? multiplyMatrix4(rigidMatrix(rotationDeg(anglesDeg), ZERO), before) : before;
  const rotation = sourcePose?.rotationDeg ? rigidMatrix(rotationDeg(sourcePose.rotationDeg), ZERO) : rotated;
  const nextPosition = sourcePose?.translationMm ?? (translationMm ? {
    x: position.x + translationMm.x,
    y: position.y + translationMm.y,
    z: position.z + translationMm.z,
  } : position);
  return { "source<-tooth": setTranslation(rotation, nextPosition), origin: "hand" };
}
