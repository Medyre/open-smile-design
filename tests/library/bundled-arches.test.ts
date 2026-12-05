import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { isCrownFdi } from "../../src/teeth";
import { CROWN_FDIS } from "../../src/teeth/parameters";
import {
  loadNaturalLibraryFromBuffers,
  resetNaturalLibraryCache,
  naturalCrownForm,
  type NaturalLibraryMetadata,
} from "../../src/library/naturalLibrary";

it("reads each bundled left upper and lower crown through seven and mirrors only within the same jaw", () => {
  const base = new URL("../../public/libraries/natural/", import.meta.url);
  const meta = JSON.parse(readFileSync(new URL("library.json", base), "utf8")) as NaturalLibraryMetadata;
  const bytes: Record<number, ArrayBuffer> = {};
  for (const fdi of CROWN_FDIS.filter((n) => n >= 21 && n < 40)) {
    const buf = readFileSync(new URL(meta.teeth[fdi]!.file, base));
    bytes[fdi] = Uint8Array.from(buf).buffer;
  }
  try {
    loadNaturalLibraryFromBuffers(meta, bytes);
    for (const fdi of Object.keys(bytes).map(Number)) {
      const twin = fdi < 30 ? fdi - 10 : fdi + 10;
      if (!isCrownFdi(fdi) || !isCrownFdi(twin)) throw new Error("Unexpected FDI");
      const crown = naturalCrownForm(fdi)!,
        mirror = naturalCrownForm(twin)!;
      expect(crown.triangles).toHaveLength(meta.teeth[fdi]!.faces);
      expect(crown.parameters.widthMm).toBeGreaterThan(4);
      expect(
        crown.vertices.every(
          ([x, y, z], i) =>
            mirror.vertices[i]![0] === -x && mirror.vertices[i]![1] === y && mirror.vertices[i]![2] === z,
        ),
      ).toBe(true);
      expect(crown.outline[0]!.y).toBeLessThan(crown.parameters.lengthMm * 0.2);
    }
    expect(naturalCrownForm(36)!.parameters).not.toEqual(naturalCrownForm(26)!.parameters);
  } finally {
    resetNaturalLibraryCache();
  }
});
