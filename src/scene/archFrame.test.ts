import { expect, it } from "vitest";
import { getExifTransform, IDENTITY_4, type PhotoCamera } from "../core/frames";
import { EMPTY_PLAN } from "../core/view";
import { parseScan, type LoadedScan } from "../scan";
import { proposeReferencedArch, type ArchReference } from "./archFrame";
import { placeCrownsOnScan, exportableCrownMeshes } from "./designCrowns";
import { contiguousCrownRows } from "./archRows";
import { toothFrame } from "./teeth2d";

const lower: ArchReference = {
  right: { x: 180, y: 350 },
  left: { x: 460, y: 340 },
  incisalMidpoint: { x: 321, y: 324 },
};
const photo = {
  name: "fixture.png",
  url: "fixture",
  widthPx: 640,
  heightPx: 480,
  source: {},
  upright: getExifTransform(1, 640, 480),
};
const plan = { ...EMPTY_PLAN, photo };

it("fits both halves only to marked upright-photo points and preserves clinical intent and manual provenance", () => {
  const upper = proposeReferencedArch(
    plan,
    "upper",
    7,
    { right: { x: 176, y: 290 }, left: { x: 450, y: 285 }, incisalMidpoint: { x: 320, y: 320 } },
    [13, 23, 17, 27],
  );
  const both = proposeReferencedArch(upper, "lower", 6, lower, [13, 23, 36, 46]);
  expect(both.teeth.map((t) => t.fdi).sort()).toEqual([13, 17, 23, 27, 36, 46]);
  expect(both.teeth[0]).toBe(upper.teeth[0]);
  expect(both.landmarks?.filter((m) => m.id.startsWith("arch-lower-6")).map((m) => m.origin)).toEqual([
    "hand",
    "hand",
    "hand",
  ]);
  for (const tooth of both.teeth) {
    expect(tooth.origin).toBe("proposed");
    expect(tooth.pose3d).toBeUndefined();
    expect(toothFrame(tooth.outline).u.y * (tooth.fdi > 30 ? -1 : 1)).toBeGreaterThan(0.9);
  }
  expect(contiguousCrownRows(both.teeth)).toHaveLength(6);
  expect(() => proposeReferencedArch(plan, "lower", 6, { ...lower, right: lower.left })).toThrow();
  expect(() => proposeReferencedArch(plan, "lower", 6, lower, [37])).toThrow();
});

it("references lower laterals from the two canine cusps without a posterior landmark", () => {
  const proposal = proposeReferencedArch(plan, "lower", 3, lower, [42, 32]);
  expect(proposal.teeth.map((t) => t.fdi).sort()).toEqual([32, 42]);
  expect(proposal.landmarks?.map((mark) => mark.id)).toEqual([
    "arch-lower-3-right",
    "arch-lower-3-left",
    "arch-lower-3-incisalMidpoint",
  ]);
  for (const tooth of proposal.teeth) {
    const frame = toothFrame(tooth.outline);
    expect(frame.u.y).toBeLessThan(-0.9);
    expect(frame.centre.x).toBeGreaterThan(lower.right.x);
    expect(frame.centre.x).toBeLessThan(lower.left.x);
  }
});

it("uses lower scan depth only for lower crowns, exporting the two arches in their common source frame", async () => {
  const camera: PhotoCamera = {
    intrinsics: [750, 0, 320, 0, 750, 240, 0, 0, 1],
    extrinsics: { "camera<-source": IDENTITY_4 },
    residual: { px: 0, mm: 0 },
  };
  const scan = (jaw: "upper" | "lower", depth: number): LoadedScan => {
    const bytes = new TextEncoder().encode(
      `v -200 -200 ${depth}\nv 200 -200 ${depth}\nv 200 200 ${depth}\nv -200 200 ${depth}\nf 1 2 3 4\n`,
    );
    return {
      mesh: parseScan(bytes.buffer, "plane.obj"),
      original: new File([bytes], "plane.obj"),
      record: { jaw, name: "plane.obj", sha256: jaw, unit: "mm" },
    };
  };
  const upper = scan("upper", 180),
    antagonist = scan("lower", 195);
  const upperPlan = proposeReferencedArch(
    plan,
    "upper",
    6,
    { ...lower, incisalMidpoint: { x: 320, y: 300 } },
    [16],
  );
  const both = proposeReferencedArch(upperPlan, "lower", 6, lower, [36, 46]);
  const partial = placeCrownsOnScan(both, upper, camera);
  expect([partial.placed, partial.missed]).toEqual([1, 2]);
  const placed = placeCrownsOnScan(partial.plan, upper, camera, undefined, antagonist);
  expect([placed.placed, placed.missed]).toEqual([2, 0]);
  expect(placed.plan.scan).toBe(upper.record);
  for (const tooth of placed.plan.teeth)
    expect(tooth.pose3d?.["source<-tooth"][11]).toBeCloseTo(tooth.fdi < 30 ? 180 : 195, 9);
  // The frontal width of a posterior contour is not its physical mesiodistal width.
  expect(placed.plan.teeth.find((t) => t.fdi === 36)?.form?.params.widthMm).toBeCloseTo(11.2, 4);
  const meshes = await exportableCrownMeshes(placed.plan);
  expect(meshes).toHaveLength(3);
  expect(meshes.every((m) => m.frame === "source" && m.indices.length > 100)).toBe(true);
});

it("orients molar transverse axes to opposite tangents from the same jaw's three observed scan depths", () => {
  const camera: PhotoCamera = {
    intrinsics: [750, 0, 320, 0, 750, 240, 0, 0, 1],
    extrinsics: { "camera<-source": IDENTITY_4 },
    residual: { px: 0, mm: 0 },
  };
  const patches = [
    [lower.right, 215],
    [lower.left, 215],
    [lower.incisalMidpoint, 180],
  ] as const;
  const points = patches.flatMap(([pt, z]) => {
    const x = ((pt.x - 320) * z) / 750,
      y = ((pt.y - 240) * z) / 750;
    return [
      [x - 14, y - 14, z],
      [x + 14, y - 14, z],
      [x + 14, y + 14, z],
      [x - 14, y + 14, z],
    ].map((row) => "v " + row.join(" "));
  });
  const bytes = new TextEncoder().encode([...points, "f 1 2 3 4", "f 5 6 7 8", "f 9 10 11 12"].join("\n"));
  const scan: LoadedScan = {
    mesh: parseScan(bytes.buffer, "reference.obj"),
    original: new File([bytes], "reference.obj"),
    record: { jaw: "lower", name: "reference.obj", sha256: "test", unit: "mm" },
  };
  const both = placeCrownsOnScan(proposeReferencedArch(plan, "lower", 6, lower, [36, 46]), scan, camera);
  expect(both.placed).toBe(2);
  const zAxisComponents = both.plan.teeth.map((t) => t.pose3d!["source<-tooth"][8]);
  expect(zAxisComponents[0]! * zAxisComponents[1]!).toBeLessThan(-0.15);
});
