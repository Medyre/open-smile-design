import { describe, expect, it } from "vitest";
import { blockGrid, blockiness, quantiseBlock, quantiseLikePhoto, readJpegQuantisation } from "./jpegTables";

/** The header of a JPEG: SOI, one DQT (8-bit, table 0, steps in zigzag order), APP1 EXIF with an orientation, SOF0 of one component, EOI. */
function header(steps: (k: number) => number, w: number, h: number, orientation?: number): Uint8Array {
  const out: number[] = [0xff, 0xd8];
  if (orientation) {
    // "Exif\0\0", TIFF little-endian, IFD0 at 8 with one entry: 0x0112 SHORT 1 = orientation.
    const tiff = [0x49, 0x49, 0x2a, 0x00, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0, 0, 0, 0, 0];
    const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
    out.push(0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255, ...body);
  }
  out.push(0xff, 0xdb, 0, 67, 0x00, ...Array.from({ length: 64 }, (_, k) => steps(k)));
  out.push(0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0);
  out.push(0xff, 0xd9);
  return Uint8Array.from(out);
}

describe("a photo's JPEG quantisation", () => {
  it("reads the luminance table in natural order, the size and the orientation", () => {
    const q = readJpegQuantisation(header((k) => k + 1, 640, 480, 6))!;
    expect(q.storedW).toBe(640);
    expect(q.storedH).toBe(480);
    expect(q.orientation).toBe(6);
    // Zigzag index 2 is natural index 8 (the first vertical frequency).
    expect(q.luma[0]).toBe(1);
    expect(q.luma[1]).toBe(2);
    expect(q.luma[8]).toBe(3);
    expect(q.luma[63]).toBe(64);
  });

  it("is nothing for a file that is not a JPEG", () => {
    expect(readJpegQuantisation(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]))).toBeNull();
  });

  it("puts the blocks where the upright photo has them", () => {
    const base = { luma: new Float32Array(64), storedW: 645, storedH: 483 };
    expect(blockGrid({ ...base, orientation: 1 })).toEqual({ phaseX: 0, phaseY: 0, transposed: false });
    // Turned a quarter clockwise: the upright x runs backwards along the stored height.
    expect(blockGrid({ ...base, orientation: 6 })).toEqual({ phaseX: 483 % 8, phaseY: 0, transposed: true });
    expect(blockGrid({ ...base, orientation: 3 })).toEqual({ phaseX: 645 % 8, phaseY: 483 % 8, transposed: false });
  });

  it("leaves a block alone under fine steps and flattens it under coarse ones", () => {
    const ramp = Float32Array.from({ length: 64 }, (_, k) => 120 + (k & 7) * 2 + (k >> 3));
    const fine = Float32Array.from(ramp);
    quantiseBlock(fine, new Float32Array(64).fill(1));
    for (let k = 0; k < 64; k++) expect(Math.abs(fine[k]! - ramp[k]!)).toBeLessThan(0.6);
    const coarse = Float32Array.from(ramp);
    quantiseBlock(coarse, new Float32Array(64).fill(200));
    const spread = Math.max(...coarse) - Math.min(...coarse);
    expect(spread).toBeLessThan(1e-3);
  });
});

describe("a crown through the photo's quantisation", () => {
  const w = 64, h = 32;
  // A smooth photo, lightly sloped, each 8 × 8 block quantised coarsely: its blocks show.
  const photo = () => {
    const rgba = new Uint8ClampedArray(w * h * 4);
    const table = new Float32Array(64).fill(40);
    const block = new Float32Array(64);
    for (let by = 0; by < h; by += 8) for (let bx = 0; bx < w; bx += 8) {
      for (let k = 0; k < 64; k++) block[k] = 100 + (bx + (k & 7)) * 1.2 + (by + (k >> 3)) * 0.8;
      quantiseBlock(block, table);
      for (let k = 0; k < 64; k++) {
        const p = ((by + (k >> 3)) * w + bx + (k & 7)) * 4;
        rgba[p] = rgba[p + 1] = rgba[p + 2] = block[k]!; rgba[p + 3] = 255;
      }
    }
    return { rgba, table };
  };
  // A crown drawn clean over the middle, a smooth slope of its own.
  const crown = () => {
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 16; x < 48; x++) {
      const p = (y * w + x) * 4;
      rgba[p] = rgba[p + 1] = rgba[p + 2] = 170 + x * 0.9 + y * 0.6; rgba[p + 3] = 255;
    }
    return rgba;
  };
  const onCrown = (x: number, y: number) => x >= 16 && x < 48 && y >= 0 && y < h;

  it("shows the photo's blocks on a crown drawn clean, where the photo shows them", () => {
    const { rgba, table } = photo();
    expect(blockiness(rgba, w, h, () => true)!).toBeGreaterThan(1.5);
    const layer = crown();
    expect(blockiness(layer, w, h, onCrown)!).toBeLessThan(1.2);
    quantiseLikePhoto(layer, rgba, w, h, { luma: table, orientation: 1, storedW: w, storedH: h }, 1, 0, 0);
    expect(blockiness(layer, w, h, onCrown)!).toBeGreaterThan(1.5);
    // Nothing outside the crown is touched.
    expect(layer[0]).toBe(0);
  });

  it("changes nothing under a light compression", () => {
    const { rgba } = photo();
    const layer = crown(), before = Uint8ClampedArray.from(layer);
    quantiseLikePhoto(layer, rgba, w, h, { luma: new Float32Array(64).fill(2), orientation: 1, storedW: w, storedH: h }, 1, 0, 0);
    let worst = 0;
    for (let i = 0; i < layer.length; i++) worst = Math.max(worst, Math.abs(layer[i]! - before[i]!));
    expect(worst).toBe(0);
  });
});
