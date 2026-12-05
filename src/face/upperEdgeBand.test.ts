import { describe, expect, it } from "vitest";
import { upperEdgeBand } from "./retractedObservations";

/** A photograph of horizontal bands, top to bottom: [share of the height where it ends, r, g, b]. */
function bands(width: number, height: number, list: readonly (readonly [number, number, number, number])[]): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(4 * width * height);
  for (let y = 0; y < height; y++) {
    const [, r, g, b] = list.find(([end]) => y < end * height) ?? list[list.length - 1]!;
    for (let x = 0; x < width; x++) rgba.set([r, g, b, 255], 4 * (y * width + x));
  }
  return rgba;
}
const GUM = [200, 110, 120] as const, ENAMEL = [225, 215, 190] as const, TONGUE = [170, 90, 95] as const;

describe("the upper edges where no upper row was read", () => {
  it("stand where the first band of enamel ends going down: gum, upper teeth, tongue", () => {
    const rgba = bands(300, 200, [[0.15, ...GUM], [0.4, ...ENAMEL], [0.8, ...TONGUE], [1, ...ENAMEL]]);
    const band = upperEdgeBand(rgba, 300, 200);
    expect(band).not.toBeNull();
    expect(band!.edgeY / 200).toBeCloseTo(0.4, 1);
  });

  it("are not taken from a pale band in the top quarter of the frame (a lip or skin over the mouth)", () => {
    const rgba = bands(300, 200, [[0.2, ...ENAMEL], [0.6, ...GUM], [1, ...TONGUE]]);
    expect(upperEdgeBand(rgba, 300, 200)).toBeNull();
  });
});
