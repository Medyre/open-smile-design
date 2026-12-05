import { describe, expect, it } from "vitest";
import { arcTable, archZ, MEAN_ARCH, pointAtArc, type ArchShape } from "./archForm";
import { project, type ArchCamera } from "./camera";
import { fitArch, type ArchMarks } from "./fitArch";
import { layArch, seeArch } from "./seeArch";

const DEG = Math.PI / 180;

/** The marks a photograph of the front six gives: seams 14|13 … 23|24, the edges and tips, the zeniths. */
function frontMarks(shape: ArchShape, camera: ArchCamera, positions = [1, 2, 3]): ArchMarks {
  const seen = seeArch(layArch(shape, { lastPosition: 7 }), camera);
  const seams: { mesial: number; distal: number; x: number; y?: number }[] = [{ mesial: 11, distal: 21, x: seen.get(11)!.seam.x, y: seen.get(11)!.seam.y }];
  for (const q of [1, 2]) for (const pos of positions) {
    const t = seen.get(q * 10 + pos + 1)!;
    seams.push({ mesial: q * 10 + pos, distal: q * 10 + pos + 1, x: t.seam.x, y: t.seam.y });
  }
  const fdis = [1, 2].flatMap((q) => positions.map((pos) => q * 10 + pos));
  return {
    seams,
    tips: fdis.map((fdi) => ({ fdi, point: seen.get(fdi)!.tip })),
    zeniths: fdis.map((fdi) => ({ fdi, point: seen.get(fdi)!.zenith })),
  };
}

describe("the arch", () => {
  it("is the beta curve: zero at the incisors, its depth at its ends, symmetric", () => {
    expect(archZ(MEAN_ARCH, 0)).toBe(0);
    expect(archZ(MEAN_ARCH, MEAN_ARCH.width / 2)).toBeCloseTo(MEAN_ARCH.depth, 6);
    expect(archZ(MEAN_ARCH, -10)).toBeCloseTo(archZ(MEAN_ARCH, 10), 9);
  });

  it("is walked by arc length", () => {
    const table = arcTable(MEAN_ARCH);
    const a = pointAtArc(table, 20), b = pointAtArc(table, 20.5);
    expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeCloseTo(0.5, 2);
    // The mean crowns 11–17 (55 mm) end near the end of the mean arch.
    expect(table.length).toBeGreaterThan(52);
    expect(table.length).toBeLessThan(64);
  });

  it("puts the mean canines' middles 25–30 mm across at their contacts and 9–13 mm deep", () => {
    const teeth = layArch(MEAN_ARCH, { lastPosition: 3 });
    const c13 = teeth.find((t) => t.fdi === 13)!, c23 = teeth.find((t) => t.fdi === 23)!;
    const mid = (t: typeof c13) => ({ x: (t.mesial.x + t.distal.x) / 2, z: (t.mesial.z + t.distal.z) / 2 });
    expect(mid(c23).x - mid(c13).x).toBeGreaterThan(25);
    expect(mid(c23).x - mid(c13).x).toBeLessThan(30);
    expect(mid(c23).z).toBeGreaterThan(9);
    expect(mid(c23).z).toBeLessThan(13);
  });
});

describe("seeing the arch", () => {
  const camera: ArchCamera = { pxPerMm: 12, distanceMm: 380, yaw: 0, pitch: 0, roll: 0, cx: 500, cy: 300 };

  it("shows the incisal contact where the camera puts it and the two sides as mirrors", () => {
    const seen = seeArch(layArch(MEAN_ARCH), camera);
    const p = project(camera, { x: 0, y: 0, z: 0 });
    expect(p.x).toBeCloseTo(500, 9);
    expect(p.y).toBeCloseTo(300, 9);
    for (const pos of [1, 2, 3, 4, 5]) {
      const r = seen.get(10 + pos)!, l = seen.get(20 + pos)!;
      expect(r.distalEdge.x - 500).toBeCloseTo(500 - l.distalEdge.x, 6);
      expect(r.turnDeg).toBeCloseTo(l.turnDeg, 6);
    }
  });

  it("makes the back teeth narrower, more turned, more hidden and further away than the front", () => {
    const seen = seeArch(layArch(MEAN_ARCH), camera);
    const width = (fdi: number) => Math.abs(seen.get(fdi)!.distalEdge.x - seen.get(fdi)!.seam.x);
    expect(width(22)).toBeLessThan(width(21));
    expect(width(24)).toBeLessThan(width(23));
    expect(width(25)).toBeLessThan(width(24));
    for (const [a, b] of [[21, 22], [22, 23], [23, 24], [24, 25]] as const) {
      expect(seen.get(b)!.turnDeg).toBeGreaterThan(seen.get(a)!.turnDeg);
      expect(seen.get(b)!.depthMm).toBeGreaterThan(seen.get(a)!.depthMm);
    }
    expect(seen.get(21)!.hidden).toBe(0);
    expect(seen.get(24)!.hidden).toBeGreaterThan(0.1);
    expect(seen.get(24)!.hidden).toBeLessThan(0.9);
    // The premolars' share of a central, the 70 % recurring ratio's neighbourhood or below.
    expect(width(24) / width(21)).toBeGreaterThan(0.2);
    expect(width(24) / width(21)).toBeLessThan(0.65);
  });

  it("hides the premolar's mesial part behind the canine: the seam is the canine's silhouette, beyond the contact", () => {
    const teeth = layArch(MEAN_ARCH);
    const seen = seeArch(teeth, camera);
    const contact = project(camera, { ...teeth.find((t) => t.fdi === 23)!.distal, y: 4 });
    expect(seen.get(24)!.seam.x).toBeGreaterThan(contact.x);
    expect(seen.get(24)!.mesialX).toBeLessThan(seen.get(24)!.seam.x);
  });
});

describe("fitting the arch to the front teeth", () => {
  const truthShape: ArchShape = { width: 55, depth: 45, exponent: 0.88 };
  const truthCamera: ArchCamera = { pxPerMm: 9.5, distanceMm: 340, yaw: 6 * DEG, pitch: 5 * DEG, roll: -2 * DEG, cx: 640, cy: 410 };

  // The distance shows only in how much smaller the back of the row is (1 % between 330 and 390 mm
  // for a premolar): the picture hardly determines it, its prior holds it, and the back teeth do not
  // depend on it. A camera at 330 mm is found at about 390.
  it("recovers a known camera and predicts the back teeth from the front six (synthetic)", () => {
    const marks = frontMarks(truthShape, truthCamera);
    const t0 = performance.now();
    const fit = fitArch(marks, { kind: "retracted" })!;
    const ms = performance.now() - t0;
    expect(fit.ok).toBe(true);
    expect(Math.abs(fit.camera.yaw - truthCamera.yaw) / DEG).toBeLessThan(1);
    expect(Math.abs(fit.camera.distanceMm / truthCamera.distanceMm - 1)).toBeLessThan(0.15);
    const truth = seeArch(layArch(truthShape), truthCamera);
    const central = Math.abs(truth.get(21)!.distalEdge.x - truth.get(21)!.seam.x);
    for (const fdi of [14, 15, 24, 25]) {
      const a = fit.seen.get(fdi), b = truth.get(fdi)!;
      expect(a).toBeDefined();
      expect(Math.abs(a!.distalEdge.x - b.distalEdge.x) / central).toBeLessThan(0.02);
    }
    expect(ms).toBeLessThan(200);
  });
});
