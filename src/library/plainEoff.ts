import { finishMesh, type ScanMesh } from "../scan/mesh";
import { MAX_USER_CROWN_TRIANGLES } from "./types";

const HEADER = new TextEncoder().encode("OFF BINARY\n");
const HEADER_BYTES = HEADER.length + 12;
const VERTEX_BYTES = 3 * Float32Array.BYTES_PER_ELEMENT;
const FACE_BYTES = Uint16Array.BYTES_PER_ELEMENT + 3 * Uint32Array.BYTES_PER_ELEMENT;

/**
 * Reads the plaintext triangular EOFF layout with little-endian counts and
 * vertices and a 16-bit vertex count per face. Trailing vendor data is kept
 * in the original asset and never interpreted by the importer.
 */
export function parsePlainEoff(bytes: ArrayBuffer): ScanMesh {
  const view = new DataView(bytes);
  if (view.byteLength < HEADER_BYTES || HEADER.some((byte, index) => view.getUint8(index) !== byte)) {
    throw new Error("This EOFF file does not contain the supported plaintext mesh.");
  }

  const vertices = view.getUint32(HEADER.length, true);
  const faces = view.getUint32(HEADER.length + 4, true);
  const faceStart = HEADER_BYTES + vertices * VERTEX_BYTES;
  if (vertices < 3 || vertices > 3 * MAX_USER_CROWN_TRIANGLES || !faces || faces > MAX_USER_CROWN_TRIANGLES ||
      faceStart + faces * FACE_BYTES > view.byteLength) {
    throw new Error("The EOFF mesh has invalid counts or is truncated.");
  }

  const positions = new Float64Array(3 * vertices);
  for (let i = 0; i < positions.length; i++) {
    const value = view.getFloat32(HEADER_BYTES + i * 4, true);
    if (!Number.isFinite(value)) throw new Error("The EOFF mesh contains invalid vertex coordinates.");
    positions[i] = value;
  }
  const indices = new Uint32Array(3 * faces);
  let offset = faceStart;
  for (let face = 0; face < faces; face++, offset += FACE_BYTES) {
    if (view.getUint16(offset, true) !== 3) throw new Error("The EOFF mesh does not contain the supported triangle layout.");
    for (let corner = 0; corner < 3; corner++) {
      const vertex = view.getUint32(offset + 2 + corner * 4, true);
      if (vertex >= vertices) throw new Error("An EOFF face references a missing vertex.");
      indices[face * 3 + corner] = vertex;
    }
  }
  return finishMesh("eoff", positions, indices);
}
