import { describe, expect, it } from "vitest";
import {
  addPhotoGrain,
  archLight,
  corridorColour,
  corridorShade,
  applyPhotoIlluminationTransfer,
  applyRetractedCervicalAdaptation,
  closeContacts,
  computeRefinedLipBounds,
  shapeJoints,
  degradeLikePhoto,
} from "./photoComposite";
import { estimateFineNoise } from "./photoLight";

function makeRectMouth(rw: number, rh: number, x0: number, x1: number, y0: number, y1: number) {
  const inside = new Uint8Array(rw * rh);
  const colTop = new Int32Array(rw).fill(-1);
  const colBottom = new Int32Array(rw);
  for (let x = x0; x <= x1; x++) {
    colTop[x] = y0;
    colBottom[x] = y1;
    for (let y = y0; y <= y1; y++) inside[y * rw + x] = 1;
  }
  return { inside, colTop, colBottom };
}

function fillPixel(buf: Uint8ClampedArray, idx: number, r: number, g: number, b: number, a = 255) {
  const p = idx * 4;
  buf[p] = r;
  buf[p + 1] = g;
  buf[p + 2] = b;
  buf[p + 3] = a;
}

it("preserves a photographed sulcus without dropping gingival shading on the opposing arch", () => {
  const width = 40, height = 70;
  const original = new Uint8ClampedArray(width * height * 4);
  const crowns = new Uint8ClampedArray(original.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    fillPixel(original, i, 180, 110, 106);
    if (x >= 8 && x <= 32 && ((y >= 12 && y <= 30) || (y >= 39 && y <= 57)))
      fillPixel(crowns, i, 213, 200, 182);
  }
  applyRetractedCervicalAdaptation(original, crowns, width, height, [
    { x0: 8, x1: 32, y0: 12, y1: 30, upper: true, shadow: [{ x: 20, y: 11 }] },
    { x0: 8, x1: 32, y0: 39, y1: 57, upper: false },
  ]);
  const alpha = (x: number, y: number) => crowns[(y * width + x) * 4 + 3];
  expect(alpha(20, 11)).toBe(0);
  expect(alpha(25, 11)).toBeGreaterThan(0);
  expect(alpha(20, 58)).toBeGreaterThan(0);
});

// The old teeth's highlights belong to their old form; the crown draws its own wet highlight
// (crownRender.ts, Fresnel on the crown's normals). Copying them made a designed crown lighter
// than the photo's own teeth on a retracted photo (30 Nov 2026), so they are no longer carried.
it("does not copy the photographed highlights of the old teeth onto a retracted crown, nor a dark contact", () => {
  const width = 72, height = 58;
  const original = new Uint8ClampedArray(width * height * 4);
  const crowns = new Uint8ClampedArray(original.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    if (y < 9) fillPixel(original, i, 190, 112, 109);
    else if (x === 36) fillPixel(original, i, 28, 19, 16);
    else if (x >= 53 && x <= 56) fillPixel(original, i, 234, 226, 213);
    else fillPixel(original, i, 190, 181, 163);
    if (x >= 9 && x <= 62 && y >= 9 && y <= 48) fillPixel(crowns, i, 209, 193, 167);
  }
  applyRetractedCervicalAdaptation(original, crowns, width, height,
    [{ x0: 9, x1: 62, y0: 9, y1: 48, upper: true }], [190 / 255, 181 / 255, 163 / 255]);
  const red = (x: number) => crowns[(29 * width + x) * 4]!;
  expect(Math.abs(red(54) - red(44))).toBeLessThanOrEqual(2);
  expect(red(36)).toBeCloseTo(red(35), 0);
  expect(crowns[(29 * width + 65) * 4 + 3]).toBe(0);
});

it("feathers the partially transparent cervical fringe and leaves the incisal edge sharp", () => {
  const width = 76, height = 66;
  const original = new Uint8ClampedArray(width * height * 4);
  const crowns = new Uint8ClampedArray(original.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    fillPixel(original, i, 179, 108, 101);
    if (x >= 12 && x <= 63 && y >= 10 && y <= 56)
      fillPixel(crowns, i, 215, 203, 184, y === 10 ? 110 : 255);
  }
  applyRetractedCervicalAdaptation(original, crowns, width, height,
    [{ x0: 12, x1: 63, y0: 10, y1: 56, upper: true }], undefined, 2);
  const alpha = (y: number) => crowns[(y * width + 35) * 4 + 3]!;
  expect(alpha(10)).toBeLessThan(12);
  expect(alpha(11)).toBeGreaterThan(alpha(10));
  expect(alpha(12)).toBeGreaterThan(alpha(11));
  expect(alpha(16)).toBe(255);
  expect(alpha(56)).toBe(255);
});

describe("photo-grounded lip matte refinement and illumination transfer", () => {
  it("trims contiguous pink vermilion overlap inside mouthOpening while preserving enamel", () => {
    const rw = 80;
    const rh = 60;
    const { inside, colTop, colBottom } = makeRectMouth(rw, rh, 10, 69, 10, 49);
    const orig = new Uint8ClampedArray(rw * rh * 4);

    // Fill background with pink lip vermilion (R=186, G=102, B=104)
    for (let i = 0; i < rw * rh; i++) fillPixel(orig, i, 186, 102, 104, 255);

    // Fill interior enamel starting 4 px below colTop and ending 3 px above colBottom
    for (let y = 14; y <= 46; y++) {
      for (let x = 10; x <= 69; x++) {
        fillPixel(orig, y * rw + x, 212, 206, 194, 255);
      }
    }

    const res = computeRefinedLipBounds(
      orig,
      inside,
      colTop,
      colBottom,
      rw,
      rh,
      [212 / 255, 206 / 255, 194 / 255],
      true,
    );

    expect(res.trimmedPixels).toBeGreaterThan(200);
    // Center columns should detect ~4 px upper lip overlap and ~3 px lower lip overlap
    expect(res.trimTop[40]).toBe(4);
    expect(res.trimBottom[40]).toBe(3);
  });

  it("does not trim when teeth cleanly meet the mouthOpening polygon edge", () => {
    const rw = 80;
    const rh = 60;
    const { inside, colTop, colBottom } = makeRectMouth(rw, rh, 10, 69, 10, 49);
    const orig = new Uint8ClampedArray(rw * rh * 4);

    for (let i = 0; i < rw * rh; i++) fillPixel(orig, i, 186, 102, 104, 255);
    for (let y = 10; y <= 49; y++) {
      for (let x = 10; x <= 69; x++) {
        fillPixel(orig, y * rw + x, 212, 206, 194, 255);
      }
    }

    const res = computeRefinedLipBounds(
      orig,
      inside,
      colTop,
      colBottom,
      rw,
      rh,
      [212 / 255, 206 / 255, 194 / 255],
      true,
    );

    expect(res.trimmedPixels).toBe(0);
    expect(res.trimTop[40]).toBe(0);
    expect(res.trimBottom[40]).toBe(0);
  });

  it("transfers real upper-lip cast shadow and directional light while keeping central shade anchored at ~1.0x", () => {
    const rw = 100;
    const rh = 50;
    const { inside, colTop, colBottom } = makeRectMouth(rw, rh, 10, 89, 5, 44);
    const orig = new Uint8ClampedArray(rw * rh * 4);
    const crowns = new Uint8ClampedArray(rw * rh * 4);

    // Original photo: darker upper-lip shadow in top 25% + brighter left key side / darker right side
    for (let y = 5; y <= 44; y++) {
      const v = (y - 5) / 39;
      const lipShadow = v < 0.25 ? 0.58 + (v / 0.25) * 0.42 : 1.0;
      for (let x = 10; x <= 89; x++) {
        const u = (x - 10) / 79;
        const sideGrad = 1.06 - u * 0.22; // left brighter, right shaded
        const s = lipShadow * sideGrad;
        fillPixel(orig, y * rw + x, Math.round(205 * s), Math.round(198 * s), Math.round(186 * s), 255);
        // Flat warm-ivory designed crown
        fillPixel(crowns, y * rw + x, 224, 212, 190, 255);
      }
    }

    const res = applyPhotoIlluminationTransfer(
      orig,
      crowns,
      inside,
      colTop,
      colBottom,
      rw,
      rh,
      [200 / 255, 194 / 255, 182 / 255],
      true,
    );

    expect(res.applied).toBe(true);
    // Central mid-crown stays anchored close to 1.0x (preserves shade L* & ΔE ladder)
    expect(res.meanCenterGain).toBeGreaterThan(0.95);
    expect(res.meanCenterGain).toBeLessThan(1.05);

    const lumAt = (x: number, y: number) => {
      const p = (y * rw + x) * 4;
      return 0.2126 * crowns[p]! + 0.7152 * crowns[p + 1]! + 0.0722 * crowns[p + 2]!;
    };

    // Upper-lip shadow transferred: top row is noticeably darker than mid-crown
    const topCenterLum = lumAt(50, 7);
    const midCenterLum = lumAt(50, 25);
    expect(topCenterLum).toBeLessThan(midCenterLum - 12);

    // Directional lighting transferred: key-lit left side is brighter than shaded right side
    expect(lumAt(18, 25)).toBeGreaterThan(lumAt(82, 25) + 6);

    // Hue preservation: warm ivory keeps R > G > B everywhere, including under lip shadow
    const pTop = (7 * rw + 50) * 4;
    expect(crowns[pTop]!).toBeGreaterThan(crowns[pTop + 1]!);
    expect(crowns[pTop + 1]!).toBeGreaterThan(crowns[pTop + 2]!);
  });

  it("ignores dark interdental gaps and pink mucosa when estimating illumination", () => {
    const rw = 80;
    const rh = 44;
    const { inside, colTop, colBottom } = makeRectMouth(rw, rh, 8, 71, 4, 39);
    const orig = new Uint8ClampedArray(rw * rh * 4);
    const crowns = new Uint8ClampedArray(rw * rh * 4);

    for (let y = 4; y <= 39; y++) {
      for (let x = 8; x <= 71; x++) {
        // Uniform enamel with a black diastema gap in the middle and pink gingiva along top
        if (x >= 38 && x <= 42) {
          fillPixel(orig, y * rw + x, 14, 10, 10, 255);
        } else if (y <= 7) {
          fillPixel(orig, y * rw + x, 190, 110, 114, 255);
        } else {
          fillPixel(orig, y * rw + x, 200, 195, 186, 255);
        }
        fillPixel(crowns, y * rw + x, 220, 214, 202, 255);
      }
    }

    const res = applyPhotoIlluminationTransfer(
      orig,
      crowns,
      inside,
      colTop,
      colBottom,
      rw,
      rh,
      [200 / 255, 195 / 255, 186 / 255],
      true,
    );

    expect(res.applied).toBe(true);
    // The black diastema must NOT stamp a dark vertical stripe onto the new crown at x=40
    const pGap = (20 * rw + 40) * 4;
    const pAdj = (20 * rw + 28) * 4;
    expect(Math.abs(crowns[pGap]! - crowns[pAdj]!)).toBeLessThan(6);
  });

  it("does not bite into exposed pink gingiva above a single short tooth when neighbors meet the lip", () => {
    const rw = 100;
    const rh = 60;
    const { inside, colTop, colBottom } = makeRectMouth(rw, rh, 10, 89, 10, 49);
    const orig = new Uint8ClampedArray(rw * rh * 4);

    // Pink upper/lower lip outside mouthOpening
    for (let i = 0; i < rw * rh; i++) fillPixel(orig, i, 186, 102, 104, 255);
    // Teeth cleanly meet the upper lip across the smile, EXCEPT one narrow
    // recessed lateral (x = 26..36) where pink attached gingiva sits 7 px down.
    for (let y = 10; y <= 49; y++) {
      for (let x = 10; x <= 89; x++) {
        if (x >= 26 && x <= 36 && y < 17) {
          fillPixel(orig, y * rw + x, 186, 102, 104, 255);
        } else {
          fillPixel(orig, y * rw + x, 212, 206, 194, 255);
        }
      }
    }

    const res = computeRefinedLipBounds(
      orig,
      inside,
      colTop,
      colBottom,
      rw,
      rh,
      [212 / 255, 206 / 255, 194 / 255],
      true,
    );

    // The narrow single-tooth pink gingiva patch must be rejected (<= 2 px), not carved 7 px deep.
    expect(res.trimTop[31]!).toBeLessThanOrEqual(2);
  });

  it("adapts retracted crown necks with local mucosal warmth, cervical feathering, and sulcus AO on pink gingiva", () => {
    const rw = 100;
    const rh = 100;
    const orig = new Uint8ClampedArray(rw * rh * 4);
    const crowns = new Uint8ClampedArray(rw * rh * 4);

    // Pink gingiva in the upper region, neutral oral cavity below
    for (let y = 0; y < rh; y++) {
      for (let x = 0; x < rw; x++) {
        if (y < 60) fillPixel(orig, y * rw + x, 196, 108, 112, 255);
        else fillPixel(orig, y * rw + x, 175, 168, 152, 255);
      }
    }
    // Draw a uniform ivory crown from x=25..75, y=20..80
    for (let y = 20; y <= 80; y++) {
      for (let x = 25; x <= 75; x++) {
        fillPixel(crowns, y * rw + x, 232, 224, 210, 255);
      }
    }

    const res = applyRetractedCervicalAdaptation(orig, crowns, rw, rh, [
      { x0: 25, x1: 75, y0: 20, y1: 80, upper: true },
    ]);

    expect(res.applied).toBe(true);
    expect(res.cervicalPixelsBlended).toBeGreaterThan(100);
    expect(res.sulcusShadowPixels).toBeGreaterThan(50);

    // 1. Cervical margin pixel (y=21, x=50) is feathered (semi-transparent) and warmer/subtly darker than mid-crown (y=50, x=50)
    const pCerv = (21 * rw + 50) * 4;
    const pMid = (50 * rw + 50) * 4;
    expect(crowns[pCerv + 3]!).toBeLessThan(255);
    expect(crowns[pCerv + 3]!).toBeGreaterThan(40);
    expect(crowns[pCerv + 1]!).toBeLessThan(crowns[pMid + 1]!);
    expect(crowns[pMid + 3]!).toBe(255);

    // 2. Real pink gingiva just apical to the cervical line (y=19, x=50) receives a soft sulcus AO shadow
    const pSulcus = (19 * rw + 50) * 4;
    expect(crowns[pSulcus + 3]!).toBeGreaterThan(20);
    expect(crowns[pSulcus]!).toBeLessThan(orig[pSulcus]!);

    // 3. Farther incisal region outside the crown (y=83, x=50) stays completely transparent
    const pBelow = (83 * rw + 50) * 4;
    expect(crowns[pBelow + 3]!).toBe(0);
  });
});

describe("the photo's own grain on the drawn crowns", () => {
  const flat = (w: number, h: number, level: number) => {
    const pixels = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) fillPixel(pixels, i, level, level, level);
    return pixels;
  };
  const luma = (pixels: Uint8ClampedArray) => Float32Array.from({ length: pixels.length / 4 }, (_, i) => pixels[i * 4]! / 255);

  it("has no mean, the photo's amplitude on enamel, and leaves undrawn pixels alone", () => {
    const w = 96, h = 96, sigma = 0.008;
    const pixels = flat(w, h, 190);
    for (let x = 0; x < w; x++) pixels[x * 4 + 3] = 0;
    addPhotoGrain(pixels, w, h, sigma, 1, 0, 0);
    for (let x = 0; x < w; x++) expect(pixels[x * 4]).toBe(190);
    let sum = 0;
    for (let i = w; i < w * h; i++) sum += pixels[i * 4]! - 190;
    expect(Math.abs(sum / (w * (h - 1)))).toBeLessThan(0.12);
    // Measured the way the photo's enamel was measured, the crowns carry its figure (within the 8-bit rounding).
    const measured = estimateFineNoise(luma(pixels), w, h)!;
    expect(measured / sigma).toBeGreaterThan(0.88);
    expect(measured / sigma).toBeLessThan(1.12);
    // A clean photo stays clean.
    const clean = flat(w, h, 190);
    addPhotoGrain(clean, w, h, 0.0002, 1, 0, 0);
    expect(clean.every((v, i) => i % 4 === 3 || v === 190)).toBe(true);
  });

  it("is fixed to the photo: moving the picture moves the grain with it, and a small picture has less", () => {
    const w = 64, h = 64;
    const here = flat(w, h, 180), moved = flat(w, h, 180);
    addPhotoGrain(here, w, h, 0.01, 1, 0, 0);
    addPhotoGrain(moved, w, h, 0.01, 1, 5, 3);
    for (let y = 0; y < h - 3; y++) for (let x = 0; x < w - 5; x++) {
      expect(moved[((y + 3) * w + x + 5) * 4]).toBe(here[(y * w + x) * 4]);
    }
    const small = flat(w, h, 180);
    addPhotoGrain(small, w, h, 0.01, 0.4, 0, 0);
    const spread = (pixels: Uint8ClampedArray) => { let s = 0; for (let i = 0; i < w * h; i++) s += (pixels[i * 4]! - 180) ** 2; return Math.sqrt(s / (w * h)); };
    expect(spread(small)).toBeLessThan(spread(here) * 0.6);
  });
});

describe("the photo's light apart from the photo's teeth", () => {
  const GW = 20, GH = 10;
  const grid = (at: (u: number, v: number) => number) => {
    const field = new Float32Array(GW * GH), valid = new Uint8Array(GW * GH).fill(1), weight = new Float32Array(GW * GH).fill(4);
    for (let gy = 0; gy < GH; gy++) for (let gx = 0; gx < GW; gx++) field[gy * GW + gx] = at((gx + 0.5) / GW, (gy + 0.5) / GH);
    return { field, valid, weight };
  };

  it("keeps a light that falls off along the arch and under the lip", () => {
    // Brighter on the left, darker under the lip (top rows): this is light.
    const { field, valid, weight } = grid((u, v) => 0.5 * (1.25 - 0.5 * u) * (v < 0.2 ? 0.6 : 1));
    const light = archLight(field, valid, weight, GW, GH, 0.5, 0.35)!;
    const at = (gx: number, gy: number) => light[gy * GW + gx]!;
    expect(at(2, 5) / at(17, 5)).toBeCloseTo((1.25 - 0.5 * 2.5 / 20) / (1.25 - 0.5 * 17.5 / 20), 1);
    expect(at(10, 0) / at(10, 5)).toBeLessThan(0.75);
    expect(at(10, 5)).toBeGreaterThan(0.9);
    expect(at(10, 5)).toBeLessThan(1.1);
  });

  it("does not take a dark tooth for shade", () => {
    // An evenly lit arch with one tooth (columns 5 to 7) at half the brightness of its neighbours.
    const { field, valid, weight } = grid((u) => (u > 0.25 && u < 0.4 ? 0.25 : 0.5));
    const light = archLight(field, valid, weight, GW, GH, 0.5, 0.35)!;
    // The tooth measures 0.5 of its neighbours; the light carried onto the design there stays close to theirs.
    expect(light[5 * GW + 6]! / light[5 * GW + 12]!).toBeGreaterThan(0.85);
    expect(light[5 * GW + 12]!).toBeGreaterThan(0.9);
  });

  it("does not fit an arch it barely sees", () => {
    const { field, valid, weight } = grid(() => 0.5);
    for (let i = 0; i < GW * GH; i++) if (i % GW > 3) { valid[i] = 0; weight[i] = 0; }
    expect(archLight(field, valid, weight, GW, GH, 0.5, 0.35)).toBeNull();
  });
});

describe("the dark at the ends of a smile", () => {
  it("sends the last crowns into the corridor's dark and leaves the middle of the arch alone", () => {
    const rw = 120, rh = 40;
    const { inside, colTop, colBottom } = makeRectMouth(rw, rh, 10, 109, 5, 34);
    const orig = new Uint8ClampedArray(rw * rh * 4);
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
      // Lit enamel across the smile, a black gap in the middle (a missing tooth), black corridor on the right.
      const dark = (x >= 56 && x <= 62) || x >= 96;
      fillPixel(orig, y * rw + x, dark ? 14 : 205, dark ? 8 : 198, dark ? 8 : 186);
    }
    const shade = corridorShade(orig, inside, colTop, colBottom, rw, [205 / 255, 198 / 255, 186 / 255]);
    expect(shade[59]).toBe(1);        // the gap in the middle is not shade
    expect(shade[20]).toBeCloseTo(1, 2); // the lit left end stays lit
    expect(shade[106]!).toBeLessThan(0.4); // the right end is in the dark
    expect(shade[106]!).toBeGreaterThanOrEqual(0.2);
    for (let x = 80; x < 109; x++) expect(shade[x + 1]!).toBeLessThanOrEqual(shade[x]! + 1e-6);
  });
});

describe("the colour of the dark at the ends of a smile", () => {
  const lum = (f: Float32Array, x: number) => 0.2126 * f[x * 3]! + 0.7152 * f[x * 3 + 1]! + 0.0722 * f[x * 3 + 2]!;
  const mouth = (corridor: readonly [number, number, number]) => {
    const rw = 120, rh = 40;
    const { inside, colTop, colBottom } = makeRectMouth(rw, rh, 10, 109, 5, 34);
    const orig = new Uint8ClampedArray(rw * rh * 4);
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
      const [r, g, b] = x >= 96 ? corridor : [205, 198, 186];
      fillPixel(orig, y * rw + x, r, g, b);
    }
    const tooth: [number, number, number] = [205 / 255, 198 / 255, 186 / 255];
    const shade = corridorShade(orig, inside, colTop, colBottom, rw, tooth);
    return { shade, colour: corridorColour(orig, inside, colTop, colBottom, rw, tooth, shade, (deep) => [1, 1 - 0.06 * deep, 1 - 0.3 * deep]) };
  };

  it("takes the warm colour of the photo's own teeth in the shade, keeping the darkness", () => {
    // The patient's premolars in the corridor: dark and warm (sRGB 120, 92, 62: L* 41, C* 21).
    const { shade, colour } = mouth([120, 92, 62]);
    expect(shade[106]!).toBeLessThan(0.5);
    expect(lum(colour, 106)).toBeCloseTo(shade[106]!, 3);
    // Red is kept more than green, green more than blue: the shade is warm, not grey.
    expect(colour[106 * 3]! / colour[106 * 3 + 2]!).toBeGreaterThan(1.25);
    expect(colour[106 * 3 + 1]! / colour[106 * 3 + 2]!).toBeGreaterThan(1.1);
    // Lit columns are left alone.
    for (let c = 0; c < 3; c++) expect(colour[20 * 3 + c]!).toBeCloseTo(1, 3);
  });

  it("does not take the colour of lip or gingiva, and falls back to a warm tint without enamel", () => {
    // Gingiva-red in the corridor: not enamel, so the fixed tint stands.
    const { shade, colour } = mouth([150, 60, 62]);
    const deep = 1 - shade[106]!;
    expect(colour[106 * 3]!).toBeCloseTo(shade[106]!, 4);
    expect(colour[106 * 3 + 2]!).toBeCloseTo(shade[106]! * (1 - 0.3 * deep), 4);
  });
});

describe("the photo's colour noise on the drawn crowns", () => {
  it("measures, the way the photo's enamel was measured, what the photo's enamel measured", () => {
    const w = 128, h = 128, sigma = 0.006;
    const pixels = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) { pixels[i * 4] = 200; pixels[i * 4 + 1] = 190; pixels[i * 4 + 2] = 170; pixels[i * 4 + 3] = 255; }
    degradeLikePhoto(pixels, w, h, { lumaSigma: 0, chromaSigma: 0, chromaNoise: sigma, scale: 1, originX: 0, originY: 0 });
    const plane = (k: 0 | 1) => Float32Array.from({ length: w * h }, (_, i) => {
      const r = pixels[i * 4]! / 255, g = pixels[i * 4 + 1]! / 255, b = pixels[i * 4 + 2]! / 255;
      return k === 0 ? -0.168736 * r - 0.331264 * g + 0.5 * b : 0.5 * r - 0.418688 * g - 0.081312 * b;
    });
    const measured = 0.5 * (estimateFineNoise(plane(0), w, h)! + estimateFineNoise(plane(1), w, h)!);
    // 8-bit rounding adds a little.
    expect(measured / sigma).toBeGreaterThan(0.88);
    expect(measured / sigma).toBeLessThan(1.2);
  });
});


describe("the contact between two neighbouring crowns on a retracted photograph", () => {
  const make = (gap: number, rh = 10) => {
    const rw = 40, ids = new Uint8Array(rw * rh), px = new Uint8ClampedArray(rw * rh * 4);
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
      const i = y * rw + x, p = i * 4;
      if (x < 15) { ids[i] = 1; px.set([220, 210, 190, 255], p); }
      else if (x >= 15 + gap) { ids[i] = 2; px.set([200, 190, 170, 255], p); }
      else px.set([230, 120, 130, 0], p); // the photo's gum showing through (layer empty)
    }
    return { rw, rh, ids, px };
  };
  it("closes a narrow slit with the nearer crown's edge turning into shade, nothing of what was behind", () => {
    const { rw, rh, ids, px } = make(3);
    expect(closeContacts(px, ids, rw, rh, [{ near: 1, far: 2, span: [0, rh - 1] }], 6)).toBe(3 * rh);
    for (let x = 15; x < 18; x++) {
      const p = (5 * rw + x) * 4;
      expect(px[p + 3]).toBe(255);
      expect(px[p]! - px[p + 1]!).toBeLessThan(20); // tooth-coloured, not the gum's red
      expect(px[p + 1]!).toBeLessThanOrEqual(210);
    }
    // darker towards the further crown
    expect(px[(5 * rw + 17) * 4 + 1]!).toBeLessThan(px[(5 * rw + 15) * 4 + 1]!);
  });
  it("fills only along the touching stretch it is given, fading at its ends, never below the contact", () => {
    const { rw, rh, ids, px } = make(3, 40);
    closeContacts(px, ids, rw, rh, [{ near: 1, far: 2, span: [5, 25] }], 6);
    expect(px[(30 * rw + 16) * 4 + 3]).toBe(0);           // below the contact: untouched
    expect(px[(15 * rw + 16) * 4 + 3]).toBe(255);         // mid-stretch: closed
    expect(px[(25 * rw + 16) * 4 + 3]!).toBeLessThan(255); // its end: faded
  });
  it("closes one stretch from the contact up, not every other row where the slit opens and closes (stripes)", () => {
    const { rw, rh, ids, px } = make(3, 40);
    // Above row 20 the slit is too wide every other row (the far crown's edge stands back there).
    for (let y = 5; y < 20; y += 2) for (let x = 18; x < 25; x++) { ids[y * rw + x] = 0; px.set([230, 120, 130, 0], (y * rw + x) * 4); }
    closeContacts(px, ids, rw, rh, [{ near: 1, far: 2, span: [5, 30] }], 6);
    // From the contact up to the first row left open: closed.
    for (let y = 21; y < 28; y++) expect(px[(y * rw + 16) * 4 + 3], `row ${y}`).toBe(255);
    // Above it, the rows the slit is narrow in are left as they are too: no stripes.
    for (let y = 6; y < 20; y += 2) expect(px[(y * rw + 16) * 4 + 3], `row ${y}`).toBe(0);
  });
  it("evens the crown's edge colour over the rows (its antialiasing ran across the slit as stripes)", () => {
    const { rw, rh, ids, px } = make(3, 40);
    for (let y = 0; y < rh; y += 2) px.set([120, 110, 100, 255], (y * rw + 14) * 4);
    closeContacts(px, ids, rw, rh, [{ near: 1, far: 2, span: [0, 39] }], 6);
    const g = (y: number) => px[(y * rw + 16) * 4 + 1]!;
    for (let y = 10; y < 30; y++) expect(Math.abs(g(y) - g(y + 1)), `rows ${y}, ${y + 1}`).toBeLessThan(15);
  });
  it("leaves a wider opening (an embrasure) alone", () => {
    const { rw, rh, ids, px } = make(10);
    expect(closeContacts(px, ids, rw, rh, [{ near: 1, far: 2, span: [0, rh - 1] }], 6)).toBe(0);
    expect(px[(5 * rw + 20) * 4 + 3]).toBe(0);
  });
});

describe("where two neighbouring crowns meet, from their geometry", () => {
  // Two crowns touching at x = 20 (near on the left, far on the right) from y = 0 to 40; the photo behind is gum.
  const make = () => {
    const rw = 40, rh = 40, ids = new Uint8Array(rw * rh), px = new Uint8ClampedArray(rw * rh * 4), orig = new Uint8ClampedArray(rw * rh * 4);
    for (let i = 0; i < rw * rh; i++) {
      ids[i] = i % rw < 20 ? 1 : 2;
      px.set([220, 210, 190, 255], i * 4);
      orig.set([200, 110, 115, 255], i * 4);
    }
    return { rw, rh, ids, px, orig };
  };
  const lightAt = (px: Uint8ClampedArray, rw: number, x: number, y: number) => px[(y * rw + x) * 4 + 1]!;
  it("casts a hair of shade between two level crowns and a deeper, wider one where the further stands behind", () => {
    const level = make(), behind = make();
    const joint = { near: 1, far: 2, contact: { x: 20, y: 30 }, gingivalY: null, incisalY: null };
    shapeJoints(level.px, level.orig, level.ids, level.rw, level.rh, [{ ...joint, depthStepMm: 0 }], 10);
    shapeJoints(behind.px, behind.orig, behind.ids, behind.rw, behind.rh, [{ ...joint, depthStepMm: 5 }], 10);
    expect(lightAt(level.px, 40, 21, 20)).toBeLessThan(210);
    expect(lightAt(behind.px, 40, 21, 20)).toBeLessThan(lightAt(level.px, 40, 21, 20));
    expect(lightAt(behind.px, 40, 24, 20)).toBeLessThan(lightAt(level.px, 40, 24, 20));
    expect(lightAt(level.px, 40, 18, 20)).toBe(210); // the nearer crown is not shaded
  });
  it("keeps the person's own papilla in front of the crowns' cervical corners above the gingival corner, and nothing below it", () => {
    const t = make();
    // The designed papilla: a triangle from the gingival corner (20, 15) up to the gum line at y = 0.
    const papilla = new Float32Array(40 * 40);
    for (let y = 0; y <= 15; y++) for (let x = 0; x < 40; x++) if (Math.abs(x - 20) <= (15 - y) * 0.4) papilla[y * 40 + x] = 1;
    shapeJoints(t.px, t.orig, t.ids, t.rw, t.rh, [{ near: 1, far: 2, contact: { x: 20, y: 30 }, gingivalY: 15, incisalY: null, depthStepMm: 0 }], 10, papilla);
    const p = (10 * 40 + 19) * 4;
    expect(t.px[p]! - t.px[p + 1]!).toBeGreaterThan(40);       // gum-coloured at the corner above
    expect(lightAt(t.px, 40, 19, 25)).toBe(210);                // the crown below the gingival corner
    expect(lightAt(t.px, 40, 5, 10)).toBe(210);                 // the crown outside the papilla
  });
});
