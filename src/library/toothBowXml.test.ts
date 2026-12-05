import { describe, expect, it } from "vitest";
import { crownLibraryVariants, companionXmlPath, preferredVariantIndex } from "./archiveLayout";
import { parseToothBowXml } from "./toothBowXml";
import { extractLibraryZipText, listLibraryZipMetadata } from "./zip";

const SAMPLE_TOOTHBOW_XML = `<?xml version="1.0" encoding="utf-8"?>
<ToothBow>
  <ModelTooth>
    <Number>11</Number>
    <Position><x>-4.2</x><y>14.0</y><z>0.4</z></Position>
    <AxisOcclusal><x>0</x><y>0.25</y><z>0.96</z></AxisOcclusal>
  </ModelTooth>
  <ModelTooth><Number>12</Number></ModelTooth>
  <ModelTooth><Number>13</Number></ModelTooth>
  <ModelTooth><Number>14</Number></ModelTooth>
  <ModelTooth><Number>15</Number></ModelTooth>
  <ModelTooth><Number>21</Number></ModelTooth>
  <ModelTooth><Number>22</Number></ModelTooth>
  <ModelTooth><Number>23</Number></ModelTooth>
  <ModelTooth><Number>24</Number></ModelTooth>
  <ModelTooth><Number>25</Number></ModelTooth>
</ToothBow>`;

const encoder = new TextEncoder();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function storeZip(entries: readonly (readonly [path: string, text: string])[]): File {
  const local: BlobPart[] = [];
  const central: BlobPart[] = [];
  let offset = 0;
  let cdLen = 0;
  for (const [path, text] of entries) {
    const name = encoder.encode(path);
    const body = encoder.encode(text);
    const crc = crc32(body);

    const lh = new Uint8Array(30 + name.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, body.length, true);
    lv.setUint32(22, body.length, true);
    lv.setUint16(26, name.length, true);
    lh.set(name, 30);
    local.push(lh, body);

    const ch = new Uint8Array(46 + name.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, body.length, true);
    cv.setUint32(24, body.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    ch.set(name, 46);
    central.push(ch);

    offset += lh.length + body.length;
    cdLen += ch.length;
  }
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdLen, true);
  ev.setUint32(16, offset, true);
  return new File([...local, ...central, eocd], "demo-library.zip", { type: "application/zip" });
}

describe("ToothBow XML & local library ergonomics", () => {
  it("parses standard ToothBow XML metadata for automatic orientation and master side", () => {
    const info = parseToothBowXml(SAMPLE_TOOTHBOW_XML);
    expect(info).not.toBeNull();
    expect(info!.hasUpper).toBe(true);
    expect(info!.hasLower).toBe(false);
    expect(info!.bilateral).toBe(true);
    expect(info!.suggestedSide).toBe("right");
    expect(info!.fdiNumbers).toContain(11);
    expect(info!.fdiNumbers).toContain(25);
    expect(info!.suggestedOrientation).toEqual({ incisal: "+z", palatal: "-y", mmPerUnit: 1 });

    expect(parseToothBowXml("<OtherRoot><Item /></OtherRoot>")).toBeNull();
  });

  it("prefers primary upper-arch crown-only (no roots) sets and locates companion XML", () => {
    const variants = crownLibraryVariants([
      "lib/teeth/SyntheticSet/lowerjaw/1.eoff",
      "lib/teeth/SyntheticSet/upperjaw/1-reduced.eoff",
      "lib/teeth/SyntheticSet/upperjaw/1.eoff",
      "lib/teeth/SyntheticSet (no roots)/upperjaw/1.eoff",
      "lib/teeth/SyntheticSet (no roots)/upperjaw/2.eoff",
    ]);
    const preferred = preferredVariantIndex(variants);
    expect(variants[preferred]!.name).toBe("SyntheticSet (no roots) · upper teeth");

    const metaXml = companionXmlPath(
      variants[preferred]!,
      ["lib/metadata/SyntheticSet (no roots)/upperjaw.xml", "lib/metadata/SyntheticSet (no roots)/lowerjaw.xml"],
    );
    expect(metaXml).toBe("lib/metadata/SyntheticSet (no roots)/upperjaw.xml");

    const siblingXml = companionXmlPath(
      variants[preferred]!,
      ["lib/teeth/SyntheticSet (no roots)/upperjaw/upperjaw.xml"],
    );
    expect(siblingXml).toBe("lib/teeth/SyntheticSet (no roots)/upperjaw/upperjaw.xml");
  });

  it("reads XML metadata entries directly from a local ZIP archive", async () => {
    const file = storeZip([
      ["lib/teeth/SyntheticSet/upperjaw/1.eoff", "EOFF"],
      ["lib/metadata/SyntheticSet/upperjaw.xml", SAMPLE_TOOTHBOW_XML],
    ]);
    const meta = await listLibraryZipMetadata(file);
    expect(meta.map((entry) => entry.path)).toEqual(["lib/metadata/SyntheticSet/upperjaw.xml"]);
    const xml = await extractLibraryZipText(file, meta[0]!.path);
    expect(xml).not.toBeNull();
    expect(parseToothBowXml(xml!)?.hasUpper).toBe(true);
  });
});
