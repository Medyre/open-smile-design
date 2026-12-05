import { describe, expect, it } from "vitest";
import type { PhotoRaster, Point } from "./ownTeeth";
import { frameFromLateral, frameFromMarks, readCanineForm } from "./canineForm";

/**
 * A synthetic row: gum above y = 60, the mouth's dark below y = 230, between them a lateral (x 140–200) and a
 * canine (x 72–138) of the same tooth colour, the canine stained in a band and narrowing to a cusp at x 105,
 * y 210, a dark interproximal line at x 138–140 and another at x 70–72 before a premolar.
 */
function scene(): PhotoRaster {
  const W = 260, H = 260, data = new Uint8ClampedArray(W * H * 4);
  const set = (x: number, y: number, [r, g, b]: number[]) => { const i = (y * W + x) * 4; data[i] = r!; data[i + 1] = g!; data[i + 2] = b!; data[i + 3] = 255; };
  const gum = [200, 110, 120], mouth = [40, 20, 25], enamel = [235, 225, 205], stain = [205, 180, 130], slit = [150, 120, 110];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let c = y < 60 ? gum : mouth;
    if (y >= 60 && y < 230) {
      // The lateral, the canine with its cusp, a premolar beyond.
      if (x >= 140 && x < 200 && y < 200) c = enamel;
      const half = y < 150 ? 33 : 33 * (1 - (y - 150) / 62);
      if (Math.abs(x - 105) <= half && y < 212) c = y > 110 && y < 130 ? stain : enamel;
      if (x >= 30 && x < 70 && y < 190) c = enamel;
      if ((x >= 138 && x < 140) || (x >= 70 && x < 72)) if (y < 200) c = slit;
    }
    set(x, y, c);
  }
  return { data, width: W, height: H, x0: 0, y0: 0, k: 1 };
}

const mark = (id: string, x: number, y: number) => ({ id: "observed-retracted-fdi-" + id, point: { x, y } });

describe("a canine's form read row by row", () => {
  it("is the stained canine's whole form, between its interproximal lines, from the gum to its cusp", () => {
    const marks = [mark("13-left", 72, 120), mark("13-right", 138, 120), mark("13-cervical", 105, 62), mark("13-cusp", 105, 208)];
    const frame = frameFromMarks(13, marks)!;
    const form = readCanineForm(scene(), frame, 13)!;
    expect(form).not.toBeNull();
    const xs = form.outline.map((p: Point) => p.x), ys = form.outline.map((p: Point) => p.y);
    expect(Math.min(...xs)).toBeGreaterThan(67);
    expect(Math.max(...xs)).toBeLessThan(142);
    expect(Math.min(...ys)).toBeLessThan(66);
    expect(Math.max(...ys)).toBeGreaterThan(200);
    // Its mesial contact is on the lateral's side (the photo's right for 13).
    expect(form.mesialContact.x).toBeGreaterThan(form.distalContact.x);
  });

  it("is found beyond the lateral where the reader gave the canine no mark", () => {
    const marks = [mark("12-left", 140, 130), mark("12-right", 200, 130), mark("12-cervical", 170, 62), mark("12-incisal", 170, 198)];
    const frame = frameFromLateral(13, marks)!;
    expect(frame).not.toBeNull();
    const form = readCanineForm(scene(), frame, 13);
    expect(form).not.toBeNull();
    const xs = form!.outline.map((p: Point) => p.x);
    // Between the two interproximal lines, not into the lateral or the premolar.
    expect(Math.min(...xs)).toBeGreaterThan(67);
    expect(Math.max(...xs)).toBeLessThan(142);
  });
});
