import { describe, expect, it } from "vitest";
import { EMPTY_PLAN, type Point, type ViewPlan } from "../core/view";
import { contralateralLevel } from "./ContralateralLevelGuide";
import { rotate } from "./geometry";

const outline = [
  { x: 0, y: 0 },
  { x: 4, y: 8 },
  { x: 0, y: 12 },
  { x: -4, y: 8 },
];
function makePlan(dy: number, angle = 0): ViewPlan {
  const turn = (p: Point) => rotate(p, { x: 0, y: 0 }, angle);
  return {
    ...EMPTY_PLAN,
    lines: [{ key: "midline", points: [turn({ x: 0, y: 0 }), turn({ x: 0, y: 100 })] }],
    teeth: [13, 23].map((fdi) => ({
      fdi,
      origin: "proposed",
      outline: outline.map(({ x, y }) =>
        turn({
          x: x + (fdi === 13 ? -40 : 40),
          y: y + (fdi === 13 ? dy : 0),
        }),
      ),
    })),
  };
}
const props = { cam: { s: 1, x: 0, y: 0 }, active: "tooth:13:edge", dragging: true };
describe("contralateral level guide", () => {
  it.each(["edge", "neck"])("compares the matching %s point perpendicular to the facial midline", (role) => {
    const angle = Math.PI / 4;
    const plan = makePlan(0, angle);
    const guide = contralateralLevel({ ...props, active: `tooth:13:${role}`, plan });
    expect(guide?.aligned).toBe(true);
    const { fixed, projected } = guide!;
    expect(projected.x - fixed.x).toBeCloseTo(projected.y - fixed.y);
    const cervical = contralateralLevel({ ...props, active: "tooth:13:neck", plan });
    if (role === "edge") expect(fixed.y).toBeGreaterThan(cervical!.fixed.y);
  });
  it("uses screen tolerance on both sides, omits distant levels and leaves original geometry untouched", () => {
    for (const sign of [-1, 1]) {
      const plan = makePlan(2 * sign);
      const snapshot = JSON.stringify(plan);
      expect(contralateralLevel({ ...props, plan })?.aligned).toBe(true);
      expect(contralateralLevel({ ...props, plan, cam: { s: 5, x: 100, y: 70 } })?.aligned).toBe(false);
      expect(contralateralLevel({ ...props, plan, cam: { s: 8, x: 0, y: 0 } })).toBeNull();
      expect(JSON.stringify(plan)).toBe(snapshot);
    }
  });
  it("requires a live single-tooth edge gesture and an actual designed contralateral tooth", () => {
    const plan = makePlan(0);
    const input = { ...props, plan };
    expect(contralateralLevel({ ...input, dragging: false })).toBeNull();
    expect(contralateralLevel({ ...input, temporaryPair: true })).toBeNull();
    expect(contralateralLevel({ ...input, shapeScope: { kind: "pair" } })).toBeNull();
    expect(contralateralLevel({ ...input, shapeScope: { kind: "group", fdis: [13] } })).toBeNull();
    expect(contralateralLevel({ ...input, active: "tooth:13:tilt" })).toBeNull();
    for (const invalid of [{ fdi: 33 }, { state: "kept" as const }, { outline: [] }]) {
      expect(
        contralateralLevel({ ...input, plan: { ...plan, teeth: [plan.teeth[0]!, { ...plan.teeth[1]!, ...invalid }] } }),
      ).toBeNull();
    }
    expect(
      contralateralLevel({ ...input, plan: { ...plan, teeth: [plan.teeth[0]!, { ...plan.teeth[1]!, locked: true }] } })
        ?.aligned,
    ).toBe(true);
  });
});
