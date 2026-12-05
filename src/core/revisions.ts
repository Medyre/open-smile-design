import { validatePlanSnapshot, type PlanSnapshot, type SmilePlan } from "./plan";

export function snapshotOf({ records, frames, face, teeth, crownFamily, functionalParameters, aestheticTargets, treatmentFdis, registration, waxupRegistration }: PlanSnapshot): PlanSnapshot {
  return {
    records, frames, face, teeth,
    ...(aestheticTargets ? { aestheticTargets } : {}),
    ...(treatmentFdis ? { treatmentFdis } : {}),
    ...(functionalParameters ? { functionalParameters } : {}),
    ...(crownFamily ? { crownFamily } : {}),
    ...(registration ? { registration } : {}),
    ...(waxupRegistration ? { waxupRegistration } : {}),
  };
}

export function commitRevision(plan: SmilePlan, next: PlanSnapshot): SmilePlan {
  if (plan.records === next.records && plan.frames === next.frames && plan.face === next.face &&
      plan.teeth === next.teeth && plan.crownFamily === next.crownFamily && plan.registration === next.registration &&
      plan.aestheticTargets === next.aestheticTargets && plan.treatmentFdis === next.treatmentFdis &&
      plan.functionalParameters === next.functionalParameters && plan.waxupRegistration === next.waxupRegistration) {
    return plan;
  }
  return {
    schema: plan.schema,
    ...validatePlanSnapshot(snapshotOf(next)),
    history: { past: [...plan.history.past, snapshotOf(plan)], future: [] },
  };
}

export function undoRevision(plan: SmilePlan): SmilePlan {
  const next = plan.history.past.at(-1);
  if (!next) return plan;
  return {
    schema: plan.schema,
    ...next,
    history: { past: plan.history.past.slice(0, -1), future: [snapshotOf(plan), ...plan.history.future] },
  };
}

export function redoRevision(plan: SmilePlan): SmilePlan {
  const [next, ...future] = plan.history.future;
  if (!next) return plan;
  return {
    schema: plan.schema,
    ...next,
    history: { past: [...plan.history.past, snapshotOf(plan)], future },
  };
}
