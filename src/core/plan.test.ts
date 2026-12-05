import { describe, expect, it } from "vitest";
import {
  createFaceFromUprightPhoto,
  IDENTITY_3,
  IDENTITY_4,
  multiplyMatrix3,
  type PhotoCamera,
} from "./frames";
import {
  createSmilePlan,
  loadSmilePlan,
  saveSmilePlan,
  SmilePlanError,
  validateSmilePlan,
  type PhotoRecord,
  type PlanSnapshot,
  type PlanTooth,
  type ScanRecord,
} from "./plan";
import { commitRevision, redoRevision, snapshotOf, undoRevision } from "./revisions";

const photo: PhotoRecord = {
  name: "test-smile.jpeg",
  sha256: "a".repeat(64),
  widthPx: 400,
  heightPx: 250,
  exifOrientation: 7,
};

const scan: ScanRecord = {
  name: "test-arch.stl",
  sha256: "b".repeat(64),
  unit: "mm",
  jaw: "upper",
};

const camera: PhotoCamera = {
  intrinsics: [600, 0, 20, 0, 610, 31, 0, 0, 1],
  extrinsics: { "camera<-source": [0, -1, 0, 9, 1, 0, 0, 8, 0, 0, 1, 100, 0, 0, 0, 1] },
  residual: { px: 0.8, mm: 0.3 },
};

const points = [{ x: 12, y: 10 }, { x: 6, y: 18 }, { x: 17, y: 26 }];
const tooth: PlanTooth = {
  state: "designed",
  outline2d: { frame: "face", points },
  form: { id: "test-ovoid", version: 1, params: { width: 8, height: 10 } },
  pose3d: { "source<-tooth": [1, 0, 0, -2, 0, 1, 0, -4, 0, 0, 1, 6, 0, 0, 0, 1] },
  shade: "natural",
  origin: "hand",
};

function editedPlan() {
  const start = createSmilePlan({ photo });
  const calibrated = multiplyMatrix3(
    createFaceFromUprightPhoto({ x: 120, y: 100 }, { x: 4, y: 3 }, 0.25),
    start.frames["upright<-photo"],
  );
  const edit: PlanSnapshot = {
    records: { photo, scan },
    frames: {
      ...start.frames,
      "face<-photo": calibrated,
      "photo<-source": camera,
      scale: { basis: "scan", approximate: false, mmPerPx: 0.25 },
    },
    face: {
      landmarks: [{ frame: "photo", origin: "hand", point: points[0]!, id: "right-pupil" }],
      lines: { midline: { frame: "photo", origin: "hand", points: points.slice(0, 2) } },
      mouthOpening: { frame: "photo", points, origin: "detected" },
    },
    teeth: { 11: tooth, 21: { state: "missing", outline2d: null, shade: null, origin: "hand" } },
  };
  return commitRevision(start, edit);
}

describe("smile-plan/1", () => {
  it("starts a photo plan with its raw coordinates and an uncalibrated workspace", () => {
    const plan = createSmilePlan({ photo });
    expect(plan.schema).toBe("smile-plan/1");
    expect(plan.records.photo).toEqual(photo);
    expect(plan.frames["upright<-photo"]).toEqual([0, -1, 250, -1, 0, 400, 0, 0, 1]);
    expect(plan.frames["face<-photo"]).toBeNull();
    expect(plan.frames.scale).toBeNull();
    expect(plan.history).toEqual({ past: [], future: [] });
    expect(loadSmilePlan(saveSmilePlan(plan))).toEqual(plan);
  });

  it("retains camera, frame, tooth and revision data on a byte-stable round trip", () => {
    const plan = undoRevision(editedPlan());
    const saved = saveSmilePlan(plan);
    const loaded = loadSmilePlan(saved);
    expect(loaded).toEqual(plan);
    expect(saveSmilePlan(loaded)).toBe(saved);
    const redone = redoRevision(loaded);
    expect(redone.frames["photo<-source"]).toEqual(camera);
    expect(redone.teeth[11]).toEqual(tooth);
    expect(redone.face.lines.midline?.origin).toBe("hand");
  });

  it("writes identical JSON for reordered values", () => {
    const plan = editedPlan();
    const reordered = {
      ...plan,
      frames: {
        "face<-photo": plan.frames["face<-photo"],
        scale: plan.frames.scale,
        "photo<-source": camera,
        "upright<-photo": plan.frames["upright<-photo"],
      },
    };
    expect(saveSmilePlan(reordered)).toBe(saveSmilePlan(plan));
  });

  it("accepts pixel-sized facial outlines before calibration", () => {
    const plan = createSmilePlan({ photo });
    const outline2d = { frame: "face", points } as const;
    const proposal = commitRevision(plan, {
      ...plan,
      frames: { ...plan.frames, "face<-photo": plan.frames["upright<-photo"] },
      teeth: { 11: { state: "designed", outline2d, shade: null, origin: "proposed" } },
    });
    expect(loadSmilePlan(saveSmilePlan(proposal)).teeth[11]?.outline2d).toEqual(outline2d);
  });

  it("rejects invalid JSON, missing version and future versions", () => {
    expect(() => loadSmilePlan("{")).toThrowError(SmilePlanError);
    expect(() => loadSmilePlan("null")).toThrow("/schema");
    expect(() => loadSmilePlan('{"schema":"smile-plan/2"}')).toThrow("/schema");
  });

  it("rejects paths, file URLs, embedded record data and malformed hashes", () => {
    const plan = createSmilePlan({ photo });
    for (const name of ["../smile.jpg", "C:\\smile.jpg", "https://example.invalid/smile.jpg", "blob:identifier", "data:image/jpeg", "  "]) {
      expect(() => validateSmilePlan({ ...plan, records: { photo: { ...photo, name } } })).toThrow("/records/photo/name");
    }
    expect(() => validateSmilePlan({ ...plan, records: { photo: { ...photo, sha256: "a".repeat(63) } } })).toThrow("/records/photo/sha256");
    expect(() => validateSmilePlan({ ...plan, records: { photo: { ...photo, url: "blob:local" } } })).toThrow("/records/photo/url");
    expect(() => validateSmilePlan({ ...plan, records: { photo, scan: { ...scan, content: [0, 1] } } })).toThrow("/records/scan/content");
  });

  it("rejects invalid FDI keys, frames, point counts and nonfinite values", () => {
    const plan = editedPlan();
    expect(() => validateSmilePlan({ ...plan, teeth: { 19: tooth } })).toThrow("/teeth/19");
    expect(() => validateSmilePlan({
      ...plan, teeth: { 11: { ...tooth, outline2d: { frame: "photo", points } } },
    })).toThrow("/teeth/11/outline2d/frame");
    expect(() => validateSmilePlan({
      ...plan, face: { ...plan.face, mouthOpening: { frame: "photo", origin: "hand", points: [points[0]] } },
    })).toThrow("/face/mouthOpening");
    expect(() => validateSmilePlan({
      ...plan, face: { ...plan.face, landmarks: [{ ...plan.face.landmarks[0], point: { x: Infinity, y: 2 } }] },
    })).toThrow("/face/landmarks/0/point/x");
    expect(() => validateSmilePlan({
      ...plan, face: { ...plan.face, landmarks: [...plan.face.landmarks, ...plan.face.landmarks] },
    })).toThrow("/face/landmarks/1/id");
  });

  it("rejects inconsistent EXIF, similarity and 3D transforms", () => {
    const plan = editedPlan();
    expect(() => validateSmilePlan({
      ...plan, frames: { ...plan.frames, "upright<-photo": IDENTITY_3 },
    })).toThrow("/frames/upright<-photo");
    expect(() => validateSmilePlan({
      ...plan, frames: { ...plan.frames, "face<-photo": IDENTITY_3 },
    })).toThrow("/frames/face<-photo");
    expect(() => validateSmilePlan({
      ...plan,
      frames: {
        ...plan.frames,
        "photo<-source": { ...camera, intrinsics: [-600, 0, 20, 0, 610, 31, 0, 0, 1] },
      },
    })).toThrow("/frames/photo<-source/intrinsics");
    expect(() => validateSmilePlan({
      ...plan,
      teeth: {
        11: { ...tooth, pose3d: { "source<-tooth": [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] } },
      },
    })).toThrow("/teeth/11/pose3d/source<-tooth");
  });

  it("requires the records and transforms referenced by derived design data", () => {
    const plan = editedPlan();
    expect(() => validateSmilePlan({ ...plan, records: { photo } })).toThrow("/frames/scale/basis");
    expect(() => validateSmilePlan({
      ...plan, frames: { ...plan.frames, "face<-photo": null },
    })).toThrow("/teeth/11/outline2d");
    const { form: _form, ...unversioned } = tooth;
    expect(() => validateSmilePlan({ ...plan, teeth: { 11: unversioned } })).toThrow("/teeth/11/pose3d");
    expect(() => validateSmilePlan({
      ...plan,
      frames: { ...plan.frames, scale: { basis: "scan", approximate: true, mmPerPx: 0.25 } },
    })).toThrow("/frames/scale/approximate");
    expect(() => validateSmilePlan({
      ...plan,
      records: { photo },
      frames: { ...plan.frames, scale: { basis: "entered", approximate: true, mmPerPx: 0.25 } },
    })).toThrow("/frames/photo<-source");
  });

  it("checks previous and redo snapshots before they can be restored", () => {
    const plan = undoRevision(editedPlan());
    const invalid = {
      ...plan.history.future[0],
      frames: { ...plan.history.future[0]?.frames, "upright<-photo": IDENTITY_4 },
    };
    expect(() => validateSmilePlan({ ...plan, history: { ...plan.history, future: [invalid] } })).toThrow(
      "/history/future/0/frames/upright<-photo",
    );
  });

  it("validates opposingScan requires a primary scan of the opposite jaw", () => {
    const opposing: ScanRecord = {
      name: "lower-arch.stl",
      sha256: "c".repeat(64),
      unit: "mm",
      jaw: "lower",
    };
    const plan = editedPlan();
    const withOpposing = validateSmilePlan({ ...plan, records: { ...plan.records, opposingScan: opposing } });
    expect(withOpposing.records.opposingScan).toEqual(opposing);
    expect(loadSmilePlan(saveSmilePlan(withOpposing))).toEqual(withOpposing);

    expect(() => validateSmilePlan({
      ...plan,
      records: { ...plan.records, opposingScan: { ...opposing, jaw: "upper" } },
    })).toThrow("/records/opposingScan/jaw");

    const base = createSmilePlan({ photo });
    expect(() => validateSmilePlan({
      ...base,
      records: { photo, opposingScan: opposing },
    })).toThrow("/records/opposingScan");
  });
});

describe("plan revisions", () => {
  it("undoes and redoes a sequence without mutating any of the saved snapshots", () => {
    const first = editedPlan();
    const second = commitRevision(first, { ...first, teeth: { ...first.teeth, 11: { ...tooth, shade: "light" } } });
    const third = commitRevision(second, { ...second, teeth: { ...second.teeth, 11: { ...tooth, shade: "B2" } } });
    const one = undoRevision(third);
    const two = undoRevision(one);
    expect(one.teeth[11]?.shade).toBe("light");
    expect(two.teeth[11]?.shade).toBe("natural");
    expect(redoRevision(redoRevision(two))).toEqual(third);
    expect(third.teeth[11]?.shade).toBe("B2");
    expect(undoRevision(undoRevision(undoRevision(undoRevision(third)))).records.scan).toBeUndefined();
  });

  it("drops redo on a new edit, and preserves history for an unchanged snapshot", () => {
    const edited = editedPlan();
    const undone = undoRevision(edited);
    expect(commitRevision(undone, snapshotOf(undone))).toBe(undone);
    const branch = commitRevision(undone, { ...undone, records: { photo: { ...photo, name: "another.jpeg" } } });
    expect(redoRevision(branch)).toBe(branch);
    expect(branch.history.future).toEqual([]);
    expect(redoRevision(undone)).toEqual(edited);
  });
});
