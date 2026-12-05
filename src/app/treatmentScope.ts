import { isFdi } from "../core/fdi";
import type { ViewPlan } from "../core/view";

export function treatmentPositions(plan: ViewPlan): readonly number[] {
  return plan.treatmentFdis ?? plan.teeth.filter(t => t.state !== "kept").map(t => t.fdi);
}

/** Keep recoverable surfaces and hand edits when removing a tooth from the proposed design. */
export function setTreatmentScope(plan: ViewPlan, ids: readonly number[], firstProposal = false): ViewPlan {
  const fdis = [...new Set(ids.filter(isFdi))];
  if (!fdis.length) throw new RangeError("Choose at least one tooth.");
  const previous = new Set(treatmentPositions(plan));
  const wanted = new Set<number>(fdis);
  if (!firstProposal && plan.treatmentFdis && wanted.size === previous.size && fdis.every(id => previous.has(id))) return plan;
  return {
    ...plan,
    treatmentFdis: fdis,
    teeth: plan.teeth.map(tooth => {
      if (!wanted.has(tooth.fdi)) return tooth.state === "kept" ? tooth : { ...tooth, state: "kept" };
      if (!firstProposal && !previous.has(tooth.fdi)) return { ...tooth, state: "designed" };
      return tooth;
    }),
  };
}
