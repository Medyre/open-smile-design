/**
 * The design's history and the plan shown from it: every finished change is one step (`history.ts`); a change being
 * tried in a window (a form morphed, a gum pattern) is a preview over the committed plan until it is kept. Apart from
 * the editor because everything else reads it: the windows, the files, the keys.
 */
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import type { ViewPlan } from "../core/view";
import type { GingivalBackup } from "../scene/fitGingivalMargins";
import { START, current, historyReducer } from "./history";
import type { GingivalPreview, MorphPreview } from "./useDesignEdits";

export function useDesignHistory({ workUnsaved, onChange }: {
  /** The work of this sitting has unsaved changes (undefined outside a work session). */
  readonly workUnsaved: boolean | undefined;
  /** Called after every change of the plan (not on the first render). */
  readonly onChange: ((plan: ViewPlan) => void) | undefined;
}) {
  const [history, dispatch] = useReducer(historyReducer, START);
  const committedPlan = current(history);
  // Opening a design is not a change: the store is written as it opens (its draft, its view), so the disk's dot
  // waits for work this editor did, unless the work was already unsaved when the editor came up.
  const unsavedAtStart = useRef(workUnsaved ?? false);
  const openedHistory = useRef<typeof history | null>(null);
  if (openedHistory.current === null && history !== START) openedHistory.current = history;
  const unsaved = !!workUnsaved && (unsavedAtStart.current || (openedHistory.current !== null && history !== openedHistory.current));
  const [morphPreview, setMorphPreview] = useState<MorphPreview | null>(null);
  const [gingivalPreview, setGingivalPreview] = useState<GingivalPreview | null>(null);
  const plan = morphPreview?.base === committedPlan ? morphPreview.next : committedPlan;

  /** The history as it is now, for what finishes after an await or reads it from an event. */
  const historyNow = useRef(history);
  historyNow.current = history;
  /** The teeth's outlines as they stood before the gum was changed: the existing gum mode takes them back. */
  const gingivalBackupRef = useRef<GingivalBackup | null>(null);

  const push = useCallback((next: ViewPlan) => dispatch({ type: "push", plan: next }), []);
  const undo = useCallback(() => dispatch({ type: "undo" }), []);
  const redo = useCallback(() => dispatch({ type: "redo" }), []);
  const jumpHistory = useCallback((index: number) => dispatch({ type: "jump", index }), []);

  /* The host hears every change of the plan. */
  const reported = useRef(plan);
  useEffect(() => {
    if (reported.current === plan) return;
    reported.current = plan;
    onChange?.(plan);
  }, [plan, onChange]);

  return {
    history, dispatch, historyNow, committedPlan, plan, unsaved,
    morphPreview, setMorphPreview, gingivalPreview, setGingivalPreview, gingivalBackupRef,
    push, undo, redo, jumpHistory,
  };
}
export type DesignHistory = ReturnType<typeof useDesignHistory>;
