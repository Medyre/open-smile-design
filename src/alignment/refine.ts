import { IDENTITY_3, multiplyMatrix3, type Matrix3 } from "../core/frames";
import type { FitPair, Pose } from "./initialize";
import { add, apply, gram, solveLinear } from "./math";

export type CameraFit = Pose & {
  readonly intrinsics: Matrix3;
  readonly squaredError: number;
};

type FocalLimits = { readonly minPx: number; readonly maxPx: number };
type Candidate = Omit<CameraFit, "squaredError">;

const MIN_NORMALIZED_DEPTH = 1e-8;

function linearize(pairs: readonly FitPair[], camera: Candidate, fitFocal: boolean) {
  const [fx, skew, cx, , fy, cy] = camera.intrinsics;
  const residuals: number[] = [];
  const jacobian: number[][] = [];
  let squaredError = 0;
  for (const { source, photo } of pairs) {
    const rotated = apply(camera.rotation, source);
    const [x, y, z] = add(rotated, camera.translation);
    if (!(z > MIN_NORMALIZED_DEPTH)) return;
    const xOffset = (fx * x + skew * y) / z;
    const yOffset = fy * y / z;
    const dx = cx + xOffset - photo.x;
    const dy = cy + yOffset - photo.y;
    residuals.push(dx, dy);
    squaredError += dx * dx + dy * dy;

    // The pose update rotates the centered scan and translates independently.
    // Differentiate projection along each of those six parameters.
    const [rx, ry, rz] = rotated;
    const xx = fx / z;
    const xy = skew / z;
    const xz = -xOffset / z;
    const yy = fy / z;
    const yz = -yOffset / z;
    const xRow = [xz * ry - xy * rz, xx * rz - xz * rx, xy * rx - xx * ry, xx, xy, xz];
    const yRow = [yz * ry - yy * rz, -yz * rx, yy * rx, 0, yy, yz];
    if (fitFocal) {
      xRow.push(xOffset);
      yRow.push(yOffset);
    }
    jacobian.push(xRow, yRow);
  }
  if (!Number.isFinite(squaredError) || !jacobian.every((row) => row.every(Number.isFinite))) return;
  return { residuals, jacobian, squaredError };
}

function rotationIncrement(delta: readonly number[]): Matrix3 {
  const angle = Math.hypot(delta[0]!, delta[1]!, delta[2]!);
  if (angle < 1e-16) return IDENTITY_3;
  const x = delta[0]! / angle;
  const y = delta[1]! / angle;
  const z = delta[2]! / angle;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const complement = 1 - cosine;
  return [
    cosine + x * x * complement, x * y * complement - z * sine, x * z * complement + y * sine,
    y * x * complement + z * sine, cosine + y * y * complement, y * z * complement - x * sine,
    z * x * complement - y * sine, z * y * complement + x * sine, cosine + z * z * complement,
  ];
}

function update(camera: Candidate, delta: readonly number[], focalLimits?: FocalLimits): Candidate | undefined {
  let intrinsics = camera.intrinsics;
  if (focalLimits) {
    const focal = intrinsics[0] * Math.exp(delta[6]!);
    if (!(focal >= focalLimits.minPx && focal <= focalLimits.maxPx)) return;
    intrinsics = [focal, 0, intrinsics[2], 0, focal, intrinsics[5], 0, 0, 1];
  }
  return {
    rotation: multiplyMatrix3(rotationIncrement(delta), camera.rotation),
    translation: add(camera.translation, [delta[3]!, delta[4]!, delta[5]!]),
    intrinsics,
  };
}

/** Levenberg–Marquardt on pixel reprojection error with a rigid pose. */
export function refine(
  pairs: readonly FitPair[],
  pose: Pose,
  intrinsics: Matrix3,
  focalLimits?: FocalLimits,
): CameraFit | undefined {
  let camera: Candidate = { ...pose, intrinsics };
  const fitFocal = focalLimits !== undefined;
  let evaluation = linearize(pairs, camera, fitFocal);
  if (!evaluation) return;
  const size = fitFocal ? 7 : 6;
  let damping = 1e-3;
  for (let iteration = 0; iteration < 90 && evaluation.squaredError > 1e-18; iteration++) {
    const { jacobian, residuals, squaredError } = evaluation;
    const normal = gram(jacobian, size);
    const gradient = Array<number>(size).fill(0);
    for (const [i, row] of jacobian.entries()) {
      for (let j = 0; j < size; j++) gradient[j]! -= row[j]! * residuals[i]!;
    }
    for (let j = 0; j < size; j++) normal[j]![j]! += damping * Math.max(normal[j]![j]!, 1e-12);
    const delta = solveLinear(normal, gradient);
    const candidate = delta && update(camera, delta, focalLimits);
    const next = candidate && linearize(pairs, candidate, fitFocal);
    if (candidate && next && next.squaredError < squaredError) {
      camera = candidate;
      evaluation = next;
      damping = Math.max(1e-10, damping * 0.25);
      if (squaredError - next.squaredError <= 1e-12 * Math.max(1, squaredError)) break;
    } else {
      damping *= 10;
      if (damping > 1e12) break;
    }
  }
  return { ...camera, squaredError: evaluation.squaredError };
}

/**
 * Pixel sensitivity to log focal length after allowing the pose to adjust. Depth
 * can absorb focal changes on a frontal plane, so a small value marks focal
 * length as effectively unconstrained even with a small reprojection error.
 */
export function focalSignal(pairs: readonly FitPair[], camera: CameraFit): number {
  const jacobian = linearize(pairs, camera, true)?.jacobian;
  if (!jacobian) return 0;
  const normal = gram(jacobian, 7);
  const pose = solveLinear(normal.slice(0, 6).map((row) => row.slice(0, 6)), normal[6]!.slice(0, 6));
  if (!pose) return 0;
  const squared = jacobian.reduce((total, row) => {
    let pixel = row[6]!;
    for (let i = 0; i < 6; i++) pixel -= pose[i]! * row[i]!;
    return total + pixel * pixel;
  }, 0);
  return Math.sqrt(squared);
}
