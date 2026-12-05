import { describe, expect, it, vi } from "vitest";
import { readPhotoSource } from "./photo-source";

/** Header bytes built for these tests. The browser is responsible for decoding the image payload. */
function exif(orientation: number, littleEndian: boolean): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(26);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, littleEndian ? 0x4949 : 0x4d4d);
  view.setUint16(2, 42, littleEndian);
  view.setUint32(4, 8, littleEndian);
  view.setUint16(8, 1, littleEndian);
  view.setUint16(10, 0x0112, littleEndian);
  view.setUint16(12, 3, littleEndian);
  view.setUint32(14, 1, littleEndian);
  view.setUint16(18, orientation, littleEndian);
  return bytes;
}

function jpeg(tiff?: Uint8Array<ArrayBuffer>): Blob {
  // Include an unrelated APP1 before EXIF and put EXIF after the progressive SOF.
  const prefix = Uint8Array.of(
    0xff, 0xd8, 0xff, 0xe1, 0, 6, 0x58, 0x4d, 0x50, 0,
    0xff, 0xc2, 0, 11, 8, 0, 240, 1, 64, 1, 1, 0x11, 0,
  );
  const suffix = Uint8Array.of(0xff, 0xda);
  if (!tiff) return new Blob([prefix, suffix]);
  const app1 = Uint8Array.of(0xff, 0xe1, 0, tiff.length + 8, 0x45, 0x78, 0x69, 0x66, 0, 0);
  return new Blob([prefix, app1, tiff, suffix]);
}

function pngChunk(type: string, data: Uint8Array<ArrayBuffer>): Blob {
  const size = new DataView(new ArrayBuffer(4));
  size.setUint32(0, data.length);
  return new Blob([size, type, data, new Uint8Array(4)]);
}

function webpChunk(type: string, data: Uint8Array<ArrayBuffer>): Blob {
  const size = new DataView(new ArrayBuffer(4));
  size.setUint32(0, data.length, true);
  return new Blob([type, size, data, new Uint8Array(data.length % 2)]);
}

function webp(...chunks: Blob[]): Blob {
  const payload = new Blob(["WEBP", ...chunks]);
  const size = new DataView(new ArrayBuffer(4));
  size.setUint32(0, payload.size, true);
  return new Blob(["RIFF", size, payload]);
}

describe("readPhotoSource", () => {
  const dimensions = { widthPx: 320, heightPx: 240 };

  it.each([true, false])("reads JPEG EXIF without swapping encoded dimensions (little endian %s)", async (littleEndian) => {
    await expect(readPhotoSource(jpeg(exif(6, littleEndian)))).resolves.toEqual({
      mediaType: "image/jpeg", ...dimensions, exifOrientation: 6,
    });
  });

  it("ignores absent or malformed orientation values without losing the JPEG", async () => {
    const badDirectory = exif(8, true);
    new DataView(badDirectory.buffer).setUint32(4, 0xffffffff, true);
    const expected = { mediaType: "image/jpeg", ...dimensions, exifOrientation: 1 };
    for (const file of [jpeg(), jpeg(exif(9, false)), jpeg(badDirectory), jpeg(exif(2, true).slice(0, 11))]) {
      await expect(readPhotoSource(file)).resolves.toEqual(expected);
    }
  });

  it("reads dimensions and eXIf orientation from PNG chunks before IDAT", async () => {
    const signature = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    const ihdr = Uint8Array.of(0, 0, 1, 64, 0, 0, 0, 240, 8, 2, 0, 0, 0);
    const file = new Blob([signature, pngChunk("IHDR", ihdr), pngChunk("eXIf", exif(7, false))]);
    await expect(readPhotoSource(file)).resolves.toEqual({
      mediaType: "image/png", ...dimensions, exifOrientation: 7,
    });
  });

  it("reads both simple WebP frame types", async () => {
    const lossy = Uint8Array.of(0, 0, 0, 0x9d, 0x01, 0x2a, 64, 1, 240, 0);
    const lossless = new DataView(new ArrayBuffer(5));
    lossless.setUint8(0, 0x2f);
    lossless.setUint32(1, 319 | (239 << 14), true);
    const expected = { mediaType: "image/webp", ...dimensions, exifOrientation: 1 };
    await expect(readPhotoSource(webp(webpChunk("VP8 ", lossy)))).resolves.toEqual(expected);
    await expect(readPhotoSource(webp(webpChunk("VP8L", new Uint8Array(lossless.buffer))))).resolves.toEqual(expected);
  });

  it("skips the WebP image payload to read padded trailing EXIF", async () => {
    const canvas = Uint8Array.of(8, 0, 0, 0, 63, 1, 0, 239, 0, 0);
    const payload = new Uint8Array(1024 * 1024 + 1);
    const tiff = new Blob([exif(5, true), Uint8Array.of(0)]);
    const file = webp(
      webpChunk("VP8X", canvas),
      webpChunk("VP8L", payload),
      webpChunk("EXIF", new Uint8Array(await tiff.arrayBuffer())),
    );
    const reads = vi.spyOn(file, "slice");
    await expect(readPhotoSource(file)).resolves.toEqual({
      mediaType: "image/webp", ...dimensions, exifOrientation: 5,
    });
    expect(reads.mock.calls).toHaveLength(2);
    expect(reads.mock.calls[1]?.[0]).toBeGreaterThan(payload.length);
  });

  it("uses bytes instead of the declared MIME type and rejects invalid header bounds", async () => {
    await expect(readPhotoSource(new Blob(["plain text"], { type: "image/jpeg" }))).resolves.toBeNull();
    await expect(readPhotoSource(new Blob([Uint8Array.of(0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff)])))
      .rejects.toThrow("Invalid JPEG segment length");
  });
});
