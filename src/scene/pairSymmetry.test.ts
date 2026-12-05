import { describe, expect, it } from "vitest";
import type { Matrix3 } from "../core/frames";
import type { Point, ToothDesign, ViewPlan } from "../core/view";
import { measureRetractedDentition } from "../face/retractedObservations";
import { detectUpperToothBand } from "../face/toothBand";
import { withUpperDentalObservation } from "../face/landmarks";
import { clearPairedCrownFit, fitPairedCrowns } from "./fitPairedCrowns";
import type { PairedPhoto } from "./pairedDesign";
import { applySymmetricPhotoEdges, clearPatientPhotoFit } from "./patientPhotoFit";
import { proposeDemoPlan, proposeFromLandmarks } from "./propose";
import { toothFrame } from "./teeth2d";

const PAIRS = [[11, 21], [12, 22], [13, 23]] as const;

function relDiff(a: number, b: number): number {
  return Math.abs(a - b) / Math.max(a, b);
}

/**
 * The canines' widths may differ by what the camera shows of the two sides: their distal halves come
 * from the arch the photograph's camera sees (`src/arch`), turned more on the side it faces less.
 */
function assertPairsSymmetric(plan: ViewPlan, maxRelDiff = 0.05, canineWidthDiff = maxRelDiff) {
  for (const [fL, fR] of PAIRS) {
    const tL = plan.teeth.find((t) => t.fdi === fL)!;
    const tR = plan.teeth.find((t) => t.fdi === fR)!;
    const a = toothFrame(tL.outline);
    const b = toothFrame(tR.outline);
    expect(relDiff(a.width, b.width)).toBeLessThanOrEqual(fL === 13 ? canineWidthDiff : maxRelDiff);
    expect(relDiff(a.length, b.length)).toBeLessThanOrEqual(maxRelDiff);
  }
}

/** Synthetic retracted frontal image where 12 is roughly half as wide, shorter and higher than 22, and 13 is narrower than 23. */
function asymmetricRetractedImage() {
  const width = 460;
  const height = 220;
  const buf = new Uint8ClampedArray(width * height * 4);
  const mid = 230;
  // Photo-left (Q1: 11, 12, 13, 14) vs photo-right (Q2: 21, 22, 23, 24)
  const leftWidths = [56, 26, 30, 28];
  const rightWidths = [56, 44, 38, 28];
  const lowerWidths = [32, 33, 37, 31];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let rgb = [164, 65, 80];
      if (y > 108 && y < 134) rgb = [39, 28, 30];
      // Upper arch
      const isLeft = x < mid;
      const widths = isLeft ? leftWidths : rightWidths;
      let edge = 0;
      for (let i = 0; i < widths.length; i++) {
        const dx = Math.abs(x - mid) - edge;
        const span = widths[i]!;
        edge += span;
        if (dx < 0 || dx > span) continue;
        const side = Math.abs(dx / span - 0.5) * 2;
        const isShort12 = isLeft && i === 1;
        const top = (isShort12 ? 46 : 38 + (i === 1 ? 6 : 0)) + 14 * side ** 2;
        const bottom = (isShort12 ? 95 : 112 - (i === 1 ? 4 : 0)) - 4 * side;
        if (y >= top && y <= bottom) {
          rgb = side > 0.93 ? [96, 88, 82] : [214, 206, 193];
        }
      }
      // Lower arch
      let lowEdge = 0;
      for (let i = 0; i < lowerWidths.length; i++) {
        const dx = Math.abs(x - mid) - lowEdge;
        const span = lowerWidths[i]!;
        lowEdge += span;
        if (dx < 0 || dx > span) continue;
        const side = Math.abs(dx / span - 0.5) * 2;
        const top = 132 + 3 * side;
        const bottom = 190 - 16 * side ** 2;
        if (y >= top && y <= bottom) {
          rgb = side > 0.93 ? [96, 88, 82] : [184, 176, 163];
        }
      }
      buf.set([...rgb, 255], (y * width + x) * 4);
    }
  }
  return { buf, width, height };
}

describe("contralateral tooth pair symmetry", () => {
  it("keeps 11/21, 12/22 and 13/23 equal in size and level under head yaw and asymmetric lips", () => {
    // Mouth opening shifted so dental midline sits much closer to photo-left corner (as on a turned face)
    const upper = [{ x: 10, y: 26 }, { x: 32, y: 16 }, { x: 64, y: 14 }, { x: 98, y: 17 }, { x: 124, y: 26 }];
    const lower = [{ x: 10, y: 26 }, { x: 28, y: 34 }, { x: 64, y: 46 }, { x: 98, y: 44 }, { x: 124, y: 26 }];
    const w = 136, h = 60;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let x = 0; x < w; x++) {
      for (let y = 0; y < h; y++) {
        let rgb = [160, 82, 86];
        if (y >= 16 && y < 44 && x >= 12 && x <= 122) {
          rgb = [42, 24, 28];
          if (x >= 20 && x <= 112 && y <= 31) {
            const seam = Math.exp(-0.5 * ((x - 46) / 0.9) ** 2);
            const shade = 1 - 0.30 * seam;
            rgb = [212 * shade, 204 * shade, 186 * shade];
          }
        }
        rgba.set([...rgb, 255], (y * w + x) * 4);
      }
    }
    const band = detectUpperToothBand(rgba, w, h, 0, 0, upper, lower, 128, 46)!;
    expect(band).not.toBeNull();
    const guides = withUpperDentalObservation({
      landmarks: [],
      mouthOpening: [...upper, ...lower.slice(1, -1).reverse()],
      lines: [
        { key: "interpupillary", points: [{ x: 10, y: -40 }, { x: 138, y: -40 }] },
        { key: "midline", points: [{ x: 46, y: -50 }, { x: 46, y: 70 }] },
        { key: "commissural", points: [{ x: 10, y: 26 }, { x: 124, y: 26 }] },
        { key: "smileCurve", points: lower },
      ],
      headYawRad: -0.35,
    }, band);

    const plan = proposeFromLandmarks({ url: "blob:synthetic", name: "turned.png", widthPx: 200, heightPx: 200 }, guides)!;
    expect(plan).not.toBeNull();
    assertPairsSymmetric(plan, 0.01);

    // Incisal levels of 12/22 and 13/23 stay level (not lifted on the closer corner)
    for (const [fL, fR] of PAIRS) {
      const a = toothFrame(plan.teeth.find((t) => t.fdi === fL)!.outline);
      const b = toothFrame(plan.teeth.find((t) => t.fdi === fR)!.outline);
      expect(Math.abs((a.zenith.y + a.length) - (b.zenith.y + b.length))).toBeLessThan(1.5);
    }
  });

  it("keeps pairs symmetric when per-tooth photo edge measurements differ or are one-sided", () => {
    const base = proposeDemoPlan({ url: "fixture", name: "synthetic.png", widthPx: 640, heightPx: 640 });
    const f11 = toothFrame(base.teeth.find((t) => t.fdi === 11)!.outline);
    const f12 = toothFrame(base.teeth.find((t) => t.fdi === 12)!.outline);
    const f22 = toothFrame(base.teeth.find((t) => t.fdi === 22)!.outline);
    const f13 = toothFrame(base.teeth.find((t) => t.fdi === 13)!.outline);

    // 12 has narrow left/right + high incisal/cervical; 22 has wider edges; 13 has only native incisal; 23 has none.
    const patchObservations = new Map([
      [11, { frame: f11, edges: { left: 22, right: 72, incisal: 76, cervical: 18 } }],
      [12, { frame: f12, edges: { left: 24, right: 68, incisal: 70, cervical: 22 } }],
      [22, { frame: f22, edges: { left: 16, right: 80, incisal: 82, cervical: 16 } }],
    ]);
    const nativeEdge = new Map<number, Point>([
      [13, { x: f13.zenith.x, y: f13.zenith.y + f13.length * 1.18 }],
    ]);

    const applied = applySymmetricPhotoEdges(base, "retracted", patchObservations, nativeEdge);
    const fitted: ViewPlan = { ...base, teeth: applied.teeth, landmarks: applied.marks };
    assertPairsSymmetric(fitted, 0.01);

    // Raw observation landmarks are still kept per tooth and undo restores original outlines
    expect(fitted.landmarks?.some((m) => m.id === "observed-retracted-fdi-12-left")).toBe(true);
    const restored = clearPatientPhotoFit(fitted, "retracted");
    for (const fdi of [11, 21, 12, 22]) {
      const orig = base.teeth.find((t) => t.fdi === fdi)!.outline;
      const back = restored.teeth.find((t) => t.fdi === fdi)!.outline;
      orig.forEach((p, i) => {
        expect(back[i]!.x).toBeCloseTo(p.x, 6);
        expect(back[i]!.y).toBeCloseTo(p.y, 6);
      });
    }

    // A hand-edited tooth is never overwritten by its twin's measurement
    const hand12: ToothDesign = {
      ...base.teeth.find((t) => t.fdi === 12)!,
      origin: "hand",
      outline: base.teeth.find((t) => t.fdi === 12)!.outline.map((p) => ({ x: p.x, y: p.y - 5 })),
    };
    const withHand = { ...base, teeth: base.teeth.map((t) => (t.fdi === 12 ? hand12 : t)) };
    const appliedHand = applySymmetricPhotoEdges(withHand, "retracted", patchObservations, nativeEdge);
    expect(appliedHand.teeth.find((t) => t.fdi === 12)).toBe(hand12);
  });

  it("keeps contralateral pairs equal and unshrunk on a retracted frontal fixture with narrow/short 12 and narrow 13", () => {
    const { buf, width, height } = asymmetricRetractedImage();
    const detected = measureRetractedDentition(buf, width, height);
    const obsMap = new Map(detected.map((m) => [m.id, m.point]));
    // Sanity-check that raw detection actually sees the patient's narrow/short 12 vs 22 (or falls back cleanly)
    const rawW = (fdi: number) => {
      const l = obsMap.get(`observed-retracted-fdi-${fdi}-left`);
      const r = obsMap.get(`observed-retracted-fdi-${fdi}-right`);
      return l && r ? Math.abs(r.x - l.x) : null;
    };
    expect(rawW(11)).not.toBeNull();
    expect(rawW(21)).not.toBeNull();

    // Also include explicit detected observations reproducing the exact reported failure:
    // 12 half as wide and clearly shorter/higher than 22; 13 narrower than 23.
    const retractedObs: NonNullable<ViewPlan["landmarks"]>[number][] = [
      { id: "observed-retracted-upper-seam", point: { x: 230, y: 74 }, origin: "detected" },
      // 11 & 21: width 56, height 72 (y=38..110)
      { id: "observed-retracted-fdi-11-left", point: { x: 174, y: 74 }, origin: "detected" },
      { id: "observed-retracted-fdi-11-right", point: { x: 230, y: 74 }, origin: "detected" },
      { id: "observed-retracted-fdi-11-cervical", point: { x: 202, y: 38 }, origin: "detected" },
      { id: "observed-retracted-fdi-11-incisal", point: { x: 202, y: 110 }, origin: "detected" },
      { id: "observed-retracted-fdi-21-left", point: { x: 230, y: 74 }, origin: "detected" },
      { id: "observed-retracted-fdi-21-right", point: { x: 286, y: 74 }, origin: "detected" },
      { id: "observed-retracted-fdi-21-cervical", point: { x: 258, y: 38 }, origin: "detected" },
      { id: "observed-retracted-fdi-21-incisal", point: { x: 258, y: 110 }, origin: "detected" },
      // 12: half as wide (22 vs 42), shorter (44 vs 60), higher (46..90 vs 44..104)
      { id: "observed-retracted-fdi-12-left", point: { x: 152, y: 68 }, origin: "detected" },
      { id: "observed-retracted-fdi-12-right", point: { x: 174, y: 68 }, origin: "detected" },
      { id: "observed-retracted-fdi-12-cervical", point: { x: 163, y: 46 }, origin: "detected" },
      { id: "observed-retracted-fdi-12-incisal", point: { x: 163, y: 90 }, origin: "detected" },
      { id: "observed-retracted-fdi-22-left", point: { x: 286, y: 74 }, origin: "detected" },
      { id: "observed-retracted-fdi-22-right", point: { x: 328, y: 74 }, origin: "detected" },
      { id: "observed-retracted-fdi-22-cervical", point: { x: 307, y: 44 }, origin: "detected" },
      { id: "observed-retracted-fdi-22-incisal", point: { x: 307, y: 104 }, origin: "detected" },
      // 13 narrower than 23 (24 vs 34)
      { id: "observed-retracted-fdi-13-left", point: { x: 128, y: 74 }, origin: "detected" },
      { id: "observed-retracted-fdi-13-right", point: { x: 152, y: 74 }, origin: "detected" },
      { id: "observed-retracted-fdi-13-cervical", point: { x: 140, y: 40 }, origin: "detected" },
      { id: "observed-retracted-fdi-13-incisal", point: { x: 140, y: 108 }, origin: "detected" },
      { id: "observed-retracted-fdi-23-left", point: { x: 328, y: 74 }, origin: "detected" },
      { id: "observed-retracted-fdi-23-right", point: { x: 362, y: 74 }, origin: "detected" },
      { id: "observed-retracted-fdi-23-cervical", point: { x: 345, y: 40 }, origin: "detected" },
      { id: "observed-retracted-fdi-23-incisal", point: { x: 345, y: 108 }, origin: "detected" },
    ];

    const base = proposeDemoPlan({ url: "fixture", name: "portrait.jpg", widthPx: 640, heightPx: 480 });
    const plan: ViewPlan = { ...base, treatmentFdis: [13, 12, 11, 21, 22, 23] };
    const upper: Matrix3 = [0.6, 0, 180, 0, 0.6, 260, 0, 0, 1];
    const pair: PairedPhoto = {
      assetId: "retracted-fixture",
      photo: { url: "retracted", name: "retracted.jpg", widthPx: width, heightPx: height },
      upper,
      lower: null,
      observations: retractedObs,
      manual: [],
    };

    const fitted = fitPairedCrowns(plan, pair);
    // Both the 12 and the 13 read narrower on one side: the camera is taken for turned about 10°.
    assertPairsSymmetric(fitted, 0.01, 0.2);

    // 12/22 must adopt the healthy lateral width (~42 * 0.6 = 25.2 px) and height (~60 * 0.6 = 36 px),
    // NOT be shrunk by the narrow/short 12 (22 * 0.6 = 13.2 px).
    const f12 = toothFrame(fitted.teeth.find((t) => t.fdi === 12)!.outline);
    const f22 = toothFrame(fitted.teeth.find((t) => t.fdi === 22)!.outline);
    const f13 = toothFrame(fitted.teeth.find((t) => t.fdi === 13)!.outline);
    const f23 = toothFrame(fitted.teeth.find((t) => t.fdi === 23)!.outline);
    expect(f12.width).toBeCloseTo(42 * 0.6, 0);
    expect(f22.width).toBeCloseTo(42 * 0.6, 0);
    expect(f12.length).toBeCloseTo(60 * 0.6, 0);
    expect(f22.length).toBeCloseTo(60 * 0.6, 0);
    expect(Math.abs(f12.zenith.y - f22.zenith.y)).toBeLessThan(0.5);
    // 13/23 keep about the healthy exposed frontal span (~34 * 0.6 = 20.4 px past 12/22): their distal
    // halves stand where the arch seen by the photograph's camera puts them, the narrow 13 measured
    // (24 * 0.6 = 14.4 px) does not shrink its canine to that, and natural Andrews mesial crown tip
    // (incisal cusp sits mesial to cervical zenith).
    const minX = (fdi: number) => Math.min(...fitted.teeth.find((t) => t.fdi === fdi)!.outline.map((p) => p.x));
    const maxX = (fdi: number) => Math.max(...fitted.teeth.find((t) => t.fdi === fdi)!.outline.map((p) => p.x));
    expect(Math.abs((minX(12) - minX(13)) / (34 * 0.6) - 1)).toBeLessThan(0.25);
    expect(Math.abs((maxX(23) - maxX(22)) / (34 * 0.6) - 1)).toBeLessThan(0.25);
    expect(f13.width).toBeGreaterThan(24 * 0.6 * 1.15);
    expect(Math.abs(f13.width / (34 * 0.6) - 1)).toBeLessThan(0.25);
    expect(Math.abs(f23.width / (34 * 0.6) - 1)).toBeLessThan(0.25);
    // A canine stands with its cusp a little mesial (Q1 photo-left u.x > 0, Q2 < 0); the camera turned about
    // 10° leans the two differently. It is the row's canine in proportion to the centrals, not the
    // width read: the 23 now leans 2°, the 13 6° (before, both more than 3°).
    expect(f13.u.x).toBeGreaterThan(0.02);
    expect(f23.u.x).toBeLessThan(-0.02);

    // Undoing the paired fit restores the original outlines
    const restored = clearPairedCrownFit(fitted);
    for (const fdi of [13, 12, 11, 21, 22, 23]) {
      const orig = plan.teeth.find((t) => t.fdi === fdi)!.outline;
      const back = restored.teeth.find((t) => t.fdi === fdi)!.outline;
      orig.forEach((p, i) => {
        expect(back[i]!.x).toBeCloseTo(p.x, 6);
        expect(back[i]!.y).toBeCloseTo(p.y, 6);
      });
    }
  });

  it("keeps the fitted paired arch level to the portrait interpupillary line despite noisy canted retracted contacts", () => {
    // Reproduces retracted observations where individual left/right
    // contact points have large vertical noise (e.g. 23-right drops +21 px),
    // while the real teeth and the portrait interpupillary line are level.
    const noisyObs: NonNullable<ViewPlan["landmarks"]>[number][] = [
      { id: "observed-retracted-upper-seam", point: { x: 340, y: 108 }, origin: "detected" },
      { id: "observed-retracted-fdi-11-left", point: { x: 243, y: 125 }, origin: "detected" },
      { id: "observed-retracted-fdi-11-right", point: { x: 340, y: 108 }, origin: "detected" },
      { id: "observed-retracted-fdi-11-cervical", point: { x: 284, y: 46 }, origin: "detected" },
      { id: "observed-retracted-fdi-11-incisal", point: { x: 292, y: 152 }, origin: "detected" },
      { id: "observed-retracted-fdi-21-left", point: { x: 340, y: 108 }, origin: "detected" },
      { id: "observed-retracted-fdi-21-right", point: { x: 436, y: 116 }, origin: "detected" },
      { id: "observed-retracted-fdi-21-cervical", point: { x: 398, y: 44 }, origin: "detected" },
      { id: "observed-retracted-fdi-21-incisal", point: { x: 400, y: 147 }, origin: "detected" },
      { id: "observed-retracted-fdi-12-left", point: { x: 187, y: 121 }, origin: "detected" },
      { id: "observed-retracted-fdi-12-right", point: { x: 243, y: 125 }, origin: "detected" },
      { id: "observed-retracted-fdi-12-cervical", point: { x: 210, y: 88 }, origin: "detected" },
      { id: "observed-retracted-fdi-12-incisal", point: { x: 225, y: 151 }, origin: "detected" },
      { id: "observed-retracted-fdi-22-left", point: { x: 436, y: 116 }, origin: "detected" },
      { id: "observed-retracted-fdi-22-right", point: { x: 494, y: 110 }, origin: "detected" },
      { id: "observed-retracted-fdi-22-cervical", point: { x: 466, y: 56 }, origin: "detected" },
      { id: "observed-retracted-fdi-22-incisal", point: { x: 458, y: 146 }, origin: "detected" },
      { id: "observed-retracted-fdi-13-left", point: { x: 122, y: 118 }, origin: "detected" },
      { id: "observed-retracted-fdi-13-right", point: { x: 187, y: 121 }, origin: "detected" },
      { id: "observed-retracted-fdi-13-cervical", point: { x: 142, y: 51 }, origin: "detected" },
      { id: "observed-retracted-fdi-13-incisal", point: { x: 146, y: 151 }, origin: "detected" },
      { id: "observed-retracted-fdi-23-left", point: { x: 494, y: 110 }, origin: "detected" },
      { id: "observed-retracted-fdi-23-right", point: { x: 550, y: 132 }, origin: "detected" },
      { id: "observed-retracted-fdi-23-cervical", point: { x: 525, y: 53 }, origin: "detected" },
      { id: "observed-retracted-fdi-23-incisal", point: { x: 529, y: 153 }, origin: "detected" },
    ];

    const base = proposeDemoPlan({ url: "fixture", name: "portrait.jpg", widthPx: 640, heightPx: 900 });
    const plan: ViewPlan = { ...base, treatmentFdis: [13, 12, 11, 21, 22, 23] };
    const upper: Matrix3 = [0.3, 0, 220, 0, 0.3, 620, 0, 0, 1];
    const pair: PairedPhoto = {
      assetId: "retracted-noisy",
      photo: { url: "retracted", name: "retracted.jpg", widthPx: 660, heightPx: 260 },
      upper,
      lower: null,
      observations: noisyObs,
      manual: [],
    };

    const fitted = fitPairedCrowns(plan, pair);
    assertPairsSymmetric(fitted, 0.02, 0.1);
    const incisalY = (fdi: number) => {
      const f = toothFrame(fitted.teeth.find((t) => t.fdi === fdi)!.outline);
      return f.zenith.y + f.u.y * f.length;
    };
    // Canines and laterals must stay level to the facial horizon (no 20+ px cant).
    expect(Math.abs(incisalY(13) - incisalY(23))).toBeLessThan(1.0);
    expect(Math.abs(incisalY(12) - incisalY(22))).toBeLessThan(1.0);
    // Lateral incisal edges sit slightly above centrals (smile arc), never wildly higher or lower.
    expect(incisalY(11) - incisalY(12)).toBeGreaterThan(0.5);
    expect(incisalY(11) - incisalY(12)).toBeLessThan(4.5);

    // Extending the scope to 5-5 (15-25) lays out unobserved premolars 14/24 and 15/25 on the
    // arch seen by the photograph's camera (their widths differ by what it shows of each side), and gently
    // improves worn short W/H = 0.90 centrals toward aesthetic proportions (<= 0.85).
    const fullPlan: ViewPlan = { ...base, treatmentFdis: [15, 14, 13, 12, 11, 21, 22, 23, 24, 25] };
    const fittedFull = fitPairedCrowns(fullPlan, pair);
    const f11 = toothFrame(fittedFull.teeth.find((t) => t.fdi === 11)!.outline);
    expect(f11.width / f11.length).toBeLessThanOrEqual(0.85);
    for (const [fL, fR] of [[14, 24], [15, 25]] as const) {
      const a = toothFrame(fittedFull.teeth.find((t) => t.fdi === fL)!.outline);
      const b = toothFrame(fittedFull.teeth.find((t) => t.fdi === fR)!.outline);
      expect(relDiff(a.width, b.width)).toBeLessThan(0.15);
      expect(relDiff(a.length, b.length)).toBeLessThan(0.05);
      expect(Math.abs((a.zenith.y + a.u.y * a.length) - (b.zenith.y + b.u.y * b.length))).toBeLessThan(1.0);
    }
  });
});
