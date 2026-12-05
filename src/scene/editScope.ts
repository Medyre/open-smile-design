import { inTreatmentScope } from "../core/view";
import { describeFdi, isFdi, mirrorFdi } from "../core/fdi";
import type { EditScope, ToothDesign, ViewPlan } from "../core/view";

export const isEditLocked = (tooth: ToothDesign) => tooth.locked === true || tooth.state === "kept";

export function resolveEditTargets(plan: ViewPlan, fdi: number, scope: EditScope) {
  const affected: number[] = [];
  const missing: number[] = [];
  const locked: number[] = [];
  const otherJaw: number[] = [];
  const requested = scope.kind === "group" ? [fdi, ...scope.fdis]
    : scope.kind === "pair" && isFdi(fdi) ? [fdi, mirrorFdi(fdi)] : [fdi];
  for (const target of new Set(requested)) {
    const tooth = plan.teeth.find(item => item.fdi === target);
    if (!isFdi(target) || !isFdi(fdi)) missing.push(target);
    else if (describeFdi(target).jaw !== describeFdi(fdi).jaw) otherJaw.push(target);
    else if (!tooth || !inTreatmentScope(plan, target)) missing.push(target);
    else if (isEditLocked(tooth)) locked.push(target);
    else affected.push(target);
  }
  // A gesture on a protected or absent anchor must never move another tooth.
  return { affected: affected.includes(fdi) ? affected : [], locked, missing, otherJaw };
}

export function applyScopedEdit(
  plan: ViewPlan, fdi: number, scope: EditScope, editOne: (working: ViewPlan, target: number) => ViewPlan,
): ViewPlan;
export function applyScopedEdit(
  plan: ViewPlan, fdi: number, scope: EditScope, editOne: (working: ViewPlan, target: number) => ViewPlan | null,
): ViewPlan | null;
export function applyScopedEdit(
  plan: ViewPlan, fdi: number, scope: EditScope, editOne: (working: ViewPlan, target: number) => ViewPlan | null,
): ViewPlan | null {
  let working = plan;
  for (const target of resolveEditTargets(plan, fdi, scope).affected) {
    const next = editOne(working, target);
    if (!next) return null;
    working = next;
  }
  return working;
}
