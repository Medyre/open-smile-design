import { describe, expect, it } from "vitest";
import type { Point } from "../core/view";
import { mapFaceLandmarks } from "./landmarks";

const PHOTO = { widthPx: 1200, heightPx: 800 };
const UP = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308];
const DOWN = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308];
const PUPILS = [{ x: 515, y: 286 }, { x: 705, y: 286 }];
const CORNERS = [{ x: 529, y: 472 }, { x: 699, y: 472 }];

function portrait(openingPx = 20) {
  const points: Point[] = [];
  points[468] = PUPILS[0]!;
  points[473] = PUPILS[1]!;
  points[61] = CORNERS[0]!;
  points[291] = CORNERS[1]!;
  points[168] = { x: 609, y: 266 };
  points[2] = { x: 612, y: 410 };
  points[0] = { x: 615, y: 465 };
  points[152] = { x: 622, y: 613 };
  for (const [index, id] of UP.entries()) {
    const t = index / (UP.length - 1);
    const width = 158;
    const arch = Math.sin(t * Math.PI);
    points[id] = { x: 535 + t * width, y: 472 + 9 * arch };
    points[DOWN[index]!] = { x: 535 + t * width, y: 472 + (9 + openingPx) * arch };
  }
  return points;
}

function normalize(points: Point[], { widthPx, heightPx } = PHOTO) {
  return points.map(({ x, y }) => ({ x: x / widthPx, y: y / heightPx }));
}

const front = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

describe("mapping face landmarks", () => {
  it("keeps image scale, both iris centres, and the connected innermost lip points", () => {
    const points = portrait();
    const detection = mapFaceLandmarks(normalize(points), front, PHOTO)!;
    expect(detection.lines[1]).toEqual({ key: "interpupillary", points: PUPILS });
    expect(detection.lines[2]).toEqual({ key: "commissural", points: CORNERS });
    expect(detection.landmarks[0]).toEqual({ id: "right-pupil", point: PUPILS[0] });
    expect(detection.mouthOpening).toHaveLength(20);
    for (const [index, landmark] of [[0, 78], [5, 13], [10, 308], [15, 14]] as const) {
      expect(detection.mouthOpening[index]!.x).toBeCloseTo(points[landmark]!.x, 6);
      expect(detection.mouthOpening[index]!.y).toBeCloseTo(points[landmark]!.y, 6);
    }
    const [top, bottom] = detection.lines[0]!.points;
    expect(top!.x).toBeCloseTo(609, 0);
    expect(bottom!.x).toBeGreaterThan(617);
    expect(bottom!.y).toBe(613);
  });

  it("rotates and scales all guides with a 10° rolled photo", () => {
    const angle = Math.PI / 18;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const transform = ({ x, y }: Point) => ({ x: 2 * (x * c - y * s), y: 2 * (x * s + y * c) });
    const sizing = { widthPx: PHOTO.widthPx * 2, heightPx: PHOTO.heightPx * 2 };
    const rolled = [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const source = mapFaceLandmarks(normalize(portrait()), front, PHOTO)!;
    const result = mapFaceLandmarks(normalize(portrait().map(transform), sizing), rolled, sizing)!;
    for (const [index, line] of source.lines.entries()) {
      line.points.map(transform).forEach((expected, pointIndex) => {
        const actual = result.lines[index]!.points[pointIndex]!;
        expect(actual.x).toBeCloseTo(expected.x, 6);
        expect(actual.y).toBeCloseTo(expected.y, 6);
      });
    }
  });

  const columnMajor = (m: readonly number[]) => m.map((_, i) => m[(i % 4) * 4 + Math.floor(i / 4)]!);

  it("extracts signed head yaw from the 3D pose matrix invariant to head roll", () => {
    const yaw = Math.PI / 12; // 15° toward photo-right (+X)
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    // Rotation around +Y: +Z column = [sin(yaw), 0, cos(yaw)]
    const turnedRight = [cy, 0, sy, 0, 0, 1, 0, 0, -sy, 0, cy, 0, 0, 0, 0, 1];
    const turnedLeft = [cy, 0, -sy, 0, 0, 1, 0, 0, sy, 0, cy, 0, 0, 0, 0, 1];
    const pts = normalize(portrait());

    const neutral = mapFaceLandmarks(pts, front, PHOTO)!;
    // The matrices above are written row by row; MediaPipe hands them over column-major.
    const right = mapFaceLandmarks(pts, columnMajor(turnedRight), PHOTO)!;
    const left = mapFaceLandmarks(pts, columnMajor(turnedLeft), PHOTO)!;
    expect(neutral.headYawRad).toBeCloseTo(0, 6);
    expect(right.headYawRad).toBeCloseTo(yaw, 5);
    expect(left.headYawRad).toBeCloseTo(-yaw, 5);

    // Apply 10° in-plane roll on top of the 15° yaw (Rz(roll) * Ry(yaw))
    const roll = Math.PI / 18;
    const cr = Math.cos(roll);
    const sr = Math.sin(roll);
    const transform = ({ x, y }: Point) => ({ x: x * cr - y * sr, y: x * sr + y * cr });
    // In MediaPipe (+Y up), photo-clockwise roll rotates +Z column [sy, 0, cy] -> [cr*sy, -sr*sy, cy]
    const rolledYaw = [
      cr * cy, sr, cr * sy, 0,
      -sr * cy, cr, -sr * sy, 0,
      -sy, 0, cy, 0,
      0, 0, 0, 1,
    ];
    const rolledRight = mapFaceLandmarks(normalize(portrait().map(transform)), columnMajor(rolledYaw), PHOTO)!;
    expect(rolledRight.headYawRad).toBeCloseTo(yaw, 5);
  });

  it("accepts a front-facing crop that still includes the eyes and lips", () => {
    const crop = { ...PHOTO, heightPx: 520 };
    expect(mapFaceLandmarks(normalize(portrait(), crop), front, crop)).not.toBeNull();
  });

  it("rejects closed, nearly closed, and crossed openings", () => {
    expect(mapFaceLandmarks(normalize(portrait(0)), front, PHOTO)).toBeNull();
    expect(mapFaceLandmarks(normalize(portrait(3)), front, PHOTO)).toBeNull();
    expect(mapFaceLandmarks(normalize(portrait(-20)), front, PHOTO)).toBeNull();
  });

  it("rejects strong yaw or pitch and invalid landmark results", () => {
    const offAngle = Math.PI / 4;
    const c = Math.cos(offAngle);
    const s = Math.sin(offAngle);
    const turned = [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1];
    const lookingUp = [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1];
    const points = normalize(portrait());
    expect(mapFaceLandmarks(points, turned, PHOTO)).toBeNull();
    expect(mapFaceLandmarks(points, lookingUp, PHOTO)).toBeNull();
    expect(mapFaceLandmarks(points, [], PHOTO)).toBeNull();
    points[473] = { x: NaN, y: 0.3 };
    expect(mapFaceLandmarks(points, front, PHOTO)).toBeNull();
  });
});
