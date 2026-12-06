/**
 * What the scene holds for the scans (behind `?scans`): the 3D views of the arch scan and of the raw wax-up, laid
 * over the photographs (`ScanLayers`), and the bars and window of the work on them (`ScanActions`): pairing points
 * of the wax-up and of the photo with the scan, a crown's scan depth, the wax-up's window. Apart from the editor
 * because none of it is seen without a scan; the state is `useScanWork`.
 */
import { lazy, Suspense, type Dispatch, type SetStateAction } from "react";
import { MIN_ALIGNMENT_PAIRS } from "../alignment";
import type { Display } from "../core/view";
import { Button, Window, WorkCard } from "../ui/controls";
import { MIN_WAXUP_REGISTRATION_PAIRS } from "../waxup/registration";
import { ReviewBar } from "./ScanWindows";
import type { ScanWork } from "./useScanWork";
import type { Stages } from "./useStages";
import type { ToothSelection } from "./useToothSelection";
import { WaxupOptions } from "./WaxupOptions";

const ScanScene = lazy(() => import("../scene/ScanScene").then(({ ScanScene }) => ({ default: ScanScene })));

/** The arch scan with its opposing arch, crowns and aligned wax-up; the raw wax-up while its points are paired. */
export function ScanLayers({ scans, tools, selection }: {
  readonly scans: ScanWork;
  readonly tools: Stages;
  readonly selection: ToothSelection;
}) {
  const { scan, opposingScan, waxup, originalInView, rawWaxupInView, crownOverlay, alignedWaxupOverlay, waxupReview,
    registration, showOpposing3d, showCrowns3d, showWaxup, section, setSection, cameraPreset, setCameraPreset, reviewBounds,
    pairingMesh, scanForTooth, pickScanDepth } = scans;
  const { anchoringTooth } = tools;
  const { selectedTooth, setSelectedTooth, affectedTeeth } = selection;
  return (
    <>
      {scan && (
        <div className="sd-scan-layer" data-original-scan="" data-inactive={!originalInView ? "" : undefined} inert={!originalInView}>
          <Suspense fallback={<WorkCard step="Opening scan view" />}>
            <ScanScene
              mesh={scan.mesh}
              opposing={waxupReview.draft ? null : opposingScan?.mesh ?? null}
              crowns={waxupReview.draft ? undefined : crownOverlay}
              selectedTooth={selectedTooth}
              affectedTeeth={affectedTeeth}
              onSelectTooth={registration.draft || waxupReview.draft || anchoringTooth !== null ? undefined : setSelectedTooth}
              waxup={waxupReview.draft ? null : alignedWaxupOverlay}
              layers={{
                scan: anchoringTooth !== null ? scanForTooth(anchoringTooth) === scan : waxupReview.draft ? true : waxupReview.showOriginal,
                opposing: anchoringTooth !== null ? scanForTooth(anchoringTooth) === opposingScan : !waxupReview.draft && showOpposing3d,
                crowns: !waxupReview.draft && showCrowns3d,
                waxup: !waxupReview.draft && showWaxup,
              }}
              section={waxupReview.draft || registration.draft || anchoringTooth !== null ? null : section}
              cameraPreset={cameraPreset}
              label={scan.record.jaw === "upper" ? "Upper scan" : "Lower scan"}
              visible={originalInView}
              markers={waxupReview.draft ? waxupReview.marks.original : registration.draft ? registration.marks : undefined}
              onPickRay={pairingMesh === "original" ? waxupReview.pickOriginal
                : anchoringTooth !== null ? pickScanDepth
                  : registration.draft && !registration.draft.pending ? registration.pickSource : undefined}
            />
          </Suspense>
          {originalInView && !registration.draft && !waxupReview.draft && anchoringTooth === null && reviewBounds && (
            <ReviewBar bounds={reviewBounds} preset={cameraPreset?.id} section={section} onSection={setSection}
              onPreset={(id) => setCameraPreset((prev) => ({ id, seq: (prev?.seq ?? 0) + 1 }))} />
          )}
        </div>
      )}

      {waxup && (
        <div className="sd-scan-layer" data-raw-waxup="" data-inactive={!rawWaxupInView ? "" : undefined} inert={!rawWaxupInView}>
          <Suspense fallback={<WorkCard step="Opening wax-up view" />}>
            <ScanScene
              mesh={waxup.mesh}
              label="Original wax-up"
              visible={rawWaxupInView}
              markers={waxupReview.draft ? waxupReview.marks.setup : undefined}
              onPickRay={pairingMesh === "waxup" ? waxupReview.pickWaxup : undefined}
            />
          </Suspense>
        </div>
      )}
    </>
  );
}

/** The bars of the pairings and of a crown's depth, and the wax-up's window. */
export function ScanActions({ scans, tools, setDisplay, error, takeWaxup, exportAlignedWaxup }: {
  readonly scans: ScanWork;
  readonly tools: Stages;
  readonly setDisplay: Dispatch<SetStateAction<Display>>;
  readonly error: string | null;
  readonly takeWaxup: (file: File) => Promise<void>;
  readonly exportAlignedWaxup: () => void;
}) {
  const { waxup, waxupRegistration, records, sharedWaxupFrame, waxupReview, registration, pairingMesh, setShowWaxup, setShowScan } = scans;
  const { panel, setPanel, anchoringTooth, setAnchoringTooth } = tools;
  return (
    <>
      {waxupReview.draft && (
        <div className="sd-done-cancel sd-registration-actions" role="group" aria-label="Wax-up alignment">
          <p role="status">{pairingMesh === "original" ? "Mark the same point on the original scan" : "Mark a point on the wax-up"}</p>
          <div className="sd-registration-buttons">
            <Button hint="Stop matching and leave the wax-up in its place" onPress={waxupReview.cancel}>Cancel</Button>
            <Button hint="Take back the last point marked" disabled={!waxupReview.draft.pending && waxupReview.draft.pairs.length === 0} onPress={waxupReview.undoPoint}>Undo point</Button>
            <Button tone="accent" hint="Lay the wax-up on the scan by the points marked on both" disabled={!!waxupReview.draft.pending || waxupReview.draft.pairs.length < MIN_WAXUP_REGISTRATION_PAIRS}
              onPress={() => {
                if (waxupReview.fit()) {
                  setDisplay((current) => ({ ...current, after: true }));
                  setPanel("waxup");
                }
              }}>Fit wax-up</Button>
          </div>
        </div>
      )}

      {panel === "waxup" && (
        <Window label="Wax-up" onClose={() => setPanel(null)}>
          <WaxupOptions
            waxup={waxup}
            registration={waxupRegistration}
            opening={records.waxupOpening}
            sharedFrame={sharedWaxupFrame}
            error={error}
            onFile={(file) => void takeWaxup(file)}
            sameFrame={() => {
              waxupReview.acceptSameFrame();
              setShowWaxup(true);
              setDisplay((current) => ({ ...current, after: true }));
              setPanel(null);
            }}
            mark={() => {
              waxupReview.start();
              setShowScan(true);
              setShowWaxup(true);
              setPanel(null);
            }}
            exportAligned={exportAlignedWaxup}
          />
        </Window>
      )}

      {registration.draft && (
        <div className="sd-done-cancel sd-registration-actions" role="group" aria-label="Scan alignment">
          <p role="status">{registration.draft.pending ? "Mark the matching point on the photo" :
            registration.draft.pairs.length >= 24 ? "Fit the alignment or undo a pair" : "Mark a point on the scan"}</p>
          <div className="sd-registration-buttons">
            <Button hint="Stop matching and leave the scan in its place" onPress={registration.cancel}>Cancel</Button>
            <Button hint="Take back the last point marked" onPress={registration.undoPair} disabled={!registration.draft.pending && registration.draft.pairs.length === 0}>Undo point</Button>
            <Button
              tone="accent"
              hint="Lay the scan over the photo by the points marked on both"
              disabled={!!registration.draft.pending || registration.draft.pairs.length < MIN_ALIGNMENT_PAIRS}
              onPress={() => { if (registration.solve()) setPanel("alignment"); }}
            >
              Fit alignment
            </Button>
          </div>
        </div>
      )}

      {anchoringTooth !== null && (
        <div className="sd-done-cancel sd-registration-actions" role="group" aria-label="Place crown">
          <p role="status">Choose the scan depth for tooth {anchoringTooth}</p>
          <Button hint="Leave the crown at the depth it has" onPress={() => setAnchoringTooth(null)}>Cancel</Button>
        </div>
      )}
    </>
  );
}
