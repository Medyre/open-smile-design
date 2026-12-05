/**
 * Exact triangle-plane cross-section slicer and combined bounding volume
 * helpers in the scan's `source` millimeter frame.
 */
import type { Matrix4, Point2 } from "../core/frames";
import type { ScanBounds, SourceTriangleMesh } from "./mesh";

export type SectionAxis = "x" | "y" | "z";

export type SectionPlane = {
  readonly axis: SectionAxis;
  /** Plane coordinate along `axis` in original scan millimeters (`source`). */
  readonly offsetMm: number;
  /** When true, keeps the positive side (`coord >= offsetMm`) instead of negative (`coord <= offsetMm`). */
  readonly flip?: boolean;
};

export type SectionSegment = readonly [Point2, Point2];

export type SectionSlice = {
  readonly segments: readonly SectionSegment[];
  readonly bounds: { readonly minU: number; readonly maxU: number; readonly minV: number; readonly maxV: number } | null;
};

/** Combine one or more scan bounding volumes into a single enclosing sphere. */
export function combineScanBounds(boundsList: readonly ScanBounds[]): ScanBounds {
  if (boundsList.length === 0) {
    return { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 }, center: { x: 0, y: 0, z: 0 }, radiusMm: 1 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const b of boundsList) {
    if (b.min.x < minX) minX = b.min.x;
    if (b.min.y < minY) minY = b.min.y;
    if (b.min.z < minZ) minZ = b.min.z;
    if (b.max.x > maxX) maxX = b.max.x;
    if (b.max.y > maxY) maxY = b.max.y;
    if (b.max.z > maxZ) maxZ = b.max.z;
  }
  const center = {
    x: (minX + maxX) / 2,
    y: (minY + maxY) / 2,
    z: (minZ + maxZ) / 2,
  };
  const halfDiag = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 2;
  return {
    min: { x: minX, y: minY, z: minZ },
    max: { x: maxX, y: maxY, z: maxZ },
    center,
    radiusMm: Math.max(1e-3, halfDiag),
  };
}

function projectToPlane(axis: SectionAxis, x: number, y: number, z: number): Point2 {
  switch (axis) {
    case "x": return { x: z, y: -y }; // Sagittal: depth (Z) horizontal, vertical (Y) up
    case "y": return { x, y: -z };    // Occlusal/Horizontal: left-right (X), anteroposterior (Z)
    case "z": return { x, y: -y };    // Frontal/Coronal: left-right (X), vertical (Y)
  }
}

function axisCoord(axis: SectionAxis, x: number, y: number, z: number): number {
  return axis === "x" ? x : axis === "y" ? y : z;
}

const EPS = 1e-7;

/**
 * Intersect a triangle mesh (optionally mapped into `source` by `sourceFromMesh`)
 * with an axis-aligned cross-section plane in `source` millimeters.
 */
export function sliceMeshByPlane(
  mesh: SourceTriangleMesh,
  plane: SectionPlane,
  sourceFromMesh?: Matrix4,
): SectionSlice {
  const { positions, indices } = mesh;
  const { axis, offsetMm } = plane;
  const m = sourceFromMesh;
  const segments: SectionSegment[] = [];
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;

  const read = (vertexIndex: number) => {
    const o = vertexIndex * 3;
    const x = positions[o]!;
    const y = positions[o + 1]!;
    const z = positions[o + 2]!;
    if (!m) return [x, y, z] as const;
    return [
      m[0] * x + m[1] * y + m[2] * z + m[3],
      m[4] * x + m[5] * y + m[6] * z + m[7],
      m[8] * x + m[9] * y + m[10] * z + m[11],
    ] as const;
  };

  for (let i = 0; i < indices.length; i += 3) {
    const [ax, ay, az] = read(indices[i]!);
    const [bx, by, bz] = read(indices[i + 1]!);
    const [cx, cy, cz] = read(indices[i + 2]!);

    const da = axisCoord(axis, ax, ay, az) - offsetMm;
    const db = axisCoord(axis, bx, by, bz) - offsetMm;
    const dc = axisCoord(axis, cx, cy, cz) - offsetMm;

    // Fast reject: all vertices strictly on the same side of the plane
    if ((da > EPS && db > EPS && dc > EPS) || (da < -EPS && db < -EPS && dc < -EPS)) continue;

    const hits: Point2[] = [];
    const edge = (
      x0: number, y0: number, z0: number, d0: number,
      x1: number, y1: number, z1: number, d1: number,
    ) => {
      if (Math.abs(d0) <= EPS && Math.abs(d1) <= EPS) return;
      if (Math.abs(d0) <= EPS) {
        hits.push(projectToPlane(axis, x0, y0, z0));
        return;
      }
      if ((d0 < 0 && d1 > 0) || (d0 > 0 && d1 < 0)) {
        const t = d0 / (d0 - d1);
        hits.push(projectToPlane(axis, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, z0 + (z1 - z0) * t));
      }
    };

    edge(ax, ay, az, da, bx, by, bz, db);
    edge(bx, by, bz, db, cx, cy, cz, dc);
    edge(cx, cy, cz, dc, ax, ay, az, da);

    if (hits.length >= 2) {
      const p0 = hits[0]!;
      let p1 = hits[1]!;
      if (hits.length > 2 && Math.hypot(p1.x - p0.x, p1.y - p0.y) <= EPS) {
        p1 = hits[2]!;
      }
      if (Math.hypot(p1.x - p0.x, p1.y - p0.y) > EPS) {
        segments.push([p0, p1]);
        if (p0.x < minU) minU = p0.x;
        if (p0.x > maxU) maxU = p0.x;
        if (p0.y < minV) minV = p0.y;
        if (p0.y > maxV) maxV = p0.y;
        if (p1.x < minU) minU = p1.x;
        if (p1.x > maxU) maxU = p1.x;
        if (p1.y < minV) minV = p1.y;
        if (p1.y > maxV) maxV = p1.y;
      }
    }
  }

  return {
    segments,
    bounds: segments.length > 0 ? { minU, maxU, minV, maxV } : null,
  };
}
