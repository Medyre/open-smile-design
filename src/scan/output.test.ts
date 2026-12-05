import { describe, expect, it } from "vitest";
import { projectSourceToPhoto, type Matrix4, type PhotoCamera } from "../core/frames";
import { createCentralIncisorForm } from "../teeth";
import { exportSourceStl, parseScan, pickScan, placeMeshInSource, sourceRayThroughPhoto, type ScanMesh } from "./index";

const encode = (text: string) => new TextEncoder().encode(text).buffer;
const layeredScan = () => parseScan(encode(`v 120 -36 22
v 124 -36 22
v 120 -32 22
v 120 -36 19.25
v 124 -36 19.25
v 120 -32 19.25
f 1 2 3
f 6 5 4
`), "layers.obj");

describe("source picking", () => {
  it("hits the nearest face in source millimeters from either winding", () => {
    const mesh = layeredScan();
    const hit = pickScan(mesh, {
      origin: { x: 121, y: -35, z: 9.25 },
      direction: { x: 0, y: 0, z: 4 },
    });
    expect(hit).toEqual({
      frame: "source",
      point: { x: 121, y: -35, z: 19.25 },
      distanceMm: 10,
      triangleIndex: 1,
      barycentric: [0.25, 0.25, 0.5],
    });
    expect(pickScan(mesh, {
      origin: { x: 121, y: -35, z: 29 },
      direction: { x: 0, y: 0, z: -1 },
    })?.triangleIndex).toBe(0);
  });

  it("backprojects raw photo pixels through a translated and rotated camera", () => {
    const camera: PhotoCamera = {
      intrinsics: [655, 5, 310, 0, 675, 230, 0, 0, 1],
      extrinsics: { "camera<-source": [0, -1, 0, -33, 1, 0, 0, -120, 0, 0, 1, 20, 0, 0, 0, 1] },
      residual: { px: 0, mm: 0 },
    };
    const point = { x: 121.25, y: -34.5, z: 19.25 };
    const pixel = projectSourceToPhoto(camera, point);
    const ray = sourceRayThroughPhoto(camera, pixel);
    expect(ray.origin).toEqual({ x: 120, y: -33, z: -20 });
    const hit = pickScan(layeredScan(), ray);
    expect(hit?.point.x).toBeCloseTo(point.x, 12);
    expect(hit?.point.y).toBeCloseTo(point.y, 12);
    expect(hit?.point.z).toBeCloseTo(point.z, 12);
  });

  it("misses when the ray points away, outside the triangles, or parallel to the surface", () => {
    const mesh = layeredScan();
    expect(pickScan(mesh, { origin: { x: 121, y: -35, z: 0 }, direction: { x: 0, y: 0, z: -1 } })).toBeNull();
    expect(pickScan(mesh, { origin: { x: 123, y: -33, z: 0 }, direction: { x: 0, y: 0, z: 1 } })).toBeNull();
    expect(pickScan(mesh, { origin: { x: 120, y: -36, z: 19.25 }, direction: { x: 1, y: 0, z: 0 } })).toBeNull();
    expect(() => pickScan(mesh, {
      origin: { x: 0, y: 0, z: 0 },
      direction: { x: 0, y: 0, z: 0 },
    })).toThrow(RangeError);
  });
});

function expectExactStlSourceCoordinates(mesh: ScanMesh) {
  const bytes = exportSourceStl([mesh]);
  const imported = parseScan(bytes, "export.stl");
  const expected = [...mesh.indices].flatMap((index) => [...mesh.positions.subarray(3 * index, 3 * index + 3)]);
  expect([...imported.positions]).toEqual(expected);
  return bytes;
}

describe("source STL output", () => {
  it("preserves representable source coordinates and winding without altering the original arrays", () => {
    const mesh = layeredScan();
    const originalPositions = mesh.positions.slice();
    const originalIndices = mesh.indices.slice();
    const bytes = expectExactStlSourceCoordinates(mesh);
    const view = new DataView(bytes);
    expect(view.getUint32(80, true)).toBe(2);
    expect(view.getFloat32(92, true)).toBe(1);
    expect(view.getFloat32(142, true)).toBe(-1);
    expect(mesh.positions).toEqual(originalPositions);
    expect(mesh.indices).toEqual(originalIndices);
  });

  it("exports a finished tooth at its source pose, both alone and combined with a scan", () => {
    const mesh = layeredScan();
    const form = createCentralIncisorForm(11);
    const sourceFromTooth: Matrix4 = [
      0, -1, 0, 122,
      1, 0, 0, -34,
      0, 0, 1, 20,
      0, 0, 0, 1,
    ];
    const tooth = placeMeshInSource(form, sourceFromTooth);
    expect([...tooth.positions.subarray(0, 3)]).toEqual([122, -34, 20]);
    const toothStl = parseScan(exportSourceStl([tooth]), "tooth.stl");
    const combined = parseScan(exportSourceStl([mesh, tooth]), "scan-and-tooth.stl");
    expect(toothStl.indices.length).toBe(form.triangles.length * 3);
    expect(combined.indices.length).toBe(mesh.indices.length + toothStl.indices.length);
    expect([...combined.positions.subarray(0, 18)]).toEqual([...parseScan(exportSourceStl([mesh]), "scan.stl").positions]);
    expect(combined.positions.subarray(18)).toEqual(toothStl.positions);
    for (let i = 0; i < tooth.indices.length; i++) {
      for (let axis = 0; axis < 3; axis++) {
        const original = tooth.positions[3 * tooth.indices[i]! + axis]!;
        expect(toothStl.positions[3 * i + axis]).toBe(Math.fround(original));
      }
    }
  });

  it("rejects empty, malformed and precision-collapsed triangles", () => {
    const mesh = layeredScan();
    expect(() => exportSourceStl([])).toThrow("no triangles");
    expect(() => exportSourceStl([{ ...mesh, indices: new Uint32Array([1, 2, 99]) }])).toThrow("missing vertex");
    const smallTriangleAtOffset = parseScan(encode(`v 1000000000 0 0
v 1000000001 0 0
v 1000000000 1 0
f 1 2 3
`), "fine.obj");
    expect(() => exportSourceStl([smallTriangleAtOffset])).toThrow("collapses");
  });
});
