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

type Encoding = "ascii" | "binary_little_endian" | "binary_big_endian";
type Scalar = "i8" | "u8" | "i16" | "u16" | "i32" | "u32" | "f32" | "f64";
type Property = { name: string; value: Scalar; count?: Scalar };
type Element = { name: string; count: number; properties: Property[] };

const types: ReadonlyMap<string, Scalar> = new Map([
  ["char", "i8"], ["int8", "i8"], ["uchar", "u8"], ["uint8", "u8"],
  ["short", "i16"], ["int16", "i16"], ["ushort", "u16"], ["uint16", "u16"],
  ["int", "i32"], ["int32", "i32"], ["uint", "u32"], ["uint32", "u32"],
  ["float", "f32"], ["float32", "f32"], ["double", "f64"], ["float64", "f64"],
]);
const integerRange: Partial<Record<Scalar, readonly [number, number]>> = {
  i8: [-128, 127], u8: [0, 255], i16: [-32_768, 32_767], u16: [0, 65_535],
  i32: [-2_147_483_648, 2_147_483_647], u32: [0, 4_294_967_295],
};
const sizes: Record<Scalar, number> = { i8: 1, u8: 1, i16: 2, u16: 2, i32: 4, u32: 4, f32: 4, f64: 8 };
const faceIndexNames = new Set(["vertex_index", "vertex_indices"]);
const MAX_HEADER_BYTES = 65_536;
const MAX_AUXILIARY_LIST_ITEMS = 1_024;

function scalar(token: string | undefined): Scalar {
  const type = token === undefined ? undefined : types.get(token);
  if (type === undefined) throw new ScanFormatError("Unsupported PLY property type");
  return type;
}

function parseProperty(args: string[]): Property {
  if (args[0] === "list" && args.length === 4) {
    const count = scalar(args[1]);
    if (!integerRange[count]) throw new ScanFormatError("PLY list lengths must be integers");
    return { count, value: scalar(args[2]), name: args[3]! };
  }
  if (args.length === 2) return { value: scalar(args[0]), name: args[1]! };
  throw new ScanFormatError("Invalid PLY property");
}

function readHeader(bytes: Uint8Array<ArrayBuffer>) {
  let end = 0;
  let lineStart = 0;
  let headerEnd = -1;
  // Search only the bounded header. Binary vertex bytes need not be UTF-8.
  while (end < Math.min(bytes.length, MAX_HEADER_BYTES)) {
    if (bytes[end++] !== 10) continue;
    const line = decodeScanText(bytes.subarray(lineStart, end)).trim();
    if (line === "end_header") {
      headerEnd = end;
      break;
    }
    lineStart = end;
  }
  if (headerEnd === -1) throw new ScanFormatError("Missing or oversized PLY header");

  const lines = scanLines(decodeScanText(bytes.subarray(0, headerEnd)));
  if (lines.next().value?.trim() !== "ply") throw new ScanFormatError("Missing PLY signature");
  let encoding: Encoding | undefined;
  const elements: Element[] = [];
  for (const line of lines) {
    const [directive, ...args] = line.trim().split(/\s+/);
    if (directive === "end_header") break;
    if (directive === "comment" || directive === "obj_info" || directive === "") continue;
    if (directive === "format") {
      const [kind, version] = args;
      if (encoding || args.length !== 2 || version !== "1.0" ||
          (kind !== "ascii" && kind !== "binary_little_endian" && kind !== "binary_big_endian")) {
        throw new ScanFormatError("Unsupported PLY encoding");
      }
      encoding = kind;
    } else if (directive === "element") {
      const [name, rawCount] = args;
      const count = integer(rawCount);
      if (!encoding || args.length !== 2 || !name || elements.length >= 64 ||
          elements.some((element) => element.name === name)) {
        throw new ScanFormatError("Invalid PLY element");
      }
      if (count < 0 || count > (name === "face" ? MAX_SCAN_TRIANGLES : MAX_SCAN_VERTICES)) {
        throw new ScanFormatError("PLY element count exceeds the supported limit");
      }
      elements.push({ name, count, properties: [] });
    } else if (directive === "property") {
      const element = elements.at(-1);
      const property = parseProperty(args);
      if (!element || element.properties.length >= 64 || element.properties.some(({ name }) => name === property.name)) {
        throw new ScanFormatError("Invalid PLY property declaration");
      }
      element.properties.push(property);
    } else {
      throw new ScanFormatError("Unsupported PLY header directive");
    }
  }
  if (!encoding) throw new ScanFormatError("Missing PLY encoding");
  const vertex = elements.find(({ name }) => name === "vertex");
  const face = elements.find(({ name }) => name === "face");
  if (!vertex || !face || vertex.count === 0 || face.count === 0) {
    throw new ScanFormatError("The PLY scan needs vertices and faces");
  }
  if (!["x", "y", "z"].every((axis) => vertex.properties.some(({ name, count }) => name === axis && count === undefined))) {
    throw new ScanFormatError("The PLY scan requires numeric X, Y and Z vertex properties");
  }
  const index = face.properties.filter(({ name }) => faceIndexNames.has(name));
  if (index.length !== 1 || !index[0]?.count || !integerRange[index[0].value]) {
    throw new ScanFormatError("The PLY scan requires a face list of integer vertex indices");
  }
  if (elements.indexOf(vertex) > elements.indexOf(face)) {
    throw new ScanFormatError("PLY vertices must precede faces");
  }
  const minimumBodyBytes = elements.reduce((total, { count, properties }) => {
    if (count > 0 && properties.length === 0) throw new ScanFormatError("A PLY element has no properties");
    const perRow = properties.reduce((sum, property) => {
      return sum + (encoding === "ascii" ? 1 : sizes[property.count ?? property.value]);
    }, 0);
    return total + count * perRow;
  }, 0);
  if (minimumBodyBytes > bytes.length - headerEnd) throw new ScanFormatError("The PLY body is truncated");
  return { encoding, elements, headerEnd, vertexCount: vertex.count, faceCount: face.count };
}

type ScalarReader = { read: (type: Scalar) => number; done: () => boolean };

function asciiReader(body: Uint8Array<ArrayBuffer>): ScalarReader {
  const text = decodeScanText(body);
  const tokens = /\S+/g;
  return {
    read(type) {
      const token = tokens.exec(text)?.[0];
      const range = integerRange[type];
      if (token === undefined) throw new ScanFormatError("The PLY body is truncated");
      if (range) {
        const value = integer(token);
        if (value < range[0] || value > range[1]) throw new ScanFormatError("A PLY number exceeds its declared type");
        return value;
      }
      const value = decimal(token);
      if (type === "f32" && !Number.isFinite(Math.fround(value))) {
        throw new ScanFormatError("A PLY number exceeds its declared type");
      }
      return value;
    },
    done: () => tokens.exec(text) === null,
  };
}

function binaryReader(body: Uint8Array<ArrayBuffer>, littleEndian: boolean): ScalarReader {
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  let offset = 0;
  return {
    read(type) {
      const cursor = offset;
      offset += sizes[type];
      if (offset > view.byteLength) throw new ScanFormatError("The PLY body is truncated");
      switch (type) {
        case "i8": return view.getInt8(cursor);
        case "u8": return view.getUint8(cursor);
        case "i16": return view.getInt16(cursor, littleEndian);
        case "u16": return view.getUint16(cursor, littleEndian);
        case "i32": return view.getInt32(cursor, littleEndian);
        case "u32": return view.getUint32(cursor, littleEndian);
        default: {
          const value = type === "f32" ? view.getFloat32(cursor, littleEndian) : view.getFloat64(cursor, littleEndian);
          if (!Number.isFinite(value)) throw new ScanFormatError("A binary PLY property contains a non-finite number");
          return value;
        }
      }
    },
    done: () => offset === view.byteLength,
  };
}

export function parsePly(buffer: ArrayBuffer): ScanMesh {
  const bytes = new Uint8Array(buffer);
  const { encoding, elements, headerEnd, vertexCount, faceCount } = readHeader(bytes);
  const body = bytes.subarray(headerEnd);
  const reader = encoding === "ascii" ? asciiReader(body) : binaryReader(body, encoding === "binary_little_endian");
  const positions = new Float64Array(3 * vertexCount);
  const triangles = new ScanTriangles(faceCount);
  for (const { name, count, properties } of elements) {
    for (let row = 0; row < count; row++) {
      for (const property of properties) {
        if (property.count === undefined) {
          const value = reader.read(property.value);
          if (name !== "vertex") continue;
          if (property.name === "x") positions[row * 3] = value;
          if (property.name === "y") positions[row * 3 + 1] = value;
          if (property.name === "z") positions[row * 3 + 2] = value;
          continue;
        }
        const length = reader.read(property.count);
        const isFaceIndex = name === "face" && faceIndexNames.has(property.name);
        if (length < 0 || length > (isFaceIndex ? MAX_FACE_VERTICES : MAX_AUXILIARY_LIST_ITEMS)) {
          throw new ScanFormatError("A PLY list exceeds the supported size");
        }
        if (!isFaceIndex) {
          for (let i = 0; i < length; i++) reader.read(property.value);
          continue;
        }
        if (length < 3) throw new ScanFormatError("A PLY face must have at least three vertices");
        const vertices = Array.from({ length }, () => {
          const index = reader.read(property.value);
          if (index < 0 || index >= vertexCount) throw new ScanFormatError("A PLY face references a missing vertex");
          return index;
        });
        addFace(triangles, vertices, positions);
      }
    }
  }
  if (!reader.done()) throw new ScanFormatError("Unexpected data after the PLY elements");
  return finishMesh("ply", positions, triangles.finish());
}
