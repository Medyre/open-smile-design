/**
 * The scans of a design and the 3D work on them (behind `?scans`): the records (`useScanRecords`), the photo-to-scan
 * alignment (`useRegistration`), the wax-up's alignment and its picture on the photograph, what the 3D view shows,
 * and the crowns placed on the scan. Apart from the editor because none of it is seen without a scan; what the rest
 * of the editor asks of it is the camera (`linkedCamera`), whether the 3D view is up (`scanInView`) and the edits
 * that keep placed crowns on the scan (`adjustTargets`, `fitAvailableScan`).
 */
import { useEffect, useMemo, useState, type RefObject } from "react";
import type { ScanRecord } from "../core/plan";
import { describeFdi, isFdi } from "../core/fdi";
import { inTreatmentScope, type ViewPlan } from "../core/view";
import type { ProjectRegistration } from "../project";
import { combineScanBounds, pickScan, type SectionPlane, type SourceRay } from "../scan";
import { combineCrownMeshes, placeCrownsOnScan, placedCrownMeshes, projectPlacedCrowns } from "../scene/designCrowns";
import type { ScanCameraPreset } from "../scene/scanCamera";
import type { ImportedPhoto } from "./photo";
import type { DesignHistory } from "./useDesignHistory";
import { useRegistration } from "./useRegistration";
import { useScanRecords } from "./useScanRecords";
import { useSharedWaxupFrame } from "./useSharedWaxupFrame";
import type { Stages } from "./useStages";
import { useWaxupProjection } from "./useWaxupProjection";
import { useWaxupReview } from "./useWaxupReview";

export function useScanWork({ root, doc, tools, inCase, setError }: {
  readonly root: RefObject<HTMLElement | null>;
  readonly doc: DesignHistory;
  readonly tools: Stages;
  /** A design of a project: the crowns it proposes are placed on the project's scan as they change. */
  readonly inCase: boolean;
  readonly setError: (message: string | null) => void;
}) {
  const { history, dispatch, plan, committedPlan, push } = doc;
  const { panel, anchoringTooth, setAnchoringTooth, finishTool } = tools;
  // The scans of the design and the opening of their files.
  const records = useScanRecords(setError);
  const { scan, opposing: opposingScan, waxup, waxupRegistration, setWaxupRegistration } = records;
  const [showWaxup, setShowWaxup] = useState(false);
  const [acceptedRegistration, setAcceptedRegistration] = useState<ProjectRegistration | null>(null);
  const [showScan, setShowScan] = useState(false);
  const [jaw, setJaw] = useState<ScanRecord["jaw"]>("upper");
  const [showOpposing3d, setShowOpposing3d] = useState(true);
  const [showCrowns3d, setShowCrowns3d] = useState(true);
  const [section, setSection] = useState<SectionPlane | null>(null);
  const [cameraPreset, setCameraPreset] = useState<{ readonly id: ScanCameraPreset; readonly seq: number } | null>(null);
  const registration = useRegistration(plan.photo, scan, acceptedRegistration, (accepted) => {
    const entries = history.entries.map((entry) => projectPlacedCrowns(entry, accepted.result.camera));
    if (entries.some((entry) => entry === null)) return false;
    const projected = entries.filter((entry): entry is ViewPlan => entry !== null);
    if (projected.some((entry, index) => entry !== history.entries[index])) {
      dispatch({ type: "open", history: { ...history, entries: projected } });
    }
    setAcceptedRegistration(accepted);
    return true;
  }, setShowScan, setError);

  const waxupReview = useWaxupReview(scan, waxup, waxupRegistration, setWaxupRegistration, setError);
  const sharedWaxupFrame = useSharedWaxupFrame(scan?.mesh ?? null, waxup?.mesh ?? null,
    panel === "waxup" && !waxupRegistration?.alignment);
  // While points are paired, the view that takes the next press has the keys.
  const pairingMesh = waxupReview.draft ? (waxupReview.draft.pending ? "original" : "waxup") : null;
  useEffect(() => {
    if (!pairingMesh) return;
    const selector = pairingMesh === "waxup" ? "[data-raw-waxup] .sd-scan-scene" : "[data-original-scan] .sd-scan-scene";
    root.current?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
  }, [pairingMesh]);

  const pairingSide = registration.draft ? (registration.draft.pending ? "photo" : "scan") : null;
  useEffect(() => {
    if (!pairingSide) return;
    const selector = pairingSide === "photo" ? '[aria-label="Photo"]' : ".sd-scan-scene";
    root.current?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
  }, [pairingSide]);

  const linkedCamera = acceptedRegistration?.result.camera;
  const sourceFromWaxup = waxupReview.sourceFromWaxup;
  const alignedWaxupOverlay = useMemo(
    () => (waxup && sourceFromWaxup ? { mesh: waxup.mesh, sourceFromMesh: sourceFromWaxup } : null),
    [waxup, sourceFromWaxup],
  );
  const waxupInScene = useMemo(() => (alignedWaxupOverlay && showWaxup ? alignedWaxupOverlay : null), [alignedWaxupOverlay, showWaxup]);
  const reviewBounds = useMemo(
    () => (scan ? combineScanBounds([scan.mesh.bounds, ...(opposingScan ? [opposingScan.mesh.bounds] : [])]) : null),
    [scan, opposingScan],
  );
  const projectionInput = useMemo(() => {
    const photo = plan.photo as ImportedPhoto | null;
    if (!waxupInScene || !linkedCamera || !photo?.upright) return null;
    return {
      mesh: waxupInScene.mesh,
      sourceFromWaxup: waxupInScene.sourceFromMesh,
      camera: linkedCamera,
      uprightFromPhoto: photo.upright["upright<-photo"],
      mouthOpening: plan.mouthOpening,
      photoWidthPx: photo.widthPx,
      photoHeightPx: photo.heightPx,
    };
  }, [waxupInScene, linkedCamera, plan.photo, plan.mouthOpening]);
  /** The aligned wax-up drawn on the photograph. */
  const projection = useWaxupProjection(projectionInput);

  const crownMeshes = useMemo(() => placedCrownMeshes(plan), [plan.teeth]);
  const crownOverlay = useMemo(() => combineCrownMeshes(crownMeshes), [crownMeshes]);

  const scanInView = scan !== null && showScan;
  const rawWaxupInView = scanInView && waxup !== null && (pairingMesh === "waxup" ||
    (!waxupReview.draft && showWaxup && !sourceFromWaxup));
  const originalInView = scanInView && !rawWaxupInView;

  /** The scan of the tooth's jaw: the arch scan or the opposing one. */
  function scanForTooth(fdi: number) {
    if (!isFdi(fdi)) return null;
    const jaw = describeFdi(fdi).jaw;
    return [scan, opposingScan].find(source => source?.record.jaw === jaw) ?? null;
  }

  /** The depth of the crown being placed, chosen by a press on its scan. */
  const pickScanDepth = (ray: SourceRay) => {
    if (!scan || !linkedCamera || anchoringTooth === null) return;
    const source = scanForTooth(anchoringTooth);
    if (!source) return;
    const hit = pickScan(source.mesh, ray);
    if (!hit) {
      setError("Choose a position on the scan surface.");
      return;
    }
    const placement = placeCrownsOnScan(plan, scan, linkedCamera, { fdi: anchoringTooth, point: hit.point }, opposingScan ?? undefined);
    if (placement.placed === 0) {
      setError("The crown could not project from this depth. Choose a point closer to the tooth.");
      return;
    }
    push(placement.plan);
    setAnchoringTooth(null);
    setError(null);
  };

  /** A proposal of a project's design, its crowns placed on the project's scan. */
  function fitAvailableScan(proposal: ViewPlan) {
    if (!inCase || !scan || !linkedCamera) return proposal;
    return placeCrownsOnScan(proposal, scan, linkedCamera, undefined, opposingScan).plan;
  }

  /** An edit of the aesthetic targets; the crowns the program placed on the scan, and no hand moved, are placed again. */
  function adjustTargets(edit: (source: ViewPlan) => ViewPlan | null, plan = committedPlan): ViewPlan | null {
    if (!inCase || !scan || !linkedCamera) return edit(plan);
    const automatic = new Map(plan.teeth.filter(t => t.fdi < 30 && t.fdi % 10 <= 5 && t.pose3d?.origin === "proposed"
      && t.origin !== "hand" && !t.locked && t.state !== "kept" && inTreatmentScope(plan, t.fdi)).map(t => [t.fdi, t]));
    if (!automatic.size) return edit(plan);
    const editable = { ...plan, teeth: plan.teeth.map(t => automatic.has(t.fdi) ? { ...t, pose3d: undefined } : t) };
    const changed = edit(editable);
    if (!changed || changed === editable) return changed === editable ? plan : null;
    const result = placeCrownsOnScan(changed, scan, linkedCamera, undefined, opposingScan, new Set(automatic.keys()));
    if (result.missed) return null;
    return result.plan;
  }

  /** The design's crowns placed on the scan through the camera of the alignment. */
  const placeDesign = () => {
    if (!scan || !linkedCamera) return;
    const next = placeCrownsOnScan(plan, scan, linkedCamera, undefined, opposingScan ?? undefined);
    if (next.placed) {
      finishTool();
      push(next.plan);
      setShowScan(true);
    }
    if (next.missed) setError(next.placed
      ? "Some crowns need a scan depth. Select a tooth to place it."
      : "The scan did not supply a depth for these crowns. Select a tooth to place it.");
  };

  const canPlace = !showWaxup && !!scan && !!linkedCamera && !registration.draft && anchoringTooth === null
    && plan.teeth.some(t => inTreatmentScope(plan, t.fdi) && t.state !== "kept" && scanForTooth(t.fdi));

  /** The crowns placed on the scan can go out as STL (not while the wax-up is shown or a crown's depth is chosen). */
  const canExportStl = crownMeshes.length > 0 && !showWaxup && anchoringTooth === null;

  return {
    records, scan, opposingScan, waxup, waxupRegistration,
    showWaxup, setShowWaxup, acceptedRegistration, setAcceptedRegistration, showScan, setShowScan, jaw, setJaw,
    showOpposing3d, setShowOpposing3d, showCrowns3d, setShowCrowns3d, section, setSection, cameraPreset, setCameraPreset,
    registration, waxupReview, sharedWaxupFrame, pairingMesh,
    linkedCamera, sourceFromWaxup, alignedWaxupOverlay, reviewBounds, projection, crownMeshes, crownOverlay,
    scanInView, rawWaxupInView, originalInView, canPlace, canExportStl,
    scanForTooth, pickScanDepth, fitAvailableScan, adjustTargets, placeDesign,
  };
}
export type ScanWork = ReturnType<typeof useScanWork>;
