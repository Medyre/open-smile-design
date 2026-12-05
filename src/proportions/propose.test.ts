import { describe, expect, it } from "vitest";
import type { Point, ViewPlan } from "../core/view";
import { proposeToothFrames, type ProposedToothFrame } from ".";

const aperture: Pick<ViewPlan, "mouthOpening" | "lines"> = {
  mouthOpening: [
    { x: 100, y: 120 }, { x: 145, y: 103 }, { x: 200, y: 100 }, { x: 255, y: 103 },
    { x: 300, y: 120 }, { x: 255, y: 145 }, { x: 200, y: 150 }, { x: 145, y: 145 },
  ],
  lines: [
    { key: "interpupillary", points: [{ x: 100, y: 60 }, { x: 300, y: 60 }] },
    { key: "midline", points: [{ x: 200, y: 40 }, { x: 200, y: 170 }] },
    { key: "commissural", points: [{ x: 100, y: 120 }, { x: 300, y: 120 }] },
  ],
};

function incisalCenter(frame: ProposedToothFrame): Point {
  return {
    x: frame.zenith.x - frame.length * Math.sin(frame.tilt),
    y: frame.zenith.y + frame.length * Math.cos(frame.tilt),
  };
}

describe("photo-frame tooth proposal", () => {
  it("fits symmetric apparent widths around the midline with the requested buccal corridors", () => {
    const frames = proposeToothFrames(aperture, { corridorFraction: 0.15 })!;
    expect(frames.map(({ fdi }) => fdi)).toEqual([15, 14, 13, 12, 11, 21, 22, 23, 24, 25]);
    const first = frames[0]!;
    const last = frames[9]!;
    expect(first.zenith.x - first.width / 2).toBeCloseTo(115);
    expect(last.zenith.x + last.width / 2).toBeCloseTo(285);
    expect(frames[4]!.zenith.x + frames[4]!.width / 2).toBeCloseTo(200);
    expect(frames[5]!.zenith.x - frames[5]!.width / 2).toBeCloseTo(200);
    for (let i = 0; i < 5; i++) {
      const left = frames[i]!;
      const right = frames[9 - i]!;
      expect(left.zenith.x + right.zenith.x).toBeCloseTo(400, 9);
      expect(left.zenith.y).toBeCloseTo(right.zenith.y, 9);
      expect(left.width).toBeCloseTo(right.width, 9);
      expect(left.length).toBeCloseTo(right.length, 9);
    }
  });

  it("preserves entered apparent width and configurable tooth-to-tooth ratios", () => {
    const frames = proposeToothFrames(aperture, {
      centralWidthPx: 25,
      apparentWidth: { molar1: 0.2, molar2: 0.15, central: 2, lateral: 1, canine: 0.9, premolar1: 0.7, premolar2: 0.5 },
    })!;
    expect(frames[4]!.width).toBe(25);
    expect(frames[3]!.width).toBe(12.5);
    expect(frames[2]!.width).toBe(11.25);
    expect(frames[1]!.width).toBe(8.75);
    expect(frames[0]!.width).toBe(6.25);
    expect(proposeToothFrames(aperture, { centralWidthPx: 200 })).toBeNull();
  });

  it("takes the incisal position and zenith from editable guides", () => {
    const edited = {
      ...aperture,
      lines: [
        ...aperture.lines.filter(({ key }) => key !== "midline"),
        { key: "midline" as const, points: [{ x: 216, y: 40 }, { x: 216, y: 170 }] },
        { key: "smileCurve" as const, points: [{ x: 170, y: 132 }, { x: 250, y: 140 }] },
        { key: "gingival" as const, points: [{ x: 170, y: 105 }, { x: 250, y: 105 }] },
      ],
    };
    const frames = proposeToothFrames(edited, { centralWidthPx: 20, incisalClearancePx: 2 })!;
    expect(frames[4]!.zenith.x).toBeCloseTo(206);
    expect(frames[5]!.zenith.x).toBeCloseTo(226);
    expect(frames[4]!.zenith.y).toBeCloseTo(105);
    expect(frames[5]!.zenith.y).toBeCloseTo(105);
    expect(incisalCenter(frames[4]!).y).toBeCloseTo(133.6);
    expect(incisalCenter(frames[5]!).y).toBeCloseTo(135.6);
  });

  it("updates width and incisal position when the mouth aperture is edited", () => {
    const original = proposeToothFrames({ ...aperture, lines: [] })!;
    const edited = proposeToothFrames({
      lines: [],
      mouthOpening: aperture.mouthOpening.map(({ x, y }) => ({
        x: 200 + (x - 200) * 0.8,
        y: y > 120 ? 120 + (y - 120) * 0.5 : y,
      })),
    })!;
    expect(edited[4]!.width).toBeLessThan(original[4]!.width);
    expect(incisalCenter(edited[4]!).y).toBeLessThan(incisalCenter(original[4]!).y);
  });

  it("sizes the 13-23 row from the measured enamel span and recovers a side-shadowed quadrant", () => {
    const anteriorSpan = (frames: readonly ProposedToothFrame[]) =>
      frames.filter((f) => [13, 12, 11, 21, 22, 23].includes(f.fdi)).reduce((s, f) => s + f.width, 0);

    const narrow = proposeToothFrames(aperture, {
      fullApertureSpan: true,
      corridorFraction: 0.04,
      enamelWidthPx: 130,
    })!;
    const wide = proposeToothFrames(aperture, {
      fullApertureSpan: true,
      corridorFraction: 0.04,
      enamelWidthPx: 176,
    })!;
    const narrowSpan = anteriorSpan(narrow);
    const wideSpan = anteriorSpan(wide);
    // Anterior 13-23 span tracks the measured enamel span closely (~75% weight)
    expect(wideSpan - narrowSpan).toBeGreaterThan(30);
    expect(Math.abs(narrowSpan - 130) / 130).toBeLessThan(0.08);
    expect(Math.abs(wideSpan - 176) / 176).toBeLessThan(0.08);

    // Side-lit photo where left side stops in shadow (x=170) while right reaches x=284
    const shadowed = proposeToothFrames(aperture, {
      fullApertureSpan: true,
      corridorFraction: 0.04,
      enamelSpanPoints: [{ x: 170, y: 122 }, { x: 284, y: 122 }],
    })!;
    const symmetric = proposeToothFrames(aperture, {
      fullApertureSpan: true,
      corridorFraction: 0.04,
      enamelSpanPoints: [{ x: 116, y: 122 }, { x: 284, y: 122 }],
    })!;
    expect(anteriorSpan(shadowed)).toBeCloseTo(anteriorSpan(symmetric), 6);
  });

  it("foreshortens the receding quadrant under head yaw while anchoring 11/21 on the midline", () => {
    const yawed = proposeToothFrames(aperture, {
      fullApertureSpan: true,
      headYawRad: Math.PI / 12, // nose turned 15° toward photo-right (+X)
      anatomicalSteps: true,
    })!;
    const f11 = yawed.find((f) => f.fdi === 11)!;
    const f21 = yawed.find((f) => f.fdi === 21)!;
    const f13 = yawed.find((f) => f.fdi === 13)!;
    const f23 = yawed.find((f) => f.fdi === 23)!;
    const f14 = yawed.find((f) => f.fdi === 14)!;
    const f24 = yawed.find((f) => f.fdi === 24)!;

    // 11/21 contact stays locked on midline x = 200
    expect(f11.zenith.x + f11.width / 2).toBeCloseTo(200, 6);
    expect(f21.zenith.x - f21.width / 2).toBeCloseTo(200, 6);
    // Photo-right quadrant (Q2) foreshortens relative to photo-left (Q1)
    expect(f23.width).toBeLessThan(f13.width);
    expect(f24.width).toBeLessThan(f14.width);
  });

  it("applies central dominance with lateral incisal steps when anatomicalSteps is enabled", () => {
    const flatCurve = {
      ...aperture,
      lines: [
        ...aperture.lines,
        { key: "smileCurve" as const, points: [{ x: 110, y: 140 }, { x: 290, y: 140 }] },
      ],
    };
    const frames = proposeToothFrames(flatCurve, {
      fullApertureSpan: true,
      anatomicalSteps: true,
    })!;
    const y11 = incisalCenter(frames.find((f) => f.fdi === 11)!).y;
    const y12 = incisalCenter(frames.find((f) => f.fdi === 12)!).y;
    const y13 = incisalCenter(frames.find((f) => f.fdi === 13)!).y;
    // Lateral incisal edge sits noticeably higher (smaller Y) than central & canine
    expect(y12).toBeLessThan(y11 - 1.5);
    expect(y12).toBeLessThan(y13 - 0.8);
  });

  it("moves with a translated, rolled and rescaled photo and is independent of handle order", () => {
    const roll = 2.1;
    const scale = 2;
    const transform = ({ x, y }: Point): Point => ({
      x: 385 + scale * (x * Math.cos(roll) - y * Math.sin(roll)),
      y: 125 + scale * (x * Math.sin(roll) + y * Math.cos(roll)),
    });
    const original = proposeToothFrames(aperture, { centralWidthPx: 24, incisalClearancePx: 2 })!;
    const transformed = proposeToothFrames({
      mouthOpening: aperture.mouthOpening.map(transform).reverse(),
      lines: aperture.lines.map(({ key, points }) => ({ key, points: points.map(transform).reverse() })),
    }, { centralWidthPx: scale * 24, incisalClearancePx: scale * 2 })!;
    for (const [i, frame] of original.entries()) {
      const actual = transformed[i]!;
      const expected = transform(frame.zenith);
      expect(actual.fdi).toBe(frame.fdi);
      expect(actual.zenith.x).toBeCloseTo(expected.x, 8);
      expect(actual.zenith.y).toBeCloseTo(expected.y, 8);
      expect(actual.width).toBeCloseTo(scale * frame.width, 8);
      expect(actual.length).toBeCloseTo(scale * frame.length, 8);
      expect(actual.tilt).toBeCloseTo(roll, 8);
    }
  });

  it("returns no partial proposal for a closed or insufficiently visible mouth", () => {
    expect(proposeToothFrames({ ...aperture, mouthOpening: [] })).toBeNull();
    expect(proposeToothFrames({ ...aperture, mouthOpening: aperture.mouthOpening.map(({ x }) => ({ x, y: 120 })) })).toBeNull();
    expect(proposeToothFrames(aperture, { incisalClearancePx: 100 })).toBeNull();
    expect(proposeToothFrames(aperture, { corridorFraction: 1 })).toBeNull();
    expect(proposeToothFrames(aperture, { centralWidthPx: NaN })).toBeNull();
  });
});
