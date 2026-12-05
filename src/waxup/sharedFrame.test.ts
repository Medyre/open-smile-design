import { describe, expect, it } from "vitest";
import type { SourceTriangleMesh } from "../scan/mesh";
import { checkSharedWaxupFrame } from "./sharedFrame";

const surfaceHeight = (x: number, y: number) =>
  0.014 * x * x + 2.2 * Math.sin(y / 7) + 0.8 * Math.cos((x + y) / 6);

function surface(
  width: number,
  height: number,
  stepMm: number,
  map: (x: number, y: number, z: number) => readonly [number, number, number],
): SourceTriangleMesh {
  const positions = new Float64Array(3 * width * height);
  const indices = new Uint32Array(6 * (width - 1) * (height - 1));
  let cursor = 0;
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const x = (column - (width - 1) / 2) * stepMm;
      const y = (row - (height - 1) / 2) * stepMm;
      const [u, v, w] = map(x, y, surfaceHeight(x, y));
      const a = row * width + column;
      positions.set([582 + u, -385 + v, 2083 + w], 3 * a);
      if (row + 1 === height || column + 1 === width) continue;
      indices.set([a, a + 1, a + width, a + 1, a + width + 1, a + width], cursor);
      cursor += 6;
    }
  }
  return { frame: "source", positions, indices };
}

function merge(first: SourceTriangleMesh, second: SourceTriangleMesh): SourceTriangleMesh {
  const positions = new Float64Array(first.positions.length + second.positions.length);
  const indices = new Uint32Array(first.indices.length + second.indices.length);
  positions.set(first.positions);
  positions.set(second.positions, first.positions.length);
  indices.set(first.indices);
  indices.set(second.indices.map((i) => i + first.positions.length / 3), first.indices.length);
  return { frame: "source", positions, indices };
}

function triangleSoup(mesh: SourceTriangleMesh): SourceTriangleMesh {
  return {
    frame: "source",
    positions: Float64Array.from({ length: 3 * mesh.indices.length }, (_, i) => {
      const index = mesh.indices[Math.floor(i / 3)]!;
      return mesh.positions[3 * index + i % 3]!;
    }),
    indices: Uint32Array.from({ length: mesh.indices.length }, (_, i) => i),
  };
}

const scan = surface(45, 29, 1.1, (x, y, z) => [x, y, z]);

describe("evidence for a shared wax-up coordinate frame", () => {
  it("finds widely distributed preserved geometry despite local edits and export rounding", () => {
    const waxup = surface(45, 29, 1.1, (x, y, z) => [
      x + 0.012 * Math.sin(x),
      y - 0.015 * Math.cos(y),
      z + (Math.abs(x) < 14 && y < -2 ? 2.2 : 0.017 * Math.sin(x + y)),
    ]);
    const evidence = checkSharedWaxupFrame(scan, waxup);
    expect(evidence).not.toBeNull();
    expect(evidence!.matchedRegions).toBeGreaterThan(100);
    expect(evidence!.coverage).toBeGreaterThan(0.65);
    expect(evidence!.coverage).toBeLessThan(0.9);
    expect(evidence!.spanMm).toBeGreaterThan(30);
    expect(evidence!.rmsMm).toBeGreaterThan(0);
    expect(evidence!.rmsMm).toBeLessThan(0.03);
    expect(checkSharedWaxupFrame(triangleSoup(scan), triangleSoup(waxup))).toEqual(evidence);
  });

  it("does not treat identical shape in a translated frame as shared geometry", () => {
    const shifted = surface(45, 29, 1.1, (x, y, z) => [x + 4.15, y - 6.08, z + 0.6]);
    expect(checkSharedWaxupFrame(scan, shifted)).toBeNull();
  });

  it("rejects extensive but planar overlap on a translated regular grid", () => {
    const flat = surface(43, 30, 1, (x, y) => [x, y, 0]);
    const shifted = surface(43, 30, 1, (x, y) => [x + 4, y - 3, 0]);
    expect(checkSharedWaxupFrame(flat, shifted)).toBeNull();
  });

  it("ignores unreferenced coincident vertices", () => {
    const shifted = surface(45, 29, 1.1, (x, y, z) => [x, y, z + 7]);
    const withUnused = merge(shifted, scan);
    expect(checkSharedWaxupFrame({ ...withUnused, indices: shifted.indices }, scan)).toBeNull();
    expect(checkSharedWaxupFrame(scan, { ...withUnused, indices: shifted.indices })).toBeNull();
  });

  it("rejects a dense common patch when the rest of the mesh has little overlap", () => {
    const denseSharedPatch = surface(100, 100, 0.04, (x, y, z) => [x, y, z]);
    const displacedSurface = surface(45, 29, 1.1, (x, y, z) => [x, y, z + 3.5]);
    expect(checkSharedWaxupFrame(merge(scan, denseSharedPatch), merge(displacedSurface, denseSharedPatch)))
      .toBeNull();
  });

  it("rejects support along a narrow strip even when it spans the mesh length", () => {
    const strip = surface(90, 5, 0.5, (x, y) => [x, y, 0.2 * y]);
    expect(checkSharedWaxupFrame(strip, strip)).toBeNull();
  });

  it("rejects malformed referenced mesh data", () => {
    const invalidIndex = { ...scan, indices: new Uint32Array([0, 1, scan.positions.length]) };
    const nonfinite = scan.positions.slice();
    nonfinite[0] = NaN;
    expect(checkSharedWaxupFrame(invalidIndex, scan)).toBeNull();
    expect(checkSharedWaxupFrame(scan, { ...scan, positions: nonfinite })).toBeNull();
  });
});
