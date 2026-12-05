import { MAX_SCAN_TRIANGLES, ScanFormatError, finishMesh, type ScanMesh } from "./mesh";
import { decimal, decodeScanText } from "./text";

export const STL_HEADER_BYTES = 84;
export const STL_TRIANGLE_BYTES = 50;

function parseBinaryStl(view: DataView, triangleCount: number): ScanMesh {
  if (triangleCount > MAX_SCAN_TRIANGLES) throw new ScanFormatError("The scan has too many triangles");
  const positions = new Float64Array(triangleCount * 9);
  const indices = new Uint32Array(triangleCount * 3);
  for (let i = 0; i < triangleCount; i++) {
    const start = STL_HEADER_BYTES + STL_TRIANGLE_BYTES * i;
    for (let j = 0; j < 12; j++) {
      const value = view.getFloat32(start + 4 * j, true);
      if (!Number.isFinite(value)) throw new ScanFormatError("A binary STL facet contains a non-finite number");
      if (j >= 3) positions[9 * i + j - 3] = value;
    }
    for (let j = 0; j < 3; j++) indices[3 * i + j] = 3 * i + j;
  }
  return finishMesh("stl", positions, indices);
}

function readAsciiStl(text: string, positions?: Float64Array): number {
  const tokens = /\S+/g;
  const next = () => tokens.exec(text)?.[0];
  const expect = (word: string) => {
    if (next()?.toLowerCase() !== word) throw new ScanFormatError(`Expected "${word}" in ASCII STL`);
  };
  const skipName = () => {
    const newline = text.indexOf("\n", tokens.lastIndex);
    const end = newline === -1 ? text.length : newline;
    if (end - tokens.lastIndex > 65_536) throw new ScanFormatError("An STL solid name is too long");
    tokens.lastIndex = end;
  };

  let triangleCount = 0;
  let solid = next()?.toLowerCase();
  do {
    if (solid !== "solid") throw new ScanFormatError("Expected an ASCII STL solid or a complete binary STL");
    skipName();
    let token = next()?.toLowerCase();
    while (token === "facet") {
      if (triangleCount >= MAX_SCAN_TRIANGLES) throw new ScanFormatError("The scan has too many triangles");
      expect("normal");
      for (let i = 0; i < 3; i++) decimal(next());
      expect("outer");
      expect("loop");
      for (let i = 0; i < 3; i++) {
        expect("vertex");
        for (let j = 0; j < 3; j++) {
          const value = decimal(next());
          if (positions) positions[9 * triangleCount + 3 * i + j] = value;
        }
      }
      expect("endloop");
      expect("endfacet");
      triangleCount++;
      token = next()?.toLowerCase();
    }
    if (token !== "endsolid") throw new ScanFormatError("Expected the end of an ASCII STL solid");
    skipName();
    solid = next()?.toLowerCase();
  } while (solid !== undefined);
  return triangleCount;
}

export function parseStl(bytes: ArrayBuffer): ScanMesh {
  // Binary files can begin with "solid", so a matching byte count wins.
  if (bytes.byteLength >= STL_HEADER_BYTES) {
    const view = new DataView(bytes);
    const triangleCount = view.getUint32(80, true);
    if (STL_HEADER_BYTES + triangleCount * STL_TRIANGLE_BYTES === bytes.byteLength) {
      return parseBinaryStl(view, triangleCount);
    }
  }

  const text = decodeScanText(bytes);
  const triangleCount = readAsciiStl(text);
  const positions = new Float64Array(triangleCount * 9);
  readAsciiStl(text, positions);
  const indices = new Uint32Array(triangleCount * 3);
  for (let i = 0; i < indices.length; i++) indices[i] = i;
  return finishMesh("stl", positions, indices);
}
