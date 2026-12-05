import { describe, expect, it } from "vitest";
import { linearToOklab, ownToothOutline, ownToothUsable, readOwnTooth, type OwnToothGuide, type PhotoRaster } from "./ownTeeth";

const W = 160, H = 200;
const GUM = [205, 118, 122] as const, ENAMEL = [228, 214, 186] as const, DARK = [38, 20, 22] as const, STAIN = [150, 105, 60] as const;

/**
 * A canine seen from the front: gum down to y = 40, the tooth between x = 50 and 110 down to its edge
 * (a point at x = 80, y = 170, rising to y = 150 at its sides), the dark of the mouth below and dark
 * slits beside it, the neighbours' enamel beyond the slits.
 */
function canine(options: { stain?: boolean; colour?: readonly [number, number, number] } = {}): PhotoRaster {
  const data = new Uint8ClampedArray(W * H * 4);
  const enamel = options.colour ?? ENAMEL;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const edge = 170 - 20 * Math.abs(x - 80) / 30;
    let c: readonly number[] = DARK;
    if (y < 40) c = GUM;
    else if (x >= 50 && x <= 110 && y <= edge) c = enamel;
    else if ((x < 46 || x > 114) && y < 150) c = ENAMEL;
    if (options.stain && x >= 70 && x <= 90 && y >= 90 && y <= 100) c = STAIN;
    // A fine texture of the enamel's own: a faint stripe every four pixels.
    const tex = c === enamel && x % 4 === 0 ? -6 : 0;
    const i = (y * W + x) * 4;
    data[i] = c[0]! + tex; data[i + 1] = c[1]! + tex; data[i + 2] = c[2]! + tex; data[i + 3] = 255;
  }
  return { data, width: W, height: H, x0: 0, y0: 0, k: 1 };
}

const guide: OwnToothGuide = {
  origin: { x: 80, y: 40 }, u: { x: 0, y: 1 }, v: { x: 1, y: 0 }, length: 130, vMin: -32, vMax: 32,
  contacts: [{ x: 48, y: 100 }, { x: 112, y: 100 }], cusp: { x: 80, y: 170 },
};

const lab = (rgb: readonly number[]) => {
  const lin = rgb.map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  const out = [0, 0, 0];
  linearToOklab(lin[0]!, lin[1]!, lin[2]!, out);
  return out;
};

describe("the person's own tooth", () => {
  it("is read between its neighbours, under the gum and above the mouth", () => {
    const tooth = readOwnTooth(canine(), guide)!;
    expect(tooth).not.toBeNull();
    const at = (x: number) => Math.floor((x - 80 - tooth.v0) / tooth.cell);
    const u = (row: number) => tooth.u0 + (row + 0.5) * tooth.cell;
    // In the middle the enamel runs from the gum (u = 0) to the tip (u = 130), a cell or two inside.
    expect(Math.abs(u(tooth.top[at(80)]!) - 0)).toBeLessThan(4);
    expect(Math.abs(u(tooth.bottom[at(80)]!) - 130)).toBeLessThan(5);
    // Near a side the edge is higher, as the cusp's slope is.
    expect(u(tooth.bottom[at(56)]!)).toBeLessThan(120);
    // Nothing of the neighbours beyond the slits.
    expect(tooth.top[at(40)]).toBe(-1);
    expect(tooth.top[at(120)]).toBe(-1);
    expect(tooth.stats.seen).toBeGreaterThan(0.75);
    expect(tooth.stats.soundShare).toBeGreaterThan(0.95);
    expect(ownToothUsable(tooth)).toEqual({ usable: true, reason: "own" });
  });

  it("does not carry a stain: it is masked and filled from the same tooth's sound enamel", () => {
    const tooth = readOwnTooth(canine({ stain: true }), guide)!;
    const col = Math.floor((80 - 80 - tooth.v0) / tooth.cell), row = Math.floor((95 - 40 - tooth.u0) / tooth.cell);
    const c = row * tooth.cols + col;
    expect(tooth.sound[c]).toBe(0);
    const want = lab(ENAMEL), got = [tooth.lab[3 * c]!, tooth.lab[3 * c + 1]!, tooth.lab[3 * c + 2]!];
    expect(Math.abs(got[0]! - want[0]!)).toBeLessThan(0.03);
    expect(Math.hypot(got[1]! - want[1]!, got[2]! - want[2]!)).toBeLessThan(0.02);
  });

  it("is mirrored beyond its own boundary: the grid under the gum and in the mouth holds enamel", () => {
    const tooth = readOwnTooth(canine(), guide)!;
    const want = lab(ENAMEL)[0]!;
    for (const [i, j] of [[Math.floor(tooth.cols / 2), 1], [Math.floor(tooth.cols / 2), tooth.rows - 2], [1, Math.floor(tooth.rows / 2)]]) {
      expect(Math.abs(tooth.lab[3 * (j! * tooth.cols + i!)]! - want)).toBeLessThan(0.05);
    }
  });

  it("is not used when it is grey, much darker than its twin and the front teeth, or hardly seen", () => {
    const ref = readOwnTooth(canine(), guide);
    expect(ownToothUsable(readOwnTooth(canine({ colour: [120, 120, 122] }), guide), ref).usable).toBe(false);
    const dark = readOwnTooth(canine({ colour: [150, 132, 105] }), guide);
    expect(ownToothUsable(dark, ref, ref)).toEqual({ usable: false, reason: "darker than the front teeth" });
    // The same colour on both canines is their own colour, not a dead tooth.
    expect(ownToothUsable(dark, ref, dark).usable).toBe(true);
    // A guide twice as wide as the tooth: too little of the expected crown is seen.
    const wide = readOwnTooth(canine(), { ...guide, length: 300, contacts: undefined, vMin: -60, vMax: 60 });
    expect(ownToothUsable(wide, ref).usable).toBe(false);
    expect(ownToothUsable(null).reason).toBe("not read");
  });

  it("gives the tooth's own outline from the reading of the row, the zenith first and the mesial side next", () => {
    const marks = [
      { id: "observed-retracted-fdi-13-left", point: { x: 48, y: 100 } },
      { id: "observed-retracted-fdi-13-right", point: { x: 112, y: 100 } },
      { id: "observed-retracted-fdi-13-cervical", point: { x: 80, y: 40 } },
      { id: "observed-retracted-fdi-13-cusp", point: { x: 80, y: 170 } },
    ];
    const own = ownToothOutline(canine(), marks, 13)!;
    expect(own.verdict.usable).toBe(true);
    const xs = own.outline.map((p) => p.x), ys = own.outline.map((p) => p.y);
    // Within the tooth (x 50–110, y 40–170), a cell or two inside.
    expect(Math.min(...xs)).toBeGreaterThan(48); expect(Math.max(...xs)).toBeLessThan(112);
    expect(Math.min(...ys)).toBeGreaterThan(38); expect(Math.max(...ys)).toBeLessThan(172);
    expect(Math.abs(own.tip.x - 80)).toBeLessThan(6);
    expect(own.tip.y).toBeGreaterThan(160);
    // A right canine's mesial side is the photo's right: the second point lies right of the zenith or below it.
    expect(own.mesialContact.x).toBeGreaterThan(own.distalContact.x);
    expect(own.outline[0]).toEqual(own.zenith);
    expect(ownToothOutline(canine(), marks, 23)).toBeNull();
  });

  it("is read the same from the photograph at another scale or crop: the verdict is a function of the photograph and the marks", () => {
    const full = canine({ stain: true });
    // The same photograph at half its size, and a crop of it with another origin.
    const half = new Uint8ClampedArray((W / 2) * (H / 2) * 4);
    for (let y = 0; y < H / 2; y++) for (let x = 0; x < W / 2; x++) for (let c = 0; c < 4; c++) {
      let sum = 0;
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) sum += full.data[((2 * y + dy!) * W + 2 * x + dx!) * 4 + c]!;
      half[(y * (W / 2) + x) * 4 + c] = Math.round(sum / 4);
    }
    const crop = new Uint8ClampedArray(140 * 190 * 4);
    for (let y = 0; y < 190; y++) for (let x = 0; x < 140; x++) for (let c = 0; c < 4; c++) crop[(y * 140 + x) * 4 + c] = full.data[((y + 5) * W + x + 10) * 4 + c]!;
    const a = readOwnTooth(full, guide)!, b = readOwnTooth({ data: half, width: W / 2, height: H / 2, x0: 0, y0: 0, k: 0.5 }, guide)!, c = readOwnTooth({ data: crop, width: 140, height: 190, x0: 10, y0: 5, k: 1 }, guide)!;
    expect([b.cols, b.rows, c.cols, c.rows]).toEqual([a.cols, a.rows, a.cols, a.rows]);
    expect(Array.from(c.top)).toEqual(Array.from(a.top));
    expect(c.stats).toEqual(a.stats);
    expect(Math.abs(b.stats.seen - a.stats.seen)).toBeLessThan(0.05);
    expect(ownToothUsable(b).usable).toBe(ownToothUsable(a).usable);
  });
});
