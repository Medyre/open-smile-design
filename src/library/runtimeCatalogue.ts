import type { Fdi } from "../core/fdi";
import type { PlanTooth } from "../core/plan";
import type { ViewPlan } from "../core/view";
import { isCrownFdi, type CrownFdi } from "../teeth";
import {
  isNaturalCrownFormId, isUserCrownFormId, loadNaturalLibraryForRecords, openUserLibrary, resizeUserCrownForm,
  type UserCrownDimensions, type UserCrownForm, type UserCrownQuality,
} from "./index";

export type FormRecord = NonNullable<PlanTooth["form"]>;

// Only previews for forms referenced by the open case are held in memory.
const previews = new Map<string, UserCrownForm>();

function dimensions(record: FormRecord): UserCrownDimensions | null {
  const { widthMm, lengthMm, depthMm } = record.params;
  if (!(widthMm && lengthMm && depthMm && widthMm > 0 && lengthMm > 0 && depthMm > 0)) return null;
  return { widthMm, lengthMm, depthMm };
}

export function userCrownPreview(fdi: Fdi, record: FormRecord): UserCrownForm | null {
  if (!isUserCrownFormId(record.id) || record.version !== 1) return null;
  const seed = previews.get(record.id);
  const size = dimensions(record);
  if (!seed || seed.fdi !== fdi || !size) return null;
  if (seed.parameters.widthMm === size.widthMm && seed.parameters.lengthMm === size.lengthMm &&
      seed.parameters.depthMm === size.depthMm) return seed;
  try {
    return resizeUserCrownForm(seed, size);
  } catch {
    return null;
  }
}

export async function resolveLocalCrown(
  fdi: Fdi,
  record: FormRecord,
  quality: UserCrownQuality,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const library = await openUserLibrary();
  try {
    return await library.resolveUserCrownForm(fdi, record, quality, signal);
  } finally {
    library.close();
  }
}

export async function prepareCrownPreviews(plans: readonly ViewPlan[], signal?: AbortSignal): Promise<void> {
  const used = new Set<string>();
  const naturalTeeth: { fdi: CrownFdi; form: { id: string } }[] = [];
  for (const plan of plans) {
    for (const tooth of plan.teeth) {
      const record = tooth.form;
      if (!record) continue;
      if (isNaturalCrownFormId(record.id) && isCrownFdi(tooth.fdi)) {
        naturalTeeth.push({ fdi: tooth.fdi, form: record });
        continue;
      }
      if (!isUserCrownFormId(record.id) || used.has(record.id)) continue;
      if (used.size >= 64) throw new Error("This design uses too many imported crown forms.");
      used.add(record.id);
      signal?.throwIfAborted();
      if (previews.has(record.id)) continue;
      const resolved = await resolveLocalCrown(tooth.fdi as Fdi, record, "preview", signal);
      signal?.throwIfAborted();
      if (!resolved) throw new Error("This design needs its imported library to be reopened.");
      previews.set(record.id, resolved);
    }
  }
  if (naturalTeeth.length > 0) {
    await loadNaturalLibraryForRecords(naturalTeeth, signal);
  }
  signal?.throwIfAborted();
  for (const id of previews.keys()) {
    if (!used.has(id)) previews.delete(id);
  }
}

export async function cacheUserCrownPreview(fdi: Fdi, record: FormRecord, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const resolved = await resolveLocalCrown(fdi, record, "preview", signal);
  signal?.throwIfAborted();
  if (resolved) previews.set(record.id, resolved);
  return resolved;
}
