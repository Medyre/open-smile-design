import {
  MAX_FACE_VERTICES,
  MAX_SCAN_TRIANGLES,
  MAX_SCAN_VERTICES,
  ScanFormatError,
  ScanTriangles,
  finishMesh,
  type ScanMesh,
} from "./mesh";
import { addFace } from "./polygon";
import { decimal, decodeScanText, integer, scanLines } from "./text";

const vertexStart = /^v\s/;
const faceStart = /^f\s/;
const faceIndex = /^([+-]?\d+)(?:\/(?:[+-]?\d+(?:\/[+-]?\d+)?|\/[+-]?\d+))?$/;

function* geometryLines(text: string): Generator<string> {
  for (const line of scanLines(text)) {
    const comment = line.indexOf("#");
    const content = (comment === -1 ? line : line.slice(0, comment)).trim();
    if (vertexStart.test(content) || faceStart.test(content) || content === "v" || content === "f") {
      yield content;
    }
  }
}

function validateFaceSize(count: number) {
  if (count < 3 || count > MAX_FACE_VERTICES) throw new ScanFormatError("An OBJ face must have 3 to 64 vertices");
}

export function parseObj(bytes: ArrayBuffer): ScanMesh {
  const text = decodeScanText(bytes);
  let vertexCount = 0;
  let triangleCount = 0;
  for (const content of geometryLines(text)) {
    if (content[0] === "v") {
      vertexCount++;
      if (vertexCount > MAX_SCAN_VERTICES) throw new ScanFormatError("The scan has too many vertices");
    } else {
      const count = content.split(/\s+/).length - 1;
      validateFaceSize(count);
      triangleCount += count - 2;
      if (triangleCount > MAX_SCAN_TRIANGLES) throw new ScanFormatError("The scan has too many triangles");
    }
  }
  if (triangleCount === 0) throw new ScanFormatError("The OBJ scan has no faces");

  const positions = new Float64Array(3 * vertexCount);
  let cursor = 0;
  for (const content of geometryLines(text)) {
    if (content[0] !== "v") continue;
    const coordinates = content.slice(1).trim().split(/\s+/);
    if (![3, 4, 6, 7].includes(coordinates.length)) throw new ScanFormatError("Invalid OBJ vertex");
    for (let i = 0; i < coordinates.length; i++) {
      const value = decimal(coordinates[i]);
      if (i < 3) positions[cursor++] = value;
    }
  }

  const triangles = new ScanTriangles(triangleCount);
  let verticesSeen = 0;
  for (const content of geometryLines(text)) {
    if (content[0] === "v") {
      verticesSeen++;
      continue;
    }
    const vertices = content.slice(1).trim().split(/\s+/).map((token) => {
      const signed = integer(faceIndex.exec(token)?.[1]);
      const index = signed > 0 ? signed - 1 : verticesSeen + signed;
      if (signed === 0 || index < 0 || index >= vertexCount) {
        throw new ScanFormatError("An OBJ face references a missing vertex");
      }
      return index;
    });
    addFace(triangles, vertices, positions);
  }
  return finishMesh("obj", positions, triangles.finish());
}
