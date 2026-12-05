import type { Matrix3, Matrix4, Point3 } from "../core/frames";
import type { SourceTriangleMesh } from "../scan";
import type { Rect } from "../scene/geometry";
import { lighting } from "./shading";

const NEAR_MM = 1;
export const MAX_WAXUP_FRAGMENT_TESTS = 24_000_000;

type Sample = { readonly x: number; readonly y: number; readonly inverseZ: number };
type DepthRaster = {
  readonly status: "ok";
  readonly depth: Float64Array;
  readonly faceLight: Uint8Array;
  readonly rasterizedTriangles: number;
  readonly fragmentTests: number;
};
type RasterFailure = { readonly status: "invalid-mesh" | "projection-budget" };

function cameraPoint(sourceToCamera: Matrix4, positions: Float64Array, index: number): Point3 {
  const offset = 3 * index;
  const x = positions[offset]!;
  const y = positions[offset + 1]!;
  const z = positions[offset + 2]!;
  return {
    x: sourceToCamera[0] * x + sourceToCamera[1] * y + sourceToCamera[2] * z + sourceToCamera[3],
    y: sourceToCamera[4] * x + sourceToCamera[5] * y + sourceToCamera[6] * z + sourceToCamera[7],
    z: sourceToCamera[8] * x + sourceToCamera[9] * y + sourceToCamera[10] * z + sourceToCamera[11],
  };
}

/** Clip before dividing by depth. The clipped polygon has at most four vertices. */
function clipNear(vertices: readonly Point3[]): Point3[] {
  const clipped: Point3[] = [];
  for (let i = 0; i < vertices.length; i++) {
    const from = vertices[i]!;
    const to = vertices[(i + 1) % vertices.length]!;
    const inside = from.z >= NEAR_MM;
    if (inside) clipped.push(from);
    if (inside === (to.z >= NEAR_MM)) continue;
    const t = (NEAR_MM - from.z) / (to.z - from.z);
    clipped.push({ x: from.x + t * (to.x - from.x), y: from.y + t * (to.y - from.y), z: NEAR_MM });
  }
  return clipped;
}

function faceLight(a: Point3, b: Point3, c: Point3): number {
  const ux = b.x - a.x;
  const uy = b.y - a.y;
  const uz = b.z - a.z;
  const vx = c.x - a.x;
  const vy = c.y - a.y;
  const vz = c.z - a.z;
  return Math.round(255 * lighting(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx, a.x, a.y, a.z));
}

const finite = ({ x, y, z }: Point3) => Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z);

/** Positive inverse depth wins. Interpolation is perspective correct in projected pixels. */
export function rasterizeWaxup(
  mesh: SourceTriangleMesh, cameraFromWaxup: Matrix4, uprightIntrinsics: Matrix3,
  rect: Rect, width: number, height: number,
): DepthRaster | RasterFailure {
  const depth = new Float64Array(width * height);
  const shade = new Uint8Array(depth.length);
  const scaleX = width / rect.w;
  const scaleY = height / rect.h;
  const cx = uprightIntrinsics[2] - rect.x;
  const cy = uprightIntrinsics[5] - rect.y;
  const project = ({ x, y, z }: Point3): Sample => {
    const inverseZ = 1 / z;
    return {
      x: scaleX * ((uprightIntrinsics[0] * x + uprightIntrinsics[1] * y) * inverseZ + cx),
      y: scaleY * ((uprightIntrinsics[3] * x + uprightIntrinsics[4] * y) * inverseZ + cy),
      inverseZ,
    };
  };
  let rasterizedTriangles = 0;
  let fragmentTests = 0;
  const { positions, indices } = mesh;
  for (let i = 0; i < indices.length; i += 3) {
    const a = cameraPoint(cameraFromWaxup, positions, indices[i]!);
    const b = cameraPoint(cameraFromWaxup, positions, indices[i + 1]!);
    const c = cameraPoint(cameraFromWaxup, positions, indices[i + 2]!);
    if (!finite(a) || !finite(b) || !finite(c)) return { status: "invalid-mesh" };
    if (a.z < NEAR_MM && b.z < NEAR_MM && c.z < NEAR_MM) continue;
    const vertices = a.z >= NEAR_MM && b.z >= NEAR_MM && c.z >= NEAR_MM ? [a, b, c] : clipNear([a, b, c]);
    const projected = vertices.map(project);
    const p = projected[0]!;
    let light: number | undefined;
    for (let j = 1; j < projected.length - 1; j++) {
      const q = projected[j]!;
      const r = projected[j + 1]!;
      const minX = Math.max(0, Math.ceil(Math.min(p.x, q.x, r.x) - 0.5));
      const maxX = Math.min(width - 1, Math.floor(Math.max(p.x, q.x, r.x) - 0.5));
      const minY = Math.max(0, Math.ceil(Math.min(p.y, q.y, r.y) - 0.5));
      const maxY = Math.min(height - 1, Math.floor(Math.max(p.y, q.y, r.y) - 0.5));
      const area = (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
      if (!Number.isFinite(area)) return { status: "invalid-mesh" };
      if (minX > maxX || minY > maxY || Math.abs(area) < 1e-10) continue;
      const tests = (maxX - minX + 1) * (maxY - minY + 1);
      if (fragmentTests + tests > MAX_WAXUP_FRAGMENT_TESTS) return { status: "projection-budget" };
      fragmentTests += tests;
      rasterizedTriangles++;
      light ??= faceLight(a, b, c);

      const minWeight = -1e-10;
      const dx1 = (r.y - p.y) / area;
      const dx2 = (p.y - q.y) / area;
      const dy1 = (p.x - r.x) / area;
      const dy2 = (q.x - p.x) / area;
      for (let y = minY; y <= maxY; y++) {
        const offsetY = y + 0.5 - p.y;
        for (let x = minX; x <= maxX; x++) {
          const offsetX = x + 0.5 - p.x;
          const w1 = offsetX * dx1 + offsetY * dy1;
          const w2 = offsetX * dx2 + offsetY * dy2;
          const w0 = 1 - w1 - w2;
          if (w0 < minWeight || w1 < minWeight || w2 < minWeight) continue;
          const z = w0 * p.inverseZ + w1 * q.inverseZ + w2 * r.inverseZ;
          const at = y * width + x;
          const previous = depth[at]!;
          // The nearer sample wins. Identical depths use an order-independent tie break.
          if (z > previous) {
            depth[at] = z;
            shade[at] = light;
          } else if (z === previous) {
            shade[at] = Math.max(light, shade[at]!);
          }
        }
      }
    }
  }
  return { status: "ok", depth, faceLight: shade, rasterizedTriangles, fragmentTests };
}
