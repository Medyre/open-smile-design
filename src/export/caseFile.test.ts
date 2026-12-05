import { describe, expect, it } from "vitest";
import { createSmilePlan, loadSmilePlan } from "../core/plan";
import { buildLabCaseArchive, CASE_FILE_SCHEMA } from "./caseFile";
import { readZip } from "./zipArchive";

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);

describe("lab case archive", () => {
  it("packs smile-plan.json, original assets, STL, presentation, lab sheet, and manifest", async () => {
    const plan = createSmilePlan({
      photo: { name: "smile-portrait.jpg", sha256: HASH_A, widthPx: 1200, heightPx: 900, exifOrientation: 1 },
      scan: { name: "upper-arch.stl", sha256: HASH_B, unit: "mm", jaw: "upper" },
    });

    const photoBytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
    const scanBytes = Uint8Array.from([10, 20, 30, 40, 50]);
    const crownsStl = Uint8Array.from([83, 84, 76, 1, 2, 3]);
    const pngBytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]);

    const zip = await buildLabCaseArchive({
      name: "Upper Anterior Proposal",
      plan,
      photoOriginal: photoBytes,
      scanOriginal: scanBytes,
      crownsStl,
      comparisonPngBytes: pngBytes,
      presentationHtml: "<!doctype html><html><body>Presentation</body></html>",
    }, new Date("2026-11-26T12:00:00Z"));

    const files = await readZip(zip);
    expect(files.has("manifest.json")).toBe(true);
    expect(files.has("smile-plan.json")).toBe(true);
    expect(files.has("photo/smile-portrait.jpg")).toBe(true);
    expect(files.has("scan/upper-arch.stl")).toBe(true);
    expect(files.has("export/smile-crowns.stl")).toBe(true);
    expect(files.has("export/smile-comparison.png")).toBe(true);
    expect(files.has("presentation.html")).toBe(true);
    expect(files.has("design-sheet.html")).toBe(true);

    const decoder = new TextDecoder();
    const manifest = JSON.parse(decoder.decode(files.get("manifest.json")!));
    expect(manifest.schema).toBe(CASE_FILE_SCHEMA);
    expect(manifest.name).toBe("Upper Anterior Proposal");
    expect(manifest.photo).toBe("photo/smile-portrait.jpg");
    expect(manifest.scan).toBe("scan/upper-arch.stl");

    const restoredPlan = loadSmilePlan(decoder.decode(files.get("smile-plan.json")!));
    expect(restoredPlan.records.photo.sha256).toBe(HASH_A);
    expect(restoredPlan.records.scan?.sha256).toBe(HASH_B);

    const labSheet = decoder.decode(files.get("design-sheet.html")!);
    expect(labSheet).toContain("Upper Anterior Proposal");
    expect(labSheet).toContain("upper-arch.stl");
    expect(labSheet).toContain("export/smile-crowns.stl");
    expect(labSheet).not.toMatch(/https?:\/\//i);
  });
});
