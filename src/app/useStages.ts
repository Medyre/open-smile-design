/**
 * What is open and what is in hand: the stage (read from the window and the tool that are open), the window over the
 * scene (`Panel`, at most one), the tool on the photograph with the step it began at (Done keeps, Cancel goes back),
 * and the picks the hand makes on a photograph or a scan (the row's three places, the arch reference, the incisal
 * target, a colour, a crown's scan depth). Apart from the editor because every rail, window and key opens or puts
 * away through it.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { Point as PhotoPoint, Tool, ViewPlan } from "../core/view";
import type { ParameterGroup } from "./DesignParameters";
import type { Panel } from "./editor";
import { current } from "./history";
import type { DesignHistory } from "./useDesignHistory";
import type { EditorView } from "./useEditorView";
import type { ToothSelection } from "./useToothSelection";

/**
 * The work goes by stages, in the order a smile is analysed: the face and its references, the lips, the teeth, the
 * gingiva, the colour. A stage opens its window beside the photo and puts its own handles on it.
 */
export type Stage = "face" | "lips" | "teeth" | "gingiva" | "colour";
/** What the Teeth stage holds, each part one window in the same place; the proportions stand in Arrange under the sliders that move them. */
export type TeethPart = "library" | "arrangement" | "form" | "tooth";

export type ArchReference = {
  readonly jaw: "upper" | "lower";
  readonly extent: 3 | 4 | 5 | 6 | 7;
  readonly points: readonly PhotoPoint[];
};
export type ShadePick = { readonly fdi: number | null; readonly photoUrl: string };

export function useStages({ startInDesigns, hasPhoto, doc, view, selection }: {
  readonly startInDesigns: boolean;
  readonly hasPhoto: boolean;
  readonly doc: DesignHistory;
  readonly view: EditorView;
  readonly selection: ToothSelection;
}) {
  const { historyNow, dispatch, committedPlan, gingivalPreview, setGingivalPreview, setMorphPreview } = doc;
  const { setDisplay, setShowPhotoMargin, displayWindows: { close: closeDisplayWindows } } = view;
  const { selectedTooth, selectedToothNow, setSelectedTooth, setScope } = selection;
  const [tool, setTool] = useState<Tool>("none");
  // The lines are edited on the photo for the Face stage (the facial references) or for the Gingiva stage (its line).
  const [linesFor, setLinesFor] = useState<"face" | "gingiva">("face");
  const [panel, setPanel] = useState<Panel>(startInDesigns ? "designs" : null);
  const [paramGroup, setParamGroup] = useState<ParameterGroup>("arrangement");
  const [teethPart, setTeethPart] = useState<TeethPart>("library");
  /** The chart of teeth opened after new photographs (not as the Teeth stage's Select part). */
  const [introScope, setIntroScope] = useState(false);
  /** The plan as it was when the current scene tool was entered. */
  const toolEntry = useRef<{ index: number; plan: ViewPlan } | null>(null);
  // A new photo whose face was not found: the guides are adjusted by hand once the teeth are chosen.
  const linesAfterScope = useRef(false);

  // The places pressed so far, in the plan's frame. The ref lets a pending read check that it still owns the draft.
  const [placing, setPlacing] = useState<readonly PhotoPoint[] | null>(null);
  const placingNow = useRef(placing);
  const updatePlacing = useCallback((points: readonly PhotoPoint[] | null) => {
    placingNow.current = points;
    setPlacing(points);
  }, []);
  // What the presses place: the row (three presses), or the two sides of the person's 11 its real width is laid on.
  const [placingFor, setPlacingFor] = useState<"row" | "incisor">("row");
  const [pickingJunction, setPickingJunction] = useState(false);
  const [shadePick, setShadePick] = useState<ShadePick | null>(null);
  const [archReference, setArchReference] = useState<ArchReference | null>(null);
  /** The crown whose depth is being chosen on the scan. */
  const [anchoringTooth, setAnchoringTooth] = useState<number | null>(null);

  // The stage that is on, read from what is open.
  const teethPanel = panel === "library" || panel === "tooth"
    || (panel === "proportions" && (paramGroup === "arrangement" || paramGroup === "form"));
  const stage: Stage | null =
    tool === "lines" ? linesFor
    : panel === "proportions" && paramGroup === "landmarks" ? "face"
    : tool === "mouth" ? "lips"
    : panel === "proportions" && paramGroup === "gingiva" ? "gingiva"
    : panel === "proportions" && paramGroup === "colour" ? "colour"
    : tool === "teeth" || teethPanel || (panel === "scope" && !introScope) ? "teeth"
    : null;
  const stageWindow = panel === "proportions" || teethPanel;
  // With no stage open the photograph of the last one stays: after Face or Lips the portrait, otherwise the retracted
  // photograph (Done there put the retracted one back at once, away from what was just checked).
  const lastStage = useRef<Stage | null>(null);
  if (stage) lastStage.current = stage;
  const restStage: Stage = lastStage.current === "face" || lastStage.current === "lips" ? lastStage.current : "teeth";
  // A gum pattern tried in Gingiva is shown while the stage stays open and the plan it was tried on stands.
  const gumPreview = stage === "gingiva" && gingivalPreview?.base === committedPlan ? gingivalPreview : null;
  useEffect(() => {
    if (gingivalPreview && !gumPreview) setGingivalPreview(null);
  }, [gingivalPreview, gumPreview]);

  /** Everything put away, as a new photograph or design comes in. */
  const resetTools = useCallback(() => {
    toolEntry.current = null;
    linesAfterScope.current = false;
    setPickingJunction(false);
    updatePlacing(null);
    setArchReference(null);
    setTool("none");
    setPanel(null);
    closeDisplayWindows();
    setShowPhotoMargin(false);
    setSelectedTooth(null);
    setScope({ kind: "single" });
    setAnchoringTooth(null);
  }, [updatePlacing, closeDisplayWindows]);

  const finishTool = useCallback(() => {
    toolEntry.current = null;
    setTool("none");
    setPickingJunction(false);
    setArchReference(null);
    setShadePick(null);
    updatePlacing(null);
  }, [updatePlacing]);

  const cancelTool = useCallback(() => {
    const entry = toolEntry.current;
    toolEntry.current = null;
    setTool("none");
    if (!entry) return;
    const h = historyNow.current;
    if (h.entries[entry.index] === entry.plan) dispatch({ type: "rewind", index: entry.index });
    else if (current(h) !== entry.plan) dispatch({ type: "push", plan: entry.plan });
  }, []);

  const enterTool = (next: Exclude<Tool, "none">) => {
    const h = historyNow.current;
    toolEntry.current = { index: h.index, plan: current(h) };
    setTool(next);
  };
  const openTeethPart = (part: TeethPart) => {
    const shown: TeethPart = part === "tooth" && !selectedToothNow.current ? "library" : part;
    setTeethPart(shown);
    if (shown === "arrangement" || shown === "form") { setParamGroup(shown); setPanel("proportions"); }
    else setPanel(shown);
  };
  const pressStage = (next: Stage) => {
    setMorphPreview(null);
    setArchReference(null);
    setShadePick(null);
    setPickingJunction(false);
    // The lit stage: bring its window back if it was put away, otherwise leave the stage.
    if (stage === next) {
      if (next === "lips" || stageWindow) { finishTool(); setPanel(null); }
      else if (next === "teeth") openTeethPart(teethPart);
      else { setParamGroup(next === "face" ? "landmarks" : next); setPanel("proportions"); }
      return;
    }
    finishTool();
    if (next === "face") { setLinesFor("face"); enterTool("lines"); setParamGroup("landmarks"); setPanel("proportions"); }
    else if (next === "lips") { enterTool("mouth"); setPanel(null); }
    // The teeth are shaped on the photograph whatever is open: the Teeth stage is its window, nothing to finish or cancel.
    else if (next === "teeth") openTeethPart(hasPhoto ? teethPart : "library");
    else {
      if (next === "gingiva") setDisplay((value) => value.after || value.split !== null ? value : { ...value, after: true });
      setParamGroup(next);
      setPanel("proportions");
    }
  };

  // A tooth chosen (on the photo or by its number) while the Teeth stage shows another part opens its own part;
  // the tooth put away goes back to the part it came from.
  const partBeforeTooth = useRef<TeethPart>("arrangement");
  useEffect(() => {
    if (stage !== "teeth" || panel === "scope" || panel === null) return;
    if (selectedTooth !== null && panel !== "tooth") {
      partBeforeTooth.current = teethPart;
      openTeethPart("tooth");
    } else if (selectedTooth === null && panel === "tooth") openTeethPart(partBeforeTooth.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTooth]);

  return {
    tool, setTool, linesFor, setLinesFor, panel, setPanel, paramGroup, setParamGroup, teethPart, introScope, setIntroScope,
    toolEntry, linesAfterScope,
    placing, placingNow, updatePlacing, placingFor, setPlacingFor, pickingJunction, setPickingJunction, shadePick, setShadePick,
    archReference, setArchReference, anchoringTooth, setAnchoringTooth,
    stage, stageWindow, restStage, gumPreview,
    resetTools, finishTool, cancelTool, enterTool, openTeethPart, pressStage,
  };
}
export type Stages = ReturnType<typeof useStages>;
