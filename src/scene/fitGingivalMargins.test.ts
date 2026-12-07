import { expect, it } from "vitest";
import { transformPoint2, type Matrix3 } from "../core/frames";
import type { ToothDesign, ViewPlan } from "../core/view";
import {
  captureGingivalBackup,
  fitGingivalMargins,
  gingivalClippingMarks,
  gingivalModeOf,
  hasObservedGingivalMargins,
  measureGingivalDelta,
  dragGingivalZenith,
  photographedGingivalCurves,
  restorePhotoZenith,
  setGingivalMode,
} from "./fitGingivalMargins";
import { projectPairedDesign, type PairedPhoto } from "./pairedDesign";

it("restores and nudges only the measured zenith, leaving both sides of the contact body and the edge fixed", () => {
  const photo = { url: "test", name: "test", widthPx: 300, heightPx: 300 };
  const outline = [{ x: 42, y: 24 }, { x: 32, y: 28 }, { x: 25, y: 38 },
    { x: 23, y: 58 }, { x: 42, y: 93 }, { x: 62, y: 58 }, { x: 59, y: 38 }, { x: 51, y: 29 }];
  const lateral: ToothDesign = { fdi: 12, origin: "hand", outline, shade: "A2" };
  const neighbour: ToothDesign = { ...lateral, fdi: 11 };
  const trace = Array.from({ length: 13 }, (_, i) => ({ x: 24 + i * 3, y: 34 + ((i - 6) / 2) ** 2 }));
  const plan: ViewPlan = {
    photo, teeth: [lateral, neighbour], lines: [], mouthOpening: [], mmPerPx: null, scaleApproximate: true,
    landmarks: [...trace.map((point, i) => ({ id: "observed-retracted-fdi-12-gingival-margin-" + i, point, origin: "detected" as const })),
      { id: "observed-retracted-fdi-12-cervical", point: { x: 42, y: 34 }, origin: "detected" }],
  };
  expect(photographedGingivalCurves(plan, "portrait")).toEqual([]);
  expect(photographedGingivalCurves(plan, "retracted")).toEqual([trace]);
  // The zenith dragged sideways, towards distal: along the contact axis, its level kept.
  const shifted = dragGingivalZenith(plan, 12, { x: 3, y: 0 });
  expect(shifted).not.toBe(plan);
  expect(shifted.teeth[0]!.outline[0]!.x).toBeGreaterThan(44);
  expect(shifted.teeth[0]!.outline[0]!.y).toBeCloseTo(24, 0);
  expect(shifted.teeth[0]!.outline.slice(3, 6)).toEqual(outline.slice(3, 6));
  expect(shifted.teeth[1]).toBe(neighbour);
  const restored = restorePhotoZenith(shifted, 12, "retracted");
  expect(restored.teeth[0]!.outline[0]).toEqual({ x: 42, y: 34 });
  expect(restored.teeth[0]!.outline.slice(3, 6)).toEqual(outline.slice(3, 6));
  expect(restored.teeth[0]!.shade).toBe("A2");
  expect(restored.teeth[1]).toBe(neighbour);
  expect(restorePhotoZenith(restored, 12, "retracted")).toBe(restored);
  expect(restorePhotoZenith(plan, 11, "retracted")).toBe(plan);
});

it("keeps a zenith dragged sideways over the crown's body, never on a contact", () => {
  const photo = { url: "test", name: "test", widthPx: 100, heightPx: 100 };
  const outline = [{ x: 42, y: 24 }, { x: 32, y: 28 }, { x: 25, y: 38 },
    { x: 23, y: 58 }, { x: 42, y: 93 }, { x: 62, y: 58 }, { x: 59, y: 38 }, { x: 51, y: 29 }];
  const plan: ViewPlan = { photo, teeth: [{ fdi: 12, origin: "proposed", outline }], lines: [], mouthOpening: [], mmPerPx: null, scaleApproximate: true };
  const far = dragGingivalZenith(plan, 12, { x: 40, y: 0 }).teeth[0]!.outline[0]!;
  const back = dragGingivalZenith(plan, 12, { x: -40, y: 0 }).teeth[0]!.outline[0]!;
  // The shoulders stand at x 23 and 62: the zenith stays within the middle half between them.
  expect(far.x).toBeLessThan(23 + 0.8 * 39);
  expect(far.x).toBeGreaterThan(50);
  expect(back.x).toBeGreaterThan(23 + 0.2 * 39);
  expect(back.x).toBeLessThan(35);
});

it("marks a moved zenith at the source crop edge, even when it is inside the portrait", () => {
  const upper: Matrix3 = [0.5, 0, 80, 0, 0.5, 150, 0, 0, 1];
  const photo = { url: "test", name: "test", widthPx: 300, heightPx: 300 };
  const tooth = (fdi: number, x: number, y: number): ToothDesign => ({
    fdi, origin: "hand", state: "designed", outline: [transformPoint2(upper, { x, y })],
  });
  const before: ViewPlan = {
    photo, teeth: [tooth(13, 40, 12), tooth(12, 85, 12), tooth(23, 200, -5)],
    lines: [], mouthOpening: [], mmPerPx: null, scaleApproximate: true,
  };
  const after = { ...before, teeth: [tooth(13, 40, -8), tooth(12, 85, 8), before.teeth[2]!] };
  const pair: PairedPhoto = { assetId: "fixture", photo, upper, lower: null, manual: [], observations: [] };
  expect(gingivalClippingMarks(before, after, undefined)).toEqual([]);
  expect(gingivalClippingMarks(before, after, pair)).toEqual([{ point: { x: 40, y: 0 }, label: "13" }]);
  expect(gingivalClippingMarks(after, after, pair)).toEqual([]);
});

it("fits each cervical contour in its photo frame while keeping incisal and protected geometry", () => {
  const upper: Matrix3 = [0.6, -0.1, 80, 0.1, 0.6, 150, 0, 0, 1];
  const photo = { url: "test", name: "test", widthPx: 300, heightPx: 300 };
  const sourceOutline = [{ x: 40, y: 36 }, { x: 52, y: 40 }, { x: 60, y: 46 },
    { x: 61, y: 78 }, { x: 42, y: 90 }, { x: 25, y: 82 }, { x: 23, y: 47 }, { x: 31, y: 40 }];
  const originals = [13, 23, 12, 14].map((fdi): ToothDesign => ({
    fdi, locked: fdi === 12, state: fdi === 14 ? "kept" : "designed", origin: "proposed",
    outline: sourceOutline.map((p) => transformPoint2(upper, { ...p, x: p.x + (fdi === 23 ? 80 : 0) })),
  }));
  const plan: ViewPlan = { photo, teeth: originals, lines: [], mouthOpening: [], mmPerPx: null, scaleApproximate: true };
  const pair: PairedPhoto = { assetId: "fixture", photo, upper, lower: null, manual: [],
    observations: originals.flatMap(({ fdi }) => Array.from({ length: 11 }, (_, i) => ({
      id: `observed-retracted-fdi-${fdi}-gingival-margin-${i}`,
      point: { x: 20 + 4 * i + (fdi === 23 ? 80 : 0), y: (fdi === 23 ? 40 : 30) + (i - 5) ** 2 * 0.24 },
      origin: "detected" as const,
    }))),
  };
  const fit = fitGingivalMargins(plan, pair);
  const projected = projectPairedDesign(fit, pair);
  expect(projected.teeth[0]!.outline[0]!.y).toBeCloseTo(30, 0);
  expect(projected.teeth[1]!.outline[0]!.y).toBeCloseTo(40, 0);
  for (const tooth of projected.teeth.slice(0, 2)) {
    expect(tooth.outline[4]!.y).toBeCloseTo(90);
    expect(tooth.origin).toBe("hand");
  }
  expect(fit.teeth[2]).toBe(originals[2]);
  expect(fit.teeth[3]).toBe(originals[3]);
  expect(fitGingivalMargins(plan, { ...pair, observations: [] })).toBe(plan);
  const withOffsetZenith = {
    ...pair, observations: [...pair.observations, {
      id: "observed-retracted-fdi-13-cervical", origin: "detected" as const, point: { x: 34, y: 31 },
    }],
  };
  const reanchored = projectPairedDesign(fitGingivalMargins(plan, withOffsetZenith), pair).teeth[0]!;
  expect(reanchored.outline[0]!.x).toBeCloseTo(34, 0);
  expect(reanchored.outline[0]!.y).toBeCloseTo(31, 0);
  expect(reanchored.outline[4]!.x).toBeCloseTo(sourceOutline[4]!.x);
  expect(reanchored.outline[4]!.y).toBeCloseTo(sourceOutline[4]!.y);
});

it("reversibly toggles between gingival plasty and existing gingiva while preserving shade edits and reporting zenith delta", () => {
  const upper: Matrix3 = [0.6, 0, 80, 0, 0.6, 150, 0, 0, 1];
  const photo = { url: "test", name: "test", widthPx: 300, heightPx: 300 };
  const sourceOutline = [{ x: 40, y: 36 }, { x: 52, y: 40 }, { x: 60, y: 46 },
    { x: 61, y: 78 }, { x: 42, y: 90 }, { x: 25, y: 82 }, { x: 23, y: 47 }, { x: 31, y: 40 }];
  const teeth: ToothDesign[] = [11, 12, 21, 22].map((fdi, idx) => ({
    fdi,
    state: "designed",
    origin: "proposed",
    shade: "A1",
    outline: sourceOutline.map((p) => transformPoint2(upper, { x: p.x + idx * 50, y: p.y })),
  }));
  const plan: ViewPlan = { photo, teeth, lines: [], mouthOpening: [], mmPerPx: 0.1, scaleApproximate: false };
  const pair: PairedPhoto = {
    assetId: "fixture",
    photo,
    upper,
    lower: null,
    manual: [],
    observations: teeth.flatMap(({ fdi }, idx) =>
      Array.from({ length: 11 }, (_, i) => ({
        id: `observed-retracted-fdi-${fdi}-gingival-margin-${i}`,
        point: { x: 20 + 4 * i + idx * 50, y: (fdi === 12 ? 44 : 36) + (i - 5) ** 2 * 0.18 },
        origin: "detected" as const,
      })),
    ),
  };

  expect(hasObservedGingivalMargins(pair)).toBe(true);
  expect(gingivalModeOf(plan)).toBe("plasty");
  const deltaBefore = measureGingivalDelta(plan, pair);
  expect(deltaBefore?.maxFdi).toBe(12);
  expect(deltaBefore?.maxDeltaMm).toBeGreaterThan(0.3);

  const backup = captureGingivalBackup(plan);
  const existing = setGingivalMode(plan, pair, "existing", { backup });
  expect(gingivalModeOf(existing)).toBe("existing");
  expect(projectPairedDesign(existing, pair).teeth[1]!.outline[0]!.y).toBeCloseTo(44, 0);

  // Shade edited while in existing-gingiva mode must survive toggling back to plasty
  const recolored: ViewPlan = { ...existing, teeth: existing.teeth.map((t) => ({ ...t, shade: "BL2" })) };
  const restored = setGingivalMode(recolored, pair, "plasty", { backup });
  expect(gingivalModeOf(restored)).toBe("plasty");
  expect(restored.teeth[1]!.outline).toEqual(plan.teeth[1]!.outline);
  expect(restored.teeth[1]!.shade).toBe("BL2");

  // Even without an in-memory backup (reopened file), switching back to plasty levels zeniths cleanly
  const noBackupRestored = setGingivalMode(existing, pair, "plasty");
  expect(gingivalModeOf(noBackupRestored)).toBe("plasty");
  expect(projectPairedDesign(noBackupRestored, pair).teeth[1]!.outline[0]!.y).toBeLessThan(
    projectPairedDesign(existing, pair).teeth[1]!.outline[0]!.y,
  );
});

it("leaves the necks of lower teeth as they are: the lower gum is not adapted to a design", () => {
  const identity: Matrix3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const photo = { url: "test", name: "test", widthPx: 300, heightPx: 300 };
  // A lower crown standing on its zenith, and a margin read for its number well away from its neck.
  const outline = [{ x: 40, y: 190 }, { x: 31, y: 186 }, { x: 23, y: 179 }, { x: 25, y: 146 }, { x: 42, y: 136 },
    { x: 61, y: 148 }, { x: 60, y: 180 }, { x: 52, y: 186 }];
  const lower: ToothDesign = { fdi: 41, state: "designed", origin: "proposed", outline };
  const plan: ViewPlan = { photo, teeth: [lower], lines: [], mouthOpening: [], mmPerPx: null, scaleApproximate: true };
  const pair: PairedPhoto = { assetId: "fixture", photo, upper: identity, lower: identity, manual: [], alone: true,
    observations: Array.from({ length: 11 }, (_, i) => ({
      id: `observed-retracted-fdi-41-gingival-margin-${i}`, point: { x: 20 + 4 * i, y: 205 - (i - 5) ** 2 * 0.24 }, origin: "detected" as const,
    })),
  };
  expect(fitGingivalMargins(plan, pair).teeth[0]!.outline).toEqual(outline);
});
