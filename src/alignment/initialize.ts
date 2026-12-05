import { multiplyMatrix3, type Matrix3, type Point2 } from "../core/frames";
import { add, cross, dot, eigenpairs, fromColumns, gram, orthogonalize, scale, transpose, type Vector3 } from "./math";

export type FitPair = {
  readonly source: Vector3;
  readonly photo: Point2;
};

export type Pose = {
  readonly rotation: Matrix3;
  readonly translation: Vector3;
};

function vector(values: readonly number[], start = 0): Vector3 {
  return [values[start]!, values[start + 1]!, values[start + 2]!];
}

export function scanBasis(source: readonly Vector3[]) {
  const [depth, minor, major] = eigenpairs(gram(source, 3));
  if (!major || !minor || !depth || !(minor.value > major.value * 1e-6)) return;
  const u = vector(major.vector);
  const v = vector(minor.vector);
  return {
    u,
    v,
    worldFromPlane: fromColumns(u, v, cross(u, v)),
    hasDepth: depth.value > major.value * 1e-6,
  };
}

/** Remove the intrinsic matrix from a raw photo pixel. */
export function opticalPoint(intrinsics: Matrix3, point: Point2): Point2 {
  const [fx, skew, cx, , fy, cy] = intrinsics;
  const y = (point.y - cy) / fy;
  return { x: (point.x - cx - skew * y) / fx, y };
}

/**
 * Normalized direct linear transform. Input source coordinates have already been
 * centered and scaled. Normalize the optical coordinates for the solve, then
 * recover the projection rows in optical coordinates.
 */
function estimateProjection(source: readonly (readonly number[])[], photo: readonly Point2[]) {
  const size = source[0]!.length;
  const center = photo.reduce(
    (mean, p) => ({ x: mean.x + p.x / photo.length, y: mean.y + p.y / photo.length }),
    { x: 0, y: 0 },
  );
  const spread = Math.sqrt(photo.reduce(
    (sum, p) => sum + ((p.x - center.x) ** 2 + (p.y - center.y) ** 2) / photo.length,
    0,
  ));
  if (!(spread > 0) || !Number.isFinite(spread)) return;
  const imageScale = Math.SQRT2 / spread;
  const zeros = Array<number>(size).fill(0);
  const rows = source.flatMap((point, i) => {
    const x = (photo[i]!.x - center.x) * imageScale;
    const y = (photo[i]!.y - center.y) * imageScale;
    return [
      [...point, ...zeros, ...point.map((value) => -x * value)],
      [...zeros, ...point, ...point.map((value) => -y * value)],
    ];
  });
  const pairs = eigenpairs(gram(rows, size * 3));
  if (!(pairs[1]!.value > pairs.at(-1)!.value * 1e-11)) return;
  const p = pairs[0]!.vector;
  return [
    p.slice(0, size).map((value, i) => value / imageScale + center.x * p[2 * size + i]!),
    p.slice(size, 2 * size).map((value, i) => value / imageScale + center.y * p[2 * size + i]!),
    p.slice(2 * size),
  ] as const;
}

function volumetricSeed(pairs: readonly FitPair[], optical: readonly Point2[]): Pose | undefined {
  const projection = estimateProjection(pairs.map((pair) => [...pair.source, 1]), optical);
  if (!projection) return;
  const [p1, p2, p3] = projection;
  const x = vector(p1);
  const y = vector(p2);
  const z = vector(p3);
  const sign = Math.sign(dot(cross(x, y), z));
  const magnitude = (Math.hypot(...x) + Math.hypot(...y) + Math.hypot(...z)) / 3;
  if (!sign || !(magnitude > 1e-12)) return;
  const axes = orthogonalize(scale(x, sign), scale(y, sign));
  if (!axes) return;
  return {
    rotation: transpose(axes),
    translation: scale([p1[3]!, p2[3]!, p3[3]!], sign / magnitude),
  };
}

function planarSeed(
  plane: readonly (readonly number[])[],
  optical: readonly Point2[],
  planeFromWorld: Matrix3,
): Pose | undefined {
  const projection = estimateProjection(plane, optical);
  if (!projection) return;
  const [p1, p2, p3] = projection;
  const u: Vector3 = [p1[0]!, p2[0]!, p3[0]!];
  const v: Vector3 = [p1[1]!, p2[1]!, p3[1]!];
  const sign = Math.sign(p3[2]!);
  const magnitude = (Math.hypot(...u) + Math.hypot(...v)) / 2;
  if (!sign || !(magnitude > 1e-12)) return;
  const cameraFromPlane = orthogonalize(scale(u, sign), scale(v, sign));
  if (!cameraFromPlane) return;
  return {
    rotation: multiplyMatrix3(cameraFromPlane, planeFromWorld),
    translation: scale([p1[2]!, p2[2]!, p3[2]!], sign / magnitude),
  };
}

/** A weak-perspective seed for scans whose depth makes the plane approximation imperfect. */
function frontalSeed(
  plane: readonly (readonly number[])[],
  optical: readonly Point2[],
  planeFromWorld: Matrix3,
): Pose | undefined {
  const mean = optical.reduce(
    (point, p) => add(point, [p.x / optical.length, p.y / optical.length, 0]),
    [0, 0, 0] as Vector3,
  );
  const axes = [0, 1].map((axis) => {
    let xx = 0;
    let xy = 0;
    let yy = 0;
    for (const [i, point] of optical.entries()) {
      const local = plane[i]![axis]!;
      xx += local * local;
      xy += local * (point.x - mean[0]);
      yy += local * (point.y - mean[1]);
    }
    return [xy / xx, yy / xx, 0] as Vector3;
  });
  const [u, v] = axes as [Vector3, Vector3];
  const magnitude = (Math.hypot(...u) + Math.hypot(...v)) / 2;
  const cameraFromPlane = orthogonalize(u, v);
  if (!cameraFromPlane || !(magnitude > 1e-12)) return;
  const depth = Math.max(2, 1 / magnitude);
  return {
    rotation: multiplyMatrix3(cameraFromPlane, planeFromWorld),
    translation: scale([mean[0], mean[1], 1], depth),
  };
}

export function initializePoses(
  pairs: readonly FitPair[],
  basis: NonNullable<ReturnType<typeof scanBasis>>,
  intrinsics: Matrix3,
): Pose[] {
  const optical = pairs.map(({ photo }) => opticalPoint(intrinsics, photo));
  if (!optical.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))) return [];
  const plane = pairs.map(({ source }) => [dot(basis.u, source), dot(basis.v, source), 1]);
  const planeFromWorld = transpose(basis.worldFromPlane);
  const candidates = [
    basis.hasDepth && pairs.length >= 6 ? volumetricSeed(pairs, optical) : undefined,
    planarSeed(plane, optical, planeFromWorld),
    frontalSeed(plane, optical, planeFromWorld),
  ];
  return candidates.filter((pose): pose is Pose => pose !== undefined);
}
