import type { Point2, Point3 } from "../core/frames";
import type { ScanBounds } from "../scan";
import type { Size } from "./camera";

export type ScanRay = { readonly origin: Point3; readonly direction: Point3 };

type ScanCamera = {
  readonly yaw: number;
  readonly pitch: number;
  readonly zoom: number;
  /** Orbit target in render coordinates: (source - bounds.center) / bounds.radiusMm. */
  readonly target: Point3;
};

type ScanView = {
  readonly right: Point3;
  readonly up: Point3;
  readonly back: Point3;
  readonly eye: Point3;
  readonly distance: number;
  readonly tanX: number;
  readonly tanY: number;
  readonly near: number;
  readonly far: number;
};

export type ScanCameraPreset = "front" | "left" | "right" | "occlusal";

export const DEFAULT_SCAN_CAMERA: ScanCamera = {
  yaw: 0,
  pitch: Math.PI / 10,
  zoom: 1,
  target: { x: 0, y: 0, z: 0 },
};

export const SCAN_CAMERA_PRESETS: Record<ScanCameraPreset, ScanCamera> = {
  front: DEFAULT_SCAN_CAMERA,
  left: { yaw: Math.PI / 2, pitch: Math.PI / 14, zoom: 1, target: { x: 0, y: 0, z: 0 } },
  right: { yaw: -Math.PI / 2, pitch: Math.PI / 14, zoom: 1, target: { x: 0, y: 0, z: 0 } },
  occlusal: { yaw: 0, pitch: -Math.PI / 2 + 0.08, zoom: 1.05, target: { x: 0, y: 0, z: 0 } },
};

const TAN_HALF_FOV = Math.tan(Math.PI / 12);
const PITCH_LIMIT = Math.PI / 2 - 0.01;
const MAX_PAN = 2.5;

const dot = (a: Point3, b: Point3) => a.x * b.x + a.y * b.y + a.z * b.z;

const translate = (p: Point3, direction: Point3, distance: number): Point3 => ({
  x: p.x + direction.x * distance,
  y: p.y + direction.y * distance,
  z: p.z + direction.z * distance,
});

export function scanView(camera: ScanCamera, view: Size): ScanView {
  const { yaw, pitch, target, zoom } = camera;
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const right = { x: cy, y: 0, z: -sy };
  const up = { x: -sp * sy, y: cp, z: -sp * cy };
  const back = { x: cp * sy, y: sp, z: cp * cy };
  const tanX = TAN_HALF_FOV * view.w / view.h;
  const tanY = TAN_HALF_FOV;
  const fit = 1.19 / Math.sin(Math.atan(Math.min(tanX, tanY)));
  const distance = fit / zoom;
  const eye = translate(target, back, distance);
  const centerDepth = dot(eye, back);
  // The mesh lies in the unit sphere. Keep the depth range tight as the eye moves.
  const near = Math.max(0.005, centerDepth - 1.05);
  const far = Math.max(near + 0.01, centerDepth + 1.05);
  return { right, up, back, eye, distance, tanX, tanY, near, far };
}

export function orbitScan(camera: ScanCamera, delta: Point2, view: Size): ScanCamera {
  const radiansPerPx = Math.PI / Math.max(100, Math.min(view.w, view.h));
  return {
    ...camera,
    yaw: (camera.yaw - delta.x * radiansPerPx) % (2 * Math.PI),
    pitch: Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, camera.pitch + delta.y * radiansPerPx)),
  };
}

function moveScanTarget(camera: ScanCamera, view: ScanView, right: number, up: number): ScanCamera {
  const target = translate(translate(camera.target, view.right, right), view.up, up);
  const length = Math.hypot(target.x, target.y, target.z);
  const scale = length > MAX_PAN ? MAX_PAN / length : 1;
  return { ...camera, target: { x: target.x * scale, y: target.y * scale, z: target.z * scale } };
}

export function panScan(camera: ScanCamera, delta: Point2, size: Size): ScanCamera {
  const view = scanView(camera, size);
  const unitsPerPx = 2 * view.distance * view.tanY / size.h;
  return moveScanTarget(camera, view, -delta.x * unitsPerPx, delta.y * unitsPerPx);
}

export function zoomScan(camera: ScanCamera, factor: number, at: Point2, size: Size): ScanCamera {
  const zoom = Math.max(0.3, Math.min(14, camera.zoom * factor));
  if (zoom === camera.zoom) return camera;
  const view = scanView(camera, size);
  const travel = view.distance * (1 - camera.zoom / zoom);
  return moveScanTarget(
    { ...camera, zoom },
    view,
    (2 * at.x / size.w - 1) * view.tanX * travel,
    (1 - 2 * at.y / size.h) * view.tanY * travel,
  );
}

/** Project an original scan point using the same camera as the mesh. */
export function projectScanPoint(point: Point3, bounds: ScanBounds, view: ScanView, size: Size): Point2 | null {
  const relative = {
    x: (point.x - bounds.center.x) / bounds.radiusMm - view.eye.x,
    y: (point.y - bounds.center.y) / bounds.radiusMm - view.eye.y,
    z: (point.z - bounds.center.z) / bounds.radiusMm - view.eye.z,
  };
  const depth = -dot(relative, view.back);
  if (depth < view.near || depth > view.far) return null;
  const x = dot(relative, view.right) / (depth * view.tanX);
  const y = dot(relative, view.up) / (depth * view.tanY);
  return { x: (1 + x) * size.w / 2, y: (1 - y) * size.h / 2 };
}

/** Start the ray on the camera's near plane so clipped triangles cannot capture picks. */
export function scanPickRay(at: Point2, bounds: ScanBounds, view: ScanView, size: Size): ScanRay | null {
  const step = translate(
    translate({ x: -view.back.x, y: -view.back.y, z: -view.back.z }, view.right, (2 * at.x / size.w - 1) * view.tanX),
    view.up,
    (1 - 2 * at.y / size.h) * view.tanY,
  );
  const length = Math.hypot(step.x, step.y, step.z);
  const local = translate(view.eye, step, view.near);
  const origin = translate(bounds.center, local, bounds.radiusMm);
  if (!Number.isFinite(origin.x) || !Number.isFinite(origin.y) || !Number.isFinite(origin.z)) return null;
  return { origin, direction: { x: step.x / length, y: step.y / length, z: step.z / length } };
}
