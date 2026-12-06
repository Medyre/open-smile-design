/**
 * The right rail: the stages in the order a smile is analysed (Face, Lips, Teeth, Gingiva, Colour; a retracted
 * photograph alone has no face and no lips), and behind `?scans` the tools of the 3D work (Align, Tooth, Library,
 * Place). Apart from the editor because it is one rail of the page; the stages themselves are `useStages`.
 */
import type { ReactNode } from "react";
import type { ViewPlan } from "../core/view";
import { IconButton, Rail } from "../ui/controls";
import { DentalSymbol, FaceLinesIcon, MouthIcon, ToothIcon } from "../ui/icons";
import type { ScanWork } from "./useScanWork";
import type { Stage, Stages } from "./useStages";
import type { ToothSelection } from "./useToothSelection";

/** Each stage opens its window beside the photo and puts its own handles on it. */
export const STAGES: readonly { stage: Stage; label: string; hint: string; icon: ReactNode }[] = [
  { stage: "face", label: "Face", hint: "Set the facial midline and the lines across the face that the design follows", icon: <FaceLinesIcon /> },
  { stage: "lips", label: "Lips", hint: "Correct the outline of the lips, which the teeth are drawn inside", icon: <MouthIcon /> },
  { stage: "teeth", label: "Teeth", hint: "Choose, arrange and shape the designed teeth", icon: <ToothIcon /> },
  { stage: "gingiva", label: "Gingiva", hint: "Set the gum line and the zenith of each tooth", icon: <DentalSymbol name="gingiva" /> },
  { stage: "colour", label: "Colour", hint: "Choose the colour of the teeth and how light plays in them", icon: <DentalSymbol name="color" /> },
];

export function ToolsRail({ plan, alone, tools, scans, selection, startRegistration }: {
  readonly plan: ViewPlan;
  /** The design stands on a retracted photograph alone. */
  readonly alone: boolean;
  readonly tools: Stages;
  readonly scans: ScanWork;
  readonly selection: ToothSelection;
  readonly startRegistration: () => void;
}) {
  const { stage, panel, setPanel, anchoringTooth, pressStage, finishTool } = tools;
  const { scan, scanInView, showWaxup, registration, waxupReview, canPlace, placeDesign } = scans;
  const hasPhoto = plan.photo !== null;
  return (
    <Rail side="right" label="Tools" className="sd-tools">
      {STAGES.filter((item) => !alone || (item.stage !== "face" && item.stage !== "lips")).map((item) => (
        <IconButton
          key={item.stage}
          label={item.label} hint={item.hint} caption={item.label}
          side="left"
          icon={item.icon}
          active={stage === item.stage}
          disabled={!!registration.draft || (item.stage === "teeth"
            ? scanInView || (showWaxup && hasPhoto)
            : !hasPhoto || scanInView)}
          onPress={() => pressStage(item.stage)}
        />
      ))}
      {scan && hasPhoto && !waxupReview.draft && (
        <IconButton
          label="Align photo and scan" caption="Align" hint="Lay the 3D scan over the photo by matching points on both"
          side="left"
          icon={<DentalSymbol name="align" />}
          active={!!registration.draft || panel === "alignment"}
          onPress={() => {
            if (registration.draft) registration.cancel();
            else if (registration.accepted) setPanel("alignment");
            else startRegistration();
          }}
        />
      )}
      {scanInView && selection.activeTooth && !showWaxup && canPlace && !registration.draft && (
        <IconButton label="Tooth settings" caption="Tooth" hint="Change the chosen tooth on the scan" side="left" icon={<DentalSymbol name="tooth-settings" />}
          active={panel === "tooth"} onPress={() => setPanel(panel === "tooth" ? null : "tooth")} />
      )}
      {scanInView && !registration.draft && anchoringTooth === null && (
        <IconButton label="Crown library" caption="Library" hint="Choose the set of crowns the design is made from" side="left" icon={<DentalSymbol name="library" />}
          active={panel === "library"} onPress={() => { finishTool(); setPanel(panel === "library" ? null : "library"); }} />
      )}
      {canPlace && plan.teeth.some((tooth) => tooth.state !== "kept" && !tooth.pose3d) && (
        <IconButton label="Place crowns on scan" caption="Place" hint="Stand the designed crowns on the 3D scan" side="left" icon={<DentalSymbol name="place" />} onPress={placeDesign} />
      )}
    </Rail>
  );
}
