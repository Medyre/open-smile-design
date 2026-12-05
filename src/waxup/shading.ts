import type { Matrix3 } from "../core/frames";
import type { Rect } from "../scene/geometry";

export type EnamelRgb = readonly [red: number, green: number, blue: number];

/** A broad upper key, soft frontal fill and a subdued enamel highlight. */
export function lighting(
  tx: number, ty: number, tz: number,
  rayX: number, rayY: number, rayZ: number,
): number {
  const length = Math.hypot(tx, ty, tz);
  if (!(length > 0) || !Number.isFinite(length)) return 0.7;
  const facing = tx * rayX + ty * rayY + tz * rayZ > 0 ? -1 / length : 1 / length;
  const nx = tx * facing;
  const ny = ty * facing;
  const nz = tz * facing;
  const key = Math.max(0, -0.33 * nx - 0.45 * ny - 0.83 * nz);
  const fill = Math.max(0, 0.52 * nx - 0.11 * ny - 0.85 * nz);
  const highlight = Math.max(0, -0.18 * nx - 0.23 * ny - 0.956 * nz) ** 16;
  return Math.min(1, 0.6 + 0.28 * key + 0.115 * fill + 0.045 * highlight);
}

function depthTangent(
  centerZ: number, negative: number, positive: number, maxJump: number,
): readonly [depthDifference: number, footprint: number] | null {
  const before = negative > 0 ? 1 / negative : Infinity;
  const after = positive > 0 ? 1 / positive : Infinity;
  const hasBefore = Math.abs(before - centerZ) <= maxJump;
  const hasAfter = Math.abs(after - centerZ) <= maxJump;
  if (hasBefore && hasAfter) return [after - before, after + before];
  if (hasAfter) return [after - centerZ, after];
  if (hasBefore) return [centerZ - before, before];
  return null;
}

/** Normals measured from the depth surface smooth fine STL facets without mixing across gaps. */
export function shadeRaster(
  depth: Float64Array, faceLight: Uint8Array, uprightRays: Matrix3, rect: Rect,
  width: number, height: number, color: EnamelRgb,
): { readonly data: Uint8ClampedArray; readonly coveredPixels: number } {
  const data = new Uint8ClampedArray(4 * depth.length);
  const stepX = rect.w / width;
  const stepY = rect.h / height;
  const hX = stepX * uprightRays[0];
  const hY = stepX * uprightRays[3];
  const vX = stepY * uprightRays[1];
  const vY = stepY * uprightRays[4];
  const sampleAngle = Math.max(Math.hypot(hX, hY), Math.hypot(vX, vY));
  let coveredPixels = 0;
  for (let y = 0; y < height; y++) {
    const py = rect.y + (y + 0.5) * stepY;
    for (let x = 0; x < width; x++) {
      const at = y * width + x;
      const inverseZ = depth[at]!;
      if (!(inverseZ > 0)) continue;
      const z = 1 / inverseZ;
      const maxJump = Math.max(0.45, Math.min(1.8, 2.5 * sampleAngle * z));
      const u = depthTangent(z, x > 0 ? depth[at - 1]! : 0, x + 1 < width ? depth[at + 1]! : 0, maxJump);
      const v = depthTangent(z, y > 0 ? depth[at - width]! : 0, y + 1 < height ? depth[at + width]! : 0, maxJump);
      let light = faceLight[at]! / 255;
      if (u && v) {
        const px = rect.x + (x + 0.5) * stepX;
        const rx = uprightRays[0] * px + uprightRays[1] * py + uprightRays[2];
        const ry = uprightRays[3] * px + uprightRays[4] * py + uprightRays[5];
        const ux = rx * u[0] + hX * u[1];
        const uy = ry * u[0] + hY * u[1];
        const vx = rx * v[0] + vX * v[1];
        const vy = ry * v[0] + vY * v[1];
        light = lighting(uy * v[0] - u[0] * vy, u[0] * vx - ux * v[0], ux * vy - uy * vx, rx, ry, 1);
      }
      const offset = 4 * at;
      data[offset] = color[0] * light;
      data[offset + 1] = color[1] * light;
      data[offset + 2] = color[2] * light;
      data[offset + 3] = 255;
      coveredPixels++;
    }
  }
  return { data, coveredPixels };
}
