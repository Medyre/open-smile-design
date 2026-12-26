/**
 * The window of a stage's parameters (Teeth › Arrange and Form, Gingiva, Colour, Face): `DesignParameters` joined to
 * the editor (`useEditor`). What only the editor knows (the stage, the chosen tooth, the photograph on screen, the
 * tools that work on the photo) comes as props.
 */
import type { ReactNode } from "react";
import { inTreatmentScope, type ToothDesign } from "../core/view";
import { NATURAL_SETS } from "../library";
import { reproposeFromGuides } from "../scene";
import { crownCollectionOf, naturalSetOfPlan } from "../scene/designCrowns";
import { resolveEditTargets } from "../scene/editScope";
import { gingivalModeOf, hasObservedGingivalMargins } from "../scene/fitGingivalMargins";
import { readSurfaceCharacter } from "../teeth";
import { Button, Window } from "../ui/controls";
import { ArrangeFields, FaceTargetFields } from "./AestheticTargetFields";
import { DesignParameters, type ParameterGroup } from "./DesignParameters";
import { FormFields } from "./FormFields";
import { useEditor } from "./editor";
import { calibratedIncisorWidth, knowsOwnIncisor } from "./proportions";
import type { GingivalPreview } from "./useDesignEdits";
import { gingivalPatternOf, rowFromGuides } from "./windowValues";

export function ParametersWindow(props: {
  readonly portraitShown: boolean;
  readonly title: string | undefined;
  readonly group: ParameterGroup;
  readonly onGroup: (group: ParameterGroup) => void;
  /** The Teeth stage's strip, at the head of Arrange and Form. */
  readonly strip: ReactNode;
  /** The chosen tooth, if any; the teeth of the treatment scope. */
  readonly tooth: ToothDesign | undefined;
  readonly teeth: readonly ToothDesign[];
  readonly shadeOnlyTooth: boolean;
  readonly onShadeOnlyTooth: (only: boolean) => void;
  /** Form: a change made to the chosen tooth (with its reach) rather than to the row. */
  readonly formOnlyTooth: boolean;
  readonly onFormOnlyTooth: (only: boolean) => void;
  /** Colour: the eyedropper on the photograph, for the whole row (null) or one tooth. */
  readonly onPickShade: (fdi: number | null) => void;
  /** Gingiva: the gum line edited on the photograph. */
  readonly onEditGumOnPhoto: () => void;
  /** Gingiva: a tooth chosen on the photograph whose zenith can be nudged, and which photograph shows it. */
  readonly gumTooth: { readonly fdi: number; readonly source: "retracted" | "portrait" } | null;
  readonly gumPreview: GingivalPreview | null;
  /** Gingiva: the photograph's own gum margin drawn over the design. */
  readonly photoMargin: { readonly shown: boolean; readonly toggle: () => void } | undefined;
  /** Arrange: the row placed by three presses on the retracted photograph. */
  readonly onPlaceRow: (() => void) | undefined;
  /** Arrange: the centrals' edge marked on the photograph (a design with facial guides and no retracted photograph). */
  readonly onMarkTarget: () => void;
  /** Arrange: the sides of the person's 11 pressed on the photograph, for its real width. */
  readonly onMarkIncisor: (() => void) | undefined;
}) {
  const { plan, committedPlan, push, setPanel, setMorphPreview, setGingivalPreview, activePair, edits, shapeScope } = useEditor();
  const { tooth, teeth, group, gumPreview } = props;
  const activeFdi = tooth && tooth.state !== "kept" && !tooth.locked ? tooth.fdi : null;
  const groupFdis = shapeScope.kind === "group" && shapeScope.fdis.length >= 2 ? shapeScope.fdis : null;
  const upper = committedPlan.teeth.filter((t) => t.fdi < 30 && t.state !== "kept" && inTreatmentScope(committedPlan, t.fdi));
  const canApplyPattern = upper.some((t) => t.fdi % 10 === 1) && upper.some((t) => t.fdi % 10 > 1 && !t.locked);
  const firstDesigned = plan.teeth.find((t) => t.state !== "kept");
  const guided = rowFromGuides(committedPlan);
  const refreshed = group === "arrangement" && guided ? reproposeFromGuides(plan) : plan;
  return (
    <Window label="Design parameters" className={group === "gingiva" ? "sd-aesthetic-window sd-gingiva-window" : "sd-aesthetic-window"} stay
      onEscape={gumPreview ? () => setGingivalPreview(null) : undefined}
      title={props.title} onClose={() => { setMorphPreview(null); setPanel(null); }}>
      {(group === "arrangement" || group === "form") && props.strip}
      <DesignParameters
        shadePhoto={activePair && (activePair.alone || !props.portraitShown) ? activePair.photo : plan.photo}
        plan={plan}
        group={group}
        onGroup={props.onGroup}
        onEditOnPhoto={props.onEditGumOnPhoto}
        libraryName={NATURAL_SETS.find((set) => set.id === naturalSetOfPlan(plan))?.title ?? crownCollectionOf(plan)?.name ?? "Own library"}
        onOpenLibrary={() => setPanel("library")}
        surface={readSurfaceCharacter(firstDesigned?.form?.params, plan.crownFamily)}
        toothSurface={tooth ? readSurfaceCharacter(tooth.form?.params, plan.crownFamily) : undefined}
        onScaleLength={edits.adjustArchLength}
        onScaleWidth={edits.adjustArchWidth}
        onSurface={edits.selectSurface}
        activeFdi={activeFdi}
        shadeOnlyTooth={props.shadeOnlyTooth}
        onShadeOnlyTooth={props.onShadeOnlyTooth}
        onShade={(shade, onlyFdi) => onlyFdi === null ? edits.selectArchShade(shade) : edits.selectToothShade(onlyFdi, shade)}
        onPickShade={plan.photo && teeth.some((t) => t.state !== "kept" && !t.locked) ? props.onPickShade : undefined}
        gingiva={group === "gingiva" ? {
          mode: gingivalModeOf(committedPlan),
          pattern: gingivalPatternOf(committedPlan),
          onMode: hasObservedGingivalMargins(activePair) ? edits.setGumMode : undefined,
          onPattern: canApplyPattern ? edits.chooseGingivalArchitecture : undefined,
          reference: props.photoMargin,
          tooth: props.gumTooth ? edits.gumToothNudges(props.gumTooth.fdi, props.gumTooth.source) : undefined,
          preview: gumPreview ? {
            pattern: gumPreview.pattern,
            teeth: gumPreview.marks.map((mark) => mark.label),
            apply: () => edits.applyGingivalEdit(gumPreview.base, gumPreview.edited),
            cancel: () => setGingivalPreview(null),
          } : undefined,
        } : undefined}
        face={<FaceTargetFields plan={plan} onApply={edits.applyTargets} />}
        form={group === "form" && (
          <FormFields plan={committedPlan} activeFdi={activeFdi} groupFdis={groupFdis}
            onlyTooth={props.formOnlyTooth} onOnlyTooth={props.onFormOnlyTooth}
            toothTargets={activeFdi !== null ? resolveEditTargets(committedPlan, activeFdi, shapeScope).affected : []}
            surface={readSurfaceCharacter((props.formOnlyTooth && tooth ? tooth : firstDesigned)?.form?.params, plan.crownFamily)}
            onSurface={(patch, onlyFdi, preview) => edits.selectSurface(patch, onlyFdi, preview)}
            onMorph={edits.morphEach} onShape={edits.chooseShape} />
        )}
        arrangement={
          <ArrangeFields plan={plan} onApply={edits.applyTargets}
            onPreview={edits.previewTargets}
            onRowSize={edits.setRowSize}
            // One way to lay the row on the photo: three presses on a retracted photograph, else the centrals' edge.
            onPlaceRow={props.onPlaceRow ?? (guided && teeth.some((t) => t.fdi < 30 && t.fdi % 10 <= 5 && t.state !== "kept") ? props.onMarkTarget : undefined)}
            placeRowHint={props.onPlaceRow ? undefined : "Press where 11 and 21 should meet at their edge to stand the row there"}
            calibration={plan.photo && (props.onMarkIncisor || knowsOwnIncisor(committedPlan, activePair)) ? {
              mm: calibratedIncisorWidth(committedPlan, activePair), onCommit: edits.calibrate,
              known: knowsOwnIncisor(committedPlan, activePair), onMark: props.onMarkIncisor,
            } : undefined}
            detailed={guided ? (
              <Button disabled={refreshed === plan} hint="Make a new proposal from the facial references, keeping the edits made by hand"
                onPress={() => { push(refreshed); setPanel(null); }}>
                Propose again, keeping hand edits
              </Button>
            ) : undefined} />
        }
      />
    </Window>
  );
}
