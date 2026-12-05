import {
  IDENTITY_3,
  invertMatrix3,
  invertMatrix4,
  multiplyMatrix3,
  multiplyMatrix4,
  transformPoint2,
  transformPoint3,
  type Matrix3,
  type Matrix4,
  type PhotoCamera,
  type Point2,
  type Point3,
} from "../core/frames";
import { pickScan, sourceRayThroughPhoto, type ScanMesh } from "../scan";
import { add, dot, mul, norm, perp, pointInPolygon, polygonCentroid, sub } from "../scene/geometry";
import { rigidMatrix, type CrownPose } from "./pose";

export type PlacementInput = {
  /** The pose-free design boundary, beginning at the gingival zenith. */
  readonly outline: readonly Point2[];
  /** Raw photo from outline coordinates. Defaults to identity for a raw photo outline. */
  readonly photoFromOutline?: Matrix3;
  readonly camera: PhotoCamera;
  readonly scan: ScanMesh;
  /** A scan-surface pick in source coordinates. Supplies depth at the clinician's chosen location. */
  readonly surfaceAnchor?: Point3;
};

export type DepthObservation = {
  readonly basis: "scan-ray" | "surface-anchor";
  readonly sourcePoint: Point3;
  readonly cameraDepthMm: number;
};

type FitFailure = {
  readonly status: "unplaced";
  readonly reason: "invalid-outline" | "invalid-camera" | "invalid-anchor" | "no-scan-depth";
};

type FitSuccess = {
  readonly status: "fit";
  readonly pose3d: CrownPose;
  readonly observation: DepthObservation;
  readonly widthMm: number;
  readonly lengthMm: number;
};

/**
 * Place a frontal section of the crown in the plane of the observed camera
 * depth. Preserve the designed zenith and long axis in the photo. A single
 * depth cannot determine axial twist or establish the fit to the tooth below.
 */
export function fitCrownSection({
  outline, photoFromOutline = IDENTITY_3, camera, scan, surfaceAnchor,
}: PlacementInput): FitSuccess | FitFailure {
  if (outline.length < 3 || outline.some(({ x, y }) => !Number.isFinite(x) || !Number.isFinite(y))) {
    return { status: "unplaced", reason: "invalid-outline" };
  }
  let normalizedFromOutline: Matrix3;
  try {
    normalizedFromOutline = multiplyMatrix3(invertMatrix3(camera.intrinsics), photoFromOutline);
  } catch {
    return { status: "unplaced", reason: "invalid-camera" };
  }
  let zenith: Point2;
  let points: Point2[];
  try {
    // Center first so a small outline retains a precise area and centroid.
    zenith = transformPoint2(normalizedFromOutline, outline[0]!);
    points = outline.map((point) => sub(transformPoint2(normalizedFromOutline, point), zenith));
  } catch {
    return { status: "unplaced", reason: "invalid-outline" };
  }
  const { area, c: centre } = polygonCentroid(points);
  const yAxis = norm(centre);
  if (area === 0 || (yAxis.x === 0 && yAxis.y === 0)) {
    return { status: "unplaced", reason: "invalid-outline" };
  }
  const xAxis = mul(perp(yAxis), -1);
  let minX = 0;
  let maxX = 0;
  let maxY = 0;
  for (const point of points) {
    const x = dot(point, xAxis);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, dot(point, yAxis));
  }
  if (!(maxX > minX && maxY > 0)) return { status: "unplaced", reason: "invalid-outline" };

  const cameraFromSource = camera.extrinsics["camera<-source"];
  let sourceFromCamera: Matrix4;
  let hit: Point3 | null;
  try {
    sourceFromCamera = invertMatrix4(cameraFromSource);
    hit = surfaceAnchor ?? sampleDepth(camera, scan, points, zenith, centre, xAxis, yAxis, maxX - minX, maxY);
  } catch {
    return { status: "unplaced", reason: "invalid-camera" };
  }
  if (!hit) return { status: "unplaced", reason: "no-scan-depth" };
  let depth: number;
  try {
    depth = transformPoint3(cameraFromSource, hit).z;
  } catch {
    return { status: "unplaced", reason: "invalid-anchor" };
  }
  if (depth <= 0) return { status: "unplaced", reason: "invalid-anchor" };

  // Camera-forward remains +Z of the tooth even when EXIF reflects the displayed photo.
  const cameraFromTooth = rigidMatrix(
    [xAxis.x, yAxis.x, 0, xAxis.y, yAxis.y, 0, 0, 0, 1],
    { x: depth * zenith.x, y: depth * zenith.y, z: depth },
  );
  return {
    status: "fit",
    pose3d: { "source<-tooth": multiplyMatrix4(sourceFromCamera, cameraFromTooth), origin: "proposed" },
    observation: { basis: surfaceAnchor ? "surface-anchor" : "scan-ray", sourcePoint: hit, cameraDepthMm: depth },
    widthMm: depth * (maxX - minX),
    lengthMm: depth * maxY,
  };
}

function sampleDepth(
  camera: PhotoCamera, scan: ScanMesh, outline: readonly Point2[], zenith: Point2, centre: Point2,
  xAxis: Point2, yAxis: Point2, width: number, length: number,
): Point3 | null {
  // A gap, anomaly or lip cover may interrupt a centre ray. Sample only the
  // same crown's interior nearby before asking for a surface pick.
  const side = mul(xAxis, 0.22 * width);
  const vertical = mul(yAxis, 0.22 * length);
  const candidates = [centre, add(centre, side), sub(centre, side), add(centre, vertical), sub(centre, vertical)];
  for (const point of candidates) {
    if (!pointInPolygon(point, outline)) continue;
    const raw = transformPoint2(camera.intrinsics, add(zenith, point));
    const hit = pickScan(scan, sourceRayThroughPhoto(camera, raw));
    if (hit) return hit.point;
  }
  return null;
}
