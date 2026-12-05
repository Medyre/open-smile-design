import { describe, expect, it } from "vitest";
import {
  backProjectPhotoToSource,
  getExifTransform,
  invertMatrix4,
  multiplyMatrix4,
  projectSourceToPhoto,
  transformPoint2,
  transformPoint3,
  type Matrix3,
  type Matrix4,
  type PhotoCamera,
  type Point3,
} from "../core/frames";
import { alignScanToPhoto, type AlignmentPair } from "./index";

const dimensions = { widthPx: 1600, heightPx: 1200 };
const calibrated: Matrix3 = [1703, 12, 790, 0, 1670, 625, 0, 0, 1];
const centered: Matrix3 = [1075, 0, 800, 0, 1075, 600, 0, 0, 1];
const sourceFromArch: Matrix4 = [
  0, -1, 0, 1208,
  0, 0, -1, -801,
  1, 0, 0, 310,
  0, 0, 0, 1,
];
const archPoints: Point3[] = [
  { x: -28, y: 6, z: 14 },
  { x: -23, y: -5, z: 10 },
  { x: -15, y: 7, z: 3 },
  { x: -8, y: -7, z: 1 },
  { x: 1, y: 8, z: 0 },
  { x: 7, y: -9, z: 1 },
  { x: 14, y: 5, z: 4 },
  { x: 23, y: -6, z: 10 },
  { x: 28, y: 7, z: 16 },
];
const planePoints: Point3[] = [
  { x: -20, y: -6, z: 0 },
  { x: 17, y: -7, z: 0 },
  { x: 20, y: 8, z: 0 },
  { x: -22, y: 6, z: 0 },
];
const heldOut = [{ x: -11, y: 6, z: 14 }, { x: 18, y: -4, z: 22 }]
  .map((point) => transformPoint3(sourceFromArch, point));

function fixtureCamera(intrinsics: Matrix3, yaw: number, pitch: number, distance: number): PhotoCamera {
  const roll = -0.22;
  const cx = Math.cos(pitch);
  const sx = Math.sin(pitch);
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cz = Math.cos(roll);
  const sz = Math.sin(roll);
  const cameraFromArch = multiplyMatrix4(
    [cz, -sz, 0, 12, sz, cz, 0, 14, 0, 0, 1, distance, 0, 0, 0, 1],
    multiplyMatrix4(
      [cy, 0, sy, 0, 0, 1, 0, 0, -sy, 0, cy, 0, 0, 0, 0, 1],
      [1, 0, 0, 0, 0, cx, -sx, 0, 0, sx, cx, 0, 0, 0, 0, 1],
    ),
  );
  return {
    intrinsics,
    extrinsics: { "camera<-source": multiplyMatrix4(cameraFromArch, invertMatrix4(sourceFromArch)) },
    residual: { px: 0, mm: 0 },
  };
}

function pairsFor(camera: PhotoCamera, points: readonly Point3[]): AlignmentPair[] {
  return points.map((point) => {
    const source = transformPoint3(sourceFromArch, point);
    return { source, photo: projectSourceToPhoto(camera, source) };
  });
}

function projectionError(actual: PhotoCamera, expected: PhotoCamera, source: Point3): number {
  const a = projectSourceToPhoto(actual, source);
  const e = projectSourceToPhoto(expected, source);
  return Math.hypot(a.x - e.x, a.y - e.y);
}

function expectAccuratePose(actual: PhotoCamera, expected: PhotoCamera) {
  const a = actual.extrinsics["camera<-source"];
  const e = expected.extrinsics["camera<-source"];
  const relative = multiplyMatrix4(a, invertMatrix4(e));
  const cosine = Math.max(-1, Math.min(1, (relative[0] + relative[5] + relative[10] - 1) / 2));
  expect(Math.acos(cosine) * 180 / Math.PI).toBeLessThan(0.5);
  const origin = { x: 0, y: 0, z: 0 };
  const ac = transformPoint3(invertMatrix4(a), origin);
  const ec = transformPoint3(invertMatrix4(e), origin);
  expect(Math.hypot(ac.x - ec.x, ac.y - ec.y, ac.z - ec.z)).toBeLessThan(0.2);
  for (const point of heldOut) expect(projectionError(actual, expected, point)).toBeLessThan(0.01);
}

describe("scan-to-photo camera alignment", () => {
  it("fits a calibrated camera in the original non-zero source frame and predicts unseen scan points", () => {
    const expected = fixtureCamera(calibrated, 0.31, 0.2, 260);
    const result = alignScanToPhoto(pairsFor(expected, archPoints), { ...dimensions, intrinsics: calibrated });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.diagnostics.focalSource).toBe("provided");
    expect(result.camera.residual.px).toBeLessThan(1e-6);
    expect(result.camera.residual.mm).toBeLessThan(1e-6);
    expect(result.diagnostics.points.every((point) => point.depthMm > 0)).toBe(true);
    expectAccuratePose(result.camera, expected);
  });

  it("fits a calibrated pinhole camera from four planar picks", () => {
    const expected = fixtureCamera(calibrated, 0.52, -0.4, 180);
    const result = alignScanToPhoto(pairsFor(expected, planePoints), { ...dimensions, intrinsics: calibrated });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expectAccuratePose(result.camera, expected);
  });

  it.each([
    [0.01, -0.02, 650],
    [0.42, -0.32, 430],
    [-0.7, 0.45, 340],
  ])("fits four nonplanar points at yaw %s, pitch %s and distance %s", (yaw, pitch, distance) => {
    const expected = fixtureCamera(calibrated, yaw, pitch, distance);
    const picks = [archPoints[0]!, archPoints[2]!, archPoints[5]!, archPoints[7]!];
    const result = alignScanToPhoto(pairsFor(expected, picks), { ...dimensions, intrinsics: calibrated });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expectAccuratePose(result.camera, expected);
  });

  it("estimates focal length from depth variation and predicts held-out points", () => {
    const expected = fixtureCamera(centered, -0.41, 0.27, 175);
    const result = alignScanToPhoto(pairsFor(expected, archPoints), dimensions);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.diagnostics.focalSource).toBe("estimated");
    expect(result.camera.intrinsics[0]).toBeCloseTo(centered[0], 3);
    expectAccuratePose(result.camera, expected);
  });

  it("uses an explicit focal assumption on a frontal plane with indistinguishable focal and distance", () => {
    const expected = fixtureCamera(centered, 0, 0, 170);
    const result = alignScanToPhoto(pairsFor(expected, planePoints), dimensions);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.diagnostics.focalSource).toBe("assumed");
    expect(result.camera.intrinsics[0]).toBe(2400);
    expect(result.camera.residual.px).toBeLessThan(1e-6);
    expect(projectionError(result.camera, expected, heldOut[0]!)).toBeGreaterThan(1);
  });

  it("fits raw raster points selected through an EXIF rotation and reflection", () => {
    const expected = fixtureCamera(calibrated, 0.15, -0.35, 210);
    const exif = getExifTransform(7, dimensions.widthPx, dimensions.heightPx);
    const pairs = pairsFor(expected, archPoints).map(({ source, photo }) => {
      const click = transformPoint2(exif["upright<-photo"], photo);
      return { source, photo: transformPoint2(exif["photo<-upright"], click) };
    });
    const result = alignScanToPhoto(pairs, { ...dimensions, intrinsics: calibrated });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expectAccuratePose(result.camera, expected);
  });

  it("reports independent per-pick and RMS displacement for noisy clicks", () => {
    const expected = fixtureCamera(calibrated, 0.19, 0.31, 230);
    const noise = [[0.5, -1], [1.5, 0.2], [-0.4, 0.7], [0.7, 1], [-1.3, 1.7], [0.8, -0.9], [1, -0.6]];
    const pairs = pairsFor(expected, archPoints).map(({ source, photo }, i) => {
      const [dx, dy] = noise[i % noise.length]!;
      return { source, photo: { x: photo.x + dx!, y: photo.y + dy! } };
    });
    const result = alignScanToPhoto(pairs, { ...dimensions, intrinsics: calibrated });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.camera.residual.px).toBeGreaterThan(0.3);
    expect(result.camera.residual.px).toBeLessThan(1.7);
    for (const [i, { source, photo }] of pairs.entries()) {
      const diagnostic = result.diagnostics.points[i]!;
      const actual = projectSourceToPhoto(result.camera, source);
      const projectedBack = backProjectPhotoToSource(result.camera, photo, diagnostic.depthMm);
      expect(diagnostic.projected).toEqual(actual);
      expect(diagnostic.px).toBeCloseTo(Math.hypot(actual.x - photo.x, actual.y - photo.y), 8);
      expect(diagnostic.mm).toBeCloseTo(Math.hypot(
        projectedBack.x - source.x, projectedBack.y - source.y, projectedBack.z - source.z,
      ), 8);
    }
    const pixels = result.diagnostics.points.map((point) => point.px);
    expect(result.diagnostics.maxResidualPx).toBe(Math.max(...pixels));
    expect(result.camera.residual.px).toBeCloseTo(Math.hypot(...pixels) / Math.sqrt(pairs.length), 8);
    for (const point of heldOut) expect(projectionError(result.camera, expected, point)).toBeLessThan(2);
  });

  it("rejects insufficient, duplicate, collinear, out-of-frame and non-finite picks", () => {
    const pairs = pairsFor(fixtureCamera(calibrated, 0.2, -0.18, 240), planePoints);
    expect(alignScanToPhoto(pairs.slice(0, 3), dimensions)).toEqual({ ok: false, reason: "insufficient-pairs" });
    expect(alignScanToPhoto([pairs[0]!, ...pairs.slice(0, 3)], dimensions))
      .toEqual({ ok: false, reason: "degenerate-points" });
    expect(alignScanToPhoto(pairs.map((p, x) => ({ ...p, source: { x, y: 2 * x, z: 0 } })), dimensions))
      .toEqual({ ok: false, reason: "degenerate-points" });
    expect(alignScanToPhoto(pairs.map((p, x) => ({ ...p, photo: { x, y: 2 * x } })), dimensions))
      .toEqual({ ok: false, reason: "degenerate-points" });
    expect(alignScanToPhoto([{ ...pairs[0]!, source: { x: 0, y: 1, z: Infinity } }, ...pairs.slice(1)], dimensions))
      .toEqual({ ok: false, reason: "invalid-point" });
    expect(alignScanToPhoto([{ ...pairs[0]!, photo: { x: 1601, y: 1 } }, ...pairs.slice(1)], dimensions))
      .toEqual({ ok: false, reason: "invalid-point" });
    expect(alignScanToPhoto(pairs, { ...dimensions, widthPx: 0 }))
      .toEqual({ ok: false, reason: "invalid-image" });
    expect(alignScanToPhoto(pairs, { ...dimensions, intrinsics: [-1, 0, 0, 0, 1, 0, 0, 0, 1] }))
      .toEqual({ ok: false, reason: "invalid-intrinsics" });
  });
});
