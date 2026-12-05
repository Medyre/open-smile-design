import { describe, expect, it } from "vitest";
import { crc32, createZip, createZipBlob, MAX_ARCHIVE_BYTES, readZip } from "./zipArchive";

describe("zipArchive", () => {
  it("round-trips UTF-8 text and binary entries with exact bytes and CRC32", async () => {
    const binary = Uint8Array.from([0, 1, 2, 127, 128, 254, 255, 42, 99]);
    const json = JSON.stringify({ schema: "smile-plan/1", note: "Übung · зуб" });
    const archive = createZip([
      { path: "smile-plan.json", data: json },
      { path: "export/smile-crowns.stl", data: binary },
      { path: "photo/smile-front.jpg", data: new Uint8Array(0) },
    ]);

    const files = await readZip(archive);
    expect(Array.from(files.keys())).toEqual([
      "smile-plan.json",
      "export/smile-crowns.stl",
      "photo/smile-front.jpg",
    ]);
    expect(new TextDecoder().decode(files.get("smile-plan.json")!)).toBe(json);
    expect(Array.from(files.get("export/smile-crowns.stl")!)).toEqual(Array.from(binary));
    expect(files.get("photo/smile-front.jpg")!.byteLength).toBe(0);
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });

  it("opens a Blob work archive larger than 256 MB via slice reads", async () => {
    const MiB = 1024 * 1024;
    const scanA = new Uint8Array(140 * MiB);
    scanA[0] = 0x11;
    scanA[scanA.byteLength - 1] = 0x22;
    const scanB = new Uint8Array(130 * MiB);
    scanB[0] = 0x33;
    scanB[scanB.byteLength - 1] = 0x44;
    const manifest = JSON.stringify({ schema: "open-smile-design/1", large: true });

    const blob = createZipBlob([
      { path: "files/1-upper.stl", data: scanA },
      { path: "files/2-lower.stl", data: scanB },
      { path: "open-smile-design.json", data: manifest },
    ]);
    expect(blob.size).toBeGreaterThan(256 * MiB);
    expect(blob.size).toBeLessThan(MAX_ARCHIVE_BYTES);

    const files = await readZip(blob);
    expect(files.get("files/1-upper.stl")!.byteLength).toBe(140 * MiB);
    expect(files.get("files/1-upper.stl")![0]).toBe(0x11);
    expect(files.get("files/1-upper.stl")![140 * MiB - 1]).toBe(0x22);
    expect(files.get("files/2-lower.stl")!.byteLength).toBe(130 * MiB);
    expect(files.get("files/2-lower.stl")![0]).toBe(0x33);
    expect(files.get("files/2-lower.stl")![130 * MiB - 1]).toBe(0x44);
    expect(new TextDecoder().decode(files.get("open-smile-design.json")!)).toBe(manifest);
  // A quarter of a gigabyte is written and read back: slower than the default five seconds on a busy machine.
  }, 30_000);

  it("detects corrupted archive bytes via CRC32 verification", async () => {
    const archive = createZip([{ path: "smile-plan.json", data: "{\"ok\":true}" }]);
    // Flip a byte inside the payload
    archive[48] = archive[48]! ^ 0xff;
    await expect(readZip(archive)).rejects.toThrow(/checksum/i);
  });

  it("rejects unsafe traversal paths and duplicate entries", () => {
    expect(() => createZip([{ path: "../escape.json", data: "x" }])).toThrow(/unsafe/i);
    expect(() => createZip([{ path: "/abs.json", data: "x" }])).toThrow(/invalid/i);
    expect(() => createZip([
      { path: "a.txt", data: "1" },
      { path: "a.txt", data: "2" },
    ])).toThrow(/duplicate/i);
  });
});
