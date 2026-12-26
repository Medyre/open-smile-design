/**
 * The windows over the scene, at most one open (`Panel`), in the order they stand on the page: the crown library
 * and the person's own libraries, the Layers and View windows, Export with its STL and the alignment, the chart of
 * teeth, the bars of the picks on a photograph, a stage's parameters, the tooth's window with Single | Pair, the
 * local designs, the scan. Each window is its own file; here each is joined to the editor's parts. Apart
 * from the editor because it is the largest part of the page and the least of its logic.
 */
import { useState, type ReactNode } from "react";
import type { UserLibrary } from "../library";
import type { PairedPhoto } from "../scene/pairedDesign";
import { applyUserCrownLibrary, crownCollectionOf, isNaturalLibraryPlan, naturalSetOfPlan } from "../scene/designCrowns";
import { Button, Segmented, Window } from "../ui/controls";
import { DesignPicker } from "./DesignPicker";
import { DisplayWindows } from "./DisplayControls";
import { SmilePreview } from "./SmilePreview";
import { ExportWindow } from "./ExportWindow";
import { SCANS } from "./features";
import { current } from "./history";
import { LibraryGallery } from "./LibraryGallery";
import { ParametersWindow } from "./ParametersWindow";
import { PhotoPickBars } from "./PhotoPickBars";
import { AddScanWindow, AlignmentWindow, StlWindow } from "./ScanWindows";
import { STAGES } from "./ToolsRail";
import { ToothWindow, TOOTH_REACH } from "./ToothWindow";
import { TreatmentScopePicker } from "./TreatmentScopePicker";
import type { DesignHistory } from "./useDesignHistory";
import type { useDesignEdits } from "./useDesignEdits";
import type { DesignSession } from "./useDesignSession";
import type { EditorView } from "./useEditorView";
import type { useExports } from "./useExports";
import type { useFileIntake } from "./useFileIntake";
import type { PhotoPicks } from "./usePhotoPicks";
import type { ScanWork } from "./useScanWork";
import type { ScopeChart } from "./useScopeChart";
import type { ShownDisplay } from "./useShownDisplay";
import type { Stages } from "./useStages";
import type { ToothSelection } from "./useToothSelection";
import { UserLibraryPanel } from "./UserLibraryPanel";

export function SceneWindows(props: {
  readonly doc: DesignHistory;
  readonly view: EditorView;
  readonly tools: Stages;
  readonly scans: ScanWork;
  readonly selection: ToothSelection;
  readonly scope: ScopeChart;
  readonly picks: PhotoPicks;
  readonly shown: ShownDisplay;
  readonly session: DesignSession;
  readonly intake: ReturnType<typeof useFileIntake>;
  readonly edits: ReturnType<typeof useDesignEdits>;
  readonly exports: ReturnType<typeof useExports>;
  /** The Teeth stage's strip, at the head of its windows (none over the 3D view). */
  readonly teethStrip: ReactNode;
  readonly activePair: PairedPhoto | undefined;
  /** A design of a project. */
  readonly inCase: boolean;
  readonly canExport: boolean;
  readonly error: string | null;
  /** The teeth of this new design are asked on a page over the editor (`TeethToDesignPage`), not in a window here. */
  readonly introPage: boolean;
}) {
  const { doc, view, tools, scans, selection, scope, picks, shown, session, intake, edits, exports, teethStrip,
    activePair, inCase, canExport, error, introPage } = props;
  const { plan, history, historyNow, push, jumpHistory } = doc;
  const { display, setDisplay, displayWindows, showPhotoMargin, setShowPhotoMargin, setPeekingOriginal } = view;
  const { panel, setPanel, stage, paramGroup, setParamGroup, introScope, finishTool, setLinesFor, enterTool, gumPreview,
    setShadePick, setPickingJunction, setAnchoringTooth } = tools;
  const { scan, opposingScan, records, showWaxup, setShowScan, jaw, setJaw, registration, linkedCamera, projection,
    crownMeshes, canExportStl, scanInView, originalInView, canPlace, scanForTooth, placeDesign } = scans;
  const { activeTooth, firstDesigned, teeth, selectedTooth, setScope } = selection;
  const { designs, activePhoto, openDesign, openCaseFile, startRegistration } = session;
  const hasPhoto = plan.photo !== null;
  // A video moves the face: not on a retracted photograph alone, and only where the browser records one.
  const videoOffered = hasPhoto && !scanInView && !activePair?.alone && (!showWaxup || !!projection.layer) && exports.recordsVideo;
  const [preview, setPreview] = useState(false);
  // Colour: the shade set on the chosen tooth alone rather than on the row.
  const [shadeOnlyTooth, setShadeOnlyTooth] = useState(false);
  // Form: the same choice for the form.
  const [formOnlyTooth, setFormOnlyTooth] = useState(false);
  const activeCollection = crownCollectionOf(plan);

  const applyUserLibrary = async (library: UserLibrary, signal: AbortSignal) => {
    const edited = await applyUserCrownLibrary(plan, library, linkedCamera, signal, { scan, opposingScan });
    signal.throwIfAborted();
    if (current(historyNow.current) !== plan) throw new Error("The design changed. Apply the library again.");
    push(edited);
    setDisplay((value) => ({ ...value, after: true }));
    setPanel(null);
  };

  return (
    <>
      {panel === "library" && (
        <Window label="Crown library" className={hasPhoto ? "sd-library-window" : undefined} stay={hasPhoto} title="Teeth" onClose={() => setPanel(null)}>
          {teethStrip}
          <LibraryGallery
            plan={hasPhoto ? plan : undefined}
            referenceTooth={activeTooth ?? firstDesigned}
            hasPhoto={hasPhoto}
            isNaturalActive={isNaturalLibraryPlan(plan)}
            activeNaturalSet={naturalSetOfPlan(plan)}
            activeCollectionId={activeCollection?.id}
            onSelectNatural={edits.selectNaturalLibrary}
            onSelectCollection={edits.selectCollection}
            onPeekOriginal={setPeekingOriginal}
            onApplyUserLibrary={applyUserLibrary}
            onOpenDeviceImport={() => setPanel("user-library")}
            onDone={hasPhoto && !scanInView ? undefined : () => setPanel(null)}
          />
        </Window>
      )}

      {panel === "user-library" && (
        <Window label="My crown libraries" className="sd-user-library-window" onClose={() => setPanel(null)}>
          <UserLibraryPanel plan={hasPhoto ? plan : undefined} canApply={hasPhoto} onApply={applyUserLibrary} />
        </Window>
      )}

      {preview && <SmilePreview plan={plan} pair={shown.viewPair} onClose={() => setPreview(false)} />}
      {!originalInView && (
        <DisplayWindows onPreview={hasPhoto && !scanInView && !showWaxup && !shown.displayOff && tools.tool === "none" ? () => {
          displayWindows.close();
          setPreview(true);
        } : undefined} windows={displayWindows} display={display} shown={shown.shownDisplay} setDisplay={setDisplay}
          displayOff={shown.displayOff} mirrorOff={shown.mirrorOff} gumLayerOff={shown.gumLayerOff} gingivaStage={stage === "gingiva"} />
      )}

      {panel === "export" && canExport && (
        <ExportWindow onClose={() => setPanel(null)} busy={exports.comparing || exports.step !== null}
          onComparison={hasPhoto && !scanInView ? () => { setPanel(null); void exports.comparison(); } : undefined}
          onPresentation={hasPhoto ? () => { setPanel(null); void exports.presentation(); } : undefined}
          onVideo={videoOffered ? () => { setPanel(null); void exports.video(); } : undefined}
          onClip={videoOffered ? (file) => { setPanel(null); void exports.clipVideo(file); } : undefined}
          onStl={canExportStl ? () => setPanel("stl") : undefined}
          onCaseFile={(SCANS || scan || !inCase) && hasPhoto && activePhoto
            ? () => { setPanel(null); void exports.caseFile(); } : undefined} />
      )}

      {panel === "stl" && (
        <StlWindow onClose={() => setPanel(null)} busy={exports.stl} hasScan={!!scan}
          onDownload={(withScan) => void exports.crownsStl(withScan).then((saved) => { if (saved) setPanel(null); })} />
      )}

      {panel === "alignment" && registration.accepted && (
        <AlignmentWindow onClose={() => setPanel(null)}
          residualPx={registration.accepted.result.camera.residual.px} residualMm={registration.accepted.result.camera.residual.mm}
          focalSource={registration.accepted.result.diagnostics.focalSource}
          onPlace={canPlace && crownMeshes.length === 0 ? () => { setPanel(null); placeDesign(); } : undefined}
          onEditPoints={startRegistration} />
      )}

      {panel === "scope" && !(introScope && introPage) && (
        // Chosen again inside the Teeth stage, the chart is the stage's Select part: it stands beside the teeth with the others.
        // (For a project's new design it is a page of its own over the editor: `TeethToDesignPage`, drawn by `App`.)
        <Window label="Teeth to design" className={introScope || scanInView || !hasPhoto ? "sd-selection-window" : "sd-selection-window sd-scope-stage-window"}
          title={introScope || scanInView || !hasPhoto ? undefined : "Teeth"} stay={!introScope && !scanInView && hasPhoto} onClose={scope.closeScope}>
          {!introScope && teethStrip}
          <TreatmentScopePicker value={scope.scopeDraft} onChange={scope.setScopeDraft} />
          <Button tone="accent" disabled={!scope.scopeDraft.length} hint="Design the chosen teeth and leave the others as in the photo"
            onPress={() => void scope.applyTreatmentSelection()}>Done</Button>
        </Window>
      )}
      <PhotoPickBars hasPhoto={hasPhoto} tools={tools} scans={scans} pending={scope.pending} picks={picks} />
      {panel === "proportions" && (
        <ParametersWindow portraitShown={view.portraitShown} title={STAGES.find((item) => item.stage === stage)?.label} group={paramGroup} onGroup={setParamGroup}
          strip={teethStrip} tooth={activeTooth} teeth={teeth}
          shadeOnlyTooth={shadeOnlyTooth} onShadeOnlyTooth={setShadeOnlyTooth}
          formOnlyTooth={formOnlyTooth} onFormOnlyTooth={setFormOnlyTooth}
          onPickShade={(fdi) => {
            if (!plan.photo) return;
            finishTool();
            setPanel(null);
            setShadePick({ fdi, photoUrl: plan.photo.url });
          }}
          onEditGumOnPhoto={() => {
            // The gingival line is edited on the photo within the Gingiva stage: its window stays.
            finishTool();
            setLinesFor("gingiva");
            enterTool("lines");
          }}
          gumTooth={shown.gumOnPhoto && selectedTooth !== null ? { fdi: selectedTooth, source: shown.gumSource } : null}
          gumPreview={gumPreview}
          photoMargin={shown.photoMarginCurves?.length ? { shown: showPhotoMargin, toggle: () => setShowPhotoMargin((value) => !value) } : undefined}
          onPlaceRow={activePair?.upper && teeth.some(t => t.fdi < 30 && t.state !== "kept") ? picks.beginPlacing : undefined}
          onMarkTarget={() => { finishTool(); setPanel(null); setPickingJunction(true); }}
          // The sides of 11 are pressed on the photograph as it was taken: the retracted one where it is matched.
          onMarkIncisor={plan.photo && (!activePair || activePair.upper) ? picks.beginMarkingIncisor : undefined} />
      )}

      {panel === "tooth" && activeTooth && (
        <ToothWindow tooth={activeTooth} strip={teethStrip} onScan={scanInView} canPlace={canPlace && !!scanForTooth(activeTooth.fdi)}
          reach={shown.toothReach} onReach={kind => setScope({ kind })}
          onChooseScanDepth={() => { setAnchoringTooth(activeTooth.fdi); setPanel(null); setShowScan(true); }} />
      )}
      {/* With the tooth's window open the choice is a field of that window; nothing comes up beside it. */}
      {shown.quickPair && (
        <div className="sd-tooth-scope-quick">
          <Segmented label="Tooth edit scope" value={shown.quickPair} options={TOOTH_REACH} onChange={kind => setScope({ kind })} />
        </div>
      )}

      {panel === "designs" && (
        <Window label="Local designs" className="sd-designs-window" onClose={() => setPanel(null)}>
          <DesignPicker
            list={designs.list}
            open={openDesign}
            saveCopy={designs.saveCopy}
            rename={designs.rename}
            duplicate={designs.duplicate}
            remove={designs.remove}
            activeId={designs.activeId}
            canSave={designs.canSave}
            history={history}
            onJumpHistory={jumpHistory}
            onImportCase={openCaseFile}
          />
        </Window>
      )}

      {panel === "scan" && (
        <AddScanWindow onClose={() => setPanel(null)} jaw={jaw} onJaw={setJaw} opening={records.scanOpening} onScan={(file, which) => void intake.takeScan(file, which)}
          scan={scan ? scan.record : null} opposing={opposingScan ? opposingScan.record : null}
          opposingOpening={records.opposingOpening} onOpposing={(file) => void intake.takeOpposingScan(file)} onRemoveOpposing={intake.removeOpposingScan} error={error} />
      )}
    </>
  );
}
