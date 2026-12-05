import { afterEach, describe, expect, it, vi } from "vitest";
import { measureAlignment } from "../alignment";
import { historyReducer, START, type History } from "../app/history";
import type { ImportedPhoto } from "../app/photo";
import {
  getExifTransform, IDENTITY_4, projectSourceToPhoto, transformPoint2, transformPoint3, type Matrix4, type PhotoCamera,
} from "../core/frames";
import { loadSmilePlan, saveSmilePlan, type SmilePlan } from "../core/plan";
import type { ViewPlan } from "../core/view";
import { opticsOf, readSurfaceCharacter } from "../teeth";
import { loadScanFile } from "../scan";
import {
  openStoredProject, prepareProjectPhoto, projectDocument, restoreProjectHistory,
  type ProjectRegistration, type ProjectWaxupRegistration, type StoredProject,
} from "./index";

vi.mock("../app/scanLoader", () => ({ loadScanLocally: loadScanFile }));

// JPEG headers for a 320×240 image, EXIF orientation 6. The Image decoder is mocked.
const jpeg = Uint8Array.of(
  0xff, 0xd8,
  0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0,
  0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01,
  3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0,
  0xff, 0xc0, 0, 11, 8, 0, 240, 1, 64, 1, 1, 0x11, 0,
  0xff, 0xda,
);

const original = new Blob([jpeg], { type: "image/jpeg" });
const source = { mediaType: "image/jpeg", exifOrientation: 6, widthPx: 320, heightPx: 240 } as const;
const imported: ImportedPhoto = {
  name: "test.jpg",
  url: "blob:imported",
  widthPx: 240,
  heightPx: 320,
  source,
  upright: getExifTransform(source.exifOrientation, source.widthPx, source.heightPx),
};

function mockDecode(widthPx = 240, heightPx = 320) {
  vi.stubGlobal("Image", class {
    naturalWidth = widthPx;
    naturalHeight = heightPx;
    async decode() {}
  });
}

function designs(photo: ImportedPhoto): readonly ViewPlan[] {
  const tooth = {
    fdi: 11,
    outline: [{ x: 110, y: 175 }, { x: 120, y: 191 }, { x: 102, y: 190 }],
    origin: "proposed",
  } as const;
  const pose = {
    photo,
    lines: [
      { key: "midline", points: [{ x: 124, y: 70 }, { x: 119, y: 240 }], origin: "proposed" },
      { key: "interpupillary", points: [{ x: 75, y: 123 }, { x: 169, y: 112 }], origin: "detected" },
      { key: "upperLip", points: [{ x: 94, y: 175 }, { x: 125, y: 170 }, { x: 153, y: 175 }], origin: "detected" },
    ],
    mouthOpening: [{ x: 94, y: 175 }, { x: 127, y: 200 }, { x: 153, y: 175 }],
    landmarks: [{ id: "right-pupil", point: { x: 75, y: 123 }, origin: "detected" }],
    mouthOpeningOrigin: "detected",
    teeth: [tooth],
    mmPerPx: 0.45,
    scaleApproximate: true,
  } as const;
  const kept = {
    ...pose,
    mouthOpening: [{ x: 93, y: 173 }, ...pose.mouthOpening.slice(1)],
    mouthOpeningOrigin: "hand",
    lines: pose.lines.map((line) => line.key === "midline" ? {
      ...line, points: [{ x: 127, y: 70 }, { x: 123, y: 240 }], origin: "hand" as const,
    } : line),
    teeth: [{
      ...tooth,
      origin: "hand",
      state: "kept",
      shade: "warm",
      outline: [{ x: 112, y: 171 }, ...tooth.outline.slice(1)],
    }],
  } as const;
  return [pose, kept, { ...kept, mmPerPx: 0.43 }];
}

function storeEntry(plan: SmilePlan, bytes = original): StoredProject {
  return { id: "draft:test", kind: "draft", name: "Test design", photoName: imported.name, updatedAt: 1, plan, original: bytes };
}

const obj = [
  "v -10 -5 0", "v 10 -5 0", "v -5 8 0", "v 5 4 7",
  "f 1 2 3", "f 1 2 4", "f 2 3 4", "f 3 1 4",
].join("\n");
const scanFile = new File([obj], "test.obj", { type: "text/plain" });
const waxupObj = [
  "v 25 22 -9", "v 25 2 -9", "v 38 17 -9", "v 34 7 -2",
  "f 1 2 3", "f 1 2 4", "f 2 3 4", "f 3 1 4",
].join("\n");
const waxupFile = new File([waxupObj], "test-wax-up.obj", { type: "text/plain" });
const sourceFromWaxup: Matrix4 = [0, -1, 0, 12, 1, 0, 0, -30, 0, 0, 1, 9, 0, 0, 0, 1];
const waxupPairs = [
  { waxup: { x: 25, y: 22, z: -9 }, source: { x: -10, y: -5, z: 0 } },
  { waxup: { x: 25, y: 2, z: -9 }, source: { x: 10, y: -5, z: 0 } },
  { waxup: { x: 38, y: 17, z: -9 }, source: { x: -5, y: 8, z: 0 } },
];
const alignedWaxup: ProjectWaxupRegistration = {
  pairs: waxupPairs,
  alignment: { kind: "rigid", "source<-waxup": sourceFromWaxup, residual: { rmsMm: 0, maxMm: 0 } },
};

async function waxupCase() {
  const [photo, scan, waxup] = await Promise.all([
    prepareProjectPhoto(original, imported), loadScanFile(scanFile, "upper"), loadScanFile(waxupFile, "upper"),
  ]);
  const assets = { scan: scan.record, waxup: waxup.record };
  return { photo, scan, waxup, assets, history: { entries: designs(imported), index: 1 } };
}

function fitRegistration(): ProjectRegistration {
  const camera: PhotoCamera = {
    intrinsics: [480, 0, 160, 0, 480, 120, 0, 0, 1],
    extrinsics: { "camera<-source": [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 200, 0, 0, 0, 1] },
    residual: { px: 0, mm: 0 },
  };
  const source = [{ x: -10, y: -5, z: 0 }, { x: 10, y: -5, z: 0 }, { x: -5, y: 8, z: 0 }, { x: 5, y: 4, z: 7 }];
  const pairs = source.map((point) => ({ source: point, photo: projectSourceToPhoto(camera, point) }));
  const result = measureAlignment(camera, pairs, "assumed");
  if (!result.ok) throw new Error("Invalid synthetic alignment");
  return { pairs, result };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("local project document", () => {
  it("round-trips EXIF, detected and hand annotations, calibrated outlines, and undo and redo", async () => {
    const photo = await prepareProjectPhoto(original, imported);
    const history = designs(imported).reduce<History>((h, plan) => historyReducer(h, { type: "push", plan }), START);
    const plan = projectDocument(historyReducer(history, { type: "undo" }), photo);
    const json = saveSmilePlan(plan);
    expect(json).not.toContain(imported.url);
    expect(plan.records.photo).toEqual({
      name: imported.name,
      sha256: "25f78e071882a695b8ee741623c759cfa785057cb48f5ad5c1200fb40b5d7b85",
      exifOrientation: 6,
      widthPx: 320,
      heightPx: 240,
    });
    expect(plan.face.lines.midline).toEqual({
      frame: "photo", origin: "hand", points: [{ x: 70, y: 113 }, { x: 240, y: 117 }],
    });
    expect(plan.face.mouthOpening?.points[0]).toEqual({ x: 173, y: 147 });
    expect(plan.face.landmarks[0]).toEqual({ id: "right-pupil", frame: "photo", point: { x: 123, y: 165 }, origin: "detected" });
    expect(plan.teeth[11]).toMatchObject({ state: "kept", outline2d: { frame: "face" }, shade: "warm", origin: "hand" });
    const outlined = plan.teeth[11]!.outline2d!.points[0]!;
    const expected = transformPoint2(plan.frames["face<-photo"]!, { x: 171, y: 128 });
    expect(outlined.x).toBeCloseTo(expected.x, 12);
    expect(outlined.y).toBeCloseTo(expected.y, 12);
    expect(plan.history.past[0]?.face.lines.midline?.origin).toBe("proposed");
    expect(plan.history.future[0]?.frames.scale?.mmPerPx).toBe(0.43);
    expect(saveSmilePlan(loadSmilePlan(json))).toBe(json);

    const reopened = { ...imported, url: "blob:reopened" };
    const restored = restoreProjectHistory(loadSmilePlan(json), reopened);
    expect(restored.index).toBe(1);
    expect(restored.entries.map((entry) => entry.photo?.url)).toEqual([reopened.url, reopened.url, reopened.url]);
    expect(restored.entries[0]?.teeth[0]?.origin).toBe("proposed");
    expect(restored.entries[2]?.mmPerPx).toBe(0.43);
    expect(restored.entries[1]).toMatchObject({
      landmarks: [{ id: "right-pupil", point: { x: 75, y: 123 }, origin: "detected" }],
      mouthOpeningOrigin: "hand",
      teeth: [{ fdi: 11, origin: "hand", state: "kept", shade: "warm" }],
    });
    for (const [i, point] of restored.entries[1]!.teeth[0]!.outline.entries()) {
      expect(point.x).toBeCloseTo(designs(imported)[1]!.teeth[0]!.outline[i]!.x, 12);
      expect(point.y).toBeCloseTo(designs(imported)[1]!.teeth[0]!.outline[i]!.y, 12);
    }
  });

  it("rejects edits from a different photo and incompatible browser decode dimensions", async () => {
    const photo = await prepareProjectPhoto(original, imported);
    const entries = designs(imported);
    const other = { ...entries[0]!, photo: { ...imported, url: "blob:unrelated" } };
    expect(() => projectDocument({ entries: [other, entries[1]!], index: 1 }, photo)).toThrow("different original photo");
    await expect(prepareProjectPhoto(original, { ...imported, widthPx: 320, heightPx: 240 })).rejects.toThrow("dimensions differ");
    mockDecode(320, 240);
    const plan = projectDocument({ entries, index: 1 }, photo);
    await expect(openStoredProject(storeEntry(plan))).rejects.toThrow("dimensions differ");
  });

  it("reopens the exact original bytes, rejects altered content, and revokes failed URLs", async () => {
    mockDecode();
    const photo = await prepareProjectPhoto(original, imported);
    const plan = projectDocument({ entries: designs(imported), index: 1 }, photo);
    const loaded = await openStoredProject(storeEntry(plan));
    try {
      expect(loaded.photo.url).not.toBe(imported.url);
      expect(loaded.projectPhoto.original).toBe(original);
      expect(new Uint8Array(await loaded.projectPhoto.original.arrayBuffer())).toEqual(jpeg);
    } finally {
      URL.revokeObjectURL(loaded.photo.url);
    }

    const revoke = vi.spyOn(URL, "revokeObjectURL");
    const changed = new Blob([jpeg, Uint8Array.of(0x42)], { type: "image/jpeg" });
    await expect(openStoredProject(storeEntry(plan, changed))).rejects.toThrow("failed verification");
    expect(revoke).toHaveBeenCalledTimes(1);
  });

  it("keeps case alignment alongside photo-only and source-space tooth revisions", async () => {
    mockDecode();
    const photo = await prepareProjectPhoto(original, imported);
    const scan = await loadScanFile(scanFile, "upper");
    const registration = fitRegistration();
    const [initial] = designs(imported);
    const form = { id: "maxillary-central-incisor-square", version: 1, params: { width: 8, height: 10 } };
    const pose3d = { "source<-tooth": IDENTITY_4, origin: "hand" } as const;
    const photoOnly: ViewPlan = {
      ...initial!, crownFamily: "square", teeth: [{ ...initial!.teeth[0]!, form }],
    };
    const withPose: ViewPlan = {
      ...photoOnly, scan: scan.record, teeth: [{ ...photoOnly.teeth[0]!, pose3d }], scaleApproximate: false,
    };
    const plan = projectDocument({ entries: [photoOnly, withPose], index: 0 }, photo, { scan: scan.record, registration });
    expect(plan.records.scan).toEqual(scan.record);
    expect(plan.history.future[0]).toMatchObject({
      records: { scan: scan.record },
      frames: { scale: { basis: "scan", approximate: false } },
      teeth: { 11: { form, pose3d } },
    });
    expect(plan.history.future[0]?.registration).toBeUndefined();
    expect(plan.registration).toEqual({ pairs: registration.pairs, focalSource: "assumed" });
    expect(() => projectDocument({ entries: [withPose], index: 0 }, photo, {
      scan: { ...scan.record, sha256: "f".repeat(64) },
    })).toThrow("different or missing original scan");

    const saved = { ...storeEntry(loadSmilePlan(saveSmilePlan(plan))), originalScan: scanFile };
    const opened = await openStoredProject(saved);
    try {
      expect(await opened.scan?.original.text()).toBe(obj);
      expect(opened.scan?.mesh.positions).toEqual(scan.mesh.positions);
      expect(opened.registration).toEqual(registration);
      expect(opened.history.index).toBe(0);
      expect(opened.history.entries[0]).toMatchObject({ crownFamily: "square", teeth: [{ form }] });
      expect(opened.history.entries[0]?.scan).toBeUndefined();
      expect(opened.history.entries[1]).toMatchObject({
        scan: scan.record, teeth: [{ form, pose3d }], mmPerPx: withPose.mmPerPx, scaleApproximate: false,
      });
    } finally {
      URL.revokeObjectURL(opened.photo.url);
    }

    const revoke = vi.spyOn(URL, "revokeObjectURL");
    await expect(openStoredProject({ ...saved, originalScan: undefined })).rejects.toThrow("missing its saved scan");
    await expect(openStoredProject({ ...saved, originalScan: new Blob([obj, "\n# edited"]) })).rejects.toThrow("scan failed verification");
    expect(revoke).toHaveBeenCalledTimes(2);
  });

  it("opens a project saved with the five opalescence types of before, each crown with the nearest of the three", async () => {
    mockDecode();
    const photo = await prepareProjectPhoto(original, imported);
    const [initial] = designs(imported);
    const base = initial!.teeth[0]!;
    // 11, 21, 12, 22, 13 with the types 1–5 of before; 23 saved before there was a type at all.
    const fdis = [11, 21, 12, 22, 13, 23];
    const teeth = fdis.map((fdi, i) => ({
      ...base, fdi,
      form: { id: "maxillary-central-incisor-square", version: 1, params: (i < 5 ? { opalescence: 0.6, opalescenceType: i + 1 } : { opalescence: 0.6 }) as Record<string, number> },
    }));
    const plan = projectDocument({ entries: [{ ...initial!, teeth }], index: 0 }, photo);
    const opened = await openStoredProject(storeEntry(loadSmilePlan(saveSmilePlan(plan))));
    try {
      const read = opened.history.entries[0]!.teeth;
      const typeOf = (fdi: number) => opticsOf(readSurfaceCharacter(read.find((t) => t.fdi === fdi)!.form?.params)).opalescenceType;
      // Three mamelons, split, many: the lobes'; the band; the sides; none: the lobes', as a crown no hand set has.
      expect(fdis.map(typeOf)).toEqual([1, 1, 1, 4, 5, 1]);
      expect(read.map((t) => t.form?.params.opalescence)).toEqual(fdis.map(() => 0.6));
    } finally {
      URL.revokeObjectURL(opened.photo.url);
    }
  });

  it("rejects malformed raw matches before saving", async () => {
    const photo = await prepareProjectPhoto(original, imported);
    const { record: scan } = await loadScanFile(scanFile, "upper");
    const registration = fitRegistration();
    const history = { entries: designs(imported), index: 0 };
    const first = registration.pairs[0]!;
    const rest = registration.pairs.slice(1);
    const pairs = [{ ...first, photo: { x: 320, y: 241 } }, ...rest];
    expect(() => projectDocument(history, photo, { scan, registration: { ...registration, pairs } }))
      .toThrow("outside the raw raster");
    expect(() => projectDocument(history, photo, { scan, registration })).not.toThrow();
  });

  it("reopens both original meshes, matched picks, and accepted wax-up placement alongside edit history", async () => {
    mockDecode();
    const { photo, scan, waxup, history, assets } = await waxupCase();
    const registration = fitRegistration();
    const plan = projectDocument(history, photo, { ...assets, registration, waxupRegistration: alignedWaxup });
    const json = saveSmilePlan(plan);
    expect(json).not.toContain("v 25 22 -9");
    expect(plan.records).toMatchObject(assets);
    expect(plan.frames["source<-waxup"]).toEqual(sourceFromWaxup);
    expect(plan.history.past[0]?.records.waxup).toBeUndefined();
    expect(plan.history.future[0]?.frames["source<-waxup"]).toBeUndefined();

    const opened = await openStoredProject({
      ...storeEntry(loadSmilePlan(json)), originalScan: scanFile, originalWaxup: waxupFile,
    });
    try {
      expect(await opened.scan?.original.text()).toBe(obj);
      expect(await opened.waxup?.original.text()).toBe(waxupObj);
      expect(opened.scan?.mesh.positions).toEqual(scan.mesh.positions);
      expect(opened.waxup?.mesh.positions).toEqual(waxup.mesh.positions);
      expect(opened.waxup?.record).toEqual(waxup.record);
      expect(opened.registration).toEqual(registration);
      expect(opened.waxupRegistration).toEqual(alignedWaxup);
      expect(opened.history.index).toBe(1);
      for (const { source, waxup } of opened.waxupRegistration!.pairs) {
        expect(transformPoint3(opened.waxupRegistration!.alignment!["source<-waxup"], waxup)).toEqual(source);
      }
    } finally {
      URL.revokeObjectURL(opened.photo.url);
    }
  });

  it("saves unfinished pairs and distinguishes explicit same-frame placement", async () => {
    mockDecode();
    const { photo, history, assets } = await waxupCase();
    const openWaxup = (waxupRegistration: ProjectWaxupRegistration) => openStoredProject({
      ...storeEntry(loadSmilePlan(saveSmilePlan(projectDocument(history, photo, { ...assets, waxupRegistration })))),
      originalScan: scanFile,
      originalWaxup: waxupFile,
    });
    const pending = { pairs: waxupPairs.slice(0, 2), alignment: null };
    const opened = await openWaxup(pending);
    try {
      expect(opened.waxupRegistration).toEqual(pending);
    } finally {
      URL.revokeObjectURL(opened.photo.url);
    }
    const commonFrame = { pairs: [], alignment: { kind: "same-frame", "source<-waxup": IDENTITY_4 } } as const;
    const aligned = await openWaxup(commonFrame);
    try {
      expect(aligned.waxupRegistration).toEqual(commonFrame);
    } finally {
      URL.revokeObjectURL(aligned.photo.url);
    }
  });

  it("checks original wax-up bytes and both landmark frames when reopening", async () => {
    mockDecode();
    const { photo, history, assets } = await waxupCase();
    const plan = projectDocument(history, photo, assets);
    const saved = { ...storeEntry(plan), originalScan: scanFile, originalWaxup: waxupFile };
    await expect(openStoredProject({ ...saved, originalWaxup: undefined })).rejects.toThrow("missing its saved wax-up");
    await expect(openStoredProject({ ...saved, originalWaxup: new Blob([waxupObj, "\n# edited"]) }))
      .rejects.toThrow("wax-up failed verification");
    const [pair] = waxupPairs;
    for (const [frame, bounds] of [["source", "scan"], ["waxup", "wax-up"]] as const) {
      const pairs = [{ ...pair!, [frame]: { ...pair![frame], z: 50 } }];
      const invalid = projectDocument(history, photo, { ...assets, waxupRegistration: { pairs } });
      await expect(openStoredProject({ ...saved, plan: invalid })).rejects.toThrow(`outside its original ${bounds} bounds`);
    }
  });

  it("rejects a wax-up transform that disagrees with the matched picks or the chosen alignment method", async () => {
    const { photo, history, assets } = await waxupCase();
    expect(() => projectDocument(history, photo, { ...assets, scan: null, waxupRegistration: alignedWaxup }))
      .toThrow("requires both original mesh records");
    expect(() => projectDocument(history, photo, {
      ...assets,
      waxupRegistration: { pairs: [], alignment: { kind: "same-frame", "source<-waxup": sourceFromWaxup } },
    })).toThrow("identity transform");
    expect(() => projectDocument(history, photo, {
      ...assets, waxupRegistration: { ...alignedWaxup, pairs: waxupPairs.slice(0, 2) },
    })).toThrow("requires at least three pairs");
    expect(() => projectDocument(history, photo, {
      ...assets,
      waxupRegistration: {
        pairs: waxupPairs,
        alignment: { kind: "rigid", "source<-waxup": IDENTITY_4, residual: { rmsMm: 0, maxMm: 0 } },
      },
    })).toThrow("does not match its saved alignment diagnostics");
  });
});

it("round-trips hidden functional parameters and tooth locks in every edit-history branch", async () => {
  const prepared = await prepareProjectPhoto(original, imported);
  const history = {
    index: 1,
    entries: designs(imported).map((entry, index) => ({
      ...entry,
      functionalParameters: { "bite.overjet": { targetMm: index + 1, method: "entered" }, "motion.guidance_type": { preset: "custom", teeth: [13, 14] }, excursions: [null, false, index] },
      teeth: entry.teeth.map(tooth => ({ ...tooth, locked: index !== 0 })),
    })),
  };
  const reopened = restoreProjectHistory(loadSmilePlan(saveSmilePlan(projectDocument(history, prepared))), imported);
  expect(reopened.index).toBe(history.index);
  for (const [i, view] of reopened.entries.entries()) {
    expect(view.functionalParameters).toEqual(history.entries[i]!.functionalParameters);
    expect(view.teeth[0]?.locked).toBe(history.entries[i]!.teeth[0]?.locked);
  }
});

it("reopens the original observations, explicit pending treatment FDI, facial yaw and aesthetic targets with their history", async () => {
  const prepared = await prepareProjectPhoto(original, imported);
  const { DEFAULT_AESTHETIC_TARGETS } = await import("../core/aesthetics");
  const plan: ViewPlan = {
    ...designs(imported)[0]!, treatmentFdis:[11,37], headYawRad:0.12,
    landmarks:[{id:"observed-upper-seam",point:{x:101,y:152},origin:"detected"}],
    aestheticTargets:{...DEFAULT_AESTHETIC_TARGETS,redRatio:0.73,widthProfile:"red",edgeOffsetPx:-2.5},
  };
  const next: ViewPlan = {...plan,treatmentFdis:[],aestheticTargets:{...plan.aestheticTargets!,widthProfile:"measured",measuredWidthsPx:{central:40,lateral:27,canine:19}}};
  const raw = projectDocument({index:0,entries:[plan,next]},prepared);
  const reopened = restoreProjectHistory(loadSmilePlan(saveSmilePlan(raw)), imported);
  expect(reopened.entries[0]!.aestheticTargets).toEqual(plan.aestheticTargets);
  expect(reopened.entries[0]!.headYawRad).toBe(0.12);
  expect(reopened.entries[0]!.treatmentFdis).toEqual([11,37]);
  expect(reopened.entries[1]!.aestheticTargets).toEqual(next.aestheticTargets);
  expect(reopened.entries[1]!.treatmentFdis).toEqual([]);
  expect(reopened.entries[0]!.landmarks).toEqual(plan.landmarks);
  expect(() => loadSmilePlan(JSON.stringify({...raw,treatmentFdis:[11,11]}))).toThrow();
  expect(() => loadSmilePlan(JSON.stringify({...raw,treatmentFdis:[49]}))).toThrow();
  expect(() => loadSmilePlan(JSON.stringify({...raw,aestheticTargets:{...raw.aestheticTargets,widthProfile:"measured"}}))).toThrow();
});

it("keeps the real width of 11 as a measurement, the row's size and a golden profile; an older file stays an assumption", async () => {
  const prepared = await prepareProjectPhoto(original, imported);
  const { DEFAULT_AESTHETIC_TARGETS } = await import("../core/aesthetics");
  const base = designs(imported)[0]!;
  const assumed: ViewPlan = { ...base, mmPerPx: 0.05, scaleApproximate: true };
  const measured: ViewPlan = { ...assumed, mmPerPx: 0.052, scaleCalibrated: true,
    aestheticTargets: { ...DEFAULT_AESTHETIC_TARGETS, widthProfile: "golden", rowScale: 1.08 } };
  const raw = projectDocument({ index: 1, entries: [assumed, measured] }, prepared);
  expect(raw.frames.scale).toEqual({ mmPerPx: 0.052, basis: "entered", approximate: true, calibrated: true });
  const reopened = restoreProjectHistory(loadSmilePlan(saveSmilePlan(raw)), imported);
  expect(reopened.entries[0]!.scaleCalibrated).toBeUndefined();
  expect(reopened.entries[1]!.scaleCalibrated).toBe(true);
  expect(reopened.entries[1]!.mmPerPx).toBe(0.052);
  expect(reopened.entries[1]!.aestheticTargets).toMatchObject({ widthProfile: "golden", rowScale: 1.08 });
});
