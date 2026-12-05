import { expect, it } from "vitest";
import { proposeDemoPlan } from "../scene/propose";
import { setTreatmentScope, treatmentPositions } from "./treatmentScope";

it("preserves hand geometry and locks across narrowing, reopening and widening the treatment", () => {
  const plan = proposeDemoPlan({ url: "fixture", name: "fixture", widthPx: 640, heightPx: 640 });
  const before = {
    ...plan,
    teeth: plan.teeth.map(t => t.fdi === 13 ? { ...t, origin: "hand" as const, locked: true } : t),
  };
  const sparse = setTreatmentScope(before, [22, 12, 22, 46], true);
  expect(treatmentPositions(sparse)).toEqual([22, 12, 46]);
  expect(sparse.teeth.filter(t => t.state !== "kept").map(t => t.fdi)).toEqual([12, 22]);
  expect(sparse.teeth.find(t => t.fdi === 46)).toBeUndefined();
  expect(setTreatmentScope(sparse, [12, 22, 46])).toBe(sparse);
  const expanded = setTreatmentScope(sparse, [12, 22, 13, 46]);
  const canine = expanded.teeth.find(t => t.fdi === 13)!;
  expect(canine).toMatchObject({ locked: true, origin: "hand", state: "designed" });
  expect(canine.outline).toBe(before.teeth.find(t => t.fdi === 13)!.outline);
  expect(() => setTreatmentScope(sparse, [])).toThrow();
});
