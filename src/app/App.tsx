/**
 * The screen: a thin bar, objects on the left, tools on the right, what is
 * shown at the bottom, and the scene between them.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { ViewPlan } from "../core/view";
import { SmileMark } from "../scene";
import { Button, DoneCancel, WorkCard } from "../ui/controls";
import type { CaseDesign } from "./caseDesign";
import { DesignPhotoViews } from "./DesignPhotoViews";
import { DisplayRail } from "./DisplayRail";
import { EditorContext, type Editor, type Panel } from "./editor";
import { canRedo, canUndo } from "./history";
import { warmLibraryPictures } from "./LibraryGallery";
import { ObjectsRail } from "./ObjectsRail";
import { PHOTO_ACCEPT } from "./photo";
import { ScanActions, ScanLayers } from "./ScanLayers";
import { SceneWindows } from "./SceneWindows";
import { TeethStrip } from "./TeethStrip";
import { TeethToDesignPage } from "./TeethToDesignPage";
import { SilkHaze } from "./SilkHaze";
import { ToolsRail } from "./ToolsRail";
import { TopBar } from "./TopBar";
import { useDesignEdits } from "./useDesignEdits";
import { useDesignHistory } from "./useDesignHistory";
import { useDesignSession } from "./useDesignSession";
import { useEditorKeys } from "./useEditorKeys";
import { useEditorView } from "./useEditorView";
import { useExports } from "./useExports";
import { useFileIntake } from "./useFileIntake";
import { usePairedPhoto, usePhotoPicks } from "./usePhotoPicks";
import { useScanWork } from "./useScanWork";
import { useScopeChart } from "./useScopeChart";
import { useShownDisplay } from "./useShownDisplay";
import { useStages } from "./useStages";
import { useToothSelection } from "./useToothSelection";
import { useWork } from "./WorkSession";
import "./App.css";
import "./editorAppearance.css";

export type AppProps = {
  /** Called after every change of the plan (not on the first render). */
  readonly onChange?: (plan: ViewPlan) => void;
  readonly persist?: boolean;
  readonly caseDesign?: CaseDesign;
  readonly onRecords?: (align?: boolean, jaw?: "upper" | "lower") => void;
  readonly startInDesigns?: boolean;
  /** The module draws its own bar (not on a host page that lays its header over the module). */
  readonly bar?: boolean;
};

/** The windows reached through Export in the top bar. */
const EXPORT_PANELS: ReadonlySet<Panel> = new Set<Panel>(["export", "stl"]);

/**
 * The editor of one design. Nearly every part reads and writes the same history of the plan, so the parts are hooks
 * called here in turn, each given the ones before it; the windows read the plan and its edits from the editor's store
 * (`editor.ts`, `useEditor`). Read in this order:
 *
 * 1. The design: its history and the plan shown (`useDesignHistory`); how it is looked at (`useEditorView`); the
 *    chosen tooth and scope (`useToothSelection`); what is open and in hand: the stage, the window, the tool, the
 *    picks (`useStages`); the scans and the 3D work, behind `?scans` (`useScanWork`); the pair of photographs
 *    (`usePairedPhoto`); the chart of teeth to design (`useScopeChart`).
 * 2. Where it comes from: the open design and the way back to the project files (`useDesignSession`), the files
 *    taken in (`useFileIntake`).
 * 3. Edits: `push` writes a plan as one step; the named edits are `useDesignEdits`; the picks on a photograph (the
 *    row, the arch reference, the incisal target, a colour) are `usePhotoPicks`.
 * 4. Keys (`useEditorKeys`): Escape puts away the first thing open; ⌘Z and ⇧⌘Z.
 * 5. What is shown (`useShownDisplay`) and what goes out (`useExports`).
 * 6. The page: the top bar (`TopBar`), the left rail (`ObjectsRail`), the scene (`DesignPhotoViews`, the 3D views of
 *    `ScanLayers`) with the bars and windows over it (`ScanActions`, `SceneWindows`, `PhotoPickBars`), the right rail
 *    (`ToolsRail`), the bottom rail (`DisplayRail`).
 */
export function App({ onChange, persist = false, caseDesign, onRecords, startInDesigns = false, bar = true }: AppProps) {
  const work = useWork();
  const root = useRef<HTMLDivElement>(null);
  const doc = useDesignHistory({ workUnsaved: work?.unsaved, onChange });
  const { history, committedPlan, plan, morphPreview } = doc;
  const hasPhoto = plan.photo !== null;
  const view = useEditorView();
  const { display, setDisplay, framing } = view;
  const selection = useToothSelection(plan);
  const tools = useStages({ startInDesigns, hasPhoto, doc, view, selection });
  const { tool, panel, setPanel, stage, placing, shadePick, gumPreview, finishTool } = tools;
  /** One plain line when something could not be done; the next press or key puts it away. */
  const [error, setError] = useState<string | null>(null);
  const scans = useScanWork({ root, doc, tools, inCase: !!caseDesign, setError });
  const { scan, waxup, showWaxup, scanInView, registration, projection } = scans;
  const paired = usePairedPhoto(caseDesign?.pairedPhoto, plan);
  const { activePair } = paired;
  const scope = useScopeChart({ root, doc, tools, scans, selection, activePair, hasPhoto, setError });

  const session = useDesignSession({ persist, caseDesign, onRecords, doc, view, tools, scans, selection, scope, setError });
  const { activePhoto, opening, backToRecords } = session;
  const intake = useFileIntake({ persist, caseDesign, doc, tools, scans, scope, session, setError });

  const core = {
    plan, committedPlan, historyNow: doc.historyNow, push: doc.push, setDisplay, setMorphPreview: doc.setMorphPreview,
    setGingivalPreview: doc.setGingivalPreview, gingivalBackupRef: doc.gingivalBackupRef, setError,
    linkedCamera: scans.linkedCamera, activePair, shapeScope: selection.shapeScope, hasPhoto, adjustTargets: scans.adjustTargets,
  };
  const edits = useDesignEdits(core);
  const editor: Editor = { ...core, history, setPanel, setScope: selection.setScope, edits };
  const picks = usePhotoPicks({ doc, tools, scans, paired, edits, requested: scope.requested, setDisplay, setError });
  useEditorKeys({ root, doc, tools, scans, scope, picks });

  // The library's pictures are made while the editor is idle, so that opening Teeth finds them ready.
  useEffect(() => (hasPhoto ? warmLibraryPictures() : undefined), [hasPhoto]);
  const canExport = !registration.draft && (hasPhoto || scans.canExportStl);
  // The Teeth stage in one strip, at the head of each of its windows.
  const teethStrip = !scanInView
    ? <TeethStrip tools={tools} scope={scope} selection={selection} hasPhoto={hasPhoto} showWaxup={showWaxup} /> : null;

  const shown = useShownDisplay({ view, doc, tools, scans, selection, activePair });
  // An edit of the form or the colour is lit where it changed the picture, once the picture shows it at rest.
  const flashCount = useRef({ entries: history.entries, key: 0 });
  if (flashCount.current.entries !== history.entries) {
    // A step written (not an undo or a redo) while Form or Colour is open.
    if (panel === "proportions" && (tools.paramGroup === "form" || tools.paramGroup === "colour") && history.index === history.entries.length - 1)
      flashCount.current.key++;
    flashCount.current.entries = history.entries;
  }
  const changeFlash = useMemo(() => ({ key: flashCount.current.key, resting: !gumPreview && morphPreview?.base !== committedPlan }),
    [flashCount.current.key, gumPreview, morphPreview, committedPlan]);
  const { gumOnPhoto, gumGuides } = shown;
  const exports = useExports({
    root, plan, pair: shown.viewPair, scan, showWaxup, waxupLayer: projection.layer, title: session.projectTitle, waxup,
    sourceFromWaxup: scans.sourceFromWaxup,
    caseFile: () => activePhoto ? { history, photo: activePhoto, scan, opposingScan: scans.opposingScan,
      registration: scans.acceptedRegistration, waxup, waxupRegistration: scans.waxupRegistration } : null,
    onError: setError,
  });

  // The teeth to design of a project's new design are asked on a page of their own over the editor
  // (`TeethToDesignPage`). The page's room stands from the first frame, before the chart opens, so the editor is
  // never seen bare under it; once the teeth are chosen the page leaves and the photograph is there, placed.
  // (A photograph chosen inside the editor, with no project, keeps the chart as a window: `SceneWindows`.)
  const [photoDock, setPhotoDock] = useState<HTMLDivElement | null>(null);
  const [introPage, setIntroPage] = useState(!!caseDesign?.first);
  const introOpen = introPage && panel === "scope" && tools.introScope;
  const [introLeaving, setIntroLeaving] = useState(false);
  const introWasOpen = useRef(false);
  useEffect(() => {
    if (!introPage) return;
    if (introOpen) { introWasOpen.current = true; return; }
    if (!introWasOpen.current) {
      // The chart opens with the design (`useDesignSession`); should it not, the room does not stand over the editor.
      const id = window.setTimeout(() => setIntroPage(false), 1500);
      return () => window.clearTimeout(id);
    }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setIntroPage(false); return; }
    setIntroLeaving(true);
    const id = window.setTimeout(() => { setIntroLeaving(false); setIntroPage(false); }, 560);
    return () => window.clearTimeout(id);
  }, [introOpen, introPage]);

  return (
    <EditorContext.Provider value={editor}>
    <div
      ref={root}
      className="sd-app"
      data-stage={stage ?? undefined}
      // Under the page that asks the teeth the editor is neither seen nor reached, until the page leaves.
      data-intro={introPage && !introLeaving ? "" : undefined}
      onPointerDownCapture={() => error && setError(null)}
      onKeyDownCapture={() => error && setError(null)}
      {...intake.dropHandlers}
    >
      <TopBar name={caseDesign?.design.designName ?? "Smile design"}
        back={onRecords ? { word: caseDesign ? "Project files" : "Projects", hint: caseDesign ? "Go back to the photographs and designs of this project" : "Go back to the list of projects", onPress: () => void backToRecords() } : undefined}
        designs={persist && !caseDesign ? { open: panel === "designs", onPress: () => {
          if (tool !== "none") finishTool();
          setPanel(panel === "designs" ? null : "designs");
        } } : undefined}
        exports={canExport ? { open: panel === "export", active: EXPORT_PANELS.has(panel), onPress: () => {
          finishTool();
          setPanel(panel === "export" ? null : "export");
        } } : undefined}
        save={work ? { unsaved: doc.unsaved, onPress: work.save } : undefined}
        onUndo={!placing && canUndo(history) ? doc.undo : undefined}
        onRedo={!placing && canRedo(history) ? doc.redo : undefined} />

      <ObjectsRail dock={setPhotoDock} portraitShown={view.portraitShown} plan={plan} inCase={!!caseDesign} alone={!!activePair?.alone} tools={tools} scope={scope} scans={scans}
        selection={selection} framing={framing} setFraming={view.setFraming} setDisplay={setDisplay} choosePhoto={intake.choosePhoto}
        backToRecords={backToRecords} />

      <SilkHaze still />
      <main
        className="sd-scene"
        data-drop={intake.dropReady ? "" : undefined}
        aria-label="Scene"
      >
        {hasPhoto ? (
          <div className="sd-scene-layer" data-inactive={scanInView ? "" : undefined} inert={scanInView}>
            {/* Without a stage the teeth are still the work: the retracted photograph keeps the room, the chart included. */}
            <DesignPhotoViews dock={photoDock} pair={shown.viewPair} pickJaw={tools.archReference?.jaw} placingRow={!!placing} stage={shadePick ? "colour" : stage ?? tools.restStage} onPortraitShown={view.setPortraitShown} suspended={(showWaxup && !shadePick) || !!registration.draft}
              onAlign={jaw => void backToRecords(true, jaw)}
              contourPreview={!!gumPreview || (morphPreview?.base === committedPlan && morphPreview.contourOnly)}
              gingivaPreview={gumPreview?.marks}
              photoGum={view.showPhotoMargin && (gumOnPhoto || gumPreview) && gumGuides ? gumGuides : undefined}
              plan={gumPreview?.edited ?? plan}
              tool={shown.sceneTool}
              gum={gumOnPhoto}
              // Face takes the hand on its references alone (the midline and the two lines across); the gingival line on its own.
              lineKeys={tools.linesFor === "gingiva" ? ["gingival"] : ["midline", "interpupillary", "commissural"]}
              // The Face stage checks lines through the eyes as well: the whole face.
              framing={caseDesign ? (stage === "face" ? "face" : framing) : undefined}
              revealTooth={panel === "tooth" && !scanInView ? selection.activeTooth?.fdi : undefined}
              onPickPhotoShade={shadePick ? picks.sampleShade : undefined}
              display={shown.shownDisplay}
              changeFlash={changeFlash}
              registration={picks.photoMarks}
              waxupLayer={showWaxup ? projection.layer : undefined}
              // Keep the active colour target in the controls, without putting shape grips over its enamel.
              selectedTooth={stage === "colour" ? null : selection.selectedTooth}
              editScope={selection.shapeScope}
              shapeScope={selection.shapeScope}
              toothWay={selection.toothWay}
              onPlanChange={gumOnPhoto ? edits.commitLocalGingiva : edits.commitPortraitEdit}
              onSelectTooth={selection.selectInScene}
              onSelectTeeth={selection.selectTeethInScene}
              onDisplayChange={setDisplay}
            />
          </div>
        ) : !scanInView && (
          <div className="sd-empty">
            <div className="sd-empty-mark">
              <SmileMark animate />
            </div>
            <p className="sd-empty-title">Drop a photo of the smile</p>
            <Button tone="accent" size="lg" hint="Open a photograph of the smile from this computer" onPress={intake.choosePhoto}>
              Choose a photo
            </Button>
            {error && panel !== "scan" ? (
              <p className="sd-empty-error" role="alert">
                {error}
              </p>
            ) : (
              <p className="sd-empty-note">The photo stays on this computer.</p>
            )}
          </div>
        )}

        <ScanLayers scans={scans} tools={tools} selection={selection} />

        {projection.message && showWaxup && !scanInView && !error && (
          <p className="sd-scene-error" role="alert">{projection.message}</p>
        )}
        {(hasPhoto || scanInView) && panel !== "scan" && panel !== "waxup" && error && (
          <p className="sd-scene-error" role="alert">
            {error}
          </p>
        )}

        {!scanInView && tool !== "none" && !placing && <DoneCancel
          onDone={() => { finishTool(); if (tools.stageWindow) setPanel(null); }}
          onCancel={() => { tools.cancelTool(); if (tools.stageWindow) setPanel(null); }} />}

        <ScanActions scans={scans} tools={tools} setDisplay={setDisplay} error={error} takeWaxup={intake.takeWaxup}
          exportAlignedWaxup={exports.alignedWaxup} />

        <SceneWindows doc={doc} view={view} tools={tools} scans={scans} selection={selection} scope={scope}
          picks={picks} shown={shown} session={session} intake={intake} edits={edits} exports={exports} teethStrip={teethStrip}
          activePair={activePair} inCase={!!caseDesign} canExport={canExport} error={error} introPage={introPage} />

        {/* A wait says what is being done. */}
        {scans.records.waxupOpening && !opening && <WorkCard step="Opening the wax-up" />}
        {projection.pending && !scanInView && !opening && <WorkCard step="Projecting the wax-up" />}
        {opening && <WorkCard step={opening} />}
        {(scans.records.scanOpening || scans.records.opposingOpening) && !opening
          && <WorkCard step={scans.records.opposingOpening ? "Opening the opposing arch" : "Opening the scan"} />}
        {exports.comparing && !opening && <WorkCard step="Preparing the comparison" />}
        {exports.step && !opening && <WorkCard step={exports.step} />}
      </main>

      {introPage && (
        // (`introWasOpen`: the frame between the teeth chosen and the page told to leave keeps the chart, so it fades with the page.)
        <TeethToDesignPage bar={bar} open={introOpen || introWasOpen.current} leaving={introLeaving} value={scope.scopeDraft} onChange={scope.setScopeDraft}
          onDone={() => void scope.applyTreatmentSelection()} onClose={scope.closeScope}
          onBack={caseDesign && onRecords ? () => void backToRecords() : undefined} />
      )}

      <ToolsRail plan={plan} alone={!!activePair?.alone} tools={tools} scans={scans} selection={selection}
        startRegistration={session.startRegistration} />

      <DisplayRail display={display} setDisplay={setDisplay} displayWindows={view.displayWindows} shown={shown} scans={scans}
        resetTools={tools.resetTools} />

      <input
        ref={intake.fileInput}
        className="sd-visually-hidden"
        type="file"
        accept={PHOTO_ACCEPT}
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          void intake.takeFiles(files);
        }}
      />
    </div>
    </EditorContext.Provider>
  );
}
