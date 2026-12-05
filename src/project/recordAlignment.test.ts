import { expect, it } from "vitest";
import { measureAlignment } from "../alignment";
import {
  getExifTransform,
  IDENTITY_3,
  IDENTITY_4,
  projectSourceToPhoto,
  transformPoint2,
  transformPoint3,
  type Matrix3,
  type Matrix4,
  type Point3,
} from "../core/frames";
import { parseScan } from "../scan";
import {
  fitPhotoSimilarity,
  resolveCaseMeshTransform,
  resolveCasePhotoEvidence,
  resolveCaseScanRegistration,
  scanInReferenceFrame,
  type CaseRecordAlignment,
} from "./recordAlignment";

const points = [
  { x: 12, y: 30 },
  { x: 94, y: 22 },
  { x: 60, y: 51 },
  { x: 28, y: 60 },
];
const referenceMatrix: Matrix3 = [1.5, -0.3, 35, 0.3, 1.5, 23, 0, 0, 1];
const photoPairs = points.map((moving) => ({ moving, reference: transformPoint2(referenceMatrix, moving) }));
const link: CaseRecordAlignment = {
  movingId: "retracted",
  referenceId: "portrait",
  kind: "photo",
  pairs: photoPairs,
  ...fitPhotoSimilarity(photoPairs),
};
it("fits and inverts actual upright-photo landmarks without modifying either record", () => {
  const fit = fitPhotoSimilarity(photoPairs);
  fit.uprightReferenceFromMoving.forEach((v, i) => expect(v).toBeCloseTo(referenceMatrix[i]!, 10));
  expect(fit.maxPx).toBeLessThan(1e-8);
  const inverse = resolveCasePhotoEvidence([link], "portrait", "retracted")!;
  expect(transformPoint2(inverse, photoPairs[1]!.reference).x).toBeCloseTo(points[1]!.x, 10);
  expect(resolveCasePhotoEvidence([link], "unrelated", "portrait")).toBeNull();
  expect(() => fitPhotoSimilarity([photoPairs[0]!, photoPairs[0]!, photoPairs[2]!])).toThrow(/distinct/);
  expect(() =>
    fitPhotoSimilarity(points.map((_, i) => ({ moving: { x: 10 * i, y: 10 }, reference: { x: 20 * i, y: 10 } }))),
  ).toThrow(/heights/);
  expect(() =>
    fitPhotoSimilarity([...photoPairs, { moving: { x: 16, y: 66 }, reference: { x: 600, y: 15 } }]),
  ).toThrow(/disagree/);
});

const displacement: Matrix4 = [1, 0, 0, 8, 0, 1, 0, -4, 0, 0, 1, 2, 0, 0, 0, 1];
const rigid: CaseRecordAlignment = {
  kind: "mesh",
  movingId: "teeth",
  referenceId: "face",
  referenceFromMoving: displacement,
  method: "landmarks",
  rmsMm: 0,
  maxMm: 0,
  pairs: [],
};
const scanPoints: Point3[] = [
  { x: -18, y: -7, z: 255 },
  { x: -12, y: 8, z: 249 },
  { x: -8, y: -4, z: 242 },
  { x: 3, y: 9, z: 238 },
  { x: 9, y: -9, z: 240 },
  { x: 14, y: 4, z: 248 },
  { x: 20, y: -5, z: 260 },
];
const camera = {
  intrinsics: [700, 0, 400, 0, 700, 300, 0, 0, 1] as Matrix3,
  extrinsics: { "camera<-source": IDENTITY_4 },
  residual: { px: 0, mm: 0 },
};
const pairs = scanPoints.map((source) => ({ source, photo: projectSourceToPhoto(camera, source) }));
const measured = measureAlignment(camera, pairs, "provided");
if (!measured.ok) throw new Error("Invalid fixture camera.");
const projection: CaseRecordAlignment = {
  kind: "projection",
  movingId: "face",
  referenceId: "portrait",
  referenceUprightFromRaw: IDENTITY_3,
  registration: { pairs, result: measured },
};
const photo = {
  source: { widthPx: 800, heightPx: 600, mediaType: "image/png" as const, exifOrientation: 1 as const },
  upright: getExifTransform(1, 800, 600),
};
it("propagates an accepted face projection through a rigid jaw registration into the design camera", () => {
  expect(resolveCaseMeshTransform([rigid], "teeth", "face")).toEqual(displacement);
  expect(resolveCaseScanRegistration([projection], "teeth", "portrait", photo)).toBeNull();
  const result = resolveCaseScanRegistration([rigid, projection], "teeth", "portrait", photo)!;
  const jawPoint = { x: 12, y: -3, z: 245 };
  expect(projectSourceToPhoto(result.result.camera, jawPoint)).toEqual(
    projectSourceToPhoto(camera, transformPoint3(displacement, jawPoint)),
  );
  expect(result.result.camera.residual.px).toBeLessThan(1e-8);
  expect(resolveCaseScanRegistration([projection], "face", "portrait", photo)).toBe(projection.registration);
});
it("maps a camera fitted to a secondary image through its upright registration to the raw portrait frame", () => {
  const shift: Matrix3 = [1, 0, 16, 0, 1, 8, 0, 0, 1];
  const secondary = { ...projection, referenceId: "retracted" } as CaseRecordAlignment;
  const imageLink: CaseRecordAlignment = { ...link, uprightReferenceFromMoving: shift };
  const result = resolveCaseScanRegistration([secondary, imageLink], "face", "portrait", photo)!;
  for (const p of result.pairs) {
    const target = transformPoint2(shift, projectSourceToPhoto(camera, p.source));
    expect(p.photo).toEqual(target);
    expect(
      Math.hypot(
        p.photo.x - projectSourceToPhoto(result.result.camera, p.source).x,
        p.photo.y - projectSourceToPhoto(result.result.camera, p.source).y,
      ),
    ).toBeLessThan(1e-8);
  }
});
it("requires the lower jaw's own photo registration before projecting lower scan evidence through a secondary photo", () => {
  const scanLink: CaseRecordAlignment = { ...projection, movingId: "lower-scan", referenceId: "retracted" };
  expect(resolveCaseScanRegistration([scanLink, link], "lower-scan", "portrait", photo, "lower")).toBeNull();
  expect(resolveCaseScanRegistration([scanLink, { ...link, jaw:"lower" }], "lower-scan", "portrait", photo, "lower")).not.toBeNull();
  expect(resolveCaseScanRegistration([scanLink], "lower-scan", "retracted", photo, "lower")).toBe(scanLink.registration);
});
it("maps opposing scan depths into the working frame while preserving original bytes and vertices", () => {
  const text = new TextEncoder().encode("v 1 2 3\nv 5 2 3\nv 2 9 3\nf 1 2 3\n");
  const source = {
    mesh: parseScan(text.buffer, "surface.obj"),
    original: new File([text], "surface.obj"),
    record: { jaw: "lower" as const, name: "surface.obj", sha256: "fixture", unit: "mm" as const },
  };
  const moved = scanInReferenceFrame(source, displacement);
  expect(moved.original).toBe(source.original);
  expect([...source.mesh.positions].slice(0, 3)).toEqual([1, 2, 3]);
  expect([...moved.mesh.positions].slice(0, 3)).toEqual([9, -2, 5]);
  expect(moved.mesh.bounds.min).toEqual({ x: 9, y: -2, z: 5 });
  expect(moved.mesh.indices).toBe(source.mesh.indices);
});
