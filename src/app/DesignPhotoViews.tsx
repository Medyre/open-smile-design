import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowsInSimple, ArrowsOutSimple } from "@phosphor-icons/react";
import { Tooltip } from "../ui/controls";
import type { PhotoRegistration, SceneProps, ViewPlan } from "../core/view";
import { Scene } from "../scene/Scene";
import { commitPairedCrowns, projectPairedDesign, toPortrait, toRetracted, type PairedPhoto } from "../scene/pairedDesign";
import "./designPhotoViews.css";

type Mode = "portrait" | "both" | "retracted";
export type PhotoSource = "portrait" | "retracted";

/** The photograph a stage works on: the face and the lips on the portrait, the teeth, the gingiva and the colour on the retracted one. */
export type DesignStage = "face" | "lips" | "teeth" | "gingiva" | "colour";
const STAGE_PHOTO: Record<DesignStage, PhotoSource> = { face: "portrait", lips: "portrait", teeth: "retracted", gingiva: "retracted", colour: "retracted" };

export function DesignPhotoViews({ dock, pair, pickJaw = "upper", onAlign, suspended, stage = null, onPortraitShown, placingRow, gingivaPreview, photoGum, ...scene }: SceneProps & {
  dock: HTMLDivElement | null;
  pair?: PairedPhoto; pickJaw?: "upper" | "lower"; onAlign: (jaw: "upper" | "lower") => void; suspended: boolean;
  /** The stage that is open; its photograph takes the room and the other stands as a thumbnail. */
  stage?: DesignStage | null;
  /** Whether the portrait is on screen: the facial references are drawn on it alone. */
  onPortraitShown?: (shown: boolean) => void;
  /** Read-only edge markers in the upper row's working photograph. */
  gingivaPreview?: PhotoRegistration["marks"];
  photoGum?: Readonly<Record<PhotoSource, SceneProps["photoGumCurves"]>>;
}) {
  const [mode, setMode] = useState<Mode>("both");
  // The hand's swap holds while its stage stays open; another stage, or none, starts from the stage's own photograph.
  const [swap, setSwap] = useState<{ stage: DesignStage | null; swapped: boolean }>({ stage, swapped: false });
  if (swap.stage !== stage) setSwap({ stage, swapped: false });
  const swapped = swap.stage === stage && swap.swapped;
  // The whole-face thumbnail on the left rail is about the portrait: asked for the face while the retracted
  // photo has the room, the portrait comes forward.
  const [framing, setFraming] = useState(scene.framing);
  if (framing !== scene.framing) {
    setFraming(scene.framing);
    if (scene.framing === "face" && stage && (STAGE_PHOTO[stage] === "retracted") !== swapped) setSwap({ stage, swapped: !swapped });
  }
  const [portraitDraft, setPortraitDraft] = useState<ViewPlan | null>(null);
  const [retractedDraft, setRetractedDraft] = useState<ViewPlan | null>(null);
  const projected = useMemo(() => pair ? projectPairedDesign(scene.plan, pair) : null, [scene.plan, pair]);
  const projectedDraft = useMemo(() => pair && portraitDraft ? projectPairedDesign(portraitDraft, pair) : null, [portraitDraft, pair]);
  const canonicalDraft = useMemo(() => pair && projected && retractedDraft
    ? commitPairedCrowns(scene.plan, projected, retractedDraft, pair) : null, [pair, projected, scene.plan, retractedDraft]);
  const commit = useCallback((next: ViewPlan) => {
    if (projected && pair) {
      const update = commitPairedCrowns(scene.plan, projected, next, pair);
      if (update !== scene.plan) scene.onPlanChange(update);
    }
  }, [pair, projected, scene.plan, scene.onPlanChange]);
  const pickingShade = !!scene.onPickPhotoShade;
  const portraitTool = scene.tool === "lines" || scene.tool === "mouth";
  // A stage works on one photograph: it takes the room and the other waits as a thumbnail. The references and the
  // lips are drawn on the portrait only, so while they are edited the portrait is the one shown.
  const previewSource: PhotoSource | null = gingivaPreview ? (pair?.upper ? "retracted" : "portrait") : null;
  const staged: PhotoSource | null = previewSource ?? (placingRow ? "retracted" : !stage ? null : portraitTool ? "portrait"
    : swapped ? (STAGE_PHOTO[stage] === "portrait" ? "retracted" : "portrait") : STAGE_PHOTO[stage]);
  // A project designed on its retracted photograph alone has one photograph: it has the room in every stage.
  const solo = !!pair?.alone;
  const shown: Mode = solo ? "retracted" : staged ?? (portraitTool && mode === "retracted" ? "both" : mode);
  const paired = !!pair && !!projected && !suspended;
  const portraitOnScreen = !paired || shown !== "retracted";
  useEffect(() => { onPortraitShown?.(portraitOnScreen); }, [portraitOnScreen, onPortraitShown]);
  const previewMarks = gingivaPreview ? { marks: gingivaPreview } : undefined;
  if (!pair || !projected || suspended) return <Scene {...scene} photoGumCurves={photoGum?.portrait} registration={previewMarks ?? scene.registration} focusPhotoShadePicker={pickingShade} />;
  const portraitVisible = shown !== "retracted", retractedVisible = shown !== "portrait";
  const forward = toPortrait(pair, pickJaw), inverse = toRetracted(pair, pickJaw);
  let registration: PhotoRegistration | undefined;
  if (forward && inverse && scene.registration?.onPick) {
    const pick = scene.registration.onPick;
    registration = {
      onPick: point => pick(forward(point)),
      marks: scene.registration.marks?.map(mark => ({ ...mark, point: inverse(mark.point) })),
    };
  }
  const missingLower = !pair.lower && scene.plan.treatmentFdis?.some(id => id >= 31 && id <= 48);
  // Two photographs side by side; a corner of each opens it alone and brings the pair back. No words: the photographs say which is which.
  const alone = (view: "portrait" | "retracted") => {
    const on = shown === view;
    const name = view === "portrait" ? "Portrait" : "Retracted";
    return <Tooltip label={on ? "Both photos" : `${name} alone`} side="left"
      hint={on ? "Show the portrait and the retracted photo side by side again" : `Give the whole scene to the ${view === "portrait" ? "portrait" : "retracted photo"}`}>
      <button type="button" className="sd-pane-alone" aria-label={on ? "Both photos" : `${name} alone`}
        aria-pressed={on} disabled={view === "retracted" && portraitTool} onClick={() => setMode(on ? "both" : view)}>
        {on ? <ArrowsInSimple aria-hidden="true" /> : <ArrowsOutSimple aria-hidden="true" />}
      </button>
    </Tooltip>;
  };
  const other: PhotoSource | null = solo || placingRow || previewSource ? null : staged && !portraitTool ? (staged === "portrait" ? "retracted" : "portrait") : null;
  const thumb = other && <Tooltip label={other === "portrait" ? "Portrait" : "Retracted photo"} side="right"
    hint={`Work on the ${other === "portrait" ? "portrait" : "retracted photo"} in place of the photo on screen`}>
    <button type="button" className="sd-pane-thumb" data-photo={other}
      data-mirror={scene.display.mirror || undefined}
      aria-label={other === "portrait" ? "Portrait" : "Retracted photo"}
      onClick={() => setSwap({ stage, swapped: !swapped })}>
      <img src={other === "portrait" ? scene.plan.photo?.url : pair.photo.url} alt="" draggable={false} />
    </button>
  </Tooltip>;
  return <div className="sd-paired-workspace" data-staged={solo ? "retracted" : staged ?? undefined}>
    <div className="sd-paired-panes" data-mode={shown}>
      <div className="sd-photo-pane" data-hidden={!portraitVisible || undefined} inert={!portraitVisible}>
        <Scene {...scene} plan={canonicalDraft ?? scene.plan} asleep={!portraitVisible} focusPhotoShadePicker={pickingShade && portraitVisible} onDraftChange={setPortraitDraft}
          photoGumCurves={photoGum?.portrait}
          registration={previewSource === "portrait" ? previewMarks : scene.registration} />
        {!staged && alone("portrait")}
      </div>
      <div className="sd-photo-pane" data-hidden={!retractedVisible || undefined} inert={!retractedVisible}>
        <Scene {...scene} asleep={!retractedVisible} photoLabel={pickingShade ? "Retracted source photo" : "Retracted design photo"} plan={projectedDraft ?? projected}
          focusPhotoShadePicker={pickingShade && !portraitVisible} placingRow={placingRow}
          tool={scene.tool === "teeth" ? "teeth" : "none"} exposedDentition
          contourPreview={scene.contourPreview} waxupLayer={undefined}
          photoGumCurves={photoGum?.retracted}
          registration={previewSource === "retracted" ? previewMarks : registration} display={{ ...scene.display, lines: false }}
          onDraftChange={setRetractedDraft} onPlanChange={commit} />
        {!staged && !solo && alone("retracted")}
        {!solo && (!pair.upper || missingLower) && <Tooltip side="top"
          hint={pair.upper ? "Match the lower teeth of the two photos so that lower teeth can be designed" : "Match the portrait and the retracted photo so that the design stands on both"}>
          <button className="sd-match-jaw" type="button"
            onClick={() => onAlign(pair.upper ? "lower" : "upper")}>{pair.upper ? "Match lower teeth" : "Match photos"}</button>
        </Tooltip>}
      </div>
    </div>
    {thumb && dock && createPortal(thumb, dock)}
  </div>;
}
