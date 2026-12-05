import { expect, it } from "vitest";
import { measureRetractedDentition } from "./retractedObservations";
import {
  photoObservationMetrics,
  photoObservationOverlays,
  setObservationPoint,
  sourceDentalPoints,
} from "./photoAesthetics";
import { EMPTY_PLAN, type ViewPlan } from "../core/view";

function twoRows() {
  const width = 460,
    height = 220,
    buf = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let rgb = [164, 65, 80];
      if (y > 106 && y < 134) rgb = [39, 28, 30];
      for (const upper of [true, false]) {
        const mid = upper ? 222 : 244,
          widths = upper ? [57, 42, 35, 30] : [32, 33, 37, 31];
        let edge = 0;
        for (let i = 0; i < widths.length; i++) {
          const x0 = Math.abs(x - mid) - edge,
            span = widths[i]!,
            side = Math.abs(x0 / span - 0.5) * 2;
          edge += span;
          if (x0 < 0 || x0 > span) continue;
          const top = upper ? 38 + 15 * side ** 2 + (i === 1 ? 8 : 0) : 130 + 3 * side;
          const bottom = upper ? 111 - 4 * side : 190 - 18 * side ** 2;
          if (y >= top && y <= bottom) {
            const shade = upper ? 213 : 184;
            rgb = side > 0.94 ? [103, 94, 86] : [shade, shade - 8, shade - 21];
          }
        }
      }
      buf.set([...rgb, 255], (y * width + x) * 4);
    }
  return measureRetractedDentition(buf, width, height);
}
it("locates independent dental midlines and shared neighbour boundaries with no treatment and no face plan", () => {
  const marks = twoRows(),
    pts = new Map(marks.map((m) => [m.id.slice("observed-retracted-".length), m.point]));
  expect(pts.get("upper-seam")!.x).toBeCloseTo(222, -1);
  expect(pts.get("lower-seam")!.x).toBeCloseTo(244, -1);
  expect(pts.get("fdi-11-left")).toEqual(pts.get("fdi-12-right"));
  expect(pts.get("fdi-41-right")).toEqual(pts.get("fdi-31-left"));
  expect(pts.get("fdi-31-cervical")!.y).toBeGreaterThan(175);
  expect(pts.get("fdi-11-incisal")!.y).toBeGreaterThan(100);
  expect(measureRetractedDentition(new Uint8ClampedArray(180 * 100 * 4).fill(200), 180, 100)).toEqual([]);
});
it("keeps source corrections isolated, resets to detection and calculates widths, height and axis in calibrated units only", () => {
  const photo = { widthPx: 640, heightPx: 480, name: "test", url: "fixture" };
  const plan: ViewPlan = { ...EMPTY_PLAN, photo, landmarks: twoRows(), scaleApproximate: true, mmPerPx: 0.1 };
  const candidate = sourceDentalPoints(plan, "retracted").get("fdi-11-incisal")!;
  const manual = { x: candidate.point.x + 3, y: candidate.point.y + 8 };
  const changed = setObservationPoint(plan, "retracted", "fdi-11-incisal", manual);
  expect(sourceDentalPoints(changed, "retracted").get("fdi-11-incisal")?.origin).toBe("hand");
  expect(sourceDentalPoints(changed, "portrait").has("fdi-11-incisal")).toBe(false);
  const h = photoObservationMetrics(changed, "retracted").find((m) => m.key === "visible-height")!;
  const calibrated = photoObservationMetrics({ ...changed, scaleApproximate: false }, "retracted").find(
    (m) => m.key === "visible-height",
  )!;
  expect(h.unit).toBe("px");
  expect(calibrated.unit).toBe("mm");
  expect(calibrated.value).toBeCloseTo(h.value! * 0.1);
  expect(photoObservationOverlays(changed, "retracted").find((o) => o.id === "fdi-11-axis")?.points[1]).toBe(manual);
  expect(
    sourceDentalPoints(setObservationPoint(changed, "retracted", "fdi-11-incisal", null), "retracted").get(
      "fdi-11-incisal",
    ),
  ).toBe(candidate);
  expect(setObservationPoint(plan, "retracted", "fdi-11-incisal", { x: -1, y: 20 })).toBe(plan);
});
