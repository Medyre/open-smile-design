import { expect, it } from "vitest";
import { transformPoint2, type Matrix3, type Point2 } from "../core/frames";
import { fitPhotoSimilarity } from "../project/recordAlignment";
import { matchUpperDentalImages, type SampleImage } from "./photoCorrespondence";

const seams = [19, 31, 48, 68, 88, 115, 142, 163, 186, 202, 215];
const contour = (x: number) => 55 + 5 * Math.sin(((x - 20) / 180) * Math.PI) + 2.2 * Math.cos(x * 0.163);
const lip = (x: number) => 32 + 2 * Math.cos(x * 0.057);
const upper = Array.from({ length: 11 }, (_, i) => ({ x: 16 + 20 * i, y: lip(16 + 20 * i) }));
const incisal = Array.from({ length: 11 }, (_, i) => ({ x: 16 + 20 * i, y: contour(16 + 20 * i) }));
const window = {
  opening: [
    ...upper,
    ...upper
      .slice()
      .reverse()
      .map((p) => ({ x: p.x, y: 75 })),
  ],
  incisal,
};
function toothColor(p: Point2, variant: boolean): [number, number, number] {
  const { x, y } = p;
  if (x < 16 || x > 216 || y < lip(x) - (variant ? 7 : 0)) return [144, 65, 75];
  if (y > contour(x)) return [81 + 8 * Math.sin(x / 17), 43, 49];
  const nearest = seams.reduce((a, b) => (Math.abs(b - x) < Math.abs(a - x) ? b : a));
  const stripe = 36 * Math.exp(-((x - nearest + 1.1 * Math.sin(y / 6)) ** 2) / 3);
  const crown = seams.findIndex((n) => n > x);
  const highlight =
    24 *
    Math.exp(-((x - nearest - 4 - Math.cos(crown)) ** 2) / 21 - (y - 43 - 3 * Math.sin(crown)) ** 2 / 20);
  const lum = 162 + 14 * Math.cos(x * 0.14) + 12 * Math.sin(y * 0.26 + x * 0.04) + highlight - stripe;
  return [lum + 18, lum + 8, lum - 4];
}
function image(width: number, height: number, draw: (p: Point2) => number[]): SampleImage {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      rgba.set([...draw({ x, y }), 255], 4 * (y * width + x));
    }
  return { width, height, rgba };
}
const reference = image(240, 100, (p) => toothColor(p, false));
it("recovers a rotated, scaled dental crop with a change of exposure and lip coverage using editable observed points", () => {
  const c = 0.56 * Math.cos(0.08),
    s = 0.56 * Math.sin(0.08);
  const transform: Matrix3 = [c, -s, 9, s, c, 12, 0, 0, 1];
  const moving = image(390, 122, (p) =>
    toothColor(transformPoint2(transform, p), true).map((ch) => ch * 0.76 + 17),
  );
  const pairs = matchUpperDentalImages({ moving, reference, referenceWindow: window });
  expect(pairs?.length).toBeGreaterThanOrEqual(5);
  const fitted = fitPhotoSimilarity(pairs!).uprightReferenceFromMoving;
  for (const p of [
    { x: 80, y: 65 },
    { x: 170, y: 46 },
    { x: 290, y: 50 },
  ]) {
    const actual = transformPoint2(fitted, p),
      expected = transformPoint2(transform, p);
    expect(Math.hypot(actual.x - expected.x, actual.y - expected.y)).toBeLessThan(3.5);
  }
});
it("withholds automatic registration without resolved upper teeth or corresponding texture", () => {
  const blank = image(320, 120, () => [180, 180, 180]);
  expect(matchUpperDentalImages({ moving: blank, reference, referenceWindow: window })).toBeNull();
  const noise = image(340, 130, ({ x, y }) => {
    const v = 90 + (95 * (Math.sin(1.5 * x + 0.85 * y) * Math.cos(0.45 * y) + 1)) / 2;
    return [v + 8, v, v - 6];
  });
  expect(matchUpperDentalImages({ moving: noise, reference, referenceWindow: window })).toBeNull();
  expect(
    matchUpperDentalImages({ moving: reference, reference, referenceWindow: { ...window, incisal: [] } }),
  ).toBeNull();
});
