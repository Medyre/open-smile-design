import { transformPoint2, transformPoint3, type Matrix3, type Matrix4, type PhotoCamera, type Point2, type Point3 } from "../core/frames";
import { initializePoses, opticalPoint, scanBasis, type FitPair } from "./initialize";
import { add, apply, eigenpairs, gram, scale, type Vector3 } from "./math";
import { focalSignal, refine, type CameraFit } from "./refine";

export const MIN_ALIGNMENT_PAIRS = 4;

export type AlignmentPair = {
  /** Original scan coordinates in millimetres, before applying any viewer transform. */
  readonly source: Point3;
  /** Raw raster coordinates. Apply photo<-upright to clicks in the displayed portrait. */
  readonly photo: Point2;
};

export type AlignmentOptions = {
  readonly widthPx: number;
  readonly heightPx: number;
  /** Optional calibrated intrinsics for the raw raster. */
  readonly intrinsics?: Matrix3;
};

export type AlignmentFailureReason =
  | "insufficient-pairs"
  | "invalid-image"
  | "invalid-intrinsics"
  | "invalid-point"
  | "degenerate-points"
  | "unstable-fit";

export type AlignmentDiagnostics = {
  readonly focalSource: "provided" | "estimated" | "assumed";
  readonly maxResidualPx: number;
  readonly points: readonly {
    /** Raw raster coordinates. Apply upright<-photo to show the projection. */
    readonly projected: Point2;
    readonly px: number;
    /** Image-plane displacement at this point's solved camera depth. */
    readonly mm: number;
    readonly depthMm: number;
  }[];
};

export type AlignmentResult =
  | { readonly ok: true; readonly camera: PhotoCamera; readonly diagnostics: AlignmentDiagnostics }
  | { readonly ok: false; readonly reason: AlignmentFailureReason };

function supportsIntrinsics(m: Matrix3): boolean {
  return m.length === 9 && m.every(Number.isFinite) && m[0] > 0 && m[4] > 0 &&
    m[3] === 0 && m[6] === 0 && m[7] === 0 && m[8] === 1;
}

function normalizeSource(pairs: readonly AlignmentPair[]) {
  const center = pairs.reduce((mean, { source: { x, y, z } }) =>
    add(mean, [x / pairs.length, y / pairs.length, z / pairs.length]), [0, 0, 0] as Vector3,
  );
  const centered = pairs.map(({ source: { x, y, z } }): Vector3 =>
    [x - center[0], y - center[1], z - center[2]],
  );
  const spread = Math.sqrt(centered.reduce(
    (sum, p) => sum + (p[0] ** 2 + p[1] ** 2 + p[2] ** 2) / pairs.length,
    0,
  ));
  if (!(spread > 0) || !Number.isFinite(spread)) return;
  return {
    center,
    spread,
    pairs: centered.map((point, i): FitPair => ({ source: scale(point, 1 / spread), photo: pairs[i]!.photo })),
  };
}

function spansImagePlane(pairs: readonly FitPair[], maxDimension: number): boolean {
  const points = pairs.map(({ photo }) => ({ x: photo.x / maxDimension, y: photo.y / maxDimension }));
  const center = points.reduce(
    (mean, p) => ({ x: mean.x + p.x / points.length, y: mean.y + p.y / points.length }),
    { x: 0, y: 0 },
  );
  const coordinates = points.map((p) => [p.x - center.x, p.y - center.y]);
  const [minor, major] = eigenpairs(gram(coordinates, 2));
  return minor!.value > major!.value * 1e-6;
}

/** Evaluate a fitted camera against its original pairs without solving again. */
export function measureAlignment(
  camera: Omit<PhotoCamera, "residual">,
  pairs: readonly AlignmentPair[],
  focalSource: AlignmentDiagnostics["focalSource"],
): AlignmentResult {
  const { intrinsics, extrinsics } = camera;
  const points: AlignmentDiagnostics["points"][number][] = [];
  let squaredPx = 0;
  let squaredMm = 0;
  let maxResidualPx = 0;
  for (const { source, photo } of pairs) {
    const cameraPoint = transformPoint3(extrinsics["camera<-source"], source);
    if (!(cameraPoint.z > 0)) return { ok: false, reason: "unstable-fit" };
    const optical = { x: cameraPoint.x / cameraPoint.z, y: cameraPoint.y / cameraPoint.z };
    const projected = transformPoint2(intrinsics, optical);
    const observed = opticalPoint(intrinsics, photo);
    const px = Math.hypot(projected.x - photo.x, projected.y - photo.y);
    const mm = Math.hypot(optical.x - observed.x, optical.y - observed.y) * cameraPoint.z;
    squaredPx += px * px;
    squaredMm += mm * mm;
    maxResidualPx = Math.max(maxResidualPx, px);
    points.push({ projected, depthMm: cameraPoint.z, px, mm });
  }
  const px = Math.sqrt(squaredPx / pairs.length);
  const mm = Math.sqrt(squaredMm / pairs.length);
  if (!Number.isFinite(px) || !Number.isFinite(mm)) return { ok: false, reason: "unstable-fit" };
  return {
    ok: true,
    camera: { intrinsics, extrinsics, residual: { px, mm } },
    diagnostics: { focalSource, maxResidualPx, points },
  };
}

function toResult(
  fit: CameraFit,
  pairs: readonly AlignmentPair[],
  center: Vector3,
  scaleMm: number,
  focalSource: AlignmentDiagnostics["focalSource"],
): AlignmentResult {
  const rotation = fit.rotation;
  const [x, y, z] = add(scale(fit.translation, scaleMm), scale(apply(rotation, center), -1));
  const extrinsics: Matrix4 = [
    rotation[0], rotation[1], rotation[2], x,
    rotation[3], rotation[4], rotation[5], y,
    rotation[6], rotation[7], rotation[8], z,
    0, 0, 0, 1,
  ];
  if (!extrinsics.every(Number.isFinite)) return { ok: false, reason: "unstable-fit" };
  return measureAlignment({ intrinsics: fit.intrinsics, extrinsics: { "camera<-source": extrinsics } }, pairs, focalSource);
}

/**
 * Fit a pinhole camera by minimizing pixel reprojection error on the supplied
 * correspondences. Use six or more points spread across both the dental arch
 * and different heights and depths when possible. All pairs enter the fit.
 *
 * With no calibration, assume a centered principal point, square pixels, zero
 * skew and no lens distortion. Estimate the focal length only when the pairs
 * constrain it at a one-pixel noise floor. Otherwise fit the pose with a fixed
 * focal length of 1.5 times the longer image dimension. Cropped, distorted and
 * mirror-edited rasters can violate these assumptions.
 *
 * RMS millimetres measure image-plane displacement at the fitted depths.
 * Held-out scan points or the full overlay are needed to judge alignment.
 */
export function alignScanToPhoto(pairs: readonly AlignmentPair[], options: AlignmentOptions): AlignmentResult {
  if (pairs.length < MIN_ALIGNMENT_PAIRS) return { ok: false, reason: "insufficient-pairs" };
  const { widthPx, heightPx, intrinsics } = options;
  if (!Number.isSafeInteger(widthPx) || !Number.isSafeInteger(heightPx) || widthPx < 1 || heightPx < 1) {
    return { ok: false, reason: "invalid-image" };
  }
  if (intrinsics && !supportsIntrinsics(intrinsics)) return { ok: false, reason: "invalid-intrinsics" };

  const sourceKeys = new Set<string>();
  const photoKeys = new Set<string>();
  for (const { source: { x, y, z }, photo } of pairs) {
    if (![x, y, z, photo.x, photo.y].every(Number.isFinite) ||
        photo.x < 0 || photo.x > widthPx || photo.y < 0 || photo.y > heightPx) {
      return { ok: false, reason: "invalid-point" };
    }
    sourceKeys.add(`${x}/${y}/${z}`);
    photoKeys.add(`${photo.x}/${photo.y}`);
  }
  if (sourceKeys.size !== pairs.length || photoKeys.size !== pairs.length) {
    return { ok: false, reason: "degenerate-points" };
  }
  const maxDimension = Math.max(widthPx, heightPx);
  const normalized = normalizeSource(pairs);
  if (!normalized || !spansImagePlane(normalized.pairs, maxDimension)) {
    return { ok: false, reason: "degenerate-points" };
  }
  const basis = scanBasis(normalized.pairs.map((pair) => pair.source));
  if (!basis) return { ok: false, reason: "degenerate-points" };

  const centeredIntrinsics = (focal: number): Matrix3 =>
    [focal, 0, widthPx / 2, 0, focal, heightPx / 2, 0, 0, 1];
  const defaultIntrinsics = intrinsics ?? centeredIntrinsics(1.5 * maxDimension);
  const focalLimits = { minPx: 0.25 * maxDimension, maxPx: 12 * maxDimension };
  const fitFromSeeds = (calibrations: readonly Matrix3[], fitFocal: boolean): CameraFit | undefined => {
    let bestFit: CameraFit | undefined;
    for (const calibration of calibrations) {
      for (const seed of initializePoses(normalized.pairs, basis, calibration)) {
        const fit = refine(normalized.pairs, seed, calibration, fitFocal ? focalLimits : undefined);
        if (fit && (!bestFit || fit.squaredError < bestFit.squaredError)) bestFit = fit;
      }
    }
    return bestFit;
  };

  const fixedFit = fitFromSeeds([defaultIntrinsics], false);
  let fit = fixedFit;
  let focalSource: AlignmentDiagnostics["focalSource"] = intrinsics ? "provided" : "assumed";
  if (!intrinsics) {
    const estimated = fitFromSeeds(
      [defaultIntrinsics, centeredIntrinsics(0.65 * maxDimension), centeredIntrinsics(3.5 * maxDimension)],
      true,
    );
    if (estimated) {
      const focal = estimated.intrinsics[0];
      const noise = Math.max(1, Math.sqrt(estimated.squaredError / (2 * pairs.length - 7)));
      if (focal > focalLimits.minPx * 1.01 && focal < focalLimits.maxPx * 0.99 &&
          (!fixedFit || estimated.squaredError <= fixedFit.squaredError + 1e-8) &&
          focalSignal(normalized.pairs, estimated) >= 4 * noise) {
        fit = estimated;
        focalSource = "estimated";
      }
    }
  }
  if (!fit) return { ok: false, reason: "unstable-fit" };
  try {
    return toResult(fit, pairs, normalized.center, normalized.spread, focalSource);
  } catch (error) {
    if (error instanceof RangeError) return { ok: false, reason: "unstable-fit" };
    throw error;
  }
}
