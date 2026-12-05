import { invertMatrix3, invertMatrix4, transformPoint2, transformPoint3, type PhotoCamera, type Point2, type Point3 } from "../core/frames";
import type { ScanBounds, ScanMesh } from "./mesh";

export type SourceRay = { readonly origin: Point3; readonly direction: Point3 };

export type ScanHit = {
  readonly frame: "source";
  readonly point: Point3;
  readonly distanceMm: number;
  readonly triangleIndex: number;
  readonly barycentric: readonly [number, number, number];
};

/** Uses original photo pixels, so EXIF display orientation does not affect the ray. */
export function sourceRayThroughPhoto(camera: PhotoCamera, point: Point2): SourceRay {
  const { x, y } = transformPoint2(invertMatrix3(camera.intrinsics), point);
  const m = invertMatrix4(camera.extrinsics["camera<-source"]);
  return {
    origin: transformPoint3(m, { x: 0, y: 0, z: 0 }),
    direction: {
      x: m[0] * x + m[1] * y + m[2],
      y: m[4] * x + m[5] * y + m[6],
      z: m[8] * x + m[9] * y + m[10],
    },
  };
}

const axes = ["x", "y", "z"] as const;

function hitsBounds({ min, max }: ScanBounds, origin: Point3, direction: Point3): boolean {
  let near = 0;
  let far = Infinity;
  for (const axis of axes) {
    if (direction[axis] === 0) {
      if (origin[axis] < min[axis] || origin[axis] > max[axis]) return false;
      continue;
    }
    const first = (min[axis] - origin[axis]) / direction[axis];
    const last = (max[axis] - origin[axis]) / direction[axis];
    near = Math.max(near, Math.min(first, last));
    far = Math.min(far, Math.max(first, last));
    if (far < near) return false;
  }
  return true;
}

/** Nearest surface hit on either side of a triangle, measured in source millimeters. */
export function pickScan({ positions, indices, bounds }: ScanMesh, ray: SourceRay): ScanHit | null {
  const { origin, direction } = ray;
  const magnitude = Math.hypot(direction.x, direction.y, direction.z);
  if (!Number.isFinite(magnitude) || magnitude === 0 || !axes.every((axis) => Number.isFinite(origin[axis]))) {
    throw new RangeError("A source ray needs a finite origin and a nonzero finite direction");
  }
  const dx = direction.x / magnitude;
  const dy = direction.y / magnitude;
  const dz = direction.z / magnitude;
  if (!hitsBounds(bounds, origin, { x: dx, y: dy, z: dz })) return null;

  let nearest: ScanHit | null = null;
  for (let i = 0; i < indices.length; i += 3) {
    const a = 3 * indices[i]!;
    const b = 3 * indices[i + 1]!;
    const c = 3 * indices[i + 2]!;
    const ux = positions[b]! - positions[a]!;
    const uy = positions[b + 1]! - positions[a + 1]!;
    const uz = positions[b + 2]! - positions[a + 2]!;
    const vx = positions[c]! - positions[a]!;
    const vy = positions[c + 1]! - positions[a + 1]!;
    const vz = positions[c + 2]! - positions[a + 2]!;

    // Möller–Trumbore intersection. The edge weights also locate the hit on the source triangle.
    const px = dy * vz - dz * vy;
    const py = dz * vx - dx * vz;
    const pz = dx * vy - dy * vx;
    const determinant = ux * px + uy * py + uz * pz;
    if (!Number.isFinite(determinant) || determinant === 0) continue;
    const tx = origin.x - positions[a]!;
    const ty = origin.y - positions[a + 1]!;
    const tz = origin.z - positions[a + 2]!;
    const u = (tx * px + ty * py + tz * pz) / determinant;
    if (!(u >= 0 && u <= 1)) continue;
    const qx = ty * uz - tz * uy;
    const qy = tz * ux - tx * uz;
    const qz = tx * uy - ty * ux;
    const v = (dx * qx + dy * qy + dz * qz) / determinant;
    if (!(v >= 0 && u + v <= 1)) continue;
    const distanceMm = (vx * qx + vy * qy + vz * qz) / determinant;
    if (!Number.isFinite(distanceMm) || distanceMm < 0 || (nearest && distanceMm >= nearest.distanceMm)) continue;
    nearest = {
      frame: "source",
      point: { x: origin.x + dx * distanceMm, y: origin.y + dy * distanceMm, z: origin.z + dz * distanceMm },
      distanceMm,
      triangleIndex: i / 3,
      barycentric: [1 - u - v, u, v],
    };
  }
  return nearest;
}
