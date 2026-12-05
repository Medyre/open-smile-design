import { add, apply, cross, dot, eigenpairs, gram, scale, type Vector3 } from "../alignment/math";
import { transformPoint3, type Matrix3, type Matrix4, type Point3 } from "../core/frames";

export const MIN_WAXUP_REGISTRATION_PAIRS = 3;
export const MAX_WAXUP_REGISTRATION_PAIRS = 24;
export const MAX_WAXUP_REGISTRATION_RMS_MM = 0.5;
export const MAX_WAXUP_REGISTRATION_ERROR_MM = 1;

export type WaxupPointPair = {
  /** Millimetres in the imported wax-up's original coordinate frame. */
  readonly waxup: Point3;
  /** Millimetres in the original reference scan frame. */
  readonly source: Point3;
};

export type WaxupRegistrationResidual = { readonly rmsMm: number; readonly maxMm: number };

export type RigidWaxupAlignment = {
  readonly kind: "rigid";
  readonly "source<-waxup": Matrix4;
  readonly residual: WaxupRegistrationResidual;
};

export type WaxupRegistrationFailure =
  | "insufficient-pairs"
  | "too-many-pairs"
  | "invalid-point"
  | "duplicate-points"
  | "degenerate-points"
  | "inconsistent-pairs"
  | "unstable-fit";

export type WaxupRegistrationResult =
  | { readonly ok: true; readonly alignment: RigidWaxupAlignment; readonly errorsMm: readonly number[] }
  | {
    readonly ok: false;
    readonly reason: WaxupRegistrationFailure;
    readonly residual?: WaxupRegistrationResidual;
    readonly errorsMm?: readonly number[];
  };

type CrossCovariance = readonly [Vector3, Vector3, Vector3];

function normalize(points: readonly Vector3[]) {
  const origin = points[0]!;
  const offsets = points.map((p) => [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]] as Vector3);
  const meanOffset = offsets.reduce((mean, p) => add(mean, scale(p, 1 / points.length)), [0, 0, 0] as Vector3);
  const centered = offsets.map((p) => add(p, scale(meanOffset, -1)));
  const radius = Math.max(...centered.map((p) => Math.hypot(...p)));
  if (!(radius > 0) || !Number.isFinite(radius)) return;
  const normalized = centered.map((p) => [p[0] / radius, p[1] / radius, p[2] / radius] as Vector3);
  const [, width, length] = eigenpairs(gram(normalized, 3));
  if (!(width!.value > length!.value * 1e-6)) return;
  return { center: add(origin, meanOffset), normalized, radius };
}

function crossCovariance(waxup: readonly Vector3[], target: readonly Vector3[]): CrossCovariance {
  const matrix: [[number, number, number], [number, number, number], [number, number, number]] =
    [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const [i, a] of waxup.entries()) {
    const b = target[i]!;
    for (let j = 0; j < 3; j++) {
      for (let k = 0; k < 3; k++) matrix[j]![k]! += a[j]! * b[k]!;
    }
  }
  return matrix;
}

function bestRotation(covariance: CrossCovariance): Matrix3 | undefined {
  const [[xx, xy, xz], [yx, yy, yz], [zx, zy, zz]] = covariance;
  const trace = xx + yy + zz;
  // For a unit quaternion q, qᵀNq sums the dot products of each aligned
  // centered pair. The largest eigenvector therefore minimizes squared distance.
  const n = [
    [trace, yz - zy, zx - xz, xy - yx],
    [yz - zy, xx - yy - zz, xy + yx, zx + xz],
    [zx - xz, xy + yx, yy - xx - zz, yz + zy],
    [xy - yx, zx + xz, yz + zy, zz - xx - yy],
  ];
  const axes = eigenpairs(n);
  const { value, vector } = axes[3]!;
  if (!(value > 0) || !(value - axes[2]!.value > 1e-10 * value)) return;
  const length = Math.hypot(...vector);
  const [w, x, y, z] = vector.map((component) => component / length) as [number, number, number, number];
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y),
    2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x),
    2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y),
  ];
}

function reflectedFitIsMuchCloser(covariance: CrossCovariance, normalizedMse: number, count: number): boolean {
  if (!(dot(covariance[0], cross(covariance[1], covariance[2])) < 0)) return false;
  const [smallest, , largest] = eigenpairs(gram(covariance, 3));
  if (!(smallest!.value > largest!.value * 1e-12)) return false;
  // When the covariance has negative determinant, a reflection improves the
  // dot products by twice its smallest singular value. The corresponding
  // squared-error gain is four times that value, in centered normalized units.
  const gain = 4 * Math.sqrt(smallest!.value) / count;
  return gain > 0.75 * normalizedMse;
}

function vectorOf({ x, y, z }: Point3): Vector3 {
  return [x, y, z];
}

/**
 * Fit a proper rigid transform to all clinician-marked pairs. Each side must be
 * in its original millimetre frame. Spread picks across unchanged anatomy.
 * Three noncollinear picks determine a rigid transform. Additional picks at
 * different depths help detect picking mistakes and mirrored exports.
 *
 * Residual limits are fixed for this workflow and expressed in millimetres.
 * A small residual checks only these pairs. The full overlay is needed to
 * assess the proposed registration, especially for similar or planar features.
 */
export function registerWaxup(pairs: readonly WaxupPointPair[]): WaxupRegistrationResult {
  if (pairs.length < MIN_WAXUP_REGISTRATION_PAIRS) return { ok: false, reason: "insufficient-pairs" };
  if (pairs.length > MAX_WAXUP_REGISTRATION_PAIRS) return { ok: false, reason: "too-many-pairs" };
  const waxupPoints = pairs.map((pair) => vectorOf(pair.waxup));
  const sourcePoints = pairs.map((pair) => vectorOf(pair.source));
  for (const points of [waxupPoints, sourcePoints]) {
    if (!points.every((point) => point.every(Number.isFinite))) return { ok: false, reason: "invalid-point" };
    if (new Set(points.map((point) => point.join("/"))).size !== pairs.length) {
      return { ok: false, reason: "duplicate-points" };
    }
  }
  const waxup = normalize(waxupPoints);
  const source = normalize(sourcePoints);
  if (!waxup || !source) return { ok: false, reason: "degenerate-points" };

  const covariance = crossCovariance(waxup.normalized, source.normalized);
  const rotation = bestRotation(covariance);
  if (!rotation) return { ok: false, reason: "unstable-fit" };
  const [x, y, z] = add(source.center, scale(apply(rotation, waxup.center), -1));
  const matrix: Matrix4 = [
    rotation[0], rotation[1], rotation[2], x,
    rotation[3], rotation[4], rotation[5], y,
    rotation[6], rotation[7], rotation[8], z,
    0, 0, 0, 1,
  ];
  if (!matrix.every(Number.isFinite)) return { ok: false, reason: "unstable-fit" };
  let errorsMm: number[];
  try {
    errorsMm = pairs.map(({ waxup, source }) => {
      const moved = transformPoint3(matrix, waxup);
      return Math.hypot(moved.x - source.x, moved.y - source.y, moved.z - source.z);
    });
  } catch (error) {
    if (error instanceof RangeError) return { ok: false, reason: "unstable-fit" };
    throw error;
  }
  const rmsMm = Math.hypot(...errorsMm) / Math.sqrt(pairs.length);
  const maxMm = Math.max(...errorsMm);
  if (!Number.isFinite(rmsMm) || !Number.isFinite(maxMm)) return { ok: false, reason: "unstable-fit" };
  const residual = { rmsMm, maxMm };
  const normalizedMse = (rmsMm / waxup.radius) * (rmsMm / source.radius);
  if (rmsMm > MAX_WAXUP_REGISTRATION_RMS_MM || maxMm > MAX_WAXUP_REGISTRATION_ERROR_MM ||
      reflectedFitIsMuchCloser(covariance, normalizedMse, pairs.length)) {
    return { ok: false, reason: "inconsistent-pairs", residual, errorsMm };
  }
  return { ok: true, alignment: { kind: "rigid", "source<-waxup": matrix, residual }, errorsMm };
}
