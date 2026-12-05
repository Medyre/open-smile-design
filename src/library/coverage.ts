import type { ViewPlan } from "../core/view";
import type { UserLibrary } from "./types";

/** Actual case treatment, including a requested tooth whose 2D outline is still missing. */
export function libraryCoverage(plan: ViewPlan, library: Pick<UserLibrary, "crowns">) {
  const assignments = new Set<number | null>(library.crowns.map(c => c.fdi));
  const requested = plan.treatmentFdis ?? plan.teeth.filter(t => t.state !== "kept").map(t => t.fdi);
  const matched: number[] = [], missing: number[] = [], pending: number[] = [];
  for (const fdi of requested) {
    const tooth = plan.teeth.find(t => t.fdi === fdi);
    if (tooth?.locked || tooth?.state === "kept") continue;
    if (!assignments.has(fdi)) missing.push(fdi);
    else if (!tooth) pending.push(fdi);
    else matched.push(fdi);
  }
  return { matched, missing, pending };
}

export function libraryCoverageLabel(plan: ViewPlan, library: Pick<UserLibrary, "crowns">): string {
  const { matched, missing, pending } = libraryCoverage(plan, library);
  const labels = [matched.length ? `Fits ${matched.join(", ")}` : "No editable match"];
  if (missing.length) labels.push(`Missing FDI ${missing.join(", ")}`);
  if (pending.length) labels.push(`Mark arch for ${pending.join(", ")}`);
  return labels.join(" · ");
}

/** Describe what established the fit, separately from a user-selected library shape. */
export function toothFitReference(plan: ViewPlan, fdi: number): string {
  const tooth = plan.teeth.find(item => item.fdi === fdi);
  if (!tooth) return "Arch reference needed";
  if (tooth.pose3d) return "Registered scan";
  if (tooth.origin === "hand") return plan.landmarks?.some(mark => mark.id === `confirmed-photo-fdi-${fdi}-incisal`)
    ? "Hand-marked photo edges" : "Edited outline";
  if (plan.aestheticTargets) return "Case design targets";
  for (const source of ["retracted", "portrait"] as const) {
    if (plan.landmarks?.some(mark => mark.id === `observed-${source}-fdi-${fdi}-incisal`)) {
      const contacts = plan.landmarks.some(mark => mark.id === `observed-${source}-fdi-${fdi}-left`);
      const label = source === "portrait" ? "portrait" : "aligned retracted photo";
      return contacts ? "Visible edges on " + label : "Incisal edge on " + label + " · estimated width";
    }
  }
  return "Estimated outline · adjust on photo";
}
