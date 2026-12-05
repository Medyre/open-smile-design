import { describe, expect, it, vi } from "vitest";
import { MAX_SCAN_BYTES, ScanFormatError, loadScanFile, parseScan } from "./index";

const encode = (text: string) => new TextEncoder().encode(text).buffer;
const coordinates = [120.125, -35.5, 19.25, 122.25, -35.5, 19.25, 120.125, -32.75, 19.25];

function stlFacet([a, b, c, d, e, f, g, h, i]: readonly number[]) {
  return `facet normal 0 0 1
  outer loop
    vertex ${a} ${b} ${c}
    vertex ${d} ${e} ${f}
    vertex ${g} ${h} ${i}
  endloop
endfacet`;
}

const asciiStl = `solid synthetic arch
${stlFacet(coordinates)}
endsolid synthetic arch
`;

function binaryStl() {
  const bytes = new ArrayBuffer(134);
  new Uint8Array(bytes).set(new TextEncoder().encode("solid can start a binary STL"));
  const view = new DataView(bytes);
  view.setUint32(80, 1, true);
  view.setFloat32(92, 1, true);
  coordinates.forEach((value, i) => view.setFloat32(96 + 4 * i, value, true));
  return bytes;
}

function binaryPly(littleEndian: boolean) {
  const byteOrder = littleEndian ? "little" : "big";
  const header = new TextEncoder().encode(`ply
format binary_${byteOrder}_endian 1.0
element vertex 3
property double x
property float z
property short red
property double y
element face 1
property list uchar int vertex_index
property uchar material
end_header
`);
  const bytes = new Uint8Array(header.length + 3 * 22 + 14);
  bytes.set(header);
  const body = new DataView(bytes.buffer, header.length);
  for (let vertex = 0; vertex < 3; vertex++) {
    const offset = vertex * 22;
    body.setFloat64(offset, coordinates[vertex * 3]!, littleEndian);
    body.setFloat32(offset + 8, coordinates[vertex * 3 + 2]!, littleEndian);
    body.setInt16(offset + 12, 78, littleEndian);
    body.setFloat64(offset + 14, coordinates[vertex * 3 + 1]!, littleEndian);
  }
  body.setUint8(66, 3);
  for (let i = 0; i < 3; i++) body.setInt32(67 + 4 * i, i, littleEndian);
  body.setUint8(79, 5);
  return bytes.buffer;
}

const asciiPly = `ply
format ascii 1.0
comment synthetic geometry
element vertex 3
property double x
property uchar red
property double y
property float z
element face 1
property list uchar int vertex_indices
property list uchar float texcoord
end_header
120.125 255 -35.5 19.25
122.25 0 -35.5 19.25
120.125 0 -32.75 19.25
3 0 1 2 6 0 0 0 1 1 0
`;

const obj = `# Synthetic geometry
mtllib ignored.mtl
v 120.125 -35.5 19.25
v 122.25 -35.5 19.25 0.2 0.3 0.4
v 120.125 -32.75 19.25
vt 1 0
vn 0 0 1
f -3/1/1 -2//1 -1 # relative indices
`;

describe("scan ingestion", () => {
  it.each([
    { name: "binary.STL", bytes: binaryStl() },
    { name: "ascii.stl", bytes: encode(asciiStl) },
    { name: "binary-le.ply", bytes: binaryPly(true) },
    { name: "binary-be.ply", bytes: binaryPly(false) },
    { name: "ascii.ply", bytes: encode(asciiPly.replaceAll("\n", "\r\n")) },
    { name: "indexed.obj", bytes: encode(obj) },
  ])("preserves source coordinates in $name", ({ name, bytes }) => {
    const originalBytes = new Uint8Array(bytes).slice();
    const mesh = parseScan(bytes, name);
    expect(mesh.frame).toBe("source");
    expect(mesh.unit).toBe("mm");
    expect([...mesh.positions]).toEqual(coordinates);
    expect([...mesh.indices]).toEqual([0, 1, 2]);
    expect(mesh.bounds).toEqual({
      min: { x: 120.125, y: -35.5, z: 19.25 },
      max: { x: 122.25, y: -32.75, z: 19.25 },
      center: { x: 121.1875, y: -34.125, z: 19.25 },
      radiusMm: Math.hypot(1.0625, 1.375),
    });
    expect(new Uint8Array(bytes)).toEqual(originalBytes);
  });

  it("triangulates concave OBJ faces without filling the notch or changing winding", () => {
    const mesh = parseScan(encode(`v 0 0 4
v 3 0 4
v 3 3 4
v 1 1 4
v 0 3 4
f 1 2 3 4 5
`), "concave.obj");
    expect(mesh.indices).toHaveLength(9);
    let area = 0;
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const a = 3 * mesh.indices[i]!;
      const b = 3 * mesh.indices[i + 1]!;
      const c = 3 * mesh.indices[i + 2]!;
      const twiceArea =
        (mesh.positions[b]! - mesh.positions[a]!) * (mesh.positions[c + 1]! - mesh.positions[a + 1]!) -
        (mesh.positions[b + 1]! - mesh.positions[a + 1]!) * (mesh.positions[c]! - mesh.positions[a]!);
      expect(twiceArea).toBeGreaterThan(0);
      area += twiceArea / 2;
    }
    expect(area).toBe(6);
  });

  it("omits degenerate faces without removing their original coordinates or widening scan bounds", () => {
    const degenerate = [900, 0, 0, 901, 0, 0, 901, 0, 0];
    const mesh = parseScan(encode(`solid synthetic
${stlFacet(degenerate)}
${stlFacet(coordinates)}
endsolid synthetic
`), "mesh.stl");
    expect(mesh.discardedDegenerateTriangles).toBe(1);
    expect([...mesh.positions]).toEqual([...degenerate, ...coordinates]);
    expect([...mesh.indices]).toEqual([3, 4, 5]);
    expect(mesh.bounds.max.x).toBe(122.25);
  });

  it("retains ASCII coordinates with precision beyond Float32", () => {
    const x = 120.123456789123;
    const mesh = parseScan(encode(obj.replace("120.125", x.toString())), "mesh.obj");
    expect(mesh.positions[0]).toBe(x);
    expect(mesh.positions[0]).not.toBe(Math.fround(x));
  });

  it.each([
    { name: "mesh.stl", bytes: binaryStl().slice(0, 133) },
    { name: "mesh.stl", bytes: encode(asciiStl.replace("endloop", "vertex 0 0 0")) },
    { name: "mesh.stl", bytes: encode(asciiStl.replace("120.125", "1e500")) },
    { name: "mesh.stl", bytes: encode(`solid zero\n${stlFacet(Array(9).fill(5))}\nendsolid zero`) },
    { name: "mesh.obj", bytes: encode(obj.replace("-3/1/1", "-4/1/1")) },
    { name: "mesh.obj", bytes: encode(obj.replace("-3/1/1", "0/1/1")) },
    { name: "mesh.obj", bytes: encode(`v 0 0 0\nv 2 2 0\nv 2 0 0\nv 0 1 0\nf 1 2 3 4`) },
    { name: "mesh.ply", bytes: encode(asciiPly.replace("element vertex 3", "element vertex 1000000")) },
    { name: "mesh.ply", bytes: encode(asciiPly.replace("element vertex 3", "element vertex 4500001")) },
    { name: "mesh.ply", bytes: encode(asciiPly.replace("3 0 1 2", "3 0 1 3")) },
    { name: "mesh.ply", bytes: encode(asciiPly.replace("3 0 1 2", "65 0 1 2")) },
    { name: "mesh.ply", bytes: encode(asciiPly + "extra") },
    { name: "mesh.ply", bytes: binaryPly(false).slice(0, -1) },
    { name: "mesh.stl", bytes: new ArrayBuffer(0) },
    { name: "mesh.txt", bytes: encode(asciiStl) },
  ])("rejects malformed or unsupported $name", ({ name, bytes }) => {
    expect(() => parseScan(bytes, name)).toThrow(ScanFormatError);
  });

  it("rejects a non-finite binary position", () => {
    const bytes = binaryStl();
    new DataView(bytes).setFloat32(96, NaN, true);
    expect(() => parseScan(bytes, "mesh.stl")).toThrow(/non-finite/);
  });

  it("retains the original local File and records its SHA-256 and chosen jaw", async () => {
    const file = new File([asciiStl], "synthetic.stl");
    const scan = await loadScanFile(file, "lower");
    expect(scan.original).toBe(file);
    expect(scan.record).toEqual({
      name: "synthetic.stl",
      jaw: "lower",
      unit: "mm",
      sha256: "3c820d40db3f539c0c11d60853242d21f999fd44cafdb983a7fa690c0ee02271",
    });
    expect(await file.text()).toBe(asciiStl);
  });

  it("checks the file size and format before reading it into memory", async () => {
    const arrayBuffer = vi.fn();
    const oversized = { name: "synthetic.stl", size: MAX_SCAN_BYTES + 1, arrayBuffer } as unknown as File;
    await expect(loadScanFile(oversized, "upper")).rejects.toThrow("exceeds");
    const unsupported = { name: "synthetic.txt", size: 1, arrayBuffer } as unknown as File;
    await expect(loadScanFile(unsupported, "upper")).rejects.toThrow("Choose");
    expect(arrayBuffer).not.toHaveBeenCalled();
  });
});
