import { withUpperDentalObservation } from "./landmarks";
import { describe, expect, it } from "vitest";
import { detectUpperToothBand } from "./toothBand";

function measure(sideLight: number, lowerTeeth = false) {
  const w = 120;
  const h = 58;
  const rgba = new Uint8ClampedArray(w * h * 4);
  const upper = [{ x: 8, y: 25 }, { x: 30, y: 15 }, { x: 60, y: 12 }, { x: 90, y: 15 }, { x: 112, y: 25 }];
  const lower = upper.map(({ x, y }) => ({ x, y: 25 + (25 - y) * 1.7 }));
  for (let x = 0; x < w; x++) {
    const i = upper.findIndex((p) => p.x > x);
    const a = upper[i - 1];
    const b = upper[i];
    const top = a && b ? a.y + (b.y - a.y) * (x - a.x) / (b.x - a.x) : 25;
    const bottom = 25 + (25 - top) * 1.7;
    for (let y = 0; y < h; y++) {
      let rgb = [162, 85, 88];
      if (top <= y && y < bottom) {
        rgb = [44, 24, 28];
        if (x >= 19 && x <= 101 && y <= 26) rgb = [201, 191, 164];
        if (lowerTeeth && x >= 27 && x <= 94 && y >= 34) rgb = [248, 244, 235];
      }
      const gain = 1 + sideLight * (x - 60) / 60;
      rgba.set([...rgb.map((channel) => gain * channel), 255], 4 * (y * w + x));
    }
  }
  return detectUpperToothBand(rgba, w, h, 0, 0, upper, lower, 128);
}

describe("visible upper teeth", () => {
  it("keeps the midline centered under opposite side lighting", () => {
    for (const lighting of [-0.4, 0, 0.4]) {
      const band = measure(lighting);
      expect(band).not.toBeNull();
      expect(Math.abs(band!.midX - 60)).toBeLessThan(2);
    }
  });

  it("locates the upper incisal edge with brighter lower incisors in view", () => {
    const band = measure(0, true);
    expect(band).not.toBeNull();
    expect(Math.abs(band!.centralIncisalY - 26.5)).toBeLessThan(1);
  });

  it("stops at the occlusal contact valley when upper and lower teeth touch without a dark gap", () => {
    const w = 120;
    const h = 58;
    const rgba = new Uint8ClampedArray(w * h * 4);
    const upper = [{ x: 8, y: 25 }, { x: 30, y: 15 }, { x: 60, y: 12 }, { x: 90, y: 15 }, { x: 112, y: 25 }];
    const lower = upper.map(({ x, y }) => ({ x, y: 25 + (25 - y) * 1.7 }));
    for (let x = 0; x < w; x++) {
      const i = upper.findIndex((p) => p.x > x);
      const a = upper[i - 1];
      const b = upper[i];
      const top = a && b ? a.y + (b.y - a.y) * (x - a.x) / (b.x - a.x) : 25;
      const bottom = 25 + (25 - top) * 1.7;
      for (let y = 0; y < h; y++) {
        let rgb = [162, 85, 88];
        if (top <= y && y < bottom) {
          rgb = [44, 24, 28];
          if (x >= 20 && x <= 100) {
            // Touching upper & lower incisors with only a subtle occlusal shadow crease at y = 27
            const crease = Math.exp(-0.5 * ((y - 27) / 1.1) ** 2);
            const shade = 1 - 0.34 * crease;
            rgb = [212 * shade, 204 * shade, 184 * shade];
          }
        }
        rgba.set([...rgb, 255], 4 * (y * w + x));
      }
    }
    const band = detectUpperToothBand(rgba, w, h, 0, 0, upper, lower, 128);
    expect(band).not.toBeNull();
    expect(Math.abs(band!.centralIncisalY - 27)).toBeLessThan(1.2);
  });

  it("refines midline toward a genuine 11/21 interproximal crease", () => {
    const w = 120;
    const h = 58;
    const rgba = new Uint8ClampedArray(w * h * 4);
    const upper = [{ x: 8, y: 25 }, { x: 30, y: 15 }, { x: 60, y: 12 }, { x: 90, y: 15 }, { x: 112, y: 25 }];
    const lower = upper.map(({ x, y }) => ({ x, y: 25 + (25 - y) * 1.7 }));
    const creaseX = 63;
    for (let x = 0; x < w; x++) {
      const i = upper.findIndex((p) => p.x > x);
      const a = upper[i - 1];
      const b = upper[i];
      const top = a && b ? a.y + (b.y - a.y) * (x - a.x) / (b.x - a.x) : 25;
      const bottom = 25 + (25 - top) * 1.7;
      for (let y = 0; y < h; y++) {
        let rgb = [162, 85, 88];
        if (top <= y && y < bottom) {
          rgb = [44, 24, 28];
          if (x >= 19 && x <= 101 && y <= 26) {
            const seam = Math.exp(-0.5 * ((x - creaseX) / 0.9) ** 2);
            const shade = 1 - 0.30 * seam;
            rgb = [215 * shade, 206 * shade, 186 * shade];
          }
        }
        rgba.set([...rgb, 255], 4 * (y * w + x));
      }
    }
    const band = detectUpperToothBand(rgba, w, h, 0, 0, upper, lower, 128);
    expect(band).not.toBeNull();
    expect(band!.midX).toBeGreaterThan(61.5);
    expect(Math.abs(band!.midX - creaseX)).toBeLessThan(1.2);
    expect(band!.seamX).toBeCloseTo(creaseX, 0);
    const face = {
      landmarks: [], mouthOpening: [...upper,...lower.slice().reverse()],
      lines: [{key:"midline",points:[{x:55,y:0},{x:55,y:h}]},{key:"smileCurve",points:lower}] as const,
    };
    const measured = withUpperDentalObservation(face,band);
    expect(measured.lines).toBe(face.lines);
    expect(measured.landmarks.find(p => p.id === "observed-upper-seam")!.point.x).toBeCloseTo(creaseX,0);
    expect(measured.landmarks.filter(p => p.id.startsWith("observed-upper-incisal-"))).toHaveLength(band!.smileCurve.length);
    const coarse = withUpperDentalObservation(face,{...band!,seamX:undefined});
    expect(coarse.landmarks.some(p => p.id === "observed-upper-seam")).toBe(false);

  });

  /** Upper and lower incisors touching, a dark band under the lower edges, creases where asked. */
  function closedBite(opts: { readonly creaseY: number; readonly gapY?: number; readonly seams?: readonly number[] }) {
    const w = 120;
    const h = 58;
    const rgba = new Uint8ClampedArray(w * h * 4);
    const upper = [{ x: 8, y: 25 }, { x: 30, y: 15 }, { x: 60, y: 12 }, { x: 90, y: 15 }, { x: 112, y: 25 }];
    const lower = upper.map(({ x, y }) => ({ x, y: 25 + (25 - y) * 1.7 }));
    for (let x = 0; x < w; x++) {
      const i = upper.findIndex((p) => p.x > x);
      const a = upper[i - 1];
      const b = upper[i];
      const top = a && b ? a.y + (b.y - a.y) * (x - a.x) / (b.x - a.x) : 25;
      const bottom = 25 + (25 - top) * 1.7;
      for (let y = 0; y < h; y++) {
        let rgb = [162, 85, 88];
        if (top <= y && y < bottom) {
          rgb = [44, 24, 28];
          if (x >= 20 && x <= 100 && (opts.gapY === undefined || y < opts.gapY)) {
            const crease = Math.exp(-0.5 * ((y - opts.creaseY) / 1.1) ** 2);
            const seam = Math.max(0, ...(opts.seams ?? []).map((sx) => Math.exp(-0.5 * ((x - sx) / 0.9) ** 2))) * (y < opts.creaseY ? 1 : 0);
            const shade = (1 - 0.34 * crease) * (1 - 0.3 * seam);
            rgb = [212 * shade, 204 * shade, 184 * shade];
          }
        }
        rgba.set([...rgb, 255], 4 * (y * w + x));
      }
    }
    return { rgba, w, h, upper, lower };
  }

  it("stops at the occlusal contact crease even when a dark drop exists below the lower teeth", () => {
    const { rgba, w, h, upper, lower } = closedBite({ creaseY: 27, gapY: 38 });
    const band = detectUpperToothBand(rgba, w, h, 0, 0, upper, lower, 128);
    expect(band).not.toBeNull();
    expect(Math.abs(band!.centralIncisalY - 27)).toBeLessThan(1.2);
  });

  it("looks for the 11/21 contact near the facial midline carried to the teeth", () => {
    const { rgba, w, h, upper, lower } = closedBite({ creaseY: 27, seams: [52, 69] });
    const near = detectUpperToothBand(rgba, w, h, 0, 0, upper, lower, 128, 67);
    expect(near!.seamX).toBeCloseTo(69, 0);
    const other = detectUpperToothBand(rgba, w, h, 0, 0, upper, lower, 128, 53);
    expect(other!.seamX).toBeCloseTo(52, 0);
  });

  it("looks further from the facial midline when the head is turned", () => {
    // The contact 7 mm from where the facial midline was carried to the teeth: on a frontal face that
    // is not the 11/21 contact; on a face turned by 26° the carrying itself is that uncertain (SFHQ
    // panel face 13 of 1 December, a wide-open smile whose photo-left 12/13 were left undrawn).
    const { rgba, w, h, upper, lower } = closedBite({ creaseY: 27, seams: [69] });
    const frontal = detectUpperToothBand(rgba, w, h, 0, 0, upper, lower, 128, 55);
    expect(frontal!.seamX).toBeUndefined();
    const turned = detectUpperToothBand(rgba, w, h, 0, 0, upper, lower, 128, 55, 0.45);
    expect(turned!.seamX).toBeCloseTo(69, 0);
  });
});
