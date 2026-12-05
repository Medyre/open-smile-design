import type { AestheticTargets } from "./aesthetics";
import { isFdi, type Fdi } from "./fdi";
import {
  getExifTransform,
  IDENTITY_4,
  invertMatrix3,
  multiplyMatrix3,
  transformPoint3,
  type ExifOrientation,
  type Matrix3,
  type Matrix4,
  type PhotoCamera,
  type Point2,
  type Point3,
} from "./frames";
import { isRecord, SmilePlanError, validatePlanStructure, validateSnapshotStructure } from "./plan-schema";
import type { CrownFamily, LineKey } from "./view";

export { SmilePlanError, SMILE_PLAN_JSON_SCHEMA } from "./plan-schema";

export const SMILE_PLAN_VERSION = "smile-plan/1";

export type PhotoRecord = {
  readonly name: string;
  readonly sha256: string;
  /** Original raster dimensions before applying the file's EXIF orientation. */
  readonly widthPx: number;
  readonly heightPx: number;
  readonly exifOrientation: ExifOrientation;
};

export type ScanRecord = {
  readonly name: string;
  readonly sha256: string;
  readonly unit: "mm";
  readonly jaw: "upper" | "lower";
};

export type PlanRecords = {
  readonly photo: PhotoRecord;
  readonly scan?: ScanRecord;
  readonly opposingScan?: ScanRecord;
  readonly waxup?: ScanRecord;
};

export type PlanScale =
  /** `calibrated`: entered as the real width of 11 (a measurement); absent, an assumption of average size. */
  | { readonly mmPerPx: number; readonly basis: "entered"; readonly approximate: true; readonly calibrated?: boolean }
  | { readonly mmPerPx: number; readonly basis: "scan"; readonly approximate: false };

export type PlanFrames = {
  /** EXIF may reflect the raw raster. Anatomical axes are right-handed in the upright image. */
  readonly "upright<-photo": Matrix3;
  /** Face unit is px with a null scale, and mm after calibration. */
  readonly "face<-photo": Matrix3 | null;
  readonly "photo<-source"?: PhotoCamera;
  /** Rigid map from original wax-up millimetres into original scan millimetres. */
  readonly "source<-waxup"?: Matrix4;
  readonly scale: PlanScale | null;
};

export type PlanLandmark = {
  readonly id: string;
  readonly frame: "photo";
  readonly point: Point2;
  readonly origin: "detected" | "hand";
};

export type PlanLine = {
  readonly frame: "photo";
  readonly points: readonly Point2[];
  readonly origin: "proposed" | "detected" | "hand";
};

export type PlanFace = {
  readonly headYawRad?: number;
  readonly landmarks: readonly PlanLandmark[];
  readonly lines: Readonly<Partial<Record<LineKey, PlanLine>>>;
  readonly mouthOpening: PlanLine | null;
};

export type ParameterValue = null | boolean | number | string | readonly ParameterValue[] | { readonly [key: string]: ParameterValue };
export type FunctionalParameters = Readonly<Record<string, ParameterValue>>;

export type PlanTooth = {
  readonly locked?: boolean;
  readonly state: "kept" | "designed" | "missing";
  readonly outline2d: { readonly frame: "face"; readonly points: readonly Point2[] } | null;
  readonly form?: {
    readonly id: string;
    readonly version: number;
    readonly params: Readonly<Record<string, number>>;
  };
  readonly pose3d?: {
    readonly "source<-tooth": Matrix4;
    readonly origin?: "proposed" | "hand";
  };
  readonly shade: string | null;
  readonly origin: "proposed" | "hand";
};

export type PlanRegistration = {
  readonly pairs: readonly {
    /** A matched point in raw raster pixels. */
    readonly photo: Point2;
    /** The same point in original scan millimetres. */
    readonly source: Point3;
  }[];
  readonly focalSource: "provided" | "estimated" | "assumed";
};

type WaxupResidual = { readonly rmsMm: number; readonly maxMm: number };

export type PlanWaxupRegistration = {
  /** Clicked landmarks in the respective meshes' original millimetres. */
  readonly pairs: readonly { readonly source: Point3; readonly waxup: Point3 }[];
} & (
  | { readonly kind?: undefined; readonly residual?: undefined }
  | { readonly kind: "rigid"; readonly residual: WaxupResidual }
  | { readonly kind: "same-frame"; readonly residual?: undefined }
);

export type PlanSnapshot = {
  readonly records: PlanRecords;
  readonly frames: PlanFrames;
  readonly face: PlanFace;
  readonly teeth: Readonly<Partial<Record<Fdi, PlanTooth>>>;
  readonly crownFamily?: CrownFamily;
  readonly functionalParameters?: FunctionalParameters;
  readonly aestheticTargets?: AestheticTargets;
  readonly treatmentFdis?: readonly Fdi[];
  readonly registration?: PlanRegistration;
  readonly waxupRegistration?: PlanWaxupRegistration;
};

export type SmilePlan = PlanSnapshot & {
  readonly schema: typeof SMILE_PLAN_VERSION;
  readonly history: {
    /** Oldest to newest. The last snapshot is the next undo. */
    readonly past: readonly PlanSnapshot[];
    /** The first snapshot is the next redo. */
    readonly future: readonly PlanSnapshot[];
  };
};

export function createSmilePlan(records: PlanRecords): SmilePlan {
  const { exifOrientation, widthPx, heightPx } = records.photo;
  const exif = getExifTransform(exifOrientation, widthPx, heightPx);
  return validateSmilePlan({
    schema: SMILE_PLAN_VERSION,
    records,
    frames: { "upright<-photo": exif["upright<-photo"], "face<-photo": null, scale: null },
    face: { landmarks: [], lines: {}, mouthOpening: null },
    teeth: {},
    history: { past: [], future: [] },
  });
}

const MATRIX_TOLERANCE = 1e-7;
const close = (a: number, b: number) => Math.abs(a - b) <= MATRIX_TOLERANCE;

function checkFaceTransform(matrix: Matrix3, photoFromUpright: Matrix3, scale: number, path: string): void {
  if (matrix[6] !== 0 || matrix[7] !== 0 || matrix[8] !== 1) {
    throw new SmilePlanError(path, "Expected an affine facial transform");
  }
  const [a, b, , c, d] = multiplyMatrix3(matrix, photoFromUpright);
  if (!close(Math.hypot(a / scale, b / scale), 1) || !close(a / scale, d / scale) || !close(b / scale, -c / scale)) {
    throw new SmilePlanError(path, "Expected an upright similarity transform at the recorded scale");
  }
  try {
    invertMatrix3(matrix);
  } catch {
    throw new SmilePlanError(path, "Expected an invertible facial transform");
  }
}

function checkRigidTransform(matrix: Matrix4, path: string): void {
  const [a, b, c, , d, e, f, , g, h, i, , j, k, l, m] = matrix;
  const xLength = Math.hypot(a, b, c);
  const yLength = Math.hypot(d, e, f);
  const zLength = Math.hypot(g, h, i);
  const xy = a * d + b * e + c * f;
  const xz = a * g + b * h + c * i;
  const yz = d * g + e * h + f * i;
  const determinant = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (j !== 0 || k !== 0 || l !== 0 || m !== 1 ||
      !close(xLength, 1) || !close(yLength, 1) || !close(zLength, 1) ||
      !close(xy, 0) || !close(xz, 0) || !close(yz, 0) || !close(determinant, 1)) {
    throw new SmilePlanError(path, "Expected a right-handed rigid transform");
  }
}

function checkWaxupRegistration({ records, frames, waxupRegistration }: PlanSnapshot, path: string): void {
  if (records.scan && records.waxup && records.scan.jaw !== records.waxup.jaw) {
    throw new SmilePlanError(`${path}/records/waxup/jaw`, "The wax-up and scan must use the same jaw");
  }
  const transform = frames["source<-waxup"];
  if (!waxupRegistration && !transform) return;
  const registrationPath = `${path}/waxupRegistration`;
  if (!records.scan || !records.waxup) {
    throw new SmilePlanError(registrationPath, "Wax-up alignment requires both original mesh records");
  }
  const kind = waxupRegistration?.kind;
  const transformPath = `${path}/frames/source<-waxup`;
  if (!!kind !== !!transform) {
    throw new SmilePlanError(transformPath, "An accepted wax-up alignment requires its transform and method");
  }
  if (!transform || !waxupRegistration?.kind) return;
  checkRigidTransform(transform, transformPath);
  if (waxupRegistration.kind === "same-frame") {
    if (!transform.every((value, index) => value === IDENTITY_4[index])) {
      throw new SmilePlanError(transformPath, "Same-frame alignment requires the identity transform");
    }
    return;
  }
  const { pairs, residual } = waxupRegistration;
  if (pairs.length < 3) {
    throw new SmilePlanError(`${registrationPath}/pairs`, "A rigid wax-up alignment requires at least three pairs");
  }
  // Re-measure the stored transform against the original picks without solving
  // again, so reopening a design preserves the accepted placement.
  const distances = pairs.map(({ source, waxup }) => {
    const placed = transformPoint3(transform, waxup);
    return Math.hypot(placed.x - source.x, placed.y - source.y, placed.z - source.z);
  });
  const rmsMm = Math.hypot(...distances) / Math.sqrt(distances.length);
  const maxMm = Math.max(...distances);
  const agrees = (actual: number, stored: number) =>
    Number.isFinite(actual) && Math.abs(actual - stored) <= MATRIX_TOLERANCE * Math.max(1, actual, stored);
  if (!agrees(rmsMm, residual.rmsMm) || !agrees(maxMm, residual.maxMm)) {
    throw new SmilePlanError(`${registrationPath}/residual`, "The wax-up transform does not match its saved alignment diagnostics");
  }
}

function validateSnapshot(snapshot: PlanSnapshot, path: string): void {
  if (snapshot.treatmentFdis && (!snapshot.treatmentFdis.every(isFdi) || new Set(snapshot.treatmentFdis).size !== snapshot.treatmentFdis.length)) {
    throw new SmilePlanError(`${path}/treatmentFdis`, "Expected distinct FDI numbers");
  }
  if (snapshot.aestheticTargets?.widthProfile === "measured" && !snapshot.aestheticTargets.measuredWidthsPx) {
    throw new SmilePlanError(`${path}/aestheticTargets/measuredWidthsPx`, "Measured profile requires three source widths");
  }
  const { records, frames, teeth, face, registration } = snapshot;
  if (records.opposingScan) {
    if (!records.scan) {
      throw new SmilePlanError(`${path}/records/opposingScan`, "An opposing arch scan requires a primary scan record");
    }
    if (records.opposingScan.jaw === records.scan.jaw) {
      throw new SmilePlanError(`${path}/records/opposingScan/jaw`, "The opposing arch must use the opposite jaw");
    }
  }
  const exif = getExifTransform(records.photo.exifOrientation, records.photo.widthPx, records.photo.heightPx);
  if (!frames["upright<-photo"].every((value, i) => value === exif["upright<-photo"][i])) {
    throw new SmilePlanError(`${path}/frames/upright<-photo`, "Matrix does not match the original EXIF orientation and dimensions");
  }
  const scale = frames.scale;
  if (scale) {
    if (scale.approximate !== (scale.basis === "entered")) {
      throw new SmilePlanError(`${path}/frames/scale/approximate`, "Scale accuracy must match its calibration basis");
    }
    if (scale.basis === "scan" && !records.scan) {
      throw new SmilePlanError(`${path}/frames/scale/basis`, "Scan scale requires a scan record");
    }
  }
  const faceFromPhoto = frames["face<-photo"];
  if (faceFromPhoto) {
    checkFaceTransform(faceFromPhoto, exif["photo<-upright"], scale?.mmPerPx ?? 1, `${path}/frames/face<-photo`);
  }
  const camera = frames["photo<-source"];
  if (camera) {
    const cameraPath = `${path}/frames/photo<-source`;
    if (!records.scan) throw new SmilePlanError(cameraPath, "Camera alignment requires a scan record");
    const [fx, , , zero, fy, , p, q, w] = camera.intrinsics;
    if (fx <= 0 || fy <= 0 || zero !== 0 || p !== 0 || q !== 0 || w !== 1) {
      throw new SmilePlanError(`${cameraPath}/intrinsics`, "Expected an intrinsic matrix with positive focal lengths");
    }
    try {
      invertMatrix3(camera.intrinsics);
    } catch {
      throw new SmilePlanError(`${cameraPath}/intrinsics`, "Expected an invertible intrinsic matrix");
    }
    checkRigidTransform(camera.extrinsics["camera<-source"], `${cameraPath}/extrinsics/camera<-source`);
  }
  if (registration) {
    const registrationPath = `${path}/registration`;
    if (!camera) throw new SmilePlanError(registrationPath, "Matched points require a saved camera alignment");
    const sourceKeys = new Set<string>();
    const photoKeys = new Set<string>();
    for (const [index, pair] of registration.pairs.entries()) {
      const { x, y } = pair.photo;
      if (x < 0 || x > records.photo.widthPx || y < 0 || y > records.photo.heightPx) {
        throw new SmilePlanError(`${registrationPath}/pairs/${index}/photo`, "Matched point is outside the raw raster");
      }
      sourceKeys.add(`${pair.source.x}/${pair.source.y}/${pair.source.z}`);
      photoKeys.add(`${x}/${y}`);
    }
    if (sourceKeys.size !== registration.pairs.length || photoKeys.size !== registration.pairs.length) {
      throw new SmilePlanError(`${registrationPath}/pairs`, "Matched points must be distinct in each record");
    }
  }
  checkWaxupRegistration(snapshot, path);
  const ids = new Set<string>();
  for (const [index, landmark] of face.landmarks.entries()) {
    if (ids.has(landmark.id)) throw new SmilePlanError(`${path}/face/landmarks/${index}/id`, "Duplicate landmark");
    ids.add(landmark.id);
  }
  for (const [id, tooth] of Object.entries(teeth)) {
    const toothPath = `${path}/teeth/${id}`;
    if (tooth.outline2d && !faceFromPhoto) {
      throw new SmilePlanError(`${toothPath}/outline2d`, "A facial outline requires a facial transform");
    }
    if (tooth.state === "designed" && !tooth.outline2d) {
      throw new SmilePlanError(`${toothPath}/outline2d`, "A designed tooth requires a facial outline");
    }
    if (tooth.pose3d) {
      if (!records.scan || !tooth.form) {
        throw new SmilePlanError(`${toothPath}/pose3d`, "A tooth pose requires a scan record and a versioned form");
      }
      checkRigidTransform(tooth.pose3d["source<-tooth"], `${toothPath}/pose3d/source<-tooth`);
    }
  }
}

/** Checks the document structure and frame relationships, including saved revisions. */
export function validateSmilePlan(value: unknown): SmilePlan {
  validatePlanStructure(value);
  const plan = value as SmilePlan;
  validateSnapshot(plan, "");
  plan.history.past.forEach((snapshot, i) => validateSnapshot(snapshot, `/history/past/${i}`));
  plan.history.future.forEach((snapshot, i) => validateSnapshot(snapshot, `/history/future/${i}`));
  return plan;
}

export function validatePlanSnapshot(value: unknown): PlanSnapshot {
  validateSnapshotStructure(value);
  const snapshot = value as PlanSnapshot;
  validateSnapshot(snapshot, "");
  return snapshot;
}

export function loadSmilePlan(json: string): SmilePlan {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json) as unknown;
  } catch {
    throw new SmilePlanError("", "Invalid JSON");
  }

  // This dispatch is the migration boundary. Version 1 is the first persisted format.
  const version = isRecord(parsed) && parsed.schema;
  switch (version) {
    case SMILE_PLAN_VERSION:
      return validateSmilePlan(parsed);
    default:
      throw new SmilePlanError("/schema", "Unsupported smile plan version");
  }
}

function orderKeys(_key: string, value: unknown): unknown {
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]));
}

/** Canonical JSON with stable record, annotation and parameter key ordering. */
export function saveSmilePlan(plan: SmilePlan): string {
  return `${JSON.stringify(validateSmilePlan(plan), orderKeys, 2)}\n`;
}
