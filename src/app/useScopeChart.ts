/**
 * The chart of teeth to design: it follows new photographs (the teeth proposed, Enter goes on), and it is the Teeth
 * stage's Select part afterwards. Done lays crowns on the teeth added; closing it opens the Teeth stage again, or
 * the facial lines to be placed by hand when no face was found. Apart from the editor because the photographs,
 * the keys and the rails all open or finish it.
 */
import { useCallback, useEffect, useState, type RefObject } from "react";
import type { ViewPlan } from "../core/view";
import { loadNaturalLibrary } from "../library";
import { fitPairedCrowns, pairedSeedSet } from "../scene/fitPairedCrowns";
import type { PairedPhoto } from "../scene/pairedDesign";
import { isCrownFdi } from "../teeth";
import { current } from "./history";
import { DEFAULT_TREATMENT_SCOPE } from "./TreatmentScopePicker";
import { setTreatmentScope, treatmentPositions } from "./treatmentScope";
import type { DesignHistory } from "./useDesignHistory";
import type { ScanWork } from "./useScanWork";
import type { Stages } from "./useStages";
import type { ToothSelection } from "./useToothSelection";

export const NO_LANDMARKS = "Place the midline and the eye line on the face.";

export function useScopeChart({ root, doc, tools, scans, selection, activePair, hasPhoto, setError }: {
  readonly root: RefObject<HTMLElement | null>;
  readonly doc: DesignHistory;
  readonly tools: Stages;
  readonly scans: ScanWork;
  readonly selection: ToothSelection;
  readonly activePair: PairedPhoto | undefined;
  readonly hasPhoto: boolean;
  readonly setError: (message: string | null) => void;
}) {
  const { plan, push, historyNow } = doc;
  const { panel, setPanel, introScope, setIntroScope, linesAfterScope, teethPart, openTeethPart, setLinesFor, enterTool } = tools;
  const { scanInView, fitAvailableScan } = scans;
  const { selectedTooth, setSelectedTooth } = selection;
  /** The teeth chosen on the chart, not yet applied. */
  const [scopeDraft, setScopeDraft] = useState<readonly number[]>([]);
  /** The teeth a first photograph will be designed on, chosen before it comes. */
  const [newScope, setNewScope] = useState<readonly number[]>(DEFAULT_TREATMENT_SCOPE);
  /** The teeth to design, and those of them with no crown yet (an arch reference places them). */
  const requested = treatmentPositions(plan);
  const pending = requested.filter(id => !plan.teeth.some(t => t.fdi === id));

  /** The chart after new photographs, its proposed teeth chosen; `linesAfter`: no face was found. */
  const openIntro = useCallback((teeth: readonly number[], linesAfter: boolean) => {
    linesAfterScope.current = linesAfter;
    setScopeDraft(teeth);
    setIntroScope(true);
    setPanel("scope");
  }, []);

  const closeScope = () => {
    setIntroScope(false);
    setPanel(null);
    if (!introScope && hasPhoto && !scanInView) openTeethPart(teethPart);
    if (!linesAfterScope.current) return;
    linesAfterScope.current = false;
    // A design on a retracted photograph alone has no face to find and no facial lines to place.
    if (activePair?.alone) return;
    // No face was found: the lines open to be placed by hand, and one line says why (ACCEPTANCE B.1).
    setError(NO_LANDMARKS);
    setLinesFor("face");
    enterTool("lines");
  };

  async function applyTreatmentSelection() {
    if (!hasPhoto) { setNewScope(scopeDraft); closeScope(); return; }
    let next: ViewPlan = setTreatmentScope(plan, scopeDraft);
    if (activePair) {
      const missing = scopeDraft.filter(id => isCrownFdi(id) && !next.teeth.some(t => t.fdi === id)).filter(isCrownFdi);
      const set = pairedSeedSet(plan);
      if (set && missing.length) {
        try { await loadNaturalLibrary(missing, undefined, set); }
        catch { setError("Some crown models could not be loaded."); }
        if (current(historyNow.current) !== plan) return;
      }
      next = fitPairedCrowns(next, activePair, plan);
    }
    push(fitAvailableScan(next));
    if (selectedTooth !== null && !scopeDraft.includes(selectedTooth)) setSelectedTooth(null);
    // On a photograph alone whose teeth the program could not number, a standard row stands at the best estimate
    // (`scene/generalRow.ts`, `standardRowPlaces`); Place the row in Teeth › Arrange moves it, nothing is asked.
    closeScope();
  }

  // The chart after new photographs holds its proposed teeth: its Done has the focus, so Enter goes on.
  useEffect(() => {
    if (panel !== "scope" || !introScope) return;
    const id = window.setTimeout(() => {
      const chart = root.current?.querySelector('[role="dialog"][aria-label="Teeth to design"]');
      const done = [...(chart?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === "Done");
      done?.focus({ preventScroll: true });
    }, 60);
    return () => window.clearTimeout(id);
  }, [panel, introScope]);

  return { scopeDraft, setScopeDraft, newScope, requested, pending, openIntro, closeScope, applyTreatmentSelection };
}
export type ScopeChart = ReturnType<typeof useScopeChart>;
