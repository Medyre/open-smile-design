import { projectSourceToPhoto, transformPoint2, type Matrix3, type PhotoCamera } from "../core/frames";
import type { Point } from "../core/view";
import type { ScanMesh } from "../scan";

const MAX_WIRE_TRIANGLES = 1800;

/** Bounded review wireframe in upright image pixels. The source mesh is untouched. */
export function projectScanWire(
  { positions, indices }: ScanMesh,
  camera: PhotoCamera,
  uprightFromPhoto: Matrix3,
  width: number,
  height: number,
): string {
  const stride = Math.max(1, Math.ceil(indices.length / 3 / MAX_WIRE_TRIANGLES));
  const pointAt = (offset: number): Point | null => {
    const index = indices[offset]! * 3;
    try {
      const raw = projectSourceToPhoto(camera, { x: positions[index]!, y: positions[index + 1]!, z: positions[index + 2]! });
      return transformPoint2(uprightFromPhoto, raw);
    } catch {
      return null;
    }
  };
  const path: string[] = [];
  for (let i = 0; i < indices.length; i += 3 * stride) {
    const a = pointAt(i);
    const b = pointAt(i + 1);
    const c = pointAt(i + 2);
    if (!a || !b || !c) continue;
    // Clip outliers rather than produce long lines across the portrait on a bad fit.
    if ([a, b, c].some(({ x, y }) => x < 0 || x > width || y < 0 || y > height)) continue;
    path.push(`M${a.x.toFixed(2)} ${a.y.toFixed(2)}L${b.x.toFixed(2)} ${b.y.toFixed(2)}L${c.x.toFixed(2)} ${c.y.toFixed(2)}Z`);
  }
  return path.join("");
}
