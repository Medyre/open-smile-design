import { describe, expect, it } from "vitest";
import {
  getExifTransform,
  invertMatrix4,
  projectSourceToPhoto,
  transformPoint2,
  transformPoint3,
  type PhotoCamera,
  type Point2,
  type Point3,
} from "../core/frames";
import { parseScan } from "../scan";
import { pointInPolygon } from "../scene/geometry";
import { createCrownFormFromRecord } from "../teeth";
import {
  createPlacedCrownMesh,
  editCrownPlacement,
  proposeCrownPlacement,
  readCrownPose,
  renderCrownPlacement,
  type CrownPlacementResult,
} from "./index";
import { projectedSilhouette } from "./silhouette";

const camera: PhotoCamera = {
  intrinsics: [1000, 17, 550, 0, 960, 430, 0, 0, 1],
  extrinsics: { "camera<-source": [0, 1, 0, -78, -1, 0, 0, 43, 0, 0, 1, 120, 0, 0, 0, 1] },
  residual: { px: 0, mm: 0 },
};
const sourceFromCamera = invertMatrix4(camera.extrinsics["camera<-source"]);
const sourcePoint = (point: Point3) => transformPoint3(sourceFromCamera, point);
const project = (point: Point3) => projectSourceToPhoto(camera, sourcePoint(point));
const depth = 430;
const zenith = { x: 3, y: -5, z: depth };
const outline = [
  zenith,
  { x: 7, y: 0, z: depth },
  { x: 3, y: 5, z: depth },
  { x: -1, y: 0, z: depth },
].map(project);

function squareScan(left: number, right: number) {
  const vertices = [[left, -20], [right, -20], [right, 20], [left, 20]];
  const lines = vertices.map(([x, y]) => {
    const point = sourcePoint({ x: x!, y: y!, z: depth });
    return `v ${point.x} ${point.y} ${point.z}`;
  });
  return parseScan(new TextEncoder().encode([...lines, "f 1 2 3 4"].join("\n")).buffer, "plane.obj");
}

const base = { fdi: 11, outline, camera, scan: squareScan(-20, 20) } as const;

function placed(result: CrownPlacementResult) {
  expect(result.status).toBe("placed");
  if (result.status !== "placed") throw new Error(result.reason);
  return result;
}

function expectPoint(actual: Point2, expected: Point2) {
  expect(actual.x).toBeCloseTo(expected.x, 7);
  expect(actual.y).toBeCloseTo(expected.y, 7);
}

describe("fit in the aligned source frame", () => {
  it("derives millimeters from observed depth and keeps the scan coordinates immutable", () => {
    const before = Array.from(base.scan.positions);
    const result = placed(proposeCrownPlacement({ ...base, family: "square" }));
    const restored = createCrownFormFromRecord(11, result.form);
    expect(restored?.family).toBe("square");
    expect(restored?.parameters.widthMm).toBeCloseTo(8);
    expect(restored?.parameters.lengthMm).toBeCloseTo(10);
    expect(result.diagnostic).toMatchObject({
      basis: "scan-ray", provisional: true, limitedDimensions: [],
    });
    expect(result.diagnostic.cameraDepthMm).toBeCloseTo(depth);
    const pose = result.pose3d["source<-tooth"];
    const location = transformPoint3(pose, { x: 0, y: 0, z: 0 });
    const expected = sourcePoint(zenith);
    expectPoint(location, expected);
    expect(location.z).toBeCloseTo(expected.z, 8);
    expectPoint(projectSourceToPhoto(camera, location), outline[0]!);
    expect(Array.from(base.scan.positions)).toEqual(before);
  });

  it.each([2, 6, 7] as const)("is invariant to rendering in EXIF orientation %i", (orientation) => {
    const exif = getExifTransform(orientation, 1200, 900);
    const upright = outline.map((point) => transformPoint2(exif["upright<-photo"], point));
    const raw = placed(proposeCrownPlacement(base));
    const oriented = placed(proposeCrownPlacement({ ...base, outline: upright, photoFromOutline: exif["photo<-upright"] }));
    oriented.pose3d["source<-tooth"].forEach((value, index) => {
      expect(value).toBeCloseTo(raw.pose3d["source<-tooth"][index]!, 8);
    });

    const rawRender = renderCrownPlacement(11, raw, camera)!;
    const uprightRender = renderCrownPlacement(11, raw, camera, exif["upright<-photo"])!;
    expect(rawRender.projection).toBe("projected");
    expect(uprightRender.projection).toBe("projected");
    expect(uprightRender.mesh.positions).toEqual(rawRender.mesh.positions);
    for (const point of rawRender.silhouette[0]!) {
      const target = transformPoint2(exif["upright<-photo"], point);
      expect(uprightRender.silhouette[0]!.some(({ x, y }) => Math.hypot(x - target.x, y - target.y) < 1e-7)).toBe(true);
    }
  });

  it("uses nearby observed depth when a centre ray misses and refuses a complete miss", () => {
    const near = placed(proposeCrownPlacement({ ...base, scan: squareScan(4, 12) }));
    expect(near.diagnostic.sourcePoint.y).toBeGreaterThan(82);

    const scan = squareScan(10, 20);
    expect(proposeCrownPlacement({ ...base, scan })).toEqual({ status: "unplaced", reason: "no-scan-depth" });
    const anchor = sourcePoint({ x: 12, y: 0, z: depth });
    const manual = placed(proposeCrownPlacement({ ...base, scan, surfaceAnchor: anchor }));
    expect(manual.diagnostic.basis).toBe("surface-anchor");
    expect(manual.diagnostic.sourcePoint).toEqual(anchor);
    expectPoint(projectSourceToPhoto(camera, readCrownPose(manual.pose3d).translationMm), outline[0]!);
  });

  it("returns diagnostics for invalid geometry, camera, and surface picks", () => {
    expect(proposeCrownPlacement({ ...base, fdi: 51 })).toEqual({ status: "unplaced", reason: "unsupported-tooth" });
    expect(proposeCrownPlacement({ ...base, outline: outline.slice(0, 2) })).toEqual({ status: "unplaced", reason: "invalid-outline" });
    expect(proposeCrownPlacement({ ...base, outline: [outline[0]!, outline[0]!, outline[0]!] })).toEqual({
      status: "unplaced", reason: "invalid-outline",
    });
    expect(proposeCrownPlacement({ ...base, surfaceAnchor: sourcePoint({ x: 0, y: 0, z: -1 }) })).toEqual({
      status: "unplaced", reason: "invalid-anchor",
    });
    expect(proposeCrownPlacement({ ...base, surfaceAnchor: { x: 0, y: 0, z: NaN } })).toEqual({
      status: "unplaced", reason: "invalid-anchor",
    });
    expect(proposeCrownPlacement({ ...base, camera: { ...camera, intrinsics: [0, 0, 0, 0, 0, 0, 0, 0, 1] } })).toEqual({
      status: "unplaced", reason: "invalid-camera",
    });
    const limited = placed(proposeCrownPlacement({ ...base, surfaceAnchor: sourcePoint({ ...zenith, z: 1500 }) }));
    expect(limited.diagnostic.limitedDimensions).toEqual(["widthMm", "lengthMm"]);
  });
});

describe("linked pose and form", () => {
  it("regenerates mesh and exact projected coverage after an oblique source edit", () => {
    const original = placed(proposeCrownPlacement({ ...base, fdi: 14 }));
    const originalPose = readCrownPose(original.pose3d);
    const edit = {
      translationMm: { x: 7.5, y: 1, z: -4 },
      rotationDeg: { x: -19, y: 36, z: -11 },
      parameters: { widthMm: 10, depthMm: 8 },
    };
    const moved = editCrownPlacement(14, original, edit);
    const movedAgain = editCrownPlacement(14, original, edit);
    expect(movedAgain).toEqual(moved);
    expect(readCrownPose(original.pose3d)).toEqual(originalPose);
    expect(moved.pose3d.origin).toBe("hand");
    expect(readCrownPose(moved.pose3d).translationMm).toEqual({
      x: originalPose.translationMm.x + 7.5,
      y: originalPose.translationMm.y + 1,
      z: originalPose.translationMm.z - 4,
    });
    expect(moved.form.params.widthMm).toBe(10);
    expect(moved.form.params.depthMm).toBe(8);
    const reconstructed = editCrownPlacement(14, original, { sourcePose: readCrownPose(moved.pose3d) });
    expect(reconstructed.pose3d["source<-tooth"]).toHaveLength(16);
    reconstructed.pose3d["source<-tooth"].forEach((value, index) => {
      expect(value).toBeCloseTo(moved.pose3d["source<-tooth"][index]!, 10);
    });

    const render = renderCrownPlacement(14, moved, camera)!;
    expect(render.projection).toBe("projected");
    expect(createPlacedCrownMesh(14, moved)).toEqual(render.mesh);
    expect(render.silhouette).not.toEqual(renderCrownPlacement(14, original, camera)!.silhouette);
    const points: Point2[] = [];
    for (let i = 0; i < render.mesh.positions.length; i += 3) {
      const [x, y, z] = render.mesh.positions.subarray(i, i + 3);
      points.push(projectSourceToPhoto(camera, { x: x!, y: y!, z: z! }));
    }
    const triangles: Point2[][] = [];
    for (let i = 0; i < render.mesh.indices.length; i += 3) {
      triangles.push(Array.from(render.mesh.indices.subarray(i, i + 3), (index) => points[index]!));
    }
    const xs = points.map(({ x }) => x);
    const ys = points.map(({ y }) => y);
    const x0 = Math.min(...xs);
    const y0 = Math.min(...ys);
    const w = Math.max(...xs) - x0;
    const h = Math.max(...ys) - y0;
    for (let j = 0; j < 20; j++) {
      for (let i = 0; i < 20; i++) {
        const point = { x: x0 + w * (i + 0.317) / 20, y: y0 + h * (j + 0.431) / 20 };
        const inMesh = triangles.some((triangle) => pointInPolygon(point, triangle));
        const inSilhouette = render.silhouette.filter((loop) => pointInPolygon(point, loop)).length % 2 === 1;
        expect(inSilhouette).toBe(inMesh);
      }
    }
  });

  it("keeps a derived source mesh when a moved crown has no forward portrait projection", () => {
    const original = placed(proposeCrownPlacement(base));
    const moved = editCrownPlacement(11, original, { translationMm: { x: 0, y: 0, z: -500 } });
    const render = renderCrownPlacement(11, moved, camera)!;
    expect(render.projection).toBe("outside-camera");
    expect(render.silhouette).toEqual([]);
    expect(render.mesh.positions.length).toBeGreaterThan(0);
  });

  it("clips intersecting projected faces without filling their concave boundary", () => {
    const points = [
      { x: 0, y: 0 }, { x: 4, y: 0 }, { x: 0, y: 4 },
      { x: 2, y: 1 }, { x: 4, y: 1 }, { x: 2, y: 3 },
    ];
    const loops = projectedSilhouette(points, Uint32Array.of(0, 1, 2, 3, 4, 5));
    expect(loops).toHaveLength(1);
    expect(pointInPolygon({ x: 3.1, y: 1.4 }, loops[0]!)).toBe(true);
    expect(pointInPolygon({ x: 2.35, y: 2.7 }, loops[0]!)).toBe(false);
    expect(pointInPolygon({ x: 3.95, y: 0.5 }, loops[0]!)).toBe(false);
  });

  it("keeps holes in a projected ring of triangles", () => {
    const points = [
      { x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 },
      { x: 1, y: 1 }, { x: 3, y: 1 }, { x: 3, y: 3 }, { x: 1, y: 3 },
    ];
    const indices = Uint32Array.of(
      0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5,
      2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7,
    );
    const loops = projectedSilhouette(points, indices);
    expect(loops).toHaveLength(2);
    expect(loops.filter((loop) => pointInPolygon({ x: 2, y: 2 }, loop))).toHaveLength(2);
    expect(loops.filter((loop) => pointInPolygon({ x: 0.5, y: 2 }, loop))).toHaveLength(1);
  });
});
