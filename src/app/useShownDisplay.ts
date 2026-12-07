/**
 * What the photographs show now, read from what is asked (`display`) and what is under way: a pick holds the
 * photograph bare, a preview shows its change, a layer switched off takes what belongs to it, Before hides the
 * design. Also what the hand does on the photograph (`sceneTool`, the gum's zeniths) and the pair as shown. Apart
 * from the editor because the scene, the bottom rail and the exports must all read the same answer.
 */
import { useEffect, useMemo } from "react";
import type { Display, Tool } from "../core/view";
import { photographedGingivalCurves } from "../scene/fitGingivalMargins";
import type { PairedPhoto } from "../scene/pairedDesign";
import { resolveEditTargets } from "../scene/scopedEdit";
import type { DesignHistory } from "./useDesignHistory";
import type { EditorView } from "./useEditorView";
import type { ScanWork } from "./useScanWork";
import type { Stages } from "./useStages";
import type { ToothSelection } from "./useToothSelection";

export function useShownDisplay({ view, doc, tools, scans, selection, activePair }: {
  readonly view: EditorView;
  readonly doc: DesignHistory;
  readonly tools: Stages;
  readonly scans: ScanWork;
  readonly selection: ToothSelection;
  readonly activePair: PairedPhoto | undefined;
}) {
  const { display, displayWindows, peekingOriginal, portraitShown } = view;
  const { plan, committedPlan, morphPreview } = doc;
  const { tool, panel, stage, shadePick, placing, pickingJunction, archReference, gumPreview } = tools;
  const { registration, showWaxup, scanInView } = scans;
  const { activeTooth, shapeScope } = selection;
  const hasPhoto = plan.photo !== null;

  // What the photographs show now. Picking a colour shows the photo as it is (mirrored if asked);
  // matching photo to scan or peeking at the original shows it bare. The bottom bar shows the same.
  const heldDisplay: Display | null = shadePick
    ? { lines: false, teeth: false, after: false, split: null, mirror: display.mirror }
    : registration.draft || peekingOriginal ? { lines: false, teeth: false, after: false, split: null }
    : placing ? { ...display, lines: false, teeth: false, after: false, split: null, hidden: undefined }
    : null;
  const asked: Display = heldDisplay
    ?? (showWaxup ? { ...display, teeth: false }
      : gumPreview ? { ...display, after: true, split: null, teeth: true }
      : morphPreview?.base === committedPlan ? { ...display, after: true } : display);
  // Before is the photographs as they were taken: the design's outlines and handles are not over it.
  const bare = !asked.after && asked.split === null;
  // Compare is a picture to look at, the photographs as taken beside the design: nothing is taken by hand on it, so
  // no points of a tooth or of the gum stand over the comparison.
  const compared = asked.split !== null;
  // A layer switched off takes what belongs to it: the photograph its references, the teeth their outlines.
  const layered: Display = asked.hidden?.photo || asked.hidden?.teeth
    ? { ...asked, lines: asked.lines && !asked.hidden.photo, teeth: asked.teeth && !asked.hidden.teeth, measures: asked.measures && !asked.hidden.teeth } : asked;
  // The measures are the design's: not over the photographs as they were taken, nor while the wax-up stands for it.
  const shownDisplay: Display = bare ? { ...layered, teeth: false, measures: false } : showWaxup ? { ...layered, measures: false } : layered;
  const displayOff = !hasPhoto || scanInView || heldDisplay !== null || !!gumPreview;
  const mirrorOff = !hasPhoto || scanInView || (heldDisplay !== null && !shadePick);
  const haveViewOptions = !displayOff || !mirrorOff;
  useEffect(() => { if (!haveViewOptions) displayWindows.closeView(); }, [haveViewOptions, displayWindows.closeView]);
  // The Face stage and the editing of the gingival line work on the references: they are shown while it lasts.
  const referencesHeld = tool === "lines";
  // The facial references are drawn on the portrait; with the retracted photograph alone on screen there are none to show.
  const referencesAbsent = !portraitShown;
  // What the hand does on the photograph. The teeth are chosen and pulled by their outline whenever nothing else
  // holds the photograph (no stage needed); while Gingiva is open the zeniths stand on it instead, to be dragged.
  const photoHeld = scanInView || showWaxup || !!placing || pickingJunction || !!shadePick || !!archReference || !!registration.draft || !!gumPreview;
  const gumOnPhoto = stage === "gingiva" && tool === "none" && !photoHeld && !bare && !compared;
  // The pair as the photographs show it: with the gum's layer off nothing is fitted to the photograph's gum (no gum
  // line), so the crowns stand exactly as designed. The Gingiva stage works on the gum and always shows its layer.
  const gumLayerOff = !!display.hidden?.gum && stage !== "gingiva";
  const viewPair = useMemo(() => activePair && gumLayerOff ? { ...activePair, gumLine: undefined, gumLayerOff: true } : activePair, [activePair, gumLayerOff]);
  // The photographs' own gum margins, drawn over the design while Gingiva is open.
  const gumGuides = useMemo(() => stage === "gingiva" ? {
    portrait: photographedGingivalCurves(committedPlan, "portrait"),
    retracted: activePair ? photographedGingivalCurves({ ...committedPlan, landmarks: [...activePair.observations, ...activePair.manual], gumLine: activePair.gumLine }, "retracted") : [],
  } : null, [stage, committedPlan, activePair]);
  const gumSource: "retracted" | "portrait" = activePair && (!portraitShown || activePair.alone) ? "retracted" : "portrait";
  const photoMarginCurves = gumGuides?.[gumSource];
  const sceneTool: Tool = tool === "none" && hasPhoto && !photoHeld && !gumOnPhoto && !bare && !compared ? "teeth" : tool;
  // Single | Pair, while a tooth with a twin is worked on the photograph: the one place that says whether the twin
  // follows; the scope it shows, or null. It is the first field of the tooth's window while that is open (`toothReach`)
  // and stands over the scene's corner while no window is (`quickPair`).
  const toothReach = !scanInView && activeTooth && shapeScope.kind !== "group"
    && resolveEditTargets(plan, activeTooth.fdi, { kind: "pair" }).affected.length === 2 ? shapeScope.kind : null;
  const quickPair = sceneTool === "teeth" && panel === null ? toothReach : null;

  return {
    heldDisplay, shownDisplay, bare, displayOff, mirrorOff, haveViewOptions, referencesHeld, referencesAbsent,
    gumOnPhoto, gumLayerOff, viewPair, gumGuides, gumSource, photoMarginCurves, sceneTool, quickPair, toothReach,
  };
}
export type ShownDisplay = ReturnType<typeof useShownDisplay>;
