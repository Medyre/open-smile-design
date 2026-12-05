import { afterEach, describe, expect, it, vi } from "vitest";
import { transformPoint2 } from "../core/frames";
import { PhotoError, readPhoto } from "./photo";

// Encoded 320×240, EXIF 6. Image decoding is mocked in these import tests.
const bytes = Uint8Array.of(
  0xff, 0xd8,
  0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0,
  0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01,
  3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0,
  0xff, 0xc0, 0, 11, 8, 0, 240, 1, 64, 1, 1, 0x11, 0,
  0xff, 0xda,
);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("readPhoto", () => {
  it("preserves original bytes and makes upright scene coordinates convertible to the file", async () => {
    vi.stubGlobal("Image", class {
      naturalWidth = 240;
      naturalHeight = 320;
      async decode() {}
    });
    const photo = await readPhoto(new File([bytes], "photo.jpg", { type: "application/octet-stream" }));
    try {
      expect(photo).toMatchObject({
        name: "photo.jpg",
        widthPx: 240,
        heightPx: 320,
        source: { mediaType: "image/jpeg", widthPx: 320, heightPx: 240, exifOrientation: 6 },
      });
      const rawPoint = { x: 21.5, y: 50.5 };
      const uprightPoint = transformPoint2(photo.upright["upright<-photo"], rawPoint);
      expect(uprightPoint).toEqual({ x: 189.5, y: 21.5 });
      expect(transformPoint2(photo.upright["photo<-upright"], uprightPoint)).toEqual(rawPoint);
      const original = await (await fetch(photo.url)).blob();
      expect(original.type).toBe("image/jpeg");
      expect(new Uint8Array(await original.arrayBuffer())).toEqual(bytes);
    } finally {
      URL.revokeObjectURL(photo.url);
    }
  });

  it("releases the object URL when the browser cannot decode the image", async () => {
    vi.stubGlobal("Image", class {
      async decode() {
        throw new Error("decode failed");
      }
    });
    const revoke = vi.spyOn(URL, "revokeObjectURL");
    await expect(readPhoto(new File([bytes], "photo.jpg", { type: "image/jpeg" }))).rejects.toBeInstanceOf(PhotoError);
    expect(revoke).toHaveBeenCalledTimes(1);
  });
});
