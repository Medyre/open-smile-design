import { describe, expect, it, vi } from "vitest";
import { extractLibraryZip, extractLibraryZipEntries, listLibraryZipEntries } from "./zip";

const encoder = new TextEncoder();
const triangle = "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n";
const mesh = "OFF\n3 1 0\n0 0 0\n1 0 0\n0 1 0\n3 0 1 2\n";

type Member = {
  readonly path: string;
  readonly text: string;
  readonly method?: number;
  readonly descriptor?: "signed" | "unsigned";
  readonly encrypted?: boolean;
  readonly size?: number;
  readonly crc?: number;
  readonly localName?: string;
  readonly legacyName?: boolean;
};

function pack(length: number, fill: (u16: (index: number, value: number) => void, u32: (index: number, value: number) => void) => void) {
  const bytes = new Uint8Array(length);
  const view = new DataView(bytes.buffer);
  fill((index, value) => view.setUint16(index, value, true), (index, value) => view.setUint32(index, value, true));
  return bytes;
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

async function deflate(bytes: Uint8Array<ArrayBuffer>) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function zip(members: readonly Member[], comment = "", disk = 0): Promise<Blob> {
  const local: BlobPart[] = [];
  const central: BlobPart[] = [];
  let offset = 0;
  let directoryLength = 0;
  for (const member of members) {
    const encodeName = (path: string) => member.legacyName
      ? Uint8Array.from(Array.from(path, (character) => character === "é" ? 0x82 : character.charCodeAt(0)))
      : encoder.encode(path);
    const name = encodeName(member.path);
    const localName = encodeName(member.localName ?? member.path);
    const original = encoder.encode(member.text);
    const method = member.method ?? 0;
    const data = method === 8 ? await deflate(original) : original;
    const crc = member.crc ?? crc32(original);
    const size = member.size ?? original.length;
    const flags = (member.legacyName ? 0 : 0x0800) | (member.descriptor ? 8 : 0) | (member.encrypted ? 1 : 0);
    const entry = pack(30, (u16, u32) => {
      u32(0, 0x04034b50);
      u16(4, 20);
      u16(6, flags);
      u16(8, method);
      if (!member.descriptor) {
        u32(14, crc);
        u32(18, data.length);
        u32(22, size);
      }
      u16(26, localName.length);
    });
    const descriptor = member.descriptor && pack(member.descriptor === "signed" ? 16 : 12, (_, u32) => {
      const start = member.descriptor === "signed" ? 4 : 0;
      if (start) u32(0, 0x08074b50);
      u32(start, crc);
      u32(start + 4, data.length);
      u32(start + 8, size);
    });
    const directoryEntry = pack(46, (u16, u32) => {
      u32(0, 0x02014b50);
      u16(6, 20);
      u16(8, flags);
      u16(10, method);
      u32(16, crc);
      u32(20, data.length);
      u32(24, size);
      u16(28, name.length);
      u32(42, offset);
    });
    local.push(entry, localName, data);
    if (descriptor) local.push(descriptor);
    central.push(directoryEntry, name);
    offset += entry.length + localName.length + data.length + (descriptor ? descriptor.length : 0);
    directoryLength += directoryEntry.length + name.length;
  }
  const commentBytes = encoder.encode(comment);
  const end = pack(22, (u16, u32) => {
    u32(0, 0x06054b50);
    u16(4, disk);
    u16(8, members.length);
    u16(10, members.length);
    u32(12, directoryLength);
    u32(16, offset);
    u16(20, commentBytes.length);
  });
  return new Blob([...local, ...central, end, commentBytes]);
}

describe("local tooth library ZIP", () => {
  it("lists and extracts stored and deflated meshes without unpacking non-mesh entries", async () => {
    const archive = await zip([
      { path: "ovoid/", text: "" },
      { path: "__MACOSX/ovoid/._11.OBJ", text: "Finder metadata" },
      { path: "ovoid/readme.txt", text: "Information", method: 12 },
      { path: "ovoid/11.OBJ", text: triangle },
      { path: "Teeth/Ovóid/UpperJaw/1.eoff", text: mesh, method: 8, descriptor: "signed" },
      { path: "pontics/1.eoff", text: mesh, method: 8, descriptor: "unsigned" },
    ], "Synthetic ZIP");
    const entries = await listLibraryZipEntries(archive);
    expect(entries).toEqual([
      { path: "ovoid/11.OBJ", size: triangle.length },
      { path: "Teeth/Ovóid/UpperJaw/1.eoff", size: mesh.length },
      { path: "pontics/1.eoff", size: mesh.length },
    ]);
    const selected = await extractLibraryZipEntries(archive, { paths: ["Teeth/Ovóid/UpperJaw/1.eoff"] });
    expect(selected.map(({ path, file }) => [path, file.name])).toEqual([["Teeth/Ovóid/UpperJaw/1.eoff", "1.eoff"]]);
    expect(await selected[0]?.file.text()).toBe(mesh);
    const all = await extractLibraryZip(archive);
    expect(all.map((file) => file.name)).toEqual(["11.OBJ", "1.eoff", "1.eoff"]);
    expect(await Promise.all(all.map((file) => file.text()))).toEqual([triangle, mesh, mesh]);
    await expect(extractLibraryZipEntries(archive, { paths: ["missing.stl"] })).rejects.toThrow("missing");
  });

  it("applies output limits only to the selected members", async () => {
    const archive = await zip([
      { path: "media/complete-arch.stl", size: 13 * 1024 * 1024, text: "unused", method: 8 },
      { path: "teeth/1.obj", text: triangle },
    ]);
    expect(await listLibraryZipEntries(archive)).toHaveLength(2);
    const entries = await extractLibraryZipEntries(archive, { paths: ["teeth/1.obj"] });
    expect(entries.map(({ file }) => file.name)).toEqual(["1.obj"]);
    await expect(extractLibraryZip(archive)).rejects.toThrow("exceeds 12 MiB");
  });

  it("preserves separators and tooth numbers in legacy filenames", async () => {
    const archive = await zip([{ path: "denté/UpperJaw/11.obj", text: triangle, legacyName: true }]);
    const [entry] = await listLibraryZipEntries(archive);
    expect(entry?.path).toBe("denté/UpperJaw/11.obj");
    const [extracted] = await extractLibraryZipEntries(archive, { paths: [entry!.path] });
    expect(extracted?.file.name).toBe("11.obj");
  });

  it("rejects corrupt, overproducing and contradictory selected entries", async () => {
    await expect(extractLibraryZip(await zip([{ path: "11.stl", text: triangle, crc: 123 }])))
      .rejects.toThrow("failed verification");
    await expect(extractLibraryZip(await zip([{ path: "11.obj", text: triangle.repeat(1_000), method: 8, size: 128 }])))
      .rejects.toThrow("incomplete or malformed");
    await expect(extractLibraryZip(await zip([{ path: "11.obj", localName: "21.obj", text: triangle }])))
      .rejects.toThrow("incomplete or malformed");
    const fixture = await zip([{ path: "11.ply", text: triangle }]);
    await expect(extractLibraryZip(fixture.slice(0, fixture.size - 1))).rejects.toThrow("incomplete or malformed");
  });

  it("rejects unsafe paths and unsupported archive structures", async () => {
    for (const path of ["../11.stl", "/11.stl", "C:/11.stl", "teeth\\11.stl", "teeth/../../11.stl"]) {
      await expect(listLibraryZipEntries(await zip([{ path, text: triangle }]))).rejects.toThrow("unsafe path");
    }
    await expect(listLibraryZipEntries(await zip([{ path: "11.stl", text: triangle, encrypted: true }]))).rejects.toThrow("Encrypted");
    await expect(extractLibraryZip(await zip([{ path: "11.stl", text: triangle, method: 12 }]))).rejects.toThrow("unsupported compression");
    await expect(listLibraryZipEntries(await zip([], "", 1))).rejects.toThrow("Multi-volume");
    await expect(listLibraryZipEntries(await zip([{ path: "11.stl", text: triangle, size: 0xffffffff }]))).rejects.toThrow("ZIP64");
  });

  it("honors cancellation before reading and during a deflated mesh", async () => {
    const text = triangle.repeat(1_000);
    const archive = await zip([{ path: "11.stl", text, method: 8 }]);
    const compressedSize = (await deflate(encoder.encode(text))).byteLength;
    const controller = new AbortController();
    const read = Blob.prototype.arrayBuffer;
    const spy = vi.spyOn(Blob.prototype, "arrayBuffer").mockImplementation(function (this: Blob) {
      if (this.size === compressedSize) controller.abort();
      return read.call(this);
    });
    try {
      await expect(extractLibraryZip(archive, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
      await expect(listLibraryZipEntries(archive, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    } finally {
      spy.mockRestore();
    }
  });
});
