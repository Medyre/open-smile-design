export type Point2 = { readonly x: number; readonly y: number };
export type Point3 = Point2 & { readonly z: number };

/** Row-major matrices acting on column vectors. */
export type Matrix3 = readonly [number, number, number, number, number, number, number, number, number];
export type Matrix4 = readonly [
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
];

export type ExifOrientation = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export const IDENTITY_3: Matrix3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
export const IDENTITY_4: Matrix4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function multiply(left: readonly number[], right: readonly number[], size: number): number[] {
  const result: number[] = [];
  for (let row = 0; row < size; row++) {
    for (let column = 0; column < size; column++) {
      let sum = 0;
      for (let k = 0; k < size; k++) sum += left[row * size + k]! * right[k * size + column]!;
      result.push(sum);
    }
  }
  return result;
}

export function multiplyMatrix3(a: Matrix3, b: Matrix3): Matrix3 {
  return multiply(a, b, 3) as unknown as Matrix3;
}

export function multiplyMatrix4(a: Matrix4, b: Matrix4): Matrix4 {
  return multiply(a, b, 4) as unknown as Matrix4;
}

function invert(matrix: readonly number[], size: number): number[] {
  const rows = Array.from({ length: size }, (_, row) => [
    ...matrix.slice(row * size, (row + 1) * size),
    ...Array.from({ length: size }, (_, column) => Number(row === column)),
  ]);

  for (let column = 0; column < size; column++) {
    let pivot = column;
    for (let row = column + 1; row < size; row++) {
      if (Math.abs(rows[row]![column]!) > Math.abs(rows[pivot]![column]!)) pivot = row;
    }
    [rows[column], rows[pivot]] = [rows[pivot]!, rows[column]!];
    const pivotRow = rows[column]!;
    const divisor = pivotRow[column]!;
    if (!Number.isFinite(divisor) || divisor === 0) throw new RangeError("Matrix is not invertible");
    for (let k = 0; k < size * 2; k++) pivotRow[k] = pivotRow[k]! / divisor;
    for (let row = 0; row < size; row++) {
      if (row === column) continue;
      const target = rows[row]!;
      const factor = target[column]!;
      for (let k = 0; k < size * 2; k++) target[k] = target[k]! - factor * pivotRow[k]!;
    }
  }

  const result = rows.flatMap((row) => row.slice(size));
  if (!result.every(Number.isFinite)) throw new RangeError("Matrix is not invertible");
  return result;
}

export function invertMatrix3(matrix: Matrix3): Matrix3 {
  return invert(matrix, 3) as unknown as Matrix3;
}

export function invertMatrix4(matrix: Matrix4): Matrix4 {
  return invert(matrix, 4) as unknown as Matrix4;
}

export function transformPoint2(m: Matrix3, { x, y }: Point2): Point2 {
  const w = m[6] * x + m[7] * y + m[8];
  if (!Number.isFinite(w) || w === 0) throw new RangeError("Point projects to infinity");
  const point = { x: (m[0] * x + m[1] * y + m[2]) / w, y: (m[3] * x + m[4] * y + m[5]) / w };
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new RangeError("Invalid transformed point");
  return point;
}

export function transformPoint3(m: Matrix4, { x, y, z }: Point3): Point3 {
  const w = m[12] * x + m[13] * y + m[14] * z + m[15];
  if (!Number.isFinite(w) || w === 0) throw new RangeError("Point projects to infinity");
  const point = {
    x: (m[0] * x + m[1] * y + m[2] * z + m[3]) / w,
    y: (m[4] * x + m[5] * y + m[6] * z + m[7]) / w,
    z: (m[8] * x + m[9] * y + m[10] * z + m[11]) / w,
  };
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z)) {
    throw new RangeError("Invalid transformed point");
  }
  return point;
}

export type ExifTransform = {
  readonly "upright<-photo": Matrix3;
  readonly "photo<-upright": Matrix3;
  readonly widthPx: number;
  readonly heightPx: number;
};

/** Continuous image coordinates: the edges are at 0 and the size, and the first pixel center is 0.5. */
export function getExifTransform(orientation: ExifOrientation, widthPx: number, heightPx: number): ExifTransform {
  if (!Number.isSafeInteger(widthPx) || !Number.isSafeInteger(heightPx) || widthPx < 1 || heightPx < 1) {
    throw new RangeError("Expected positive image dimensions in pixels");
  }
  if (!Number.isInteger(orientation) || orientation < 1 || orientation > 8) {
    throw new RangeError("Expected an EXIF orientation from 1 to 8");
  }
  const w = widthPx;
  const h = heightPx;
  const uprightFromPhoto: Record<ExifOrientation, Matrix3> = {
    1: IDENTITY_3,
    2: [-1, 0, w, 0, 1, 0, 0, 0, 1],
    3: [-1, 0, w, 0, -1, h, 0, 0, 1],
    4: [1, 0, 0, 0, -1, h, 0, 0, 1],
    5: [0, 1, 0, 1, 0, 0, 0, 0, 1],
    6: [0, -1, h, 1, 0, 0, 0, 0, 1],
    7: [0, -1, h, -1, 0, w, 0, 0, 1],
    8: [0, 1, 0, -1, 0, w, 0, 0, 1],
  };
  return {
    "upright<-photo": uprightFromPhoto[orientation],
    "photo<-upright": invertMatrix3(uprightFromPhoto[orientation]),
    widthPx: orientation >= 5 ? h : w,
    heightPx: orientation >= 5 ? w : h,
  };
}

/** Places the facial origin and aims +X towards the patient's left, with +Y down at zero cant. */
export function createFaceFromUprightPhoto(
  origin: Point2,
  patientLeftDirection: Point2,
  mmPerPx: number | null,
): Matrix3 {
  const length = Math.hypot(patientLeftDirection.x, patientLeftDirection.y);
  const scale = mmPerPx ?? 1;
  if (!Number.isFinite(length) || length <= 0 || !Number.isFinite(scale) || scale <= 0) {
    throw new RangeError("The facial axis and scale must be finite and nonzero");
  }
  const c = (patientLeftDirection.x / length) * scale;
  const s = (patientLeftDirection.y / length) * scale;
  const tx = -(c * origin.x + s * origin.y);
  const ty = s * origin.x - c * origin.y;
  if (!Number.isFinite(tx) || !Number.isFinite(ty)) throw new RangeError("Invalid facial origin");
  return [c, s, tx, -s, c, ty, 0, 0, 1];
}

/** Calibrated pinhole camera: +X right, +Y down and +Z forward from the camera. */
export type PhotoCamera = {
  readonly intrinsics: Matrix3;
  readonly extrinsics: { readonly "camera<-source": Matrix4 };
  readonly residual: { readonly px: number; readonly mm: number };
};

export function projectSourceToPhoto(camera: PhotoCamera, sourcePoint: Point3): Point2 {
  const { x, y, z } = transformPoint3(camera.extrinsics["camera<-source"], sourcePoint);
  if (z <= 0) throw new RangeError("Point is outside the forward camera half-space");
  return transformPoint2(camera.intrinsics, { x: x / z, y: y / z });
}

export function backProjectPhotoToSource(camera: PhotoCamera, point: Point2, cameraDepthMm: number): Point3 {
  if (!Number.isFinite(cameraDepthMm) || cameraDepthMm <= 0) throw new RangeError("Expected positive camera depth");
  const { x, y } = transformPoint2(invertMatrix3(camera.intrinsics), point);
  return transformPoint3(invertMatrix4(camera.extrinsics["camera<-source"]), {
    x: x * cameraDepthMm,
    y: y * cameraDepthMm,
    z: cameraDepthMm,
  });
}
