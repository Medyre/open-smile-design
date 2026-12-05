import { describe, expect, it } from "vitest";
import type { Point3 } from "../core/frames";
import type { ScanBounds } from "../scan";
import {
  DEFAULT_SCAN_CAMERA,
  orbitScan,
  panScan,
  projectScanPoint,
  scanPickRay,
  scanView,
  zoomScan,
} from "./scanCamera";
import { scanBufferSize } from "./scanRender";

const center = { x: 1e9, y: -2e9, z: 4e9 };
const bounds: ScanBounds = {
  min: { x: center.x - 25, y: center.y - 25, z: center.z - 25 },
  max: { x: center.x + 25, y: center.y + 25, z: center.z + 25 },
  center,
  radiusMm: Math.hypot(25, 25, 25),
};

function pointOnRay(point: Point3, ray: NonNullable<ReturnType<typeof scanPickRay>>) {
  const step = { x: point.x - ray.origin.x, y: point.y - ray.origin.y, z: point.z - ray.origin.z };
  const length = step.x * ray.direction.x + step.y * ray.direction.y + step.z * ray.direction.z;
  expect(length).toBeGreaterThan(0);
  expect(Math.hypot(
    step.x - length * ray.direction.x,
    step.y - length * ray.direction.y,
    step.z - length * ray.direction.z,
  )).toBeLessThan(1e-6);
}

describe("scan camera", () => {
  it("fits the scan in wide and narrow viewports", () => {
    for (const size of [{ w: 1100, h: 450 }, { w: 280, h: 660 }]) {
      const view = scanView(DEFAULT_SCAN_CAMERA, size);
      const midpoint = projectScanPoint(center, bounds, view, size)!;
      expect(midpoint.x).toBeCloseTo(size.w / 2);
      expect(midpoint.y).toBeCloseTo(size.h / 2);
      for (const x of [bounds.min.x, bounds.max.x]) {
        for (const y of [bounds.min.y, bounds.max.y]) {
          for (const z of [bounds.min.z, bounds.max.z]) {
            const corner = projectScanPoint({ x, y, z }, bounds, view, size)!;
            expect(corner.x).toBeGreaterThan(0);
            expect(corner.x).toBeLessThan(size.w);
            expect(corner.y).toBeGreaterThan(0);
            expect(corner.y).toBeLessThan(size.h);
          }
        }
      }
    }
  });

  it("casts the rendered off-center pixel back through the original source coordinate", () => {
    const size = { w: 840, h: 560 };
    const orbit = orbitScan(DEFAULT_SCAN_CAMERA, { x: 158, y: -28 }, size);
    const pan = panScan(orbit, { x: 53, y: 42 }, size);
    const zoom = zoomScan(pan, 1.7, { x: 468, y: 314 }, size);
    const view = scanView(zoom, size);
    const point = { x: center.x - 9, y: center.y + 11, z: center.z + 14 };
    const at = projectScanPoint(point, bounds, view, size)!;
    const ray = scanPickRay(at, bounds, view, size)!;
    pointOnRay(point, ray);
    expect(Math.hypot(ray.direction.x, ray.direction.y, ray.direction.z)).toBeCloseTo(1);
  });

  it("pans a point with the pointer and keeps the same point under anchored zoom", () => {
    const size = { w: 840, h: 560 };
    const pan = panScan(DEFAULT_SCAN_CAMERA, { x: 86, y: -42 }, size);
    const at = projectScanPoint(center, bounds, scanView(pan, size), size)!;
    expect(at.x).toBeCloseTo(size.w / 2 + 86);
    expect(at.y).toBeCloseTo(size.h / 2 - 42);
    const zoom = zoomScan(pan, 1.8, at, size);
    const zoomed = projectScanPoint(center, bounds, scanView(zoom, size), size)!;
    expect(zoomed.x).toBeCloseTo(at.x);
    expect(zoomed.y).toBeCloseTo(at.y);
  });

  it("caps the canvas backing buffer while retaining its aspect ratio", () => {
    const screen = { w: 3200, h: 2200 };
    const pixels = scanBufferSize(screen, 3);
    expect(Math.max(pixels.w, pixels.h)).toBeLessThanOrEqual(2048);
    expect(pixels.w * pixels.h).toBeLessThanOrEqual(2_300_000);
    expect(Math.abs(pixels.h - pixels.w * screen.h / screen.w)).toBeLessThan(1);
    expect(scanBufferSize({ w: 0, h: 0 }, 3)).toEqual({ w: 1, h: 1 });
  });
});
