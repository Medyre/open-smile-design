import { describe, expect, it } from "vitest";
import type { Matrix4 } from "../core/frames";
import type { SourceTriangleMesh } from "./mesh";
import { combineScanBounds, sliceMeshByPlane } from "./section";

function unitBoxMesh(ox = 0, oy = 0, oz = 0, size = 10): SourceTriangleMesh {
  const x0 = ox;
  const y0 = oy;
  const z0 = oz;
  const x1 = ox + size;
  const y1 = oy + size;
  const z1 = oz + size;
  const positions = new Float64Array([
    x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0,
    x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1,
  ]);
  const indices = new Uint32Array([
    0, 1, 2, 0, 2, 3, // -z
    4, 6, 5, 4, 7, 6, // +z
    0, 4, 5, 0, 5, 1, // -y
    3, 2, 6, 3, 6, 7, // +y
    0, 3, 7, 0, 7, 4, // -x
    1, 5, 6, 1, 6, 2, // +x
  ]);
  return { frame: "source", positions, indices };
}

describe("scan cross-section slicer", () => {
  it("slices a 10mm cube along sagittal, occlusal, and frontal planes with exact 10x10mm bounds", () => {
    const cube = unitBoxMesh(0, 0, 0, 10);

    for (const axis of ["x", "y", "z"] as const) {
      const slice = sliceMeshByPlane(cube, { axis, offsetMm: 5 });
      expect(slice.segments.length).toBe(8); // 4 faces * 2 triangles
      expect(slice.bounds).not.toBeNull();
      expect(slice.bounds!.maxU - slice.bounds!.minU).toBeCloseTo(10, 6);
      expect(slice.bounds!.maxV - slice.bounds!.minV).toBeCloseTo(10, 6);
    }

    const miss = sliceMeshByPlane(cube, { axis: "x", offsetMm: 20 });
    expect(miss.segments).toHaveLength(0);
    expect(miss.bounds).toBeNull();
  });

  it("applies sourceFromMesh transform when slicing an aligned wax-up", () => {
    const cube = unitBoxMesh(0, 0, 0, 10);
    const shiftX: Matrix4 = [
      1, 0, 0, 25,
      0, 1, 0, 0,
      0, 0, 1, 0,
      0, 0, 0, 1,
    ];
    expect(sliceMeshByPlane(cube, { axis: "x", offsetMm: 5 }, shiftX).segments).toHaveLength(0);
    const hit = sliceMeshByPlane(cube, { axis: "x", offsetMm: 30 }, shiftX);
    expect(hit.segments.length).toBe(8);
  });

  it("combines upper and lower arch bounding boxes into one enclosing sphere", () => {
    const combined = combineScanBounds([
      { min: { x: -20, y: 0, z: -10 }, max: { x: 20, y: 15, z: 10 }, center: { x: 0, y: 7.5, z: 0 }, radiusMm: 22 },
      { min: { x: -20, y: -15, z: -10 }, max: { x: 20, y: 0, z: 10 }, center: { x: 0, y: -7.5, z: 0 }, radiusMm: 22 },
    ]);
    expect(combined.min.y).toBe(-15);
    expect(combined.max.y).toBe(15);
    expect(combined.center).toEqual({ x: 0, y: 0, z: 0 });
    expect(combined.radiusMm).toBeCloseTo(Math.hypot(40, 30, 20) / 2, 5);
  });
});
