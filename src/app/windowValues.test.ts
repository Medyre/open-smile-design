import { describe, expect, it } from "vitest";
import { EMPTY_PLAN, type Point, type ToothDesign, type ViewPlan } from "../core/view";
import { toothFrame } from "../scene/teeth2d";
import { SHADE_PRESETS } from "../core/shade";
import { arrangedRow, centralWidthPx, keepRowOrigins, lengthUnit, scaleRow, layRow, moveRow, nearestShadeStep, onScale, REPORTED_RANGES, setCentralRatio } from "./windowValues";

/** A crown outline: zenith first, an oval `w` wide and `h` long hanging from it. */
function crown(cx: number, top: number, w: number, h: number): Point[] {
  const pts: Point[] = [];
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    pts.push({ x: cx + Math.sin(a) * w / 2, y: top + h / 2 - Math.cos(a) * h / 2 });
  }
  return pts;
}

function planWith(teeth: readonly ToothDesign[], mmPerPx: number | null = null): ViewPlan {
  return { ...EMPTY_PLAN, teeth, mmPerPx } as ViewPlan;
}

const row = (): ToothDesign[] => [
  { fdi: 11, outline: crown(-45, 0, 85, 100) } as unknown as ToothDesign,
  { fdi: 21, outline: crown(45, 0, 85, 100) } as unknown as ToothDesign,
  { fdi: 12, outline: crown(-120, 10, 65, 85) } as unknown as ToothDesign,
];

describe("window values", () => {
  it("tells a distance in mm only once the photograph is measured, else in per cent of a central's width", () => {
    const width = centralWidthPx(planWith(row()))!;
    expect(width).toBeGreaterThan(80);
    // An assumed scale (the default of every design) is no measurement.
    expect(lengthUnit(planWith(row(), 0.1))).toEqual({ perPx: 100 / width, unit: "%" });
    expect(lengthUnit({ ...planWith(row(), 0.1), scaleCalibrated: true })).toEqual({ perPx: 0.1, unit: "mm" });
    expect(lengthUnit(planWith([]))).toBeNull();
  });

  it("scales the row about the centrals' contact, proportions kept, necks staying, lengths following", () => {
    const plan = planWith([...row(), { fdi: 22, outline: crown(120, 10, 65, 85) } as unknown as ToothDesign]);
    const bigger = scaleRow(plan, 1.1);
    const f = (p: ViewPlan, fdi: number) => toothFrame(p.teeth.find((t) => t.fdi === fdi)!.outline);
    for (const fdi of [11, 21, 12, 22]) {
      expect(f(bigger, fdi).width / f(plan, fdi).width).toBeCloseTo(1.1, 2);
      expect(f(bigger, fdi).length / f(plan, fdi).length).toBeCloseTo(1.1, 2);
      expect(f(bigger, fdi).zenith.y).toBeCloseTo(f(plan, fdi).zenith.y, 1);
    }
    // The centrals' contact stays where it is; each lateral still meets its central.
    const contact = (p: ViewPlan) => (Math.max(...p.teeth.find((t) => t.fdi === 11)!.outline.map((q) => q.x))
      + Math.min(...p.teeth.find((t) => t.fdi === 21)!.outline.map((q) => q.x))) / 2;
    expect(contact(bigger)).toBeCloseTo(contact(plan), 1);
    expect(scaleRow(plan, 1)).toBe(plan);
  });

  it("moves the row across, down and turns it about the centrals' edge contact", () => {
    const plan = planWith(row(), 0.1);
    const across = moveRow(plan, { midlineOffsetPx: 20 });
    expect(across.teeth[0]!.outline[0]!.x - plan.teeth[0]!.outline[0]!.x).toBeCloseTo(20);
    expect(across.aestheticTargets?.midlineOffsetPx).toBe(20);
    const down = moveRow(across, { edgeOffsetPx: -10 });
    expect(down.teeth[2]!.outline[0]!.y - across.teeth[2]!.outline[0]!.y).toBeCloseTo(-10);
    const turned = moveRow(plan, { cantOffsetDeg: 5 });
    // Positive cant: the photograph's right side goes down.
    const right = toothFrame(turned.teeth[1]!.outline).zenith.y - toothFrame(plan.teeth[1]!.outline).zenith.y;
    const left = toothFrame(turned.teeth[0]!.outline).zenith.y - toothFrame(plan.teeth[0]!.outline).zenith.y;
    expect(right).toBeGreaterThan(left);
    expect(moveRow(plan, {})).toBe(plan);
  });

  it("leaves locked and kept teeth where they are", () => {
    const teeth = row().map((t) => (t.fdi === 12 ? { ...t, locked: true } : t));
    const moved = moveRow(planWith(teeth), { midlineOffsetPx: 15 });
    expect(moved.teeth[2]!.outline).toBe(teeth[2]!.outline);
  });

  it("puts a value on its scale and keeps every reported range in order", () => {
    expect(onScale(80, 60, 100)).toBeCloseTo(0.5);
    expect(onScale(120, 60, 100)).toBe(1);
    for (const range of Object.values(REPORTED_RANGES)) {
      expect(range.low).toBeLessThan(range.high);
      expect(range.source).toMatch(/PMID \d+/);
    }
  });

  const fullRow = (): ToothDesign[] => [
    { fdi: 11, outline: crown(-44, 0, 86, 100) } as unknown as ToothDesign,
    { fdi: 21, outline: crown(44, 0, 86, 100) } as unknown as ToothDesign,
    { fdi: 12, outline: crown(-118, 8, 62, 84) } as unknown as ToothDesign,
    { fdi: 22, outline: crown(118, 8, 62, 84) } as unknown as ToothDesign,
    { fdi: 13, outline: crown(-171, 4, 44, 92) } as unknown as ToothDesign,
    { fdi: 23, outline: crown(171, 4, 44, 92) } as unknown as ToothDesign,
  ];
  const ext = (plan: ViewPlan, fdi: number) => {
    const xs = plan.teeth.find((t) => t.fdi === fdi)!.outline.map((p) => p.x);
    return { min: Math.min(...xs), max: Math.max(...xs) };
  };
  const frameOf = (plan: ViewPlan, fdi: number) => toothFrame(plan.teeth.find((t) => t.fdi === fdi)!.outline);

  it("lays the laterals and canines in place by the proportions: contacts kept, necks and lengths kept", () => {
    const plan = planWith(fullRow());
    const laid = layRow(plan, { weights: { lateral: 0.6, canine: 0.4 } });
    const central = frameOf(plan, 11).width;
    for (const fdi of [12, 22]) expect(frameOf(laid, fdi).width).toBeCloseTo(central * 0.6, 0);
    for (const fdi of [13, 23]) expect(frameOf(laid, fdi).width).toBeCloseTo(central * 0.4, 0);
    // The centrals' contact and the gaps (here overlaps) to the mesial neighbour stay.
    expect(ext(laid, 11).max).toBeCloseTo(ext(plan, 11).max, 6);
    expect(ext(laid, 21).min).toBeCloseTo(ext(plan, 21).min, 6);
    expect(ext(laid, 12).max - ext(laid, 11).min).toBeCloseTo(ext(plan, 12).max - ext(plan, 11).min, 6);
    expect(ext(laid, 23).min - ext(laid, 22).max).toBeCloseTo(ext(plan, 23).min - ext(plan, 22).max, 6);
    for (const fdi of [12, 13, 22, 23]) {
      expect(frameOf(laid, fdi).length).toBeCloseTo(frameOf(plan, fdi).length, 3);
      expect(frameOf(laid, fdi).zenith.y).toBeCloseTo(frameOf(plan, fdi).zenith.y, 3);
    }
  });

  it("gives the centrals a width and lets the row follow by its proportions from their contact", () => {
    const plan = planWith(fullRow());
    const laid = layRow(plan, { centralWidthPx: 100, weights: { lateral: 0.7, canine: 0.5 } });
    expect(frameOf(laid, 11).width).toBeCloseTo(100, 0);
    expect(frameOf(laid, 22).width).toBeCloseTo(70, 0);
    expect(ext(laid, 11).max).toBeCloseTo(ext(plan, 11).max, 6);
    expect(ext(laid, 13).min).toBeLessThan(ext(plan, 13).min);
  });

  it("leaves a locked tooth and meets it where it stands", () => {
    const teeth = fullRow().map((t) => (t.fdi === 12 ? { ...t, locked: true } : t));
    const laid = layRow(planWith(teeth), { weights: { lateral: 0.5, canine: 0.5 } });
    expect(laid.teeth.find((t) => t.fdi === 12)!.outline).toBe(teeth.find((t) => t.fdi === 12)!.outline);
  });

  it("sets the centrals' width / length at the edge, the neck staying", () => {
    const plan = planWith(fullRow());
    const next = setCentralRatio(plan, 0.8);
    const f = frameOf(next, 21);
    expect(f.width / f.length).toBeCloseTo(0.8, 2);
    expect(f.zenith.y).toBeCloseTo(frameOf(plan, 21).zenith.y, 6);
  });

  it("finds the shade step a colour stands nearest to", () => {
    for (const p of SHADE_PRESETS) expect(nearestShadeStep(p.lch).id).toBe(p.id);
    const light = SHADE_PRESETS.find((p) => p.id === SHADE_PRESETS[2]!.id)!;
    expect(nearestShadeStep({ ...light.lch, l: light.lch.l + 0.3 }).id).toBe(light.id);
  });
  it("leaves a tooth the hand has shaped as it is, and the row meets it", () => {
    const teeth = fullRow().map((t) => (t.fdi === 22 ? { ...t, origin: "hand" as const } : t));
    const plan = planWith(teeth);
    const laid = layRow(plan, { weights: { lateral: 0.55, canine: 0.4 } });
    expect(laid.teeth.find((t) => t.fdi === 22)!.outline).toBe(teeth.find((t) => t.fdi === 22)!.outline);
    expect(frameOf(laid, 12).width).toBeCloseTo(frameOf(plan, 11).width * 0.55, 0);
  });
  it("gives the centrals the width asked for even when the hand (a library, an edge) shaped them; a shaped lateral keeps its shape and follows", () => {
    const teeth = fullRow().map((t) => ({ ...t, origin: "hand" as const }));
    const plan = planWith(teeth);
    const laid = layRow(plan, { centralWidthPx: 100, weights: { lateral: 0.7, canine: 0.5 } });
    expect(frameOf(laid, 11).width).toBeCloseTo(100, 0);
    expect(frameOf(laid, 21).width).toBeCloseTo(100, 0);
    // The lateral keeps its own width and stands where the wider central now ends.
    expect(frameOf(laid, 22).width).toBeCloseTo(frameOf(plan, 22).width, 3);
    expect(ext(laid, 22).min - ext(laid, 21).max).toBeCloseTo(ext(plan, 22).min - ext(plan, 21).max, 6);
    // Set by the row's proportions alone (no width asked), a hand-shaped tooth is left as it is.
    expect(layRow(plan, { weights: { lateral: 0.7, canine: 0.5 } }).teeth.find((t) => t.fdi === 11)!.outline).toBe(teeth[0]!.outline);
  });
  it("keeps a hand-shaped tooth through a change of the whole row, the others staying the row's", () => {
    const before = planWith(fullRow().map((t) => (t.fdi === 12 ? { ...t, origin: "hand" as const } : { ...t, origin: "proposed" as const })));
    const after = { ...before, teeth: before.teeth.map((t) => ({ ...t, outline: t.outline.map((p) => ({ x: p.x, y: p.y * 1.1 })), origin: "hand" as const })) };
    const kept = keepRowOrigins(before, after);
    expect(kept.teeth.find((t) => t.fdi === 12)).toBe(before.teeth.find((t) => t.fdi === 12));
    expect(kept.teeth.find((t) => t.fdi === 11)!.origin).toBe("proposed");
    expect(kept.teeth.find((t) => t.fdi === 11)!.outline).not.toBe(before.teeth.find((t) => t.fdi === 11)!.outline);
  });

  describe("the lower front row", () => {
    /** A lower crown standing on its zenith at (cx, bottom). */
    const lowerCrown = (cx: number, bottom: number, w: number, h: number): Point[] => Array.from({ length: 24 }, (_, i) => {
      const a = (i / 24) * Math.PI * 2;
      return { x: cx - (Math.sin(a) * w) / 2, y: bottom - h / 2 + (Math.cos(a) * h) / 2 };
    });
    const lower = (): ToothDesign[] => [
      { fdi: 41, outline: lowerCrown(-27, 300, 54, 90) }, { fdi: 31, outline: lowerCrown(27, 300, 54, 90) },
      { fdi: 42, outline: lowerCrown(-82, 300, 56, 88) }, { fdi: 32, outline: lowerCrown(82, 300, 56, 88) },
      { fdi: 43, outline: lowerCrown(-135, 298, 50, 92) }, { fdi: 33, outline: lowerCrown(135, 298, 50, 92) },
    ] as unknown as ToothDesign[];
    const f = (p: ViewPlan, fdi: number) => toothFrame(p.teeth.find((t) => t.fdi === fdi)!.outline);
    const xsOf = (p: ViewPlan, fdi: number) => p.teeth.find((t) => t.fdi === fdi)!.outline.map((q) => q.x);

    it("is the row Arrange lays in a design of lower teeth alone, and its central the unit of a distance", () => {
      expect(arrangedRow(planWith(lower()))).toBe("lower");
      expect(arrangedRow(planWith([...row(), ...lower()]))).toBe("upper");
      expect(arrangedRow(planWith(row()))).toBe("upper");
      // Upper teeth kept as they are (the photograph's own) do not make the design an upper one.
      expect(arrangedRow(planWith([...row().map((t) => ({ ...t, state: "kept" as const })), ...lower()]))).toBe("lower");
      const width = centralWidthPx(planWith(lower()))!;
      expect(width).toBeCloseTo(54, 0);
      expect(lengthUnit(planWith(lower()))).toEqual({ perPx: 100 / width, unit: "%" });
      // With upper centrals in the design the unit is theirs, as before.
      expect(centralWidthPx(planWith([...row(), ...lower()]))).toBeCloseTo(centralWidthPx(planWith(row()))!, 6);
    });

    it("grows with the row's size, in the design of lower teeth alone and beside the upper row", () => {
      for (const teeth of [lower(), [...row(), ...lower()]]) {
        const plan = planWith(teeth);
        const bigger = scaleRow(plan, 1.1);
        for (const fdi of [41, 31, 42, 32, 43, 33]) {
          expect(f(bigger, fdi).width / f(plan, fdi).width, String(fdi)).toBeCloseTo(1.1, 2);
          expect(f(bigger, fdi).length / f(plan, fdi).length, String(fdi)).toBeCloseTo(1.1, 2);
          // The neck stays on the gum: the lower end of a lower crown.
          expect(f(bigger, fdi).zenith.y).toBeCloseTo(f(plan, fdi).zenith.y, 1);
        }
        // The lower centrals still meet where they met, and each lateral meets its central.
        expect((Math.max(...xsOf(bigger, 41)) + Math.min(...xsOf(bigger, 31))) / 2).toBeCloseTo(0, 1);
        expect(Math.max(...xsOf(bigger, 42))).toBeCloseTo(Math.min(...xsOf(bigger, 41)), 1);
      }
    });

    it("takes the proportions and the centrals' width / length in a design of lower teeth alone", () => {
      const plan = planWith(lower());
      const laid = layRow(plan, { weights: { lateral: 1.1, canine: 0.8 } });
      expect(f(laid, 42).width / f(laid, 41).width).toBeCloseTo(1.1, 2);
      expect(f(laid, 33).width / f(laid, 31).width).toBeCloseTo(0.8, 2);
      expect(f(laid, 41).width).toBeCloseTo(f(plan, 41).width, 6);
      const longer = setCentralRatio(plan, 0.5);
      expect(f(longer, 41).width / f(longer, 41).length).toBeCloseTo(0.5, 2);
      expect(f(longer, 41).zenith.y).toBeCloseTo(f(plan, 41).zenith.y, 6);
    });

    it("keeps its own proportions when the upper row's are set beside it", () => {
      const plan = planWith([...row(), ...lower()]);
      const laid = layRow(plan, { weights: { lateral: 0.6, canine: 0.4 } });
      for (const fdi of [41, 31, 42, 32, 43, 33]) expect(laid.teeth.find((t) => t.fdi === fdi)).toBe(plan.teeth.find((t) => t.fdi === fdi));
      const ratio = setCentralRatio(plan, 0.8);
      for (const fdi of [41, 31]) expect(ratio.teeth.find((t) => t.fdi === fdi)).toBe(plan.teeth.find((t) => t.fdi === fdi));
    });
  });
});
