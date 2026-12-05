import { describe, expect, it } from "vitest";
import {
  backProjectPhotoToSource,
  createFaceFromUprightPhoto,
  getExifTransform,
  IDENTITY_3,
  IDENTITY_4,
  invertMatrix3,
  invertMatrix4,
  multiplyMatrix3,
  multiplyMatrix4,
  projectSourceToPhoto,
  transformPoint2,
  transformPoint3,
  type ExifOrientation,
  type Matrix3,
  type Matrix4,
  type PhotoCamera,
} from "./frames";

describe("original photo and upright image coordinates", () => {
  const exifCases: ReadonlyArray<readonly [ExifOrientation, number, number]> = [
    [1, 0.5, 0.5],
    [2, 9.5, 0.5],
    [3, 9.5, 5.5],
    [4, 0.5, 5.5],
    [5, 0.5, 0.5],
    [6, 5.5, 0.5],
    [7, 5.5, 9.5],
    [8, 0.5, 9.5],
  ];

  it.each(exifCases)("maps the first pixel center for orientation %i and round trips", (orientation, x, y) => {
    const exif = getExifTransform(orientation, 10, 6);
    const raw = { x: 0.5, y: 0.5 };
    const upright = transformPoint2(exif["upright<-photo"], raw);
    expect(upright).toEqual({ x, y });
    expect(transformPoint2(exif["photo<-upright"], upright)).toEqual(raw);
    expect(multiplyMatrix3(exif["photo<-upright"], exif["upright<-photo"])).toEqual(IDENTITY_3);
    expect([exif.widthPx, exif.heightPx]).toEqual(orientation < 5 ? [10, 6] : [6, 10]);

    const corners = [{ x: 0, y: 0 }, { x: 0, y: 6 }, { x: 10, y: 0 }, { x: 10, y: 6 }];
    const turned = corners.map((p) => transformPoint2(exif["upright<-photo"], p));
    expect(Math.min(...turned.map((p) => p.x))).toBe(0);
    expect(Math.min(...turned.map((p) => p.y))).toBe(0);
    expect(Math.max(...turned.map((p) => p.x))).toBe(exif.widthPx);
    expect(Math.max(...turned.map((p) => p.y))).toBe(exif.heightPx);
  });
});

describe("facial coordinates", () => {
  it.each([0.2, null])("joins mirrored raw photo to a canted facial plane at scale %s", (scale) => {
    const exif = getExifTransform(7, 200, 300);
    const originUpright = { x: 100, y: 130 };
    const direction = { x: 4, y: 3 };
    const faceFromUpright = createFaceFromUprightPhoto(originUpright, direction, scale);
    const faceFromPhoto = multiplyMatrix3(faceFromUpright, exif["upright<-photo"]);
    const originRaw = transformPoint2(exif["photo<-upright"], originUpright);
    const leftRaw = transformPoint2(exif["photo<-upright"], { x: 104, y: 133 });
    const downRaw = transformPoint2(exif["photo<-upright"], { x: 97, y: 134 });
    const origin = transformPoint2(faceFromPhoto, originRaw);
    expect(origin.x).toBeCloseTo(0);
    expect(origin.y).toBeCloseTo(0);
    const left = transformPoint2(faceFromPhoto, leftRaw);
    expect(left.x).toBeCloseTo(5 * (scale ?? 1));
    expect(left.y).toBeCloseTo(0);
    const down = transformPoint2(faceFromPhoto, downRaw);
    expect(down.x).toBeCloseTo(0);
    expect(down.y).toBeCloseTo(5 * (scale ?? 1));
    const roundTrip = transformPoint2(invertMatrix3(faceFromPhoto), left);
    expect(roundTrip.x).toBeCloseTo(leftRaw.x);
    expect(roundTrip.y).toBeCloseTo(leftRaw.y);
  });

  it("rejects invalid transforms", () => {
    const zero: Matrix3 = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    expect(() => invertMatrix3(zero)).toThrow(RangeError);
    expect(() => transformPoint2(zero, { x: 0, y: 0 })).toThrow(RangeError);
    expect(() => createFaceFromUprightPhoto({ x: 0, y: 0 }, { x: 0, y: 0 }, 1)).toThrow(RangeError);
  });
});

describe("source, tooth and calibrated camera coordinates", () => {
  const camera: PhotoCamera = {
    intrinsics: [800, 12, 320, 0, 820, 240, 0, 0, 1],
    extrinsics: { "camera<-source": [0, -1, 0, 4, 1, 0, 0, -7, 0, 0, 1, 100, 0, 0, 0, 1] },
    residual: { px: 0.5, mm: 0.2 },
  };

  it("projects through the composed source camera and recovers with depth", () => {
    const source = { x: 5, y: 2, z: 20 };
    const photo = projectSourceToPhoto(camera, source);
    expect(photo.x).toBeCloseTo(333.133333333);
    expect(photo.y).toBeCloseTo(226.333333333);
    const recovered = backProjectPhotoToSource(camera, photo, 120);
    expect(recovered.x).toBeCloseTo(source.x);
    expect(recovered.y).toBeCloseTo(source.y);
    expect(recovered.z).toBeCloseTo(source.z);
    expect(() => projectSourceToPhoto(camera, { x: 0, y: 0, z: -100 })).toThrow(RangeError);
    expect(() => backProjectPhotoToSource(camera, photo, 0)).toThrow(RangeError);
  });

  it("round trips a tooth pose in unchanged source coordinates", () => {
    const sourceFromTooth: Matrix4 = [1, 0, 0, 7, 0, 0, -1, -4, 0, 1, 0, 2, 0, 0, 0, 1];
    const toothFromSource = invertMatrix4(sourceFromTooth);
    expect(multiplyMatrix4(toothFromSource, sourceFromTooth)).toEqual(IDENTITY_4);
    const source = transformPoint3(sourceFromTooth, { x: 2, y: 3, z: 5 });
    expect(source).toEqual({ x: 9, y: -9, z: 5 });
    expect(transformPoint3(toothFromSource, source)).toEqual({ x: 2, y: 3, z: 5 });
  });
});
