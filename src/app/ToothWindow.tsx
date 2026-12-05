/**
 * Teeth › Tooth: the window of the chosen tooth, under the Teeth stage's strip. Its body is `ToothInspector`; here it
 * is joined to the editor (`useEditor`).
 */
import type { ReactNode } from "react";
import type { ToothDesign, ViewPlan } from "../core/view";
import { proposalForm, toothMeasures } from "../scene/toothFields";
import { Window } from "../ui/controls";
import { useEditor } from "./editor";
import type { History } from "./history";
import { ToothInspector } from "./ToothInspector";

/** The tooth as the program last proposed it: the latest step in which no hand had changed it. */
function lastProposed(history: History, fdi: number) {
  for (let i = history.index; i >= 0; i--) {
    const step: ViewPlan = history.entries[i]!;
    const was = step.teeth.find((t) => t.fdi === fdi);
    if (was && was.origin !== "hand" && was.outline.length > 2) return toothMeasures(step, was);
  }
  return undefined;
}

export function ToothWindow({ tooth, strip, onScan, canPlace, onChooseScanDepth }: {
  readonly tooth: ToothDesign;
  /** The Teeth stage's strip at the head of the window. */
  readonly strip: ReactNode;
  /** The 3D view of the scan is shown. */
  readonly onScan: boolean;
  /** The tooth can be placed on a scan of its jaw. */
  readonly canPlace: boolean;
  readonly onChooseScanDepth: () => void;
}) {
  const { plan, history, shapeScope, setPanel, linkedCamera, edits } = useEditor();
  return (
    <Window label={`Tooth ${tooth.fdi} settings`} title={`Teeth · ${tooth.fdi}`}
      className={onScan ? "sd-tooth-window" : "sd-tooth-window sd-photo-tooth-window"} stay onClose={() => setPanel(null)}>
      {strip}
      <ToothInspector
        tooth={tooth}
        onToggleLock={() => edits.updateTooth(tooth.fdi, { locked: !tooth.locked })}
        canPlace={canPlace}
        hasLinkedCamera={!!linkedCamera}
        onDesign={() => edits.updateTooth(tooth.fdi, { state: "designed" })}
        measures={toothMeasures(plan, tooth)}
        onField={(field, value) => edits.setToothValue(tooth, field, value)}
        onProposal={() => edits.editToothBy((working) => proposalForm(working, tooth.fdi, shapeScope))}
        onChooseScanDepth={onChooseScanDepth}
        onEditPlaced={(edit) => edits.editPlacedTooth(tooth.fdi, edit)}
        proposed={lastProposed(history, tooth.fdi)}
      />
    </Window>
  );
}
