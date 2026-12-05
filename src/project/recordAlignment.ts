import { measureAlignment } from "../alignment";
import {
  IDENTITY_3,
  IDENTITY_4,
  invertMatrix3,
  invertMatrix4,
  multiplyMatrix3,
  multiplyMatrix4,
  transformPoint2,
  transformPoint3,
  type Matrix3,
  type Matrix4,
  type Point2,
  type Point3,
} from "../core/frames";
import type { ImportedPhoto } from "../app/photo";
import type { LoadedScan } from "../scan";
import type { ProjectRegistration } from "./document";

export type PointPair<P, Q = P> = { readonly moving: P; readonly reference: Q };
type RecordIds = { readonly movingId: string; readonly referenceId: string };
export type CaseRecordAlignment = RecordIds &
  (
    | {
        readonly kind: "photo";
        readonly jaw?: "upper" | "lower";
        readonly pairs: readonly PointPair<Point2>[];
        readonly uprightReferenceFromMoving: Matrix3;
        readonly rmsPx: number;
        readonly maxPx: number;
      }
    | {
        readonly kind: "mesh";
        readonly pairs: readonly PointPair<Point3>[];
        readonly referenceFromMoving: Matrix4;
        readonly rmsMm: number;
        readonly maxMm: number;
        readonly method: "landmarks" | "shared-frame";
      }
    | {
        readonly kind: "projection";
        readonly registration: ProjectRegistration;
        readonly referenceUprightFromRaw: Matrix3;
      }
  );

export function fitPhotoSimilarity(pairs: readonly PointPair<Point2>[]) {
  if (pairs.length < 3) throw new Error("Mark three corresponding points.");
  for (const key of ["moving", "reference"] as const) {
    const points = pairs.map((p) => p[key]);
    if (points.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y)))
      throw new Error("Use points inside each photo.");
    if (new Set(points.map((p) => p.x + "/" + p.y)).size !== points.length)
      throw new Error("Each landmark must be distinct.");
  }
  const mean = (key: "moving" | "reference") => ({
    x: pairs.reduce((v, p) => v + p[key].x, 0) / pairs.length,
    y: pairs.reduce((v, p) => v + p[key].y, 0) / pairs.length,
  });
  const a = mean("moving"),
    b = mean("reference");
  let xx = 0,
    yy = 0,
    xy = 0,
    dot = 0,
    cross = 0,
    refVariance = 0;
  for (const { moving, reference } of pairs) {
    const x = moving.x - a.x,
      y = moving.y - a.y,
      u = reference.x - b.x,
      v = reference.y - b.y;
    xx += x * x;
    yy += y * y;
    xy += x * y;
    dot += x * u + y * v;
    cross += x * v - y * u;
    refVariance += u * u + v * v;
  }
  const variance = xx + yy;
  if (variance < 4 || refVariance < 4 || xx * yy - xy * xy < variance * variance * 1e-5)
    throw new Error("Spread landmarks across the teeth and use at least two different heights.");
  const c = dot / variance,
    s = cross / variance;
  const matrix: Matrix3 = [c, -s, b.x - c * a.x + s * a.y, s, c, b.y - s * a.x - c * a.y, 0, 0, 1];
  const errors = pairs.map(({ moving, reference }) => {
    const point = transformPoint2(matrix, moving);
    return Math.hypot(point.x - reference.x, point.y - reference.y);
  });
  const rmsPx = Math.hypot(...errors) / Math.sqrt(errors.length),
    maxPx = Math.max(...errors);
  if (maxPx > Math.max(3, 0.2 * Math.sqrt(refVariance / pairs.length))) {
    throw new Error(`Landmarks disagree by up to ${maxPx.toFixed(1)} px. Check the corresponding teeth.`);
  }
  return { uprightReferenceFromMoving: matrix, rmsPx, maxPx };
}

function resolveTransform<M>(
  registrations: readonly CaseRecordAlignment[],
  from: string,
  to: string,
  identity: M,
  edge: (r: CaseRecordAlignment) => M | null,
  multiply: (a: M, b: M) => M,
  invert: (a: M) => M,
) {
  const queue: { id: string; matrix: M }[] = [{ id: from, matrix: identity }];
  const seen = new Set([from]);
  for (let i = 0; i < queue.length; i++) {
    const { id, matrix } = queue[i]!;
    if (id === to) return matrix;
    for (const r of registrations) {
      const forward = id === r.movingId;
      if (!forward && id !== r.referenceId) continue;
      const other = forward ? r.referenceId : r.movingId;
      if (seen.has(other)) continue;
      const step = edge(r);
      if (step === null) continue;
      queue.push({ id: other, matrix: multiply(forward ? step : invert(step), matrix) });
      seen.add(other);
    }
  }
  return null;
}

export function resolveCasePhotoEvidence(
  registrations: readonly CaseRecordAlignment[],
  movingId: string,
  portraitId: string,
  jaw: "upper" | "lower" = "upper",
) {
  return resolveTransform(
    registrations,
    movingId,
    portraitId,
    IDENTITY_3,
    (r) => (r.kind === "photo" && (r.jaw ?? "upper") === jaw ? r.uprightReferenceFromMoving : null),
    multiplyMatrix3,
    invertMatrix3,
  );
}

export function resolveCaseMeshTransform(
  registrations: readonly CaseRecordAlignment[],
  movingId: string,
  referenceId: string,
) {
  return resolveTransform(
    registrations,
    movingId,
    referenceId,
    IDENTITY_4,
    (r) => (r.kind === "mesh" ? r.referenceFromMoving : null),
    multiplyMatrix4,
    invertMatrix4,
  );
}

/** Return a camera expressed in the original dental scan mm and the portrait's unrotated raster pixels. */
export function resolveCaseScanRegistration(
  registrations: readonly CaseRecordAlignment[],
  scanId: string,
  portraitId: string,
  photo: Pick<ImportedPhoto, "source" | "upright">,
  jaw: "upper" | "lower" = "upper",
): ProjectRegistration | null {
  const projections = registrations
    .filter((r) => r.kind === "projection")
    .sort(
      (a, b) =>
        Number(b.referenceId === portraitId) * 2 +
        Number(b.movingId === scanId) -
        Number(a.referenceId === portraitId) * 2 -
        Number(a.movingId === scanId),
    );
  for (const link of projections) {
    if (link.movingId === scanId && link.referenceId === portraitId) return link.registration;
    const linkFromScan = resolveCaseMeshTransform(registrations, scanId, link.movingId);
    const portraitFromLink = resolveCasePhotoEvidence(registrations, link.referenceId, portraitId, jaw);
    if (!linkFromScan || !portraitFromLink) continue;
    const scanFromLink = invertMatrix4(linkFromScan);
    const rawPortraitFromRawLink = multiplyMatrix3(
      photo.upright["photo<-upright"],
      multiplyMatrix3(portraitFromLink, link.referenceUprightFromRaw),
    );
    const pairs = link.registration.pairs.map((p) => ({
      source: transformPoint3(scanFromLink, p.source),
      photo: link.referenceId === portraitId ? p.photo : transformPoint2(rawPortraitFromRawLink, p.photo),
    }));
    const fitted = link.registration.result;
    // Express a scaled/rolled/cropped raster as ordinary pinhole intrinsics and camera roll.
    // Re-solving with an assumed focal length here would move the existing calibrated teeth.
    const calibrated = multiplyMatrix3(rawPortraitFromRawLink, fitted.camera.intrinsics);
    const fy = Math.hypot(calibrated[3], calibrated[4]);
    if (!(fy > 0)) continue;
    const cos = calibrated[4] / fy,
      sin = calibrated[3] / fy;
    const fx = calibrated[0] * cos - calibrated[1] * sin;
    const skew = calibrated[0] * sin + calibrated[1] * cos;
    // An orientation-reversing warp into a mirrored raw raster has no proper forward camera.
    if (!(fx > 0)) continue;
    const roll: Matrix4 = [cos, -sin, 0, 0, sin, cos, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const result = measureAlignment(
      {
        intrinsics: [fx, skew, calibrated[2], 0, fy, calibrated[5], 0, 0, 1],
        extrinsics: {
          "camera<-source": multiplyMatrix4(
            roll,
            multiplyMatrix4(fitted.camera.extrinsics["camera<-source"], linkFromScan),
          ),
        },
      },
      pairs,
      fitted.diagnostics.focalSource,
    );
    if (result.ok) return { pairs, result };
  }
  return null;
}

/** Derived mesh for review and ray hits alongside the reference jaw. The source File and input arrays stay untouched. */
export function scanInReferenceFrame(scan: LoadedScan, matrix: Matrix4): LoadedScan {
  if (matrix.every((n, i) => n === IDENTITY_4[i])) return scan;
  const { positions, indices } = scan.mesh,
    transformed = new Float64Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i]!,
      y = positions[i + 1]!,
      z = positions[i + 2]!;
    transformed[i] = matrix[0] * x + matrix[1] * y + matrix[2] * z + matrix[3];
    transformed[i + 1] = matrix[4] * x + matrix[5] * y + matrix[6] * z + matrix[7];
    transformed[i + 2] = matrix[8] * x + matrix[9] * y + matrix[10] * z + matrix[11];
  }
  const min = { x: Infinity, y: Infinity, z: Infinity },
    max = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const index of indices) {
    const i = 3 * index,
      x = transformed[i]!,
      y = transformed[i + 1]!,
      z = transformed[i + 2]!;
    min.x = Math.min(min.x, x);
    min.y = Math.min(min.y, y);
    min.z = Math.min(min.z, z);
    max.x = Math.max(max.x, x);
    max.y = Math.max(max.y, y);
    max.z = Math.max(max.z, z);
  }
  const center = { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 };
  return {
    ...scan,
    mesh: {
      ...scan.mesh,
      positions: transformed,
      bounds: {
        min,
        max,
        center,
        radiusMm: Math.hypot(max.x - center.x, max.y - center.y, max.z - center.z),
      },
    },
  };
}
