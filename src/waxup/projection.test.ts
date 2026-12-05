import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getExifTransform, IDENTITY_3, IDENTITY_4, transformPoint2, type PhotoCamera, type Point2,
} from "../core/frames";
import type { SourceTriangleMesh } from "../scan";
import { curveThrough } from "../scene/geometry";
import { paintWaxupLayer, projectWaxup, type WaxupProjection, type WaxupRaster } from "./projection";
import { MAX_WAXUP_FRAGMENT_TESTS, rasterizeWaxup } from "./raster";

function mesh(positions: readonly number[], indices: readonly number[]): SourceTriangleMesh {
  return { frame: "source", positions: Float64Array.from(positions), indices: Uint32Array.from(indices) };
}

const rawWidth = 160;
const rawHeight = 120;
const camera: PhotoCamera = {
  intrinsics: [100, 0, 80, 0, 100, 60, 0, 0, 1],
  extrinsics: { "camera<-source": [1, 0, 0, -81, 0, 1, 0, 17, 0, 0, 1, -120, 0, 0, 0, 1] },
  residual: { px: 0, mm: 0 },
};
const input = {
  mesh: mesh([-4, -2, 0, 4, -2, 0, 0, 4, 0], [0, 1, 2]),
  sourceFromWaxup: [0, -1, 0, 83, 1, 0, 0, -18, 0, 0, 1, 140, 0, 0, 0, 1] as const,
  camera,
  uprightFromPhoto: IDENTITY_3,
  mouthOpening: [
    { x: 58, y: 58 }, { x: 112, y: 58 }, { x: 112, y: 70 }, { x: 58, y: 70 },
  ],
  photoWidthPx: rawWidth,
  photoHeightPx: rawHeight,
};

function projected(result: WaxupProjection) {
  expect(result.status).toBe("projected");
  if (result.status !== "projected") throw new Error(result.reason);
  return result;
}

function alphaAt({ data, rect, width, height }: WaxupRaster, { x, y }: Point2): number {
  const col = Math.floor((x - rect.x) * width / rect.w);
  const row = Math.floor((y - rect.y) * height / rect.h);
  return col >= 0 && col < width && row >= 0 && row < height ? data[4 * (row * width + col) + 3]! : 0;
}

describe("mounted wax-up raster", () => {
  it("projects the original surface through a rigid source pose and preserves the mesh", () => {
    const original = Array.from(input.mesh.positions);
    const result = projected(projectWaxup(input));
    expect(result.raster.frame).toBe("upright");
    expect(result.diagnostics.originalTriangles).toBe(1);
    expect(result.diagnostics.mouthPixels).toBeGreaterThan(0);
    expect(result.diagnostics.coveredPixels).toBeGreaterThan(result.diagnostics.mouthPixels);
    expect(alphaAt(result.raster, { x: 91, y: 60 })).toBe(255);
    expect(alphaAt(result.raster, { x: 108, y: 69 })).toBe(0);
    expect(Array.from(input.mesh.positions)).toEqual(original);
  });

  it.each([2, 6, 7] as const)("projects into EXIF-up orientation %i", (orientation) => {
    const exif = getExifTransform(orientation, rawWidth, rawHeight);
    const transform = (point: Point2) => transformPoint2(exif["upright<-photo"], point);
    const rendered = projected(projectWaxup({
      ...input,
      uprightFromPhoto: exif["upright<-photo"],
      photoWidthPx: exif.widthPx,
      photoHeightPx: exif.heightPx,
      mouthOpening: input.mouthOpening.map(transform),
    }));
    expect(alphaAt(rendered.raster, transform({ x: 90.5, y: 60.5 }))).toBe(255);
    expect(alphaAt(rendered.raster, transform({ x: 108.5, y: 69.5 }))).toBe(0);
  });

  it("keeps small layer memory for a full-resolution photo", () => {
    const scale = 70;
    const cameraLarge: PhotoCamera = {
      ...camera,
      intrinsics: [100 * scale, 0, 80 * scale, 0, 100 * scale, 60 * scale, 0, 0, 1],
    };
    const result = projected(projectWaxup({
      ...input,
      camera: cameraLarge,
      photoWidthPx: rawWidth * scale,
      photoHeightPx: rawHeight * scale,
      mouthOpening: input.mouthOpening.map(({ x, y }) => ({ x: scale * x, y: scale * y })),
    }));
    expect(result.raster.width).toBeLessThanOrEqual(768);
    expect(result.raster.height).toBeLessThanOrEqual(768);
    expect(result.raster.width * result.raster.height).toBeLessThanOrEqual(440_000);
    expect(result.diagnostics.reducedResolution).toBe(true);
  });

  it("returns explicit failures for invalid and displaced geometry", () => {
    expect(projectWaxup({ ...input, sourceFromWaxup: [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }))
      .toEqual({ status: "unavailable", reason: "invalid-pose" });
    expect(projectWaxup({ ...input, mesh: mesh([-4, -2, 0, 4, -2, 0, 0, 4, 0], [0, 1, 3]) }))
      .toEqual({ status: "unavailable", reason: "invalid-mesh" });
    expect(projectWaxup({ ...input, sourceFromWaxup: IDENTITY_4 }))
      .toEqual({ status: "unavailable", reason: "outside-photo" });
    expect(projectWaxup({ ...input, mouthOpening: [] }))
      .toEqual({ status: "unavailable", reason: "invalid-mouth" });
  });
});

describe("camera coverage and depth", () => {
  it("clips faces crossing the camera near plane", () => {
    const near = mesh([-1, -1, 0, 6, 0, 2, 0, 6, 2], [0, 1, 2]);
    const rect = { x: 0, y: 0, w: 4, h: 4 };
    const clipped = rasterizeWaxup(near, IDENTITY_4, IDENTITY_3, rect, 4, 4);
    if (clipped.status !== "ok") throw new Error(clipped.status);
    expect(clipped.rasterizedTriangles).toBe(2);
    expect(clipped.depth[0]).toBe(0);
    expect(clipped.depth[4]).toBeCloseTo(1, 12);
    expect(Math.max(...clipped.depth)).toBeLessThanOrEqual(1);
    expect(clipped.depth[15]).toBe(0);
  });

  it("uses perspective-correct depth without depending on face order", () => {
    const positions = [0, 0, 2, 50, 0, 10, 0, 50, 10, 0, 0, 5, 25, 0, 5, 0, 25, 5];
    const rect = { x: 0, y: 0, w: 6, h: 6 };
    const frontFirst = rasterizeWaxup(mesh(positions, [0, 1, 2, 3, 4, 5]), IDENTITY_4, IDENTITY_3, rect, 6, 6);
    const backFirst = rasterizeWaxup(mesh(positions, [3, 4, 5, 0, 1, 2]), IDENTITY_4, IDENTITY_3, rect, 6, 6);
    if (frontFirst.status !== "ok" || backFirst.status !== "ok") throw new Error("The test mesh did not project.");
    expect(frontFirst.depth).toEqual(backFirst.depth);
    expect(frontFirst.faceLight).toEqual(backFirst.faceLight);
    expect(frontFirst.depth[0]).toBeCloseTo(0.42, 12);
    expect(frontFirst.depth[3]).toBeCloseTo(0.2, 12);
  });

  it("rejects a mesh that exceeds the sample budget without returning a partial layer", () => {
    const size = 500;
    const faces = Math.floor(MAX_WAXUP_FRAGMENT_TESTS / (size * size)) + 1;
    const indices = Array.from({ length: 3 * faces }, (_, i) => i % 3);
    const stacked = mesh([0, 0, 2, 2 * size, 0, 2, 0, 2 * size, 2], indices);
    const rect = { x: 0, y: 0, w: size, h: size };
    expect(rasterizeWaxup(stacked, IDENTITY_4, IDENTITY_3, rect, size, size)).toEqual({ status: "projection-budget" });
  });
});

describe("cached overlay compositing", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("clips to the target Bézier opening before warping the cached upright layer", () => {
    const calls: string[] = [];
    class TestPath {
      moveTo = vi.fn();
      bezierCurveTo = vi.fn();
      closePath = vi.fn();
    }
    vi.stubGlobal("Path2D", TestPath);
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      clip: vi.fn(() => calls.push("clip")),
      transform: vi.fn(() => calls.push("transform")),
      drawImage: vi.fn(() => calls.push("draw")),
    };
    const target = { canvas: {} as HTMLCanvasElement, rect: { x: 50, y: 40, w: 60, h: 40 } };
    const frameMouth = input.mouthOpening.map(({ x, y }) => ({ x: 20 + 2 * x, y: 15 + 2 * y }));
    const didPaint = paintWaxupLayer(
      ctx as unknown as CanvasRenderingContext2D, target, frameMouth, [2, 0, 20, 0, 2, 15, 0, 0, 1],
    );
    expect(didPaint).toBe(true);
    expect(calls).toEqual(["clip", "transform", "draw"]);
    expect(ctx.transform).toHaveBeenCalledWith(2, 0, 0, 2, 20, 15);
    const path = (ctx.clip.mock.calls[0] as unknown as [TestPath, string])[0];
    expect(path.bezierCurveTo.mock.calls).toEqual(curveThrough(frameMouth, true).map(({ c1, c2, p3 }) =>
      [c1.x, c1.y, c2.x, c2.y, p3.x, p3.y]));
    expect(ctx.drawImage).toHaveBeenCalledWith(target.canvas, 50, 40, 60, 40);
  });
});
