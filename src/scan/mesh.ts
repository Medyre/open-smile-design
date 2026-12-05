import type { Point3 } from "../core/frames";

export const MAX_SCAN_BYTES = 96 * 1024 * 1024;
export const MAX_SCAN_TRIANGLES = 1_500_000;
export const MAX_SCAN_VERTICES = 3 * MAX_SCAN_TRIANGLES;
export const MAX_FACE_VERTICES = 64;

export type ScanFormat = "stl" | "ply" | "obj" | "eoff";
export type ScanBounds = {
  readonly min: Point3;
  readonly max: Point3;
  readonly center: Point3;
  readonly radiusMm: number;
};

export type SourceTriangleMesh = {
  readonly frame: "source";
  /** XYZ triplets in original millimeters. Treat these arrays as read-only. */
  readonly positions: Float64Array;
  /** Zero-based triangle index triplets, in file winding order. */
  readonly indices: Uint32Array;
};

export type ScanMesh = SourceTriangleMesh & {
  readonly unit: "mm";
  readonly format: ScanFormat;
  /** Bounds of the triangle surface. Unreferenced vertices do not affect the view. */
  readonly bounds: ScanBounds;
  readonly discardedDegenerateTriangles: number;
};

export class ScanFormatError extends Error {
  override name = "ScanFormatError";
}

export class ScanTriangles {
  private indices: Uint32Array;
  private length = 0;

  constructor(expectedFaces: number) {
    this.indices = new Uint32Array(3 * expectedFaces);
  }

  add(a: number, b: number, c: number): void {
    if (this.length === this.indices.length) {
      const maximum = 3 * MAX_SCAN_TRIANGLES;
      if (this.length === maximum) throw new ScanFormatError("The scan has too many triangles");
      const larger = new Uint32Array(Math.min(maximum, Math.max(3, 2 * this.length)));
      larger.set(this.indices);
      this.indices = larger;
    }
    this.indices[this.length++] = a;
    this.indices[this.length++] = b;
    this.indices[this.length++] = c;
  }

  finish(): Uint32Array {
    return this.indices.subarray(0, this.length);
  }
}

export function triangleNormal(positions: Float64Array, a: number, b: number, c: number): Point3 {
  const ux = positions[b]! - positions[a]!;
  const uy = positions[b + 1]! - positions[a + 1]!;
  const uz = positions[b + 2]! - positions[a + 2]!;
  const vx = positions[c]! - positions[a]!;
  const vy = positions[c + 1]! - positions[a + 1]!;
  const vz = positions[c + 2]! - positions[a + 2]!;
  return { x: uy * vz - uz * vy, y: uz * vx - ux * vz, z: ux * vy - uy * vx };
}

export function finishMesh(format: ScanFormat, positions: Float64Array, indices: Uint32Array): ScanMesh {
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  let accepted = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const a = 3 * indices[i]!;
    const b = 3 * indices[i + 1]!;
    const c = 3 * indices[i + 2]!;
    if (a >= positions.length || b >= positions.length || c >= positions.length) {
      throw new ScanFormatError("A scan face references a missing vertex");
    }
    const normal = triangleNormal(positions, a, b, c);
    if (!Number.isFinite(normal.x) || !Number.isFinite(normal.y) || !Number.isFinite(normal.z)) {
      throw new ScanFormatError("Scan coordinates exceed the supported numerical range");
    }
    if (normal.x === 0 && normal.y === 0 && normal.z === 0) continue;
    for (let j = 0; j < 3; j++) indices[accepted++] = indices[i + j]!;
    min.x = Math.min(min.x, positions[a]!, positions[b]!, positions[c]!);
    min.y = Math.min(min.y, positions[a + 1]!, positions[b + 1]!, positions[c + 1]!);
    min.z = Math.min(min.z, positions[a + 2]!, positions[b + 2]!, positions[c + 2]!);
    max.x = Math.max(max.x, positions[a]!, positions[b]!, positions[c]!);
    max.y = Math.max(max.y, positions[a + 1]!, positions[b + 1]!, positions[c + 1]!);
    max.z = Math.max(max.z, positions[a + 2]!, positions[b + 2]!, positions[c + 2]!);
  }
  if (accepted === 0) throw new ScanFormatError("The scan has no non-degenerate triangles");
  const center = { x: min.x / 2 + max.x / 2, y: min.y / 2 + max.y / 2, z: min.z / 2 + max.z / 2 };
  const radiusMm = Math.hypot(max.x - center.x, max.y - center.y, max.z - center.z);
  if (!Number.isFinite(radiusMm) || radiusMm === 0) {
    throw new ScanFormatError("Scan coordinates exceed the supported numerical range");
  }
  return {
    frame: "source",
    unit: "mm",
    format,
    positions,
    indices: indices.subarray(0, accepted),
    bounds: { min, max, center, radiusMm },
    discardedDegenerateTriangles: (indices.length - accepted) / 3,
  };
}
