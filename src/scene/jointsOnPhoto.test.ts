import { describe, expect, it } from "vitest";
import type { Point, ToothDesign } from "../core/view";
import { EMBRASURE_DARK, shadeEmbrasures } from "./photoComposite";
import { carryGumDown, gumYellowOf, inLightOf, oldToothBetween, ownUpperEdge, pinkGum, rollBackStreaks, shadedGum, STREAK_EXCESS, warmCastOf } from "./retractedPasses";
import { toothJoints } from "./joints";

const GUM = [200, 110, 118] as const, NECK = [205, 160, 100] as const, ENAMEL = [225, 215, 195] as const, DARK = [40, 18, 22] as const;
const lum = (px: Uint8ClampedArray, i: number) => 0.2126 * px[4 * i]! + 0.7152 * px[4 * i + 1]! + 0.0722 * px[4 * i + 2]!;

describe("what of the photograph is gum", () => {
  it("is pink gum, not an old neck's orange enamel, though both are as red against their green", () => {
    expect(pinkGum(...GUM)).toBeGreaterThan(0.8);
    expect(pinkGum(...NECK)).toBeLessThan(0.1);
    expect(pinkGum(...ENAMEL)).toBeLessThan(0.1);
  });
});

describe("the designed gum woven from the photograph's own", () => {
  // A 40 × 40 window: gum above row 10; below it, the old tooth's orange neck in the left half (from row 7: the gum
  // line read a little low), a dark slit in the right half. The region to cover: rows 10-29, all columns; a crown's soft edge at rows 20-29 of columns 30-39.
  const make = () => {
    const rw = 40, rh = 40, original = new Uint8ClampedArray(rw * rh * 4), pixels = new Uint8ClampedArray(rw * rh * 4);
    const mask = new Float32Array(rw * rh), crowns = new Uint8Array(rw * rh);
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
      const i = y * rw + x;
      original.set([...(y < 7 || (y < 10 && x >= 20) ? GUM : x < 20 ? NECK : DARK), 255], 4 * i);
      if (y >= 10 && y < 30) mask[i] = 1;
      if (y >= 20 && y < 30 && x >= 30) { crowns[i] = 1; pixels.set([240, 235, 225, 128], 4 * i); }
    }
    return { rw, rh, original, pixels, mask, crowns };
  };
  it("covers an old neck and the dark between two old teeth with gum, not with copies of them", () => {
    const t = make();
    carryGumDown(t.pixels, t.original, t.rw, t.rh, t.mask, 8, 0, t.crowns);
    for (const [x, y] of [[5, 12], [5, 25], [25, 12], [25, 25]] as const) {
      const p = 4 * (y * t.rw + x);
      expect(t.pixels[p + 3]).toBeGreaterThan(240);
      expect(pinkGum(t.pixels[p]!, t.pixels[p + 1]!, t.pixels[p + 2]!)).toBeGreaterThan(0.5);
    }
  });
  it("over the gum line read keeps the photograph's gum, its gloss and speckles too, and covers only an old neck there", () => {
    const t = make();
    // Rows 10-14 stand over the gum line (at row 15): a pale gloss in the right half, the orange neck in the left.
    for (let y = 10; y < 15; y++) for (let x = 20; x < 40; x++) t.original.set([250, 232, 232, 255], 4 * (y * t.rw + x));
    const line = new Float32Array(t.rw).fill(15);
    carryGumDown(t.pixels, t.original, t.rw, t.rh, t.mask, 8, 0, t.crowns, line);
    expect(t.pixels[4 * (12 * t.rw + 25) + 3]!).toBeLessThan(30);  // the gloss stays as the photograph has it
    expect(t.pixels[4 * (12 * t.rw + 5) + 3]!).toBeGreaterThan(240); // the neck is covered
  });
  it("goes under a crown's soft edge, the crown staying over it", () => {
    const t = make();
    carryGumDown(t.pixels, t.original, t.rw, t.rh, t.mask, 8, 0, t.crowns);
    const p = 4 * (25 * t.rw + 35);
    // Opaque now: the crown's half over the gum, no old tooth through it.
    expect(t.pixels[p + 3]).toBe(255);
    // Half crown, half gum: lighter than gum, pinker than the crown.
    expect(t.pixels[p + 1]!).toBeGreaterThan(GUM[1] + 30);
    expect(t.pixels[p]! - t.pixels[p + 1]!).toBeGreaterThan(20);
  });
});

describe("the designed gum in the tone of the photograph's gum about it", () => {
  const meanOf = (px: Uint8ClampedArray, rw: number, x0: number, x1: number, y0: number, y1: number) => {
    const m = [0, 0, 0, 0];
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) for (let c = 0; c < 4; c++) m[c]! += px[4 * (y * rw + x) + c]!;
    return m.map((v) => v / ((x1 - x0) * (y1 - y0)));
  };
  it("woven from a strip in the shadow at the top of the photograph, comes down at the level of the gum beside it, not as a dark band", () => {
    // A 40 × 60 window: two empty rows above the photograph's edge; under it a shadowed gum (rows 2-12), the gum (rows
    // 13-19); below, over columns 0-29, the old tooth's neck the region covers (rows 20-49), and the gum beside it in
    // columns 30-39. The strip (16 rows) reaches up into the shadow and past the photograph's edge.
    const rw = 40, rh = 60, original = new Uint8ClampedArray(rw * rh * 4), pixels = new Uint8ClampedArray(rw * rh * 4);
    const mask = new Float32Array(rw * rh), SHADOW = [100, 40, 40] as const;
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
      const i = y * rw + x;
      if (y < 2) continue;
      original.set([...(y < 13 ? SHADOW : y < 20 || x >= 30 ? GUM : NECK), 255], 4 * i);
      // (Not to the window's side: a region the window cuts fades out towards it.)
      if (y >= 20 && y < 50 && x >= 2 && x < 30) mask[i] = 1;
    }
    carryGumDown(pixels, original, rw, rh, mask, 16, 0);
    const woven = meanOf(pixels, rw, 4, 26, 24, 46);
    expect(woven[3]!).toBeGreaterThan(250);
    for (let c = 0; c < 3; c++) expect(Math.abs(woven[c]! - GUM[c]!), `channel ${c}`).toBeLessThan(10);
  });
  it("covers whole an old neck pink enough to pass for gum by its colour alone, lighter and yellower than the gum beside it", () => {
    // The gum all over; the old neck (pinkish, as by the gum's margin) under the region, rows 20-39 of columns 0-29.
    const rw = 40, rh = 50, original = new Uint8ClampedArray(rw * rh * 4), pixels = new Uint8ClampedArray(rw * rh * 4);
    const mask = new Float32Array(rw * rh), PINK_NECK = [185, 138, 112] as const;
    expect(pinkGum(...PINK_NECK)).toBeGreaterThan(0.5);
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
      const i = y * rw + x;
      original.set([...(y >= 20 && y < 40 && x < 30 ? PINK_NECK : GUM), 255], 4 * i);
      if (y >= 18 && y < 40 && x >= 2 && x < 30) mask[i] = 1;
    }
    carryGumDown(pixels, original, rw, rh, mask, 12, 0);
    for (let y = 20; y < 40; y++) for (let x = 2; x < 30; x++) expect(pixels[4 * (y * rw + x) + 3], `${x},${y}`).toBeGreaterThan(250);
    const woven = meanOf(pixels, rw, 2, 28, 22, 38);
    for (let c = 0; c < 3; c++) expect(Math.abs(woven[c]! - GUM[c]!), `channel ${c}`).toBeLessThan(10);
  });
  it("leaves the dark of the mouth beside the gum as it is, but fills the dark between two crowns", () => {
    // Gum above row 16, the mouth's dark below it across the window; the region rows 10-39 of columns 12-27.
    const make = () => {
      const rw = 40, rh = 50, original = new Uint8ClampedArray(rw * rh * 4), pixels = new Uint8ClampedArray(rw * rh * 4);
      const mask = new Float32Array(rw * rh), crowns = new Uint8Array(rw * rh);
      for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
        const i = y * rw + x;
        original.set([...(y < 16 ? GUM : [80, 32, 12]), 255], 4 * i);
        if (y >= 10 && y < 40 && x >= 12 && x < 28) mask[i] = 1;
      }
      return { rw, rh, original, pixels, mask, crowns };
    };
    // What is seen there stays the mouth's dark (given back, or woven at its level below its first row).
    const open = make();
    carryGumDown(open.pixels, open.original, open.rw, open.rh, open.mask, 8, 0, open.crowns);
    const seenThere = (t: ReturnType<typeof make>, x0: number, x1: number) => {
      const m = [0, 0, 0];
      for (let y = 20; y < 38; y++) for (let x = x0; x < x1; x++) {
        const p = 4 * (y * t.rw + x), a = t.pixels[p + 3]! / 255;
        for (let c = 0; c < 3; c++) m[c]! += (a * t.pixels[p + c]! + (1 - a) * t.original[p + c]!) / ((x1 - x0) * 18);
      }
      return m;
    };
    const open3 = seenThere(open, 14, 26);
    [80, 32, 12].forEach((v, c) => expect(Math.abs(open3[c]! - v), `channel ${c}`).toBeLessThan(8));
    // Two crowns a millimetre apart from row 14 down, under the gum: the dark between them is a gap between two old
    // teeth, and gum fills it.
    const between = make();
    for (let y = 14; y < between.rh; y++) for (let x = 0; x < between.rw; x++) if (x < 17 || x >= 23) between.crowns[y * between.rw + x] = x < 17 ? 1 : 2;
    carryGumDown(between.pixels, between.original, between.rw, between.rh, between.mask, 8, 0, between.crowns);
    const filled = seenThere(between, 17, 23);
    GUM.forEach((v, c) => expect(Math.abs(filled[c]! - v), `channel ${c}`).toBeLessThan(24));
  });
});

describe("the designed gum over the photograph's own gum", () => {
  it("takes a deep, saturated red for the gum in shade, not the brown or grey dark of the mouth", () => {
    expect(shadedGum(95, 8, 8)).toBeGreaterThan(0.9);
    expect(shadedGum(83, 36, 10)).toBe(0);
    expect(shadedGum(65, 42, 41)).toBe(0);
    expect(shadedGum(...GUM)).toBe(0);
  });
  it("leaves the gum in shade as the photograph has it, what the passes before laid over it gone, a crown's edge kept", () => {
    // A 40 × 40 window of gum in shade; the region rows 10-29 of x 6-33; a crown from x 20 on below row 20. Before the
    // weaving, a pale column (a slit closed with a crown's edge colour) stood at x 10-12, and the crown's soft edge at x 19.
    const rw = 40, rh = 40, SHADE = [96, 10, 9] as const;
    const original = new Uint8ClampedArray(rw * rh * 4), pixels = new Uint8ClampedArray(rw * rh * 4);
    const mask = new Float32Array(rw * rh), crowns = new Uint8Array(rw * rh);
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
      const i = y * rw + x;
      original.set([...SHADE, 255], 4 * i);
      if (y >= 10 && y < 30 && x >= 6 && x < 34) mask[i] = 1;
      if (y >= 20 && x >= 20) { crowns[i] = 1; pixels.set([230, 215, 190, 255], 4 * i); }
      if (y >= 10 && y < 30 && x >= 10 && x < 13) pixels.set([200, 170, 170, 255], 4 * i);
      if (y >= 20 && x === 19) pixels.set([230, 215, 190, 128], 4 * i);
    }
    carryGumDown(pixels, original, rw, rh, mask, 6, 0, crowns);
    for (let y = 12; y < 28; y++) for (let x = 10; x < 13; x++) expect(pixels[4 * (y * rw + x) + 3], `${x},${y}`).toBe(0);
    expect(pixels[4 * (25 * rw + 19) + 3]).toBe(128);
  });
  it("fades a region the window cuts out towards the window's side, not up to a straight seam", () => {
    const rw = 40, rh = 40, original = new Uint8ClampedArray(rw * rh * 4), pixels = new Uint8ClampedArray(rw * rh * 4);
    const mask = new Float32Array(rw * rh);
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
      const i = y * rw + x;
      original.set([...(y >= 10 ? NECK : GUM), 255], 4 * i);
      if (y >= 10 && y < 30 && x < 30) mask[i] = 1;
    }
    carryGumDown(pixels, original, rw, rh, mask, 8, 0);
    const alpha = (x: number) => pixels[4 * (20 * rw + x) + 3]!;
    expect(alpha(0)).toBeLessThan(80);
    for (let x = 1; x < 6; x++) expect(alpha(x)).toBeGreaterThanOrEqual(alpha(x - 1));
    expect(alpha(10)).toBeGreaterThan(250);
  });
});

describe("the embrasures between new crowns", () => {
  // Two crowns (ids 1 and 2) with a 6 px slit between them (x 17-22); the photograph shows old enamel in the slit
  // above row 30 and a lower tooth below it.
  const make = () => {
    const rw = 40, rh = 40, original = new Uint8ClampedArray(rw * rh * 4), pixels = new Uint8ClampedArray(rw * rh * 4);
    const ids = new Uint8Array(rw * rh), region = new Float32Array(rw * rh);
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
      const i = y * rw + x;
      original.set([...ENAMEL, 255], 4 * i);
      if (x < 17) ids[i] = 1; else if (x > 22) ids[i] = 2; else region[i] = 1;
    }
    return { rw, rh, original, pixels, ids, region };
  };
  it("turns the old enamel standing between them to the mouth's dark, its own pixels darkened", () => {
    const t = make();
    expect(shadeEmbrasures(t.pixels, t.original, t.ids, t.rw, t.rh, t.region, 10)).toBeGreaterThan(0);
    const i = 20 * t.rw + 20;
    expect(lum(t.pixels, i)).toBeLessThan(60);
    expect(t.pixels[4 * i + 3]).toBe(255);
    // Darkened, not replaced: the same pixel of the photograph a little lighter stays a little lighter.
    const lighter = make();
    for (let y = 0; y < lighter.rh; y++) lighter.original.set([245, 240, 230, 255], 4 * (y * lighter.rw + 20));
    shadeEmbrasures(lighter.pixels, lighter.original, lighter.ids, lighter.rw, lighter.rh, lighter.region, 10);
    expect(lum(lighter.pixels, i)).toBeGreaterThan(lum(t.pixels, i));
    expect(EMBRASURE_DARK).toBeLessThan(0.1);
  });
  it("leaves the crowns, gum, and what stands below the old teeth's edge (the lower teeth)", () => {
    const t = make();
    for (let x = 17; x <= 22; x++) t.original.set([...GUM, 255], 4 * (5 * t.rw + x));
    shadeEmbrasures(t.pixels, t.original, t.ids, t.rw, t.rh, t.region, 10, () => 30);
    expect(t.pixels[4 * (20 * t.rw + 10) + 3]).toBe(0);  // a crown's pixel: untouched
    expect(t.pixels[4 * (5 * t.rw + 20) + 3]).toBe(0);   // gum
    expect(t.pixels[4 * (36 * t.rw + 20) + 3]).toBe(0);  // below the old edge
    expect(lum(t.pixels, 15 * t.rw + 20)).toBeLessThan(60);
  });
});

/** A rounded box crown, its zenith first. */
function crown(fdi: number, x0: number, x1: number, top: number, length: number): ToothDesign {
  const pts: Point[] = [];
  const cx = (x0 + x1) / 2, rx = (x1 - x0) / 2, ry = length / 2, cy = top + ry;
  for (let k = 0; k < 64; k++) {
    const t = -Math.PI / 2 + (2 * Math.PI * k) / 64, c = Math.cos(t), s = Math.sin(t);
    pts.push({ x: cx + rx * Math.sign(c) * Math.abs(c) ** 0.4, y: cy + ry * Math.sign(s) * Math.abs(s) ** 0.6 });
  }
  return { fdi, outline: pts, state: "designed" } as unknown as ToothDesign;
}

describe("where two crowns meet", () => {
  it("gives the stretch of their contact from its gingival end to its incisal end, and where two apart stand nearest", () => {
    const [touch] = toothJoints([crown(11, 200, 281, 100, 100), crown(12, 120, 201, 104, 90)]);
    expect(touch!.contact).not.toBeNull();
    expect(touch!.contactTop!.y).toBeLessThan(touch!.contact!.y);
    const [apart] = toothJoints([crown(11, 200, 281, 100, 100), crown(12, 120, 196, 104, 90)]);
    expect(apart!.contact).toBeNull();
    expect(apart!.nearest!.x).toBeGreaterThan(196);
    expect(apart!.nearest!.x).toBeLessThan(200);
  });
  it("reads the old upper teeth's edge from the lower of each tooth's incisal point and cusp", () => {
    const edge = ownUpperEdge([
      { id: "observed-retracted-fdi-13-incisal", point: { x: 10, y: 50 } },
      { id: "observed-retracted-fdi-13-cusp", point: { x: 12, y: 60 } },
      { id: "observed-retracted-fdi-11-incisal", point: { x: 40, y: 55 } },
      { id: "observed-retracted-fdi-41-incisal", point: { x: 40, y: 90 } },
    ]);
    expect(edge).toHaveLength(2);
    expect(edge.find((p) => p.x === 12)!.y).toBe(60);
  });
});

describe("the photograph back where the woven gum came out in streaks", () => {
  // A 40 × 40 window of gum with the photograph's own fine grain; the region rows 10-29. Two crowns (ids 1, 2) stand
  // below row 20 with a slit two pixels wide between them (x 19-20).
  const grain = (x: number, y: number) => ((x * 7 + y * 13) % 5) - 2;
  const make = () => {
    const rw = 40, rh = 40, original = new Uint8ClampedArray(rw * rh * 4), pixels = new Uint8ClampedArray(rw * rh * 4);
    const region = new Float32Array(rw * rh), crowns = new Uint8Array(rw * rh);
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
      const i = y * rw + x, g = grain(x, y);
      original.set([GUM[0] + g, GUM[1] + g, GUM[2] + g, 255], 4 * i);
      if (y >= 10 && y < 30) region[i] = 1;
      if (y >= 20 && x !== 19 && x !== 20) crowns[i] = x < 19 ? 1 : 2;
    }
    return { rw, rh, original, pixels, region, crowns };
  };
  // What is seen: the layer over the photograph.
  const seen = (t: ReturnType<typeof make>, i: number) => {
    const a = t.pixels[4 * i + 3]! / 255;
    return a * lum(t.pixels, i) + (1 - a) * lum(t.original, i);
  };
  // The most a row stands out from the rows above and below it, beyond what the photograph has (luminance).
  const worstStripe = (t: ReturnType<typeof make>, x0: number, x1: number, y0: number, y1: number) => {
    let worst = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = y * t.rw + x;
      const line = (v: (j: number) => number) => Math.abs(v(i) - 0.5 * (v(i - t.rw) + v(i + t.rw)));
      worst = Math.max(worst, line((j) => seen(t, j)) - line((j) => lum(t.original, j)));
    }
    return worst;
  };
  it("lets the photograph show where the layer has horizontal stripes, and leaves an even woven gum alone", () => {
    const t = make();
    for (let y = 10; y < 30; y++) for (let x = 0; x < 40; x++) {
      if (t.crowns[y * t.rw + x]) continue;
      // Over the left half every third row a stripe 30 levels lighter; the right half even gum, a little lighter than the photo's.
      const stripe = x < 19 && y % 3 === 0 ? 30 : 0, lift = x < 19 ? 0 : 6;
      t.pixels.set([GUM[0] + lift + stripe, GUM[1] + lift + stripe, GUM[2] + lift + stripe, 255], 4 * (y * t.rw + x));
    }
    expect(worstStripe(t, 2, 17, 11, 17)).toBeGreaterThan(STREAK_EXCESS * 2);
    expect(rollBackStreaks(t.pixels, t.original, t.rw, t.rh, t.region, t.crowns)).toBeGreaterThan(0);
    // (Two pixels round a crown are not judged: its antialiased edge is a step at every row. A slit between two crowns
    // is closed in one stretch from the contact up, `closeContacts`.)
    expect(worstStripe(t, 2, 17, 11, 17)).toBeLessThan(STREAK_EXCESS);
    // The even gum keeps the layer.
    for (const [x, y] of [[30, 12], [35, 17]] as const) expect(t.pixels[4 * (y * t.rw + x) + 3]).toBe(255);
  });
  it("leaves no stripes in gum woven down from a strip with a dark vessel across it", () => {
    const t = make();
    // The photograph: gum above row 10 with a vessel across it at row 6; below, an old tooth's orange neck.
    for (let y = 0; y < t.rh; y++) for (let x = 0; x < t.rw; x++) {
      const i = y * t.rw + x, g = grain(x, y);
      const c = y >= 10 ? NECK : y === 6 ? [150, 60, 70] : GUM;
      t.original.set([c[0]! + g, c[1]! + g, c[2]! + g, 255], 4 * i);
    }
    carryGumDown(t.pixels, t.original, t.rw, t.rh, t.region, 8, 0, t.crowns);
    rollBackStreaks(t.pixels, t.original, t.rw, t.rh, t.region, t.crowns);
    expect(worstStripe(t, 2, 38, 11, 19)).toBeLessThan(STREAK_EXCESS * 1.5);
  });
  it("takes back the whole of a lighter block woven over a shadowed gum, not its edges alone", () => {
    // A 60 × 60 window of a shadowed gum; the region rows 10-49, woven over it as the photograph has it but for a block
    // 30 columns wide (x 10-39) 25 levels lighter, its straight sides two seams (before the weaving, `unwoven`, nothing). The rollback runs 8 pixels from
    // each, and left the middle of the block standing between them (a pale wedge in the gum over a canine's neck).
    const rw = 60, rh = 60, original = new Uint8ClampedArray(rw * rh * 4), pixels = new Uint8ClampedArray(rw * rh * 4);
    const region = new Float32Array(rw * rh), crowns = new Uint8Array(rw * rh);
    const SHADE = [150, 82, 88] as const;
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
      const i = y * rw + x, g = grain(x, y);
      original.set([SHADE[0] + g, SHADE[1] + g, SHADE[2] + g, 255], 4 * i);
      if (y >= 10 && y < 50) region[i] = 1;
      const lift = x >= 10 && x < 40 ? 25 : 0;
      if (y >= 10 && y < 50) pixels.set([SHADE[0] + lift + g, SHADE[1] + lift + g, SHADE[2] + lift + g, 255], 4 * i);
    }
    const unwoven = new Uint8ClampedArray(rw * rh * 4);
    rollBackStreaks(pixels, original, rw, rh, region, crowns, undefined, unwoven, 8);
    const t = { rw, rh, original, pixels, region, crowns };
    let worst = 0;
    for (let y = 12; y < 48; y++) for (let x = 12; x < 38; x++) {
      const i = y * rw + x;
      worst = Math.max(worst, Math.abs(seen(t, i) - lum(original, i)));
    }
    expect(worst).toBeLessThan(STREAK_EXCESS);
  });
  it("never bares an old tooth's dark yellow neck between two new crowns, and gives it back beside one crown alone", () => {
    // A 50 × 40 window: crowns 1 (x 0-14) and 2 (x 25-34) from row 0 down, a crown 3 from x 45; the photograph has an old
    // tooth's dark yellow neck under the region (rows 5-34 of x 15-24, between 1 and 2, and of x 35-44, beside 2 alone),
    // gum elsewhere. The woven gum came out lined across every other row in both.
    const rw = 50, rh = 40, NECK_DARK = [150, 100, 40] as const;
    const original = new Uint8ClampedArray(rw * rh * 4), pixels = new Uint8ClampedArray(rw * rh * 4), unwoven = new Uint8ClampedArray(rw * rh * 4);
    const region = new Float32Array(rw * rh), crowns = new Uint8Array(rw * rh);
    const gap = (x: number) => (x >= 15 && x < 25) || (x >= 35 && x < 45);
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
      const i = y * rw + x, g = grain(x, y);
      const inGap = gap(x) && y >= 5 && y < 35;
      original.set([...(inGap ? NECK_DARK : [GUM[0] + g, GUM[1] + g, GUM[2] + g]), 255], 4 * i);
      if (x < 15 || (x >= 25 && x < 35)) { crowns[i] = x < 15 ? 1 : 2; pixels.set([230, 215, 190, 255], 4 * i); unwoven.set([230, 215, 190, 255], 4 * i); continue; }
      if (x >= 45) continue;
      if (inGap) { region[i] = 1; pixels.set([GUM[0] + (y % 2 ? 24 : 0), GUM[1] + (y % 2 ? 24 : 0), GUM[2] + (y % 2 ? 24 : 0), 255], 4 * i); }
    }
    expect(oldToothBetween(...NECK_DARK)).toBe(true);
    expect(rollBackStreaks(pixels, original, rw, rh, region, crowns, undefined, unwoven, 8)).toBeGreaterThan(0);
    const alphaOf = (x0: number, x1: number) => {
      let a = 0, n = 0;
      for (let y = 8; y < 32; y++) for (let x = x0; x < x1; x++) { a += pixels[4 * (y * rw + x) + 3]!; n++; }
      return a / n;
    };
    // Between 1 and 2 the woven gum stays whole; beside 2 alone (crown 3 is not drawn there) the photograph comes back.
    expect(alphaOf(15, 25)).toBe(255);
    expect(alphaOf(37, 43)).toBeLessThan(128);
  });
  it("never bares an old tooth's light enamel, peach as it is by the gum, beside one crown either", () => {
    // As above, with the old tooth's peach enamel (as red as gum by its red: `gumLikeness` over 0.3) under the region
    // beside crown 2 alone; the photograph's gum about it tells it from the gum.
    const rw = 50, rh = 40, PEACH = [204, 167, 140] as const;
    const original = new Uint8ClampedArray(rw * rh * 4), pixels = new Uint8ClampedArray(rw * rh * 4), unwoven = new Uint8ClampedArray(rw * rh * 4);
    const region = new Float32Array(rw * rh), crowns = new Uint8Array(rw * rh);
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
      const i = y * rw + x, g = grain(x, y), old = x >= 35 && x < 45 && y >= 5 && y < 35;
      original.set([...(old ? PEACH : [GUM[0] + g, GUM[1] + g, GUM[2] + g]), 255], 4 * i);
      if (x >= 25 && x < 35) { crowns[i] = 2; pixels.set([230, 215, 190, 255], 4 * i); unwoven.set([230, 215, 190, 255], 4 * i); continue; }
      if (old) { region[i] = 1; pixels.set([GUM[0] + (y % 2 ? 24 : 0), GUM[1] + (y % 2 ? 24 : 0), GUM[2] + (y % 2 ? 24 : 0), 255], 4 * i); }
    }
    expect(rollBackStreaks(pixels, original, rw, rh, region, crowns, undefined, unwoven, 8)).toBeGreaterThan(0);
    for (let y = 8; y < 32; y++) for (let x = 37; x < 43; x++) expect(pixels[4 * (y * rw + x) + 3], `${x},${y}`).toBe(255);
  });
  it("takes back the woven gum along a crown's side with what goes back beside it, no rim of specks left", () => {
    // A 40 × 40 window of gum; a crown (id 1) from x 25 on, rows 0-39; the region the papilla beside it, x 0-24, rows
    // 5-34, woven as the photograph's gum. In the two columns by the crown (x 23-24, not judged: its antialiased edge)
    // the weave brought down a dark band (rows 15-25); two dark specks beside it (x 21) go back with two pixels round
    // them. The band between them and the crown stayed, a rim of dark specks along the crown's side.
    const rw = 40, rh = 40, original = new Uint8ClampedArray(rw * rh * 4), pixels = new Uint8ClampedArray(rw * rh * 4);
    const region = new Float32Array(rw * rh), crowns = new Uint8Array(rw * rh), unwoven = new Uint8ClampedArray(rw * rh * 4);
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
      const i = y * rw + x, g = grain(x, y);
      original.set([GUM[0] + g, GUM[1] + g, GUM[2] + g, 255], 4 * i);
      if (x >= 25) { crowns[i] = 1; unwoven.set([230, 215, 190, 255], 4 * i); pixels.set([230, 215, 190, 255], 4 * i); continue; }
      if (y >= 5 && y < 35) {
        region[i] = 1;
        const dark = (x >= 23 && y >= 15 && y <= 25) || (x === 21 && (y === 18 || y === 22));
        pixels.set(dark ? [110, 45, 48, 255] : [GUM[0] + g, GUM[1] + g, GUM[2] + g, 255], 4 * i);
      }
    }
    expect(rollBackStreaks(pixels, original, rw, rh, region, crowns, undefined, unwoven)).toBeGreaterThan(0);
    const t = { rw, rh, original, pixels, region, crowns };
    for (let y = 15; y <= 25; y++) for (let x = 21; x <= 24; x++) {
      const i = y * rw + x;
      expect(lum(original, i) - seen(t, i)).toBeLessThan(2 * STREAK_EXCESS);
    }
  });
});

describe("gum in a photograph of warm light", () => {
  // Lab photograph 20: its gum is (156, 92, 56) in the middle, green over blue 19 to 41 where the other photographs
  // have -6 to 15 in the middle; its old teeth's necks stand at green over blue 70 and more.
  const WARM_GUM: [number, number, number] = [156, 92, 56];
  const WARM_NECK: [number, number, number] = [200, 150, 75];
  const NEUTRAL_GUM: [number, number, number] = [171, 96, 91];
  const patch = (rgb: readonly number[], n = 900) => Uint8ClampedArray.from({ length: n * 4 }, (_, i) => (i % 4 === 3 ? 255 : rgb[i % 4]!));
  it("is no gum by the measure drawn up in neutral light, and gum once the measure follows the photograph's own", () => {
    const yellow = gumYellowOf(patch(WARM_GUM));
    expect(yellow).toBeCloseTo((92 - 56) / 255, 5);
    expect(pinkGum(...WARM_GUM)).toBeLessThan(0.3);
    inLightOf(yellow, () => {
      expect(pinkGum(...WARM_GUM)).toBeGreaterThan(0.75);
      // An old tooth's neck is still what is yellower than that gum.
      expect(pinkGum(...WARM_NECK)).toBeLessThan(0.1);
    });
    // Only for the length of the pass.
    expect(pinkGum(...WARM_GUM)).toBeLessThan(0.3);
  });
  it("leaves a photograph of neutral light as it was, and follows no cast beyond its limit", () => {
    expect(warmCastOf(undefined)).toBe(0);
    expect(warmCastOf(gumYellowOf(patch(NEUTRAL_GUM)))).toBe(0);
    expect(warmCastOf(0.5)).toBeCloseTo(0.1, 5);
  });
  it("measures the gum itself: enamel and necks beside it do not move the measure, and a patch too small says nothing", () => {
    const mixed = new Uint8ClampedArray([...patch(NEUTRAL_GUM, 600), ...patch(WARM_NECK, 500), ...patch([236, 226, 205], 500)]);
    expect(gumYellowOf(mixed)).toBeCloseTo((96 - 91) / 255, 5);
    expect(gumYellowOf(patch(WARM_GUM, 100))).toBeUndefined();
  });
});
