import { describe, expect, it } from "vitest";
import type { ViewPlan } from "../core/view";
import { validAestheticTargets } from "../core/plan-schema";
import { DEFAULT_AESTHETIC_TARGETS } from "../core/aesthetics";
import { measureSmileMetrics } from "../face/metrics";
import { resolveFacialHorizon } from "../proportions";
import { readSurfaceCharacter } from "../teeth";
import { applyArchSurface } from "./designCrowns";
import { applyGingivalArchitecture, measureSmileExposure } from "./gingivalLine";
import { applyAestheticTargets, proposeDemoPlan } from "./propose";
import { toothFrame } from "./teeth2d";

const PHOTO = { url: "data:image/png;base64,", name: "patient.png", widthPx: 1000, heightPx: 1000 };

describe("Calamita / Lasserre facial horizon, cant, and metrics verification", () => {
  it("resolves interpupillary, commissural, Lasserre 50/50 bisector, upright frame, and cant offsets", () => {
    const deg = (v: { x: number; y: number }) => (Math.atan2(v.y, v.x) * 180) / Math.PI;
    const lines = [
      // Interpupillary tilted +4° down-right
      { key: "interpupillary" as const, points: [{ x: 300, y: 400 }, { x: 700, y: 400 + 400 * Math.tan((4 * Math.PI) / 180) }] },
      // Commissural tilted -2° up-right (6° vertical facial asymmetry)
      { key: "commissural" as const, points: [{ x: 400, y: 700 }, { x: 600, y: 700 + 200 * Math.tan((-2 * Math.PI) / 180) }] },
    ];

    expect(deg(resolveFacialHorizon(lines, "interpupillary", 0))).toBeCloseTo(4, 3);
    expect(deg(resolveFacialHorizon(lines, "commissural", 0))).toBeCloseTo(-2, 3);
    expect(deg(resolveFacialHorizon(lines, "bisector", 0))).toBeCloseTo(1, 3);
    expect(deg(resolveFacialHorizon(lines, "frame", 0))).toBeCloseTo(0, 3);
    expect(deg(resolveFacialHorizon(lines, "bisector", 2.5))).toBeCloseTo(3.5, 3);
  });

  it("validates horizonReference and cantOffsetDeg in schema and updates proposed crown orientation", () => {
    expect(validAestheticTargets({ ...DEFAULT_AESTHETIC_TARGETS, horizonReference: "bisector", cantOffsetDeg: -2.5 })).toBe(true);
    expect(validAestheticTargets({ ...DEFAULT_AESTHETIC_TARGETS, cantOffsetDeg: 25 })).toBe(false);

    const base = proposeDemoPlan(PHOTO);
    const angledLines = base.lines.map((line) =>
      line.key === "commissural"
        ? { ...line, points: [{ x: 374, y: 742 }, { x: 626, y: 714 }] }
        : line,
    );
    const plan = { ...base, lines: angledLines };
    const eyePlan = applyAestheticTargets(plan, { horizonReference: "interpupillary", cantOffsetDeg: 0 });
    const lipPlan = applyAestheticTargets(plan, { horizonReference: "commissural", cantOffsetDeg: 0 });
    const cantPlan = applyAestheticTargets(plan, { horizonReference: "interpupillary", cantOffsetDeg: 4 });

    const edgeAngleDeg = (p: ViewPlan) => {
      const f11 = toothFrame(p.teeth.find((t) => t.fdi === 11)!.outline);
      const f21 = toothFrame(p.teeth.find((t) => t.fdi === 21)!.outline);
      return (Math.atan2(f21.zenith.y - f11.zenith.y, f21.zenith.x - f11.zenith.x) * 180) / Math.PI;
    };

    expect(Math.abs(edgeAngleDeg(eyePlan))).toBeLessThan(0.5);
    expect(edgeAngleDeg(lipPlan)).toBeLessThan(-3);
    expect(edgeAngleDeg(cantPlan)).toBeCloseTo(4, 1);
  });

  it("reports vertical facial horizon divergence and central incisal elongation", () => {
    const base = proposeDemoPlan(PHOTO);
    const c11 = base.teeth.find((t) => t.fdi === 11)!;
    const edgeY = Math.max(...c11.outline.map((p) => p.y));
    const plan = {
      ...base,
      mmPerPx: 0.1,
      scaleApproximate: false,
      lines: base.lines.map((line) =>
        line.key === "commissural"
          ? { ...line, points: [{ x: 374, y: 735 }, { x: 626, y: 721 }] }
          : line,
      ),
      landmarks: [
        { id: "observed-portrait-fdi-11-incisal", point: { x: 482, y: edgeY - 15 }, origin: "detected" as const },
        { id: "observed-portrait-fdi-21-incisal", point: { x: 518, y: edgeY - 15 }, origin: "detected" as const },
      ],
    };
    const metrics = measureSmileMetrics(plan);
    expect(metrics.horizonDivergenceDeg).toBeGreaterThan(2.5);
    expect(metrics.centralIncisalShift).not.toBeNull();
    expect(metrics.centralIncisalShift!.unit).toBe("mm");
    expect(metrics.centralIncisalShift!.value).toBeCloseTo(1.5, 1);
  });

  it("applies Calamita / Lasserre W & V gingival architectures and distal zenith shift while locking incisal edges", () => {
    const base = proposeDemoPlan(PHOTO);
    const incisalBefore = Math.max(...base.teeth.find((t) => t.fdi === 12)!.outline.map((p) => p.y));

    const wPlan = applyGingivalArchitecture(base, { pattern: "w" });
    const vPlan = applyGingivalArchitecture(base, { pattern: "v" });
    const z12W = toothFrame(wPlan.teeth.find((t) => t.fdi === 12)!.outline).zenith.y;
    const z12V = toothFrame(vPlan.teeth.find((t) => t.fdi === 12)!.outline).zenith.y;
    // W places lateral zeniths more coronally (larger Y in image coords) than V
    expect(z12W).toBeGreaterThan(z12V + 2);
    // Incisal edge stays locked
    const incisalAfterW = Math.max(...wPlan.teeth.find((t) => t.fdi === 12)!.outline.map((p) => p.y));
    expect(Math.abs(incisalAfterW - incisalBefore)).toBeLessThan(0.2);

    const distalPlan = applyGingivalArchitecture(base, { distalZenithShift: true });
    const z11Before = toothFrame(base.teeth.find((t) => t.fdi === 11)!.outline).zenith.x;
    const z11After = toothFrame(distalPlan.teeth.find((t) => t.fdi === 11)!.outline).zenith.x;
    const z21Before = toothFrame(base.teeth.find((t) => t.fdi === 21)!.outline).zenith.x;
    const z21After = toothFrame(distalPlan.teeth.find((t) => t.fdi === 21)!.outline).zenith.x;
    expect(z11After).toBeLessThan(z11Before);
    expect(z21After).toBeGreaterThan(z21Before);
  });

  it("measures Tjan smile line category, bilateral buccal corridors, and persists Yamamoto / Lasserre surface params", () => {
    const base = proposeDemoPlan(PHOTO);
    const exposure = measureSmileExposure(base);
    expect(exposure.tjanCategory).not.toBeNull();
    expect(exposure.centralExposurePct).toBeGreaterThan(50);
    expect(exposure.leftCorridorPct).toBeGreaterThanOrEqual(0);
    expect(exposure.rightCorridorPct).toBeGreaterThanOrEqual(0);

    const updated = applyArchSurface(base, { translucencyZone: 2, lineAngleWidth: 0.16, cervicalChroma: 0.85 });
    const surface = readSurfaceCharacter(updated.teeth.find((t) => t.fdi === 11)!.form?.params);
    expect(surface.translucencyZone).toBe(2);
    expect(surface.lineAngleWidth).toBeCloseTo(0.16, 4);
    expect(surface.cervicalChroma).toBeCloseTo(0.85, 4);
  });
});
