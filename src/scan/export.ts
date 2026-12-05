import { transformPoint3, type Matrix4 } from "../core/frames";
import { MAX_SCAN_TRIANGLES, MAX_SCAN_VERTICES, ScanFormatError, triangleNormal, type SourceTriangleMesh } from "./mesh";
import { STL_HEADER_BYTES, STL_TRIANGLE_BYTES } from "./stl";

type IndexedGeometry = {
  readonly vertices: readonly (readonly [number, number, number])[];
  readonly triangles: readonly (readonly [number, number, number])[];
};

export function placeMeshInSource(geometry: IndexedGeometry, sourceFromLocal: Matrix4): SourceTriangleMesh {
  const { vertices, triangles } = geometry;
  if (vertices.length > MAX_SCAN_VERTICES || triangles.length > MAX_SCAN_TRIANGLES) {
    throw new ScanFormatError("The placed mesh exceeds the supported size");
  }
  const positions = new Float64Array(vertices.length * 3);
  for (let i = 0; i < vertices.length; i++) {
    const [x, y, z] = vertices[i]!;
    const point = transformPoint3(sourceFromLocal, { x, y, z });
    positions[3 * i] = point.x;
    positions[3 * i + 1] = point.y;
    positions[3 * i + 2] = point.z;
  }
  const indices = new Uint32Array(triangles.length * 3);
  for (let i = 0; i < triangles.length; i++) {
    const triangle = triangles[i]!;
    for (let j = 0; j < 3; j++) {
      const index = triangle[j]!;
      if (!Number.isInteger(index) || index < 0 || index >= vertices.length) {
        throw new ScanFormatError("A placed mesh triangle references a missing vertex");
      }
      indices[3 * i + j] = index;
    }
  }
  return { frame: "source", positions, indices };
}

/** Writes one binary STL in source millimeters. Meshes are concatenated as surfaces. */
export function exportSourceStl(meshes: readonly SourceTriangleMesh[]): ArrayBuffer {
  let triangleCount = 0;
  for (const mesh of meshes) {
    if (mesh.frame !== "source" || mesh.positions.length % 3 !== 0 || mesh.indices.length % 3 !== 0) {
      throw new ScanFormatError("STL export requires indexed triangles in the source frame");
    }
    triangleCount += mesh.indices.length / 3;
    if (triangleCount > MAX_SCAN_TRIANGLES) throw new ScanFormatError("The STL export has too many triangles");
  }
  if (triangleCount === 0) throw new ScanFormatError("There are no triangles to export");

  const bytes = new ArrayBuffer(STL_HEADER_BYTES + STL_TRIANGLE_BYTES * triangleCount);
  new Uint8Array(bytes).set(new TextEncoder().encode("Smile design | source coordinates | millimeters"));
  const view = new DataView(bytes);
  view.setUint32(80, triangleCount, true);
  let offset = STL_HEADER_BYTES;
  const facet = new Float64Array(9);
  for (const { positions, indices } of meshes) {
    for (let i = 0; i < indices.length; i += 3) {
      for (let j = 0; j < 3; j++) {
        const vertex = 3 * indices[i + j]!;
        if (vertex >= positions.length) throw new ScanFormatError("An STL export face references a missing vertex");
        for (let axis = 0; axis < 3; axis++) {
          const value = Math.fround(positions[vertex + axis]!);
          if (!Number.isFinite(value)) throw new ScanFormatError("A coordinate exceeds binary STL precision");
          facet[3 * j + axis] = value;
        }
      }
      // Calculate the normal using the same coordinates the STL will contain.
      const normal = triangleNormal(facet, 0, 3, 6);
      const length = Math.hypot(normal.x, normal.y, normal.z);
      if (length === 0) throw new ScanFormatError("A triangle collapses at binary STL precision");
      view.setFloat32(offset, normal.x / length, true);
      view.setFloat32(offset + 4, normal.y / length, true);
      view.setFloat32(offset + 8, normal.z / length, true);
      for (let j = 0; j < facet.length; j++) view.setFloat32(offset + 12 + 4 * j, facet[j]!, true);
      offset += STL_TRIANGLE_BYTES;
    }
  }
  return bytes;
}
