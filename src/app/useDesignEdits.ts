/**
 * The edits of the design made from its windows and stages: each takes the committed plan to a new one, writes it as
 * one step of the history and shows the "after" picture. Grouped by what they change: the portrait (an edit on it
 * with the arch following), the gum, the library and form of the whole row, the colour, and one tooth (its window).
 * The editor gives the core they share (`EditorCore`).
 */
import type { MutableRefObject, Dispatch, SetStateAction } from "react";
import type { PhotoCamera } from "../core/frames";
import { inTreatmentScope, type CrownFamily, type EditScope, type Point, type ToothDesign, type ToothShade, type ViewPlan } from "../core/view";
import type { CrownPlacementEdit } from "../placement";
import { loadNaturalLibrary, setActiveNaturalSet, type NaturalSetId } from "../library";
import { archCrownWidths, followArch } from "../scene/archRow";
import {
  applyArchShade, applyArchSurface, applyCrownCollection, applyCrownLibrary, applyNaturalCrownLibrary, changePlacedCrown, createLibraryContour, isNaturalLibraryPlan, isNaturalTooth, linkPortraitEdit, morphArch,
  morphSingleTooth, type ToothMorphPatch,
} from "../scene/designCrowns";
import { measuredUpperRow, pairedSeedSet } from "../scene/fitPairedCrowns";
import {
  captureGingivalBackup, GINGIVAL_EXISTING_MARK_ID, gingivalClippingMarks, gingivalModeOf, setGingivalMode, type GingivalBackup,
} from "../scene/fitGingivalMargins";
import { applyGingivalArchitecture, type GingivalPattern } from "../scene/gingivalLine";
import { applyScopedEdit, changeScopedPlacedCrown, isEditLocked } from "../scene/scopedEdit";
import { restorePhotoZenith, type GingivalMode } from "../scene/fitGingivalMargins";
import { commitPairedCrowns, projectPairedDesign, type PairedPhoto } from "../scene/pairedDesign";
import { readAestheticTargets, type applyAestheticTargets } from "../scene/propose";
import { applyTargetsOrMove, keepRowOrigins, scaleRow } from "./windowValues";
import { calibrateIncisorWidth, markIncisorSides, uncalibrated } from "./proportions";
import { setToothField, toothMeasures, type ToothField } from "../scene/toothFields";
import { isCrownFdi, type CrownCollection, type SurfaceCharacter } from "../teeth";
import { naturalShapeOfFamily } from "../teeth/morphology";
import { current, type History } from "./history";
import { treatmentPositions } from "./treatmentScope";

export type GingivalPreview = {
  base: ViewPlan;
  edited: ViewPlan;
  pattern?: GingivalPattern;
  marks: ReturnType<typeof gingivalClippingMarks>;
};
export type MorphPreview = { base: ViewPlan; next: ViewPlan; contourOnly: boolean };

/** What the edits share with the editor. */
export type EditorCore = {
  /** The plan shown (a previewed change over the committed one) and the committed plan. */
  readonly plan: ViewPlan;
  readonly committedPlan: ViewPlan;
  /** The history as it is now, for an edit that finishes after an await. */
  readonly historyNow: MutableRefObject<History>;
  readonly push: (next: ViewPlan) => void;
  readonly setDisplay: Dispatch<SetStateAction<import("../core/view").Display>>;
  readonly setMorphPreview: (preview: MorphPreview | null) => void;
  readonly setGingivalPreview: (preview: GingivalPreview | null) => void;
  readonly gingivalBackupRef: MutableRefObject<GingivalBackup | null>;
  readonly setError: (message: string | null) => void;
  /** The camera matching the photograph to the scan, when there is one: edits keep the 3D crowns in step. */
  readonly linkedCamera: PhotoCamera | undefined;
  readonly activePair: PairedPhoto | undefined;
  readonly shapeScope: EditScope;
  readonly hasPhoto: boolean;
  /** An edit of the aesthetic targets; with crowns placed on a scan, the untouched ones are placed again. Null: the
   * scan could not hold it. */
  readonly adjustTargets: (edit: (source: ViewPlan) => ViewPlan | null) => ViewPlan | null;
};

export function useDesignEdits(core: EditorCore) {
  const { plan, committedPlan, historyNow, push, setDisplay, setMorphPreview, setGingivalPreview, gingivalBackupRef, setError,
    linkedCamera, activePair, shapeScope, hasPhoto, adjustTargets } = core;

  const preparePortraitEdit = (before: ViewPlan, next: ViewPlan) => linkedCamera ? linkPortraitEdit(before, next, linkedCamera)
    // The back teeth no hand has set follow the arch when a front tooth moves (one step with the edit).
    : followArch(before, next, activePair ? measuredUpperRow(next, activePair) : null,
      { kind: activePair ? "retracted" : "portrait", widthsMm: archCrownWidths(pairedSeedSet(before)) });

  const commitPortraitEdit = (next: ViewPlan) => {
    const edited = preparePortraitEdit(plan, next);
    if (edited) push(edited);
    else setError("That edit would move the crown outside the photo.");
  };

  const applyGingivalEdit = (base: ViewPlan, edited: ViewPlan) => {
    setGingivalPreview(null);
    if (current(historyNow.current) !== base) return;
    gingivalBackupRef.current = captureGingivalBackup(edited);
    push(edited);
    setDisplay((value) => ({ ...value, after: true }));
  };

  const chooseGingivalArchitecture = (pattern: GingivalPattern) => {
    const before = committedPlan;
    const base = gingivalModeOf(before) === "existing"
      ? setGingivalMode(before, activePair, "plasty", { backup: gingivalBackupRef.current })
      : before;
    const next = applyGingivalArchitecture(base, { pattern });
    if (next === before) { setGingivalPreview(null); return; }
    const edited = preparePortraitEdit(before, next);
    if (!edited) { setError("That edit would move the crown outside the photo."); return; }
    const marks = gingivalClippingMarks(before, next, activePair);
    if (marks.length) setGingivalPreview({ base: before, edited, pattern, marks });
    else applyGingivalEdit(before, edited);
  };

  const commitLocalGingiva = (next: ViewPlan) => {
    if (next === committedPlan || current(historyNow.current) !== committedPlan) return;
    const edited = linkedCamera ? linkPortraitEdit(committedPlan, next, linkedCamera) : next;
    if (!edited) { setError("That edit would move the crown outside the photo."); return; }
    const landmarks = edited.landmarks?.filter((mark) => mark.id !== GINGIVAL_EXISTING_MARK_ID);
    push(landmarks?.length === edited.landmarks?.length ? edited : { ...edited, landmarks });
  };

  const setLibrary = (family: CrownFamily) => {
    // A natural crown takes a family as its shape type: the one crown bent, not replaced by a parametric one.
    if (isNaturalLibraryPlan(plan)) {
      morphRow(naturalShapeOfFamily(family));
      return;
    }
    if (plan.crownFamily !== family) {
      push(applyCrownLibrary(plan, family, linkedCamera));
      setDisplay((value) => ({ ...value, after: true }));
    }
  };

  const selectNaturalLibrary = (set: NaturalSetId) => {
    if (!hasPhoto) return;
    setActiveNaturalSet(set);
    void loadNaturalLibrary(treatmentPositions(plan).filter(isCrownFdi), undefined, set).then((ready) => {
      if (!ready || current(historyNow.current) !== plan) return;
      const latest = current(historyNow.current);
      const next = applyNaturalCrownLibrary(latest, linkedCamera);
      if (next !== latest) push(next);
      setDisplay((value) => ({ ...value, after: true }));
    });
  };

  const selectCollection = (collection: CrownCollection) => {
    push(applyCrownCollection(plan, collection, linkedCamera));
    setDisplay((value) => ({ ...value, after: true }));
  };

  const selectArchShade = (shade: ToothShade) => {
    push(applyArchShade(plan, shade));
    setDisplay((value) => ({ ...value, after: true }));
  };

  /** Teeth chosen together (a frame drawn over them): the row's form changes reach them alone. */
  const group = shapeScope.kind === "group" && shapeScope.fdis.length >= 2 ? shapeScope.fdis : null;

  const selectSurface = (patch: Partial<SurfaceCharacter>, onlyFdi: number | null = null, preview = false) => {
    const next = onlyFdi === null && group
      ? group.reduce((working, fdi) => applyArchSurface(working, patch, fdi), committedPlan)
      : applyArchSurface(committedPlan, patch, onlyFdi);
    if (preview) {
      setMorphPreview(next === committedPlan ? null : { base: committedPlan, next, contourOnly: false });
    } else {
      setMorphPreview(null);
      if (next !== committedPlan) {
        push(next);
        setDisplay((value) => ({ ...value, after: true }));
      }
    }
  };

  /** A change of form of the whole row, or of the teeth chosen together. */
  const morphRow = (patch: ToothMorphPatch) => {
    if (group) {
      applyShape(group[0]!, (working, id) => morphSingleTooth(working, id, patch, linkedCamera));
      return;
    }
    push(morphArch(plan, patch, linkedCamera));
    setDisplay((value) => ({ ...value, after: true }));
  };
  const adjustArchLength = (factor: number) => morphRow({ lengthFactor: factor });
  const adjustArchWidth = (factor: number) => morphRow({ widthFactor: factor });
  const morphArchEdges = (patch: { readonly incisalRoundness: number; readonly distalEmbrasure: number }) => morphRow(patch);

  const applyShape = (fdi: number, edit: (working: ViewPlan, target: number) => ViewPlan | null, scope = shapeScope) => {
    const next = applyScopedEdit(committedPlan, fdi, scope, edit);
    if (!next) {
      setError("The selected crown forms could not all be projected.");
      return;
    }
    if (next !== committedPlan) {
      push(next);
      setDisplay((value) => ({ ...value, after: true }));
    }
  };

  const selectToothShade = (fdi: number, shade: ToothShade, scope = shapeScope) =>
    applyShape(fdi, (working, target) => ({
      ...working,
      teeth: working.teeth.map((tooth) => tooth.fdi === target && tooth.shade !== shade ? { ...tooth, shade } : tooth),
    }), scope);

  const selectToothFamily = (fdi: number, family: CrownFamily) =>
    applyShape(fdi, (working, targetFdi) => {
      const target = working.teeth.find((tooth) => tooth.fdi === targetFdi);
      if (!target) return working;
      if (target.pose3d) {
        return linkedCamera ? changePlacedCrown(working, targetFdi, linkedCamera, { family }) : null;
      }
      if (isNaturalTooth(target)) return morphSingleTooth(working, targetFdi, naturalShapeOfFamily(family), linkedCamera);
      const contoured = createLibraryContour(target, family);
      return contoured === target ? working : {
        ...working,
        teeth: working.teeth.map((tooth) => tooth === target ? { ...contoured, origin: "hand" } : tooth),
      };
    });

  /** A change of the chosen tooth from its window: one history step, the picture shows the result. */
  const editToothBy = (edit: (working: ViewPlan) => ViewPlan) => {
    if (current(historyNow.current) !== committedPlan) return;
    const next = edit(committedPlan);
    if (next !== committedPlan) {
      push(next);
      setDisplay((value) => ({ ...value, after: true }));
    }
  };

  const morphToothByFdi = (fdi: number, patch: ToothMorphPatch | null, preview: boolean) => {
    if (!patch || current(historyNow.current) !== committedPlan) {
      setMorphPreview(null);
      return;
    }
    const next = applyScopedEdit(committedPlan, fdi, shapeScope, (working, id) => morphSingleTooth(working, id, patch, linkedCamera));
    if (preview) setMorphPreview({ base: committedPlan, next, contourOnly: patch.incisalRoundness !== undefined || patch.distalEmbrasure !== undefined });
    else {
      setMorphPreview(null);
      if (next !== committedPlan) {
        push(next);
        setDisplay(value => ({ ...value, after: true }));
      }
    }
  };

  /**
   * Teeth › Form: each tooth of the scope takes its own patch (`formParameters.ts`). The scope is the chosen tooth
   * with the tooth window's reach (`onlyFdi`), else the teeth chosen together, else every designed tooth. Shown while
   * held (`preview`), one history step on release.
   */
  const morphEach = (patchOf: (tooth: ToothDesign) => ToothMorphPatch | null, onlyFdi: number | null, preview: boolean) => {
    if (current(historyNow.current) !== committedPlan) { setMorphPreview(null); return; }
    const editOne = (working: ViewPlan, id: number) => {
      // Each tooth's patch from the tooth as it was: a neighbour edited first moves its shared contacts a little.
      const tooth = committedPlan.teeth.find((t) => t.fdi === id);
      const patch = tooth && patchOf(tooth);
      return patch ? morphSingleTooth(working, id, patch, linkedCamera) : working;
    };
    const next = onlyFdi !== null
      ? applyScopedEdit(committedPlan, onlyFdi, shapeScope, editOne)
      : (group ?? committedPlan.teeth.filter((t) => !isEditLocked(t) && inTreatmentScope(committedPlan, t.fdi)).map((t) => t.fdi))
        .reduce(editOne, committedPlan);
    if (preview) setMorphPreview(next === committedPlan ? null : { base: committedPlan, next, contourOnly: false });
    else {
      setMorphPreview(null);
      if (next !== committedPlan) {
        push(next);
        setDisplay((value) => ({ ...value, after: true }));
      }
    }
  };

  /** Teeth › Form, the shape type: a natural crown's type weights, any other crown's family. */
  const chooseShape = (family: CrownFamily, onlyFdi: number | null) => {
    if (onlyFdi !== null) selectToothFamily(onlyFdi, family);
    else setLibrary(family);
  };

  /** Designed or kept, locked or free: one tooth of the scope. */
  const updateTooth = (fdi: number, options: Partial<Pick<ToothDesign, "state" | "locked">>) => {
    if (!inTreatmentScope(plan, fdi)) return;
    push({ ...plan, teeth: plan.teeth.map((tooth) => tooth.fdi === fdi ? { ...tooth, ...options } : tooth) });
  };

  /** A crown placed on the scan, changed in 3D. */
  const editPlacedTooth = (fdi: number, edit: CrownPlacementEdit) => {
    const next = linkedCamera && changeScopedPlacedCrown(plan, fdi, shapeScope, linkedCamera, edit);
    if (next) push(next);
    else setError("That edit would move the crown outside the photo.");
  };

  /** A typed value of a tooth. A crown placed on a scan changes in 3D through its form, so scan, view and STL follow. */
  const setToothValue = (tooth: ToothDesign, field: ToothField, value: number) => {
    const now = toothMeasures(plan, tooth);
    if (tooth.pose3d && (field === "width" || field === "length") && now[field] > 0) {
      morphToothByFdi(tooth.fdi, field === "width" ? { widthFactor: value / now.width } : { lengthFactor: value / now.length }, false);
    } else editToothBy((working) => setToothField(working, tooth.fdi, field, value, shapeScope));
  };

  /** Gingiva: the gum line of the photograph kept as it is ("existing") or designed ("plasty"). */
  const setGumMode = (mode: GingivalMode) => {
    setGingivalPreview(null);
    if (mode === gingivalModeOf(committedPlan)) return;
    if (mode === "existing") gingivalBackupRef.current = captureGingivalBackup(committedPlan);
    const next = setGingivalMode(committedPlan, activePair, mode, { backup: gingivalBackupRef.current });
    if (next !== committedPlan) {
      commitPortraitEdit(next);
      setDisplay((value) => ({ ...value, after: true }));
    }
  };

  /** Gingiva, one tooth: its zenith moved mesially or distally, or back to the photograph's; only what would change. */
  const gumToothNudges = (fdi: number, source: "retracted" | "portrait") => {
    const pair = source === "retracted" ? activePair : undefined;
    const working = pair ? projectPairedDesign(committedPlan, pair) : committedPlan;
    const apply = (next: ViewPlan) => next === working ? undefined
      : () => commitLocalGingiva(pair ? commitPairedCrowns(committedPlan, working, next, pair) : next);
    const restore = apply(restorePhotoZenith(working, fdi, source));
    return { fdi, restore };
  };

  type TargetsPatch = Parameters<typeof applyAestheticTargets>[1];
  /** Arrange: aesthetic targets applied (the row laid or moved to them). */
  const applyTargets = (patch: TargetsPatch) => {
    setMorphPreview(null);
    const next = adjustTargets((source) => applyTargetsOrMove(source, patch));
    if (!next) setError("The scan did not support this target position.");
    else if (next !== committedPlan) push(next);
  };
  /** Arrange: the targets shown while a slider is held. */
  const previewTargets = (patch: TargetsPatch | null) => {
    if (!patch || current(historyNow.current) !== committedPlan) { setMorphPreview(null); return; }
    const next = adjustTargets((source) => applyTargetsOrMove(source, patch));
    setMorphPreview(next && next !== committedPlan ? { base: committedPlan, next, contourOnly: false } : null);
  };
  /**
   * Arrange: the row's size against the proposal (`rowScale`), shown while held (`preview`), written on release:
   * each central's width and length and every lateral and canine with them in the proportions they have, from the
   * centrals' contact (`scaleRow`). A later proposal from the guides keeps the size.
   */
  const setRowSize = (scale: number, preview: boolean) => {
    const target = readAestheticTargets(committedPlan);
    const factor = scale / (target.rowScale ?? 1);
    if (!Number.isFinite(factor) || factor <= 0 || current(historyNow.current) !== committedPlan) { setMorphPreview(null); return; }
    const scaled = linkedCamera
      ? keepRowOrigins(committedPlan, morphArch(committedPlan, { widthFactor: factor, lengthFactor: factor }, linkedCamera))
      : scaleRow(committedPlan, factor);
    const next = { ...scaled, aestheticTargets: { ...target, rowScale: scale } };
    if (preview) setMorphPreview({ base: committedPlan, next, contourOnly: false });
    else {
      setMorphPreview(null);
      push(next);
      setDisplay((value) => ({ ...value, after: true }));
    }
  };

  /** Arrange: the real width of the person's 11 (mm), which measures the photograph; null takes the measure back. */
  const calibrate = (mm: number | null) => {
    const next = mm === null ? uncalibrated(committedPlan) : calibrateIncisorWidth(committedPlan, mm, activePair);
    if (next !== committedPlan) push(next);
  };
  /** Arrange: the sides of the person's 11 pressed on the photograph (plan's frame), which the real width is laid on. */
  const markIncisor = (points: readonly Point[]) => {
    const next = markIncisorSides(committedPlan, points, activePair);
    if (next !== committedPlan) push(next);
  };

  return {
    setGumMode, gumToothNudges, applyTargets, previewTargets, setRowSize, calibrate, markIncisor,
    updateTooth, editPlacedTooth, setToothValue,
    preparePortraitEdit, commitPortraitEdit,
    applyGingivalEdit, chooseGingivalArchitecture, commitLocalGingiva,
    setLibrary, selectNaturalLibrary, selectCollection, adjustArchLength, adjustArchWidth, morphArchEdges,
    selectArchShade, selectSurface, applyShape, selectToothShade,
    selectToothFamily, editToothBy, morphToothByFdi, morphEach, chooseShape,
  };
}
