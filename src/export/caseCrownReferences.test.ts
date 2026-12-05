import { expect, it } from "vitest";
import { IDENTITY_3, IDENTITY_4 } from "../core/frames";
import { createSmilePlan, saveSmilePlan, type PlanTooth } from "../core/plan";
import { exportCrownReferences } from "./caseCrownReferences";

it("keeps poses and edits recoverable while replacing the private key throughout case history", async () => {
  const deviceId = `user-crown-${"a".repeat(64)}`;
  const { schema, records, frames, face } = createSmilePlan({
    photo: { name: "fixture.png", sha256: "b".repeat(64), widthPx: 100, heightPx: 100, exifOrientation: 1 },
    scan: { name: "arch.stl", sha256: "d".repeat(64), unit: "mm", jaw: "upper" },
  });
  const tooth: PlanTooth = { state: "designed", origin: "hand", shade: "light", pose3d: { "source<-tooth": IDENTITY_4 },
    outline2d: { frame: "face", points: [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: -1, y: 1 }] },
    form: { version: 1, id: deviceId, params: { widthMm: 8, lengthMm: 10, depthMm: 6 } } };
  const snapshot = { records, frames: { ...frames, "face<-photo": IDENTITY_3 }, face, teeth: { 11: tooth } };
  const original = { schema, ...snapshot, history: { past: [snapshot], future: [snapshot] } };
  const safe = await exportCrownReferences(original);
  const form = safe.teeth[11]!.form!;
  expect(form.id).toMatch(/^case-crown-[a-f0-9]{64}$/);
  expect(saveSmilePlan(safe)).not.toContain(deviceId);
  for (const version of [safe, ...safe.history.past, ...safe.history.future]) {
    expect(version.teeth[11]).toEqual({ ...tooth, form: { ...tooth.form, id: form.id } });
  }
  expect(original.teeth[11].form!.id).toBe(deviceId);
  const other = await exportCrownReferences({ ...original, records: { photo: { ...original.records.photo, sha256: "c".repeat(64) } } });
  expect(other.teeth[11]!.form!.id).not.toBe(form.id);
});
