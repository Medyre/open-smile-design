import { describe, expect, it } from "vitest";
import { IDENTITY_4, multiplyMatrix4, transformPoint3, type Matrix4, type Point3 } from "../core/frames";
import { MAX_WAXUP_REGISTRATION_ERROR_MM, MAX_WAXUP_REGISTRATION_PAIRS, MAX_WAXUP_REGISTRATION_RMS_MM, registerWaxup, type WaxupPointPair } from "./registration";

const landmarks: readonly Point3[] = [
  { x: -22, y: 1, z: 11 },
  { x: 18, y: -4, z: 7 },
  { x: 6, y: 8, z: 3 },
  { x: -16, y: 2, z: -6 },
  { x: 1, y: -5, z: -5 },
  { x: -7, y: 9, z: 1 },
  { x: 19, y: 4, z: 15 },
  { x: 10, y: 6, z: -3 },
];
const heldOut: Point3 = { x: -14, y: -8, z: 13 };
const waxupFromLocal: Matrix4 = [
  0, 0, 1, 4087,
  0, 1, 0, -1221,
  -1, 0, 0, 815,
  0, 0, 0, 1,
];

function sourceFromWaxup(pitch: number, yaw: number): Matrix4 {
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  return multiplyMatrix4(
    [1, 0, 0, -8515, 0, cp, -sp, 889, 0, sp, cp, 216, 0, 0, 0, 1],
    [cy, 0, sy, 0, 0, 1, 0, 0, -sy, 0, cy, 0, 0, 0, 0, 1],
  );
}

function makePairs(matrix: Matrix4, points = landmarks): WaxupPointPair[] {
  return points.map((point) => {
    const waxup = transformPoint3(waxupFromLocal, point);
    return { waxup, source: transformPoint3(matrix, waxup) };
  });
}

function distance(a: Point3, b: Point3) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

describe("rigid wax-up registration", () => {
  it.each([
    [0.24, -0.37, 3],
    [-0.68, 0.93, 8],
    [0, Math.PI, 8],
  ])("recovers the source transform for pitch %s and yaw %s with %s picks", (pitch, yaw, count) => {
    const expected = sourceFromWaxup(pitch, yaw);
    const result = registerWaxup(makePairs(expected, landmarks.slice(0, count)));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.alignment.kind).toBe("rigid");
    const fitted = result.alignment["source<-waxup"];
    fitted.forEach((component, i) => expect(component).toBeCloseTo(expected[i]!, 6));
    const unseen = transformPoint3(waxupFromLocal, heldOut);
    expect(distance(transformPoint3(fitted, unseen), transformPoint3(expected, unseen))).toBeLessThan(1e-8);
    expect(result.alignment.residual.rmsMm).toBeLessThan(1e-8);
    expect(result.alignment.residual.maxMm).toBeLessThan(1e-8);
  });

  it("reports Euclidean errors for every noisy pick and keeps the transform rigid", () => {
    const expected = sourceFromWaxup(-0.13, 0.29);
    const pairs = makePairs(expected).map(({ waxup, source }, i) => ({
      waxup,
      source: {
        x: source.x + 0.1 * Math.sin(3 * i),
        y: source.y + 0.08 * Math.cos(8 * i),
        z: source.z + 0.12 * Math.cos(5 * i),
      },
    }));
    const result = registerWaxup(pairs);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const fitted = result.alignment["source<-waxup"];
    const errors = pairs.map(({ source, waxup }) => distance(source, transformPoint3(fitted, waxup)));
    expect(result.errorsMm).toEqual(errors);
    expect(result.alignment.residual.rmsMm).toBeCloseTo(Math.hypot(...errors) / Math.sqrt(errors.length), 12);
    expect(result.alignment.residual.maxMm).toBe(Math.max(...errors));
    const unseen = transformPoint3(waxupFromLocal, heldOut);
    expect(distance(transformPoint3(fitted, unseen), transformPoint3(expected, unseen))).toBeLessThan(0.15);
    for (const i of [1, 2, 3]) {
      expect(distance(transformPoint3(fitted, pairs[0]!.waxup), transformPoint3(fitted, pairs[i]!.waxup)))
        .toBeCloseTo(distance(pairs[0]!.waxup, pairs[i]!.waxup), 10);
    }
  });

  it("flags a mismatched pick without silently dropping it", () => {
    const pairs = makePairs(sourceFromWaxup(0.37, 0.21));
    const last = pairs.at(-1)!;
    pairs[pairs.length - 1] = { ...last, source: { ...last.source, z: last.source.z + 4 } };
    const result = registerWaxup(pairs);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("inconsistent-pairs");
    expect(result.errorsMm).toHaveLength(pairs.length);
    expect(result.residual!.maxMm).toBeGreaterThan(MAX_WAXUP_REGISTRATION_ERROR_MM);
    expect(result.errorsMm!.at(-1)).toBe(result.residual!.maxMm);
  });

  it("rejects a scaled export", () => {
    const scaled: Matrix4 = [1.18, 0, 0, 12, 0, 1.18, 0, 23, 0, 0, 1.18, 34, 0, 0, 0, 1];
    const result = registerWaxup(makePairs(scaled));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("inconsistent-pairs");
    expect(result.residual!.rmsMm).toBeGreaterThan(MAX_WAXUP_REGISTRATION_RMS_MM);
  });

  it("rejects a clear mirror fit even below the residual limits", () => {
    const mirrored: Matrix4 = [-1, 0, 0, -200, 0, 1, 0, 250, 0, 0, 1, 300, 0, 0, 0, 1];
    const smallTetrahedron = [
      { x: 0, y: 0, z: 0 }, { x: 0.3, y: 0, z: 0 },
      { x: 0, y: 0.4, z: 0 }, { x: 0, y: 0, z: 0.5 },
    ];
    const result = registerWaxup(makePairs(mirrored, smallTetrahedron));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("inconsistent-pairs");
    expect(result.residual!.rmsMm).toBeLessThan(MAX_WAXUP_REGISTRATION_RMS_MM);
    expect(result.residual!.maxMm).toBeLessThan(MAX_WAXUP_REGISTRATION_ERROR_MM);
  });

  it("rejects insufficient, repeated, non-finite and collinear picks", () => {
    const pairs = makePairs(IDENTITY_4);
    expect(registerWaxup(pairs.slice(0, 2))).toEqual({ ok: false, reason: "insufficient-pairs" });
    expect(registerWaxup(Array<WaxupPointPair>(MAX_WAXUP_REGISTRATION_PAIRS + 1).fill(pairs[0]!)))
      .toEqual({ ok: false, reason: "too-many-pairs" });
    expect(registerWaxup([pairs[0]!, pairs[1]!, { ...pairs[2]!, source: pairs[0]!.source }]))
      .toEqual({ ok: false, reason: "duplicate-points" });
    expect(registerWaxup([pairs[0]!, pairs[1]!, { ...pairs[2]!, waxup: pairs[0]!.waxup }]))
      .toEqual({ ok: false, reason: "duplicate-points" });
    expect(registerWaxup([pairs[0]!, pairs[1]!, { ...pairs[2]!, waxup: { x: NaN, y: 0, z: 0 } }]))
      .toEqual({ ok: false, reason: "invalid-point" });
    const collinear = makePairs(IDENTITY_4, [-1, 0, 1].map((x) => ({ x, y: x * 0.1, z: 2 * x })));
    expect(registerWaxup(collinear)).toEqual({ ok: false, reason: "degenerate-points" });
  });
});
