import { expect, it } from "vitest";
import { invertMatrix3, transformPoint2, type Matrix3 } from "../core/frames";
import { EMPTY_PLAN, type ToothDesign } from "../core/view";
import { reflectedLight, seatPortraitNecks } from "./mouthMask";
import { projectPairedDesign, type PairedPhoto } from "./pairedDesign";
import { NEUTRAL_LIGHTING } from "./photoLight";
import { sameMouthWindow } from "./portraitDetail";

it("requires image agreement beyond the registered crowns, on enough non-uniform pixels", () => {
  const source = new Uint8ClampedArray(80 * 60 * 4);
  for (let i = 0; i < source.length; i += 4) source.set(i < source.length / 2 ?
    [164, 92, 91, 255] : [204, 194, 182, 255], i);
  const detail = source.slice();
  for (let i = 0; i < detail.length; i += 4) detail[i + 1]! += i % 7 - 3;
  expect(sameMouthWindow(source, detail)).toBe(true);
  const heldAway = detail.slice();
  for (let i = 0; i < heldAway.length / 5; i += 4) heldAway.set([124, 48, 72, 255], i);
  expect(sameMouthWindow(source, heldAway)).toBe(false);
  detail.fill(0, 0, detail.length / 4);
  expect(sameMouthWindow(source, detail)).toBe(false);
  source.fill(255);
  expect(sameMouthWindow(source, source)).toBe(false);
});

it("projects the current lip edits by the photograph's own transform only on confirmed details", () => {
  const upper: Matrix3 = [0.49, -0.05, 60, 0.05, 0.49, 20, 0, 0, 1];
  const photo = { url: "", name: "drawing", widthPx: 200, heightPx: 150 };
  const pair: PairedPhoto = { assetId: "detail", upper, lower: null, photo, observations: [], manual: [] };
  const plan = { ...EMPTY_PLAN, photo, mouthOpening: [{ x: 68, y: 49 }, { x: 117, y: 55 }, { x: 90, y: 70 }] };
  expect(projectPairedDesign(plan, pair).detailOpening).toBeUndefined();
  const detail = { ...pair, portraitFromDetail: upper, crease: 2 };
  expect(projectPairedDesign(plan, { ...detail, alone: true }).detailOpening).toBeUndefined();
  expect(projectPairedDesign(EMPTY_PLAN, detail).detailOpening).toBeUndefined();
  const edit = { ...plan, mouthOpeningOrigin: "hand" as const, mouthOpening: plan.mouthOpening.map(p => ({ ...p, y: p.y + 5 })) };
  for (const current of [plan, edit]) {
    const projected = projectPairedDesign(current, detail);
    expect(projected.detailOpening).toEqual(current.mouthOpening.map(p => transformPoint2(invertMatrix3(upper), p)));
    expect(projected.mouthOpening).toEqual([]);
  }
});

it("carries a local reflection and rejects a one-sided edge or saturated yellow", () => {
  const rgb = new Uint8ClampedArray(5 * 5 * 4).fill(160);
  const p = 4 * 12;
  rgb.set([212, 208, 202, 255], p);
  expect(reflectedLight(rgb, p, 5, 1, 180)).toBeGreaterThan(10);
  rgb[p + 2] = 150;
  expect(reflectedLight(rgb, p, 5, 1, 180)).toBe(0);
  for (let i = 0; i < 25; i++) if (i % 5 >= 2) rgb.set([212, 208, 202, 255], i * 4);
  expect(reflectedLight(rgb, p, 5, 1, 180)).toBe(0);
});

const width = 120, height = 80;
const at = (x: number, y: number) => 4 * (y * width + x);
function crown(fdi: number, x: number): ToothDesign {
  return { fdi, origin: "proposed", outline: [[0, 20], [-16, 26], [-20, 46], [-18, 68], [18, 68], [20, 46], [16, 26]]
    .map(([dx, y]) => ({ x: x + dx!, y: y! })) };
}
function seat(fdis = [11, 21], mirror = false) {
  const original = new Uint8ClampedArray(width * height * 4);
  const layer = new Uint8ClampedArray(original.length);
  const mask = new Float32Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = at(x, y);
    original.set(y < 16 ? [187, 115, 124, 255] : [207, 187, 173, 255], p);
    mask[p / 4] = y < 20 ? 0 : y === 20 ? 0.35 : 1;
    if (y > 20 && x >= 22 && x <= 97 && (x <= 57 || x >= 62)) {
      layer.set((x <= 57) !== mirror ? [194, 167, 144, 255] : [225, 209, 192, 255], p);
    }
  }
  const saved = original.slice();
  seatPortraitNecks(original, layer, width, new Int32Array(width).fill(10), new Int32Array(width).fill(74),
    [crown(fdis[0]!, 40), crown(fdis[1]!, 80)], 1, 0, 0,
    { ...NEUTRAL_LIGHTING, hasToothSample: true, hasGumSample: true }, mask);
  expect(original).toEqual(saved);
  return layer;
}

it("backs the soft gap with gum and both proximal colours, without feedback, lip bleed, or a changed crown", () => {
  const layer = seat(), flipped = seat([11, 21], true);
  expect(layer[at(60, 19) + 3]).toBe(0);
  expect(layer[at(60, 20) + 3]).toBeLessThanOrEqual(90);
  const first = at(60, 22);
  expect(layer[first]! - layer[first + 1]!).toBeGreaterThan(45);
  const last = at(60, 37);
  expect(layer[last]!).toBeGreaterThan(165);
  expect(layer[last]! - layer[last + 1]!).toBeLessThan(35);
  expect(layer.slice(at(39, 30), at(39, 30) + 4)).toEqual(new Uint8ClampedArray([194, 167, 144, 255]));
  for (let x = 58; x <= 61; x++) for (let y = 22; y < 42; y++) {
    expect(layer.slice(at(x, y), at(x, y) + 4)).toEqual(flipped.slice(at(119 - x, y), at(119 - x, y) + 4));
  }
  expect(layer[at(60, 60) + 3]).toBe(0);
});

it("never bridges separated members of a sparse selection", () => {
  const layer = seat([12, 22]);
  for (let y = 20; y < 45; y++) expect(layer[at(60, y) + 3]).toBe(0);
});
