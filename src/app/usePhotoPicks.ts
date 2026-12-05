/**
 * What the hand marks on a photograph, one pick at a time: the row placed by three presses (the central contact and
 * the two canine tips, the necks then seated on the gum read under them), the two sides of the person's 11 that its
 * real width is laid on (the same presses, two of them), the arch drawn from three reference
 * points, the incisal target, and a colour taken from the photograph. Each gives the scene its marks and its press
 * (`photoMarks`), and each is put away by Cancel, by Escape or by anything else opening. Apart from the editor
 * because each is a short dialogue of its own with the photograph.
 */
import { useEffect, useMemo, useRef, type Dispatch, type SetStateAction } from "react";
import {
  inTreatmentScope, type Display, type Point as PhotoPoint, type PhotoRegistration, type ToothDesign, type ToothShade, type ViewPlan,
} from "../core/view";
import { describeFdi, isFdi } from "../core/fdi";
import { loadNaturalLibrary } from "../library";
import { proposeReferencedArch } from "../scene/archFrame";
import { projectPairedDesign, toRetracted, type PairedPhoto } from "../scene/pairedDesign";
import { gumSeedsOf, placeRowByPresses, settlePlacedNecks } from "../scene/placeRow";
import { plannedIncisalJunction, readAestheticObservations, useIncisalJunction } from "../scene/propose";
import { isCrownFdi } from "../teeth";
import { current } from "./history";
import { DEFAULT_INCISOR_WIDTH_MM, withIncisorScale } from "./proportions";
import { readGumLineUnder } from "./rowGum";
import type { DesignHistory } from "./useDesignHistory";
import type { useDesignEdits } from "./useDesignEdits";
import type { ScanWork } from "./useScanWork";
import type { Stages } from "./useStages";

type GumReadings = WeakMap<NonNullable<ViewPlan["landmarks"]>, readonly PhotoPoint[]>;

/**
 * The pair of photographs the design is shown on, with the gum line read under a row placed by hand. The reading is
 * kept with the placement that seeded it, so Undo and Redo bring it back with the row.
 */
export function usePairedPhoto(pairedPhoto: PairedPhoto | undefined, plan: ViewPlan) {
  const placedGums = useRef<GumReadings>(new WeakMap());
  const placedGum = plan.landmarks && placedGums.current.get(plan.landmarks);
  const activePair = useMemo(() => {
    const pair = pairedPhoto;
    return pair && placedGum ? { ...pair, gumLine: placedGum } : pair;
  }, [pairedPhoto, placedGum]);
  return { activePair, placedGum, placedGums };
}
export type PairedPhotoState = ReturnType<typeof usePairedPhoto>;

export function usePhotoPicks({ doc, tools, scans, paired, edits, requested, setDisplay, setError }: {
  readonly doc: DesignHistory;
  readonly tools: Stages;
  readonly scans: ScanWork;
  readonly paired: PairedPhotoState;
  readonly edits: ReturnType<typeof useDesignEdits>;
  /** The teeth to design: an arch reference proposes crowns for those of its jaw. */
  readonly requested: readonly number[];
  readonly setDisplay: Dispatch<SetStateAction<Display>>;
  readonly setError: (message: string | null) => void;
}) {
  const { plan, committedPlan, historyNow, push } = doc;
  const { panel, setPanel, tool, finishTool, openTeethPart, setParamGroup, placing, placingNow, updatePlacing, placingFor, setPlacingFor,
    pickingJunction, setPickingJunction, shadePick, setShadePick, archReference, setArchReference } = tools;
  const { scan, scanInView, registration, setShowScan, fitAvailableScan, adjustTargets } = scans;
  const { activePair, placedGum, placedGums } = paired;
  const archPick = useRef(archReference);
  archPick.current = archReference;

  /* -------------------------------------------------------- Place the row */

  const beginPlacing = () => {
    finishTool();
    setError(null);
    setPanel(null);
    setPlacingFor("row");
    updatePlacing([]);
  };
  /** The sides of the person's 11, two presses on the photograph as it was taken, for its real width. */
  const beginMarkingIncisor = () => {
    finishTool();
    setError(null);
    setPanel(null);
    setPlacingFor("incisor");
    updatePlacing([]);
  };
  const cancelPlacing = () => {
    updatePlacing(null);
    setError(null);
    openTeethPart("arrangement");
  };
  const backPlacing = () => {
    const points = placingNow.current;
    if (points?.length) {
      setError(null);
      updatePlacing(points.slice(0, -1));
    }
  };
  async function pickPlace(point: PhotoPoint) {
    const draft = placingNow.current;
    if (placingFor === "incisor") {
      if (!draft || draft.length >= 2) return;
      const points = [...draft, point];
      if (points.length < 2) { updatePlacing(points); return; }
      edits.markIncisor(points);
      cancelPlacing();
      return;
    }
    if (!draft || draft.length >= 3) return;
    const points = [...draft, point];
    if (points.length < 3) { updatePlacing(points); return; }
    const pair = activePair, there = pair && toRetracted(pair, "upper");
    if (!pair || !there) return;
    const before = committedPlan;
    const result = placeRowByPresses(before, pair, points.map(there));
    if (!result) {
      setError("Press the contact of the central incisors, then the tips of the canines on either side of it.");
      return;
    }
    updatePlacing(points);
    if (result.plan === before) { cancelPlacing(); return; }
    const held = before.teeth.filter(t => inTreatmentScope(before, t.fdi) && t.state !== "kept" && !result.placed.has(t.fdi));
    let next = result.plan;
    // Keep the scale of any existing hand work. A fresh retracted row estimates it from the new central.
    if (pair.alone && !scan && !next.scaleCalibrated && !held.some(t => t.origin === "hand" || t.locked || t.pose3d)) {
      next = withIncisorScale(next, DEFAULT_INCISOR_WIDTH_MM);
    }
    // The necks then go onto the gum, read on the photograph where the crowns now stand.
    let gum: readonly PhotoPoint[] | null = null;
    try {
      const shown = projectPairedDesign(next, pair).teeth.filter(t => result.placed.has(t.fdi));
      gum = frontGum(await readGumLineUnder(pair.photo.url, gumSeedsOf(shown)), shown);
      if (gum) {
        next = settlePlacedNecks(next, pair, gum, result.placed);
      }
    } catch { /* the row stays as placed */ }
    // A Back, Cancel or departure during the gum read also abandons its result.
    if (placingNow.current !== points) return;
    if (current(historyNow.current) !== before) { cancelPlacing(); return; }
    updatePlacing(null);
    setError(null);
    // The new reading seats the placed necks. Keep the working photo's existing margin if it also has
    // crowns held in place, so their rendered necks and outline stay as the hand left them.
    const reading = (held.some(t => t.fdi < 30) ? null : gum) ?? placedGum;
    if (next.landmarks && reading) placedGums.current.set(next.landmarks, reading);
    push(next);
    setDisplay(value => ({ ...value, after: true, split: null }));
  }

  /* ------------------------------------------------------- Arch reference */

  function beginArchReference(jaw: "upper" | "lower") {
    const positions = requested.filter(id => isFdi(id) && describeFdi(id).jaw === jaw).map(id => id % 10);
    const extent = ([7, 6, 5, 4, 3] as const).find(position => positions.includes(position)) ?? 3;
    finishTool();
    setPanel(null);
    setShowScan(false);
    setError(null);
    setArchReference({ jaw, extent, points: [] });
  }
  async function pickArchReference(point: PhotoPoint) {
    if (!archReference) return;
    const points = [...archReference.points, point];
    if (points.length < 3) {
      setArchReference({ ...archReference, points });
      return;
    }
    try {
      await loadNaturalLibrary(requested.filter(isCrownFdi));
      if (current(historyNow.current) !== plan || archPick.current !== archReference) return;
      const next = proposeReferencedArch(plan, archReference.jaw, archReference.extent, {
        right: points[0]!, left: points[1]!, incisalMidpoint: points[2]!,
      }, requested);
      push(fitAvailableScan(next));
      setArchReference(null);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Check the arch reference points.");
      setArchReference({ ...archReference, points: [] });
    }
  }

  /* ------------------------------------------------------ Incisal target */

  const cancelJunction = () => { setPickingJunction(false); setPanel("proportions"); };
  const junction = pickingJunction ? plannedIncisalJunction(plan)?.point : null;
  const observed = pickingJunction ? readAestheticObservations(plan) : null;
  const sourceWire = [observed?.facialMidline, observed?.incisalCurve]
    .map(line => line?.map((p, i) => (i ? "L" : "M") + p.x + " " + p.y).join(" ")).filter(Boolean).join(" ");

  /* --------------------------------------------------- Colour from photo */

  const finishShadePick = () => {
    setShadePick(null);
    setParamGroup("colour");
    setPanel("proportions");
  };
  const sampleShade = (shade: ToothShade | null) => {
    if (!shadePick || shadePick.photoUrl !== plan.photo?.url) return;
    // A press beside the teeth takes nothing: the eyedropper stays, its ring on the photo, for the next press.
    if (!shade) return;
    if (shadePick.fdi === null) edits.selectArchShade(shade);
    else edits.selectToothShade(shadePick.fdi, shade, { kind: "single" });
    finishShadePick();
  };

  // A window, the 3D view or a tool opened puts the photo's picks away; a colour pick also goes with the
  // photograph it was asked on.
  useEffect(() => {
    if (panel || scanInView || tool !== "none") {
      setPickingJunction(false);
      setArchReference(null);
    }
    if (panel || scanInView || tool !== "none" || registration.draft || shadePick?.photoUrl !== plan.photo?.url) {
      setShadePick(null);
    }
  }, [panel, scanInView, tool, registration.draft, shadePick?.photoUrl, plan.photo?.url]);

  /** The marks and the press the scene shows for the pick under way; the scan's alignment otherwise. */
  const photoMarks: PhotoRegistration | undefined = placing ? {
    onPick: point => void pickPlace(point),
    marks: placing.map((point, i) => ({ point,
      label: placingFor === "incisor" ? "11" : i === 0 ? "11 21" : point.x < placing[0]!.x ? "13" : "23" })),
  } : pickingJunction ? {
    wire: sourceWire,
    marks: [...(junction ? [{ point: junction, label: "Target" }] : []),
      ...(observed?.dentalSeam ? [{ point: observed.dentalSeam, label: "Source" }] : [])],
    onPick: point => {
      const next = adjustTargets(source => useIncisalJunction(source, point));
      if (!next) { setError("Choose a target inside the smile span."); return; }
      push(next);
      setPickingJunction(false);
      setPanel("proportions");
    },
  } : archReference ? {
    onPick: pickArchReference,
    marks: archReference.points.map((point, i) => ({ point, label: i === 0 ? "R" : "L" })),
  } : registration.registration;

  return {
    beginPlacing, beginMarkingIncisor, cancelPlacing, backPlacing, beginArchReference, cancelJunction, finishShadePick, sampleShade, photoMarks,
  };
}
export type PhotoPicks = ReturnType<typeof usePhotoPicks>;

/**
 * The part of a gum line read under a placed row that stands over the six front teeth. Behind the canines
 * the arch turns away and a frontal photograph shows the premolars' margin edge-on: read there, the line
 * jumps and a premolar's neck follows the jump. Their necks stay where the row put them.
 */
function frontGum(line: readonly PhotoPoint[] | null, teeth: readonly ToothDesign[]): PhotoPoint[] | null {
  const front = teeth.filter((t) => t.fdi % 10 <= 3).flatMap((t) => t.outline.map((p) => p.x));
  if (!line || !front.length) return null;
  const x0 = Math.min(...front), x1 = Math.max(...front);
  const kept = line.filter((p) => p.x >= x0 && p.x <= x1);
  return kept.length >= 8 ? kept : null;
}
