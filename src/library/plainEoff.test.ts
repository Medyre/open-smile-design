import { describe, expect, it } from "vitest";
import { parsePlainEoff } from "./plainEoff";

function tetrahedron() {
  const header = new TextEncoder().encode("OFF BINARY\n");
  const points = [10, 20, 30, 14, 20, 30, 10, 26, 30, 10, 20, 38];
  const faces = [[0, 2, 1], [0, 1, 3], [1, 2, 3], [2, 0, 3]];
  const data = new ArrayBuffer(header.length + 12 + points.length * 4 + faces.length * 14 + 8);
  new Uint8Array(data).set(header);
  const view = new DataView(data);
  view.setUint32(11, points.length / 3, true);
  view.setUint32(15, faces.length, true);
  view.setUint32(19, 6, true);
  points.forEach((point, index) => view.setFloat32(23 + index * 4, point, true));
  faces.forEach((face, index) => {
    const start = 23 + points.length * 4 + index * 14;
    view.setUint16(start, face.length, true);
    face.forEach((corner, j) => view.setUint32(start + 2 + j * 4, corner, true));
  });
  return data;
}

describe("plaintext EOFF", () => {
  it("uses little-endian coordinates and 16-bit face counts with an untouched trailer", () => {
    const bytes = tetrahedron();
    const before = new Uint8Array(bytes.slice(0));
    const mesh = parsePlainEoff(bytes);
    expect(mesh.format).toBe("eoff");
    expect(mesh.bounds.min).toEqual({ x: 10, y: 20, z: 30 });
    expect(mesh.bounds.max).toEqual({ x: 14, y: 26, z: 38 });
    expect(mesh.indices).toHaveLength(12);
    expect(new Uint8Array(bytes)).toEqual(before);
  });
  it("rejects unrelated, truncated and inconsistent payloads", () => {
    expect(() => parsePlainEoff(new ArrayBuffer(100))).toThrow("plaintext");
    expect(() => parsePlainEoff(tetrahedron().slice(0, 120))).toThrow("truncated");
    const invalid = tetrahedron();
    new DataView(invalid).setUint32(73, 4, true);
    expect(() => parsePlainEoff(invalid)).toThrow("missing vertex");
  });
});
