/**
 * The plan with its history. Each finished change is one step; undo and redo
 * walk the steps; a new change after an undo drops the steps ahead of it.
 */
import { EMPTY_PLAN, type ViewPlan } from "../core/view";
import { INCISOR_SIDE_IDS } from "./proportions";

const MAX_STEPS = 200;

export type History = {
  readonly entries: readonly ViewPlan[];
  readonly index: number;
};

export type HistoryAction =
  | { readonly type: "open"; readonly history: History }
  | { readonly type: "push"; readonly plan: ViewPlan }
  | { readonly type: "undo" }
  | { readonly type: "redo" }
  /** Jump to any existing step without discarding steps ahead. */
  | { readonly type: "jump"; readonly index: number }
  /** Back to an earlier step, dropping the steps after it (a cancelled tool). */
  | { readonly type: "rewind"; readonly index: number };

export const START: History = { entries: [EMPTY_PLAN], index: 0 };

export function current(h: History): ViewPlan {
  return h.entries[h.index] ?? EMPTY_PLAN;
}

export const canUndo = (h: History) => h.index > 0;
export const canRedo = (h: History) => h.index < h.entries.length - 1;

export function historyReducer(h: History, action: HistoryAction): History {
  switch (action.type) {
    case "open":
      return action.history;
    case "push": {
      if (action.plan === current(h)) return h;
      const kept = h.entries.slice(0, h.index + 1);
      kept.push(action.plan);
      const entries = kept.length > MAX_STEPS ? kept.slice(kept.length - MAX_STEPS) : kept;
      return { entries, index: entries.length - 1 };
    }
    case "undo":
      return canUndo(h) ? { ...h, index: h.index - 1 } : h;
    case "redo":
      return canRedo(h) ? { ...h, index: h.index + 1 } : h;
    case "jump":
      return action.index >= 0 && action.index < h.entries.length ? { ...h, index: action.index } : h;
    case "rewind": {
      if (action.index < 0 || action.index >= h.entries.length) return h;
      return { entries: h.entries.slice(0, action.index + 1), index: action.index };
    }
  }
}

/** Concise human-readable summary of what changed at step `index`. */
export function describeRevision(entries: readonly ViewPlan[], index: number): string {
  const step = entries[index];
  if (!step || !step.photo) return "Start";
  if (index === 0) return "Initial proposal";
  const prev = entries[index - 1];
  if (!prev || !prev.photo) return "Initial proposal";
  if (step.treatmentFdis?.join(",") !== prev.treatmentFdis?.join(",")) return "Teeth to design";
  if (step.aestheticTargets && JSON.stringify(step.aestheticTargets) !== JSON.stringify(prev.aestheticTargets)) return "Design targets";
  if (step.scaleCalibrated !== prev.scaleCalibrated) return "Real width of 11";
  if (step.landmarks !== prev.landmarks && sidesOf11(step) !== sidesOf11(prev)) return "Sides of 11";
  if (step.mmPerPx !== prev.mmPerPx) return "Proportions";
  if (step.crownFamily !== prev.crownFamily) return "Crown library";
  if (step.mouthOpening !== prev.mouthOpening) return "Mouth opening";
  if (step.lines !== prev.lines) return "Facial lines";

  if (step.teeth !== prev.teeth) {
    const prevByFdi = new Map(prev.teeth.map((t) => [t.fdi, t]));
    const changed = step.teeth.filter((t) => prevByFdi.get(t.fdi) !== t);
    if (changed.length === 1) {
      const t = changed[0]!;
      const before = prevByFdi.get(t.fdi);
      if (before && before.state !== t.state) return t.state === "kept" ? `Keep tooth ${t.fdi}` : `Design tooth ${t.fdi}`;
      if (before && before.shade !== t.shade) return `Tooth ${t.fdi} shade`;
      if (before && before.pose3d !== t.pose3d) return `Tooth ${t.fdi} 3D pose`;
      if (before && before.form !== t.form) return `Tooth ${t.fdi} morph`;
      return `Tooth ${t.fdi}`;
    }
    if (changed.length === 2) {
      return `Teeth ${changed[0]!.fdi} & ${changed[1]!.fdi}`;
    }
    if (changed.length > 2) {
      if (changed.every((t) => prevByFdi.get(t.fdi)?.shade !== t.shade)) return "Arch shade";
      if (changed.some((t) => !prevByFdi.get(t.fdi)?.pose3d && !!t.pose3d)) return "3D crown placement";
      if (changed.some((t) => prevByFdi.get(t.fdi)?.form !== t.form)) return "Arch tooth forms";
      return "Smile arch";
    }
  }
  return `Step ${index}`;
}

/** The sides of the person's 11 the hand pressed, as text to compare. */
const sidesOf11 = (plan: ViewPlan) =>
  JSON.stringify(INCISOR_SIDE_IDS.map((id) => plan.landmarks?.find((m) => m.id === id)?.point ?? null));
