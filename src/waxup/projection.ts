import {
  IDENTITY_3,
  invertMatrix3,
  multiplyMatrix3,
  multiplyMatrix4,
  type Matrix3,
  type Matrix4,
  type PhotoCamera,
  type Point2,
} from "../core/frames";
import { MAX_SCAN_TRIANGLES, MAX_SCAN_VERTICES, type SourceTriangleMesh } from "../scan/mesh";
import { curveThrough, sampleCurve, type Cubic, type Rect } from "../scene/geometry";
import { rasterizeWaxup } from "./raster";
import { shadeRaster, type EnamelRgb } from "./shading";

export type { EnamelRgb } from "./shading";

const MAX_EDGE = 768;
const MAX_PIXELS = 440_000;
const DEFAULT_ENAMEL: EnamelRgb = [239, 229, 213];

export type WaxupProjectionInput = {
  /** Original indexed triangles in the wax-up's own imported millimeters. */
  readonly mesh: SourceTriangleMesh;
  readonly sourceFromWaxup: Matrix4;
  readonly camera: PhotoCamera;
  readonly uprightFromPhoto: Matrix3;
  readonly mouthOpening: readonly Point2[];
  readonly photoWidthPx: number;
  readonly photoHeightPx: number;
  readonly enamelRgb?: EnamelRgb;
};

export type WaxupRaster = {
  readonly frame: "upright";
  readonly width: number;
  readonly height: number;
  readonly rect: Rect;
  readonly data: Uint8ClampedArray;
};

export type WaxupProjection = {
  readonly status: "projected";
  readonly raster: WaxupRaster;
  readonly diagnostics: {
    readonly originalTriangles: number;
    readonly rasterizedTriangles: number;
    readonly fragmentTests: number;
    readonly coveredPixels: number;
    /** Estimated sample coverage inside the current opening, before Canvas antialiasing. */
    readonly mouthPixels: number;
    readonly reducedResolution: boolean;
  };
} | {
  readonly status: "unavailable";
  readonly reason: "invalid-camera" | "invalid-pose" | "invalid-mouth" | "invalid-mesh" |
    "mesh-limit" | "projection-budget" | "outside-photo";
};

function isAffine(matrix: Matrix3): boolean {
  return matrix.every(Number.isFinite) && matrix[6] === 0 && matrix[7] === 0 && matrix[8] === 1 &&
    Math.abs(matrix[0] * matrix[4] - matrix[1] * matrix[3]) > 0;
}

function isRigid(matrix: Matrix4): boolean {
  if (!matrix.every(Number.isFinite) || matrix[12] !== 0 || matrix[13] !== 0 || matrix[14] !== 0 || matrix[15] !== 1) {
    return false;
  }
  const [a, b, c, , d, e, f, , g, h, i] = matrix;
  const close = (x: number, y: number) => Math.abs(x - y) <= 1e-6;
  return close(Math.hypot(a, b, c), 1) && close(Math.hypot(d, e, f), 1) && close(Math.hypot(g, h, i), 1) &&
    close(a * d + b * e + c * f, 0) && close(d * g + e * h + f * i, 0) && close(a * g + b * h + c * i, 0) &&
    close(a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g), 1);
}

function mouthCurve(points: readonly Point2[]): Cubic[] {
  return points.length >= 3 && points.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))
    ? curveThrough(points, true)
    : [];
}

function paddedCrop(curve: readonly Cubic[], imageWidth: number, imageHeight: number): Rect | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const { p0, c1, c2, p3 } of curve) {
    for (const { x, y } of [p0, c1, c2, p3]) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  const span = maxX - minX;
  if (!(span > 0 && maxY > minY) || span > 2 * imageWidth || maxY - minY > 2 * imageHeight) return null;
  // Video can reveal more tooth than the original opening. Keep neighboring
  // geometry in the cached layer and apply each current lip curve at paint time.
  const padX = 0.38 * span;
  const padY = 0.36 * span;
  const x = Math.max(0, Math.floor(minX - padX));
  const y = Math.max(0, Math.floor(minY - padY));
  const endX = Math.min(imageWidth, Math.ceil(maxX + padX));
  const endY = Math.min(imageHeight, Math.ceil(maxY + padY));
  if (endX <= x || endY <= y) return null;
  return { x, y, w: endX - x, h: endY - y };
}

function countInsideMouth(raster: WaxupRaster, curve: readonly Cubic[]): number {
  const { width, height, rect, data } = raster;
  const sx = width / rect.w;
  const sy = height / rect.h;
  const polygon = sampleCurve(curve, 8).map(({ x, y }) => ({ x: (x - rect.x) * sx, y: (y - rect.y) * sy }));
  let covered = 0;
  for (let y = 0; y < height; y++) {
    const scanline = y + 0.5;
    const crossings: number[] = [];
    for (let i = 1; i < polygon.length; i++) {
      const a = polygon[i - 1]!;
      const b = polygon[i]!;
      if ((a.y > scanline) === (b.y > scanline)) continue;
      crossings.push(a.x + (b.x - a.x) * (scanline - a.y) / (b.y - a.y));
    }
    crossings.sort((a, b) => a - b);
    for (let i = 0; i + 1 < crossings.length; i += 2) {
      const from = Math.max(0, Math.ceil(crossings[i]! - 0.5));
      const to = Math.min(width, Math.ceil(crossings[i + 1]! - 0.5));
      for (let x = from; x < to; x++) {
        if (data[4 * (y * width + x) + 3]) covered++;
      }
    }
  }
  return covered;
}

/** Generates one bounded layer from the mounted wax-up. CSS/view transforms only reposition this layer. */
export function projectWaxup({
  mesh, sourceFromWaxup, camera, uprightFromPhoto, mouthOpening, photoWidthPx, photoHeightPx,
  enamelRgb = DEFAULT_ENAMEL,
}: WaxupProjectionInput): WaxupProjection {
  const cameraFromSource = camera.extrinsics["camera<-source"];
  if (!isRigid(cameraFromSource) || !isAffine(camera.intrinsics) ||
      camera.intrinsics[0] <= 0 || camera.intrinsics[4] <= 0 || !isAffine(uprightFromPhoto)) {
    return { status: "unavailable", reason: "invalid-camera" };
  }
  if (!isRigid(sourceFromWaxup)) return { status: "unavailable", reason: "invalid-pose" };
  if (mesh.frame !== "source" || mesh.indices.length < 3 || mesh.indices.length % 3 !== 0 ||
      mesh.positions.length < 9 || mesh.positions.length % 3 !== 0) {
    return { status: "unavailable", reason: "invalid-mesh" };
  }
  if (mesh.indices.length / 3 > MAX_SCAN_TRIANGLES || mesh.positions.length / 3 > MAX_SCAN_VERTICES) {
    return { status: "unavailable", reason: "mesh-limit" };
  }
  const opening = mouthCurve(mouthOpening);
  const photoSize = Number.isSafeInteger(photoWidthPx) && Number.isSafeInteger(photoHeightPx) &&
    photoWidthPx > 0 && photoHeightPx > 0;
  const rect = photoSize && paddedCrop(opening, photoWidthPx, photoHeightPx);
  if (!rect) return { status: "unavailable", reason: "invalid-mouth" };

  const uprightIntrinsics = multiplyMatrix3(uprightFromPhoto, camera.intrinsics);
  let uprightRays: Matrix3;
  try {
    uprightRays = invertMatrix3(uprightIntrinsics);
  } catch {
    return { status: "unavailable", reason: "invalid-camera" };
  }
  const scale = Math.min(1, MAX_EDGE / Math.max(rect.w, rect.h), Math.sqrt(MAX_PIXELS / (rect.w * rect.h)));
  const width = Math.max(1, Math.floor(rect.w * scale));
  const height = Math.max(1, Math.floor(rect.h * scale));
  const cameraFromWaxup = multiplyMatrix4(cameraFromSource, sourceFromWaxup);
  const rasterized = rasterizeWaxup(mesh, cameraFromWaxup, uprightIntrinsics, rect, width, height);
  if (rasterized.status !== "ok") return { status: "unavailable", reason: rasterized.status };
  const { data, coveredPixels } = shadeRaster(rasterized.depth, rasterized.faceLight, uprightRays, rect, width, height, enamelRgb);
  if (coveredPixels === 0) return { status: "unavailable", reason: "outside-photo" };
  const raster: WaxupRaster = { frame: "upright", rect, width, height, data };
  return {
    status: "projected",
    raster,
    diagnostics: {
      originalTriangles: mesh.indices.length / 3,
      rasterizedTriangles: rasterized.rasterizedTriangles,
      fragmentTests: rasterized.fragmentTests,
      coveredPixels,
      mouthPixels: countInsideMouth(raster, opening),
      reducedResolution: scale < 1,
    },
  };
}

export type WaxupLayer = { readonly canvas: HTMLCanvasElement; readonly rect: Rect };

/** Upload once for portrait painting, PNG or per-frame Canvas compositing. */
export function createWaxupLayer(raster: WaxupRaster): WaxupLayer | null {
  const canvas = document.createElement("canvas");
  canvas.width = raster.width;
  canvas.height = raster.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const image = ctx.createImageData(raster.width, raster.height);
  image.data.set(raster.data);
  ctx.putImageData(image, 0, 0);
  return { canvas, rect: raster.rect };
}

/** Clip in the current photo or video frame, then position the cached portrait layer. */
export function paintWaxupLayer(
  ctx: CanvasRenderingContext2D, layer: WaxupLayer, mouthOpening: readonly Point2[],
  outputFromUpright: Matrix3 = IDENTITY_3,
): boolean {
  const curve = mouthCurve(mouthOpening);
  if (curve.length === 0 || !isAffine(outputFromUpright)) return false;
  const path = new Path2D();
  path.moveTo(curve[0]!.p0.x, curve[0]!.p0.y);
  for (const { c1, c2, p3 } of curve) path.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, p3.x, p3.y);
  path.closePath();
  const [a, b, x, c, d, y] = outputFromUpright;
  const { rect, canvas } = layer;
  ctx.save();
  try {
    ctx.clip(path, "evenodd");
    ctx.transform(a, c, b, d, x, y);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(canvas, rect.x, rect.y, rect.w, rect.h);
  } finally {
    ctx.restore();
  }
  return true;
}
