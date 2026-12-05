import type { PlanSnapshot, SmilePlan } from "../core/plan";
import { isUserCrownFormId, openUserLibrary } from "../library";
import { sha256 } from "../library/crown";

export const isCaseCrown = (id: string) => /^case-crown-[a-f0-9]{64}$/.test(id);

function references(plan: SmilePlan, include: (id: string) => boolean): Set<string> {
  const result = new Set<string>();
  for (const snapshot of [plan, ...plan.history.past, ...plan.history.future]) {
    for (const tooth of Object.values(snapshot.teeth)) {
      if (tooth.form && include(tooth.form.id)) result.add(tooth.form.id);
    }
  }
  return result;
}

function replaceReferences(plan: SmilePlan, replacements: ReadonlyMap<string, string>): SmilePlan {
  const remap = (snapshot: PlanSnapshot): PlanSnapshot => ({
    ...snapshot,
    teeth: Object.fromEntries(Object.entries(snapshot.teeth).map(([fdi, tooth]) => {
      const form = tooth.form;
      const id = form && replacements.get(form.id);
      return [fdi, id ? { ...tooth, form: { ...form, id } } : tooth];
    })),
  });
  return { ...plan, ...remap(plan), history: { past: plan.history.past.map(remap), future: plan.history.future.map(remap) } };
}

async function portableId(photoHash: string, deviceId: string): Promise<string> {
  const bytes = new TextEncoder().encode(`smile-case/crown/1/${photoHash}/${deviceId}`);
  return `case-crown-${await sha256(bytes)}`;
}

/** Retain the authored shape, dimensions, pose and undo/redo; remove the
 * device-wide crown key from every version of the outbound document. */
export async function exportCrownReferences(plan: SmilePlan): Promise<SmilePlan> {
  const ids = references(plan, isUserCrownFormId);
  if (!ids.size) return plan;
  const replacements = new Map<string, string>();
  for (const id of ids) replacements.set(id, await portableId(plan.records.photo.sha256, id));
  return replaceReferences(plan, replacements);
}

/** Only locally installed masters can resolve a portable reference. Older
 * archives already have device keys and go straight through the old path. */
export async function importCrownReferences(plan: SmilePlan, signal?: AbortSignal): Promise<SmilePlan> {
  const required = references(plan, isCaseCrown);
  if (!required.size) return plan;
  const library = await openUserLibrary();
  const replacements = new Map<string, string>();
  try {
    for (const id of await library.listCrownIds()) {
      signal?.throwIfAborted();
      const key = await portableId(plan.records.photo.sha256, id);
      if (required.has(key)) replacements.set(key, id);
      if (required.size === replacements.size) break;
    }
  } finally {
    library.close();
  }
  if (required.size !== replacements.size) throw new Error("Import the original crown library on this computer to reopen this design.");
  return replaceReferences(plan, replacements);
}
