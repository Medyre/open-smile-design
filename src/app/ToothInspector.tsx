import type { ToothDesign } from "../core/view";
import type { CrownPlacementEdit } from "../placement";
import { generatesCrown, HAND_POSE_LIMITS } from "../scene/crownShape";
import type { ToothField, ToothMeasures } from "../scene/toothFields";
import { Button, DetailedSettings, DirectionSign, Slider, Tooltip } from "../ui/controls";
import { CrownPoseFields } from "./CrownPoseFields";

type Props = {
  readonly onToggleLock: () => void;
  readonly tooth: ToothDesign;
  readonly canPlace: boolean;
  readonly hasLinkedCamera: boolean;
  /** A tooth kept as it is (a design of an earlier version): designed again. */
  readonly onDesign: () => void;
  /** The tooth's typed values and what they are now. */
  readonly measures: ToothMeasures;
  readonly onField: (field: ToothField, value: number) => void;
  /** The tooth's form and pose as the program proposes them in the place it stands: nothing pulled, no turn by hand. */
  readonly onProposal: () => void;
  readonly onChooseScanDepth: () => void;
  readonly onEditPlaced: (edit: CrownPlacementEdit) => void;
  /** The tooth's values as the program last proposed them (its notches), when it was ever proposed. */
  readonly proposed?: ToothMeasures;
};

/**
 * Teeth › Tooth: what the hand does not do on the photograph. At once the tilt (a number to make 11 and 21 match);
 * under Detailed settings its lock, its turn about the long axis and its inclination to the lip, and the way back to
 * the proposal. Its size and shape are taken on the photo; which teeth an edit reaches is Single | Pair over the scene.
 */
export function ToothInspector({
  tooth, onToggleLock, canPlace, hasLinkedCamera, onDesign, measures, onField, onProposal, onChooseScanDepth, onEditPlaced, proposed,
}: Props) {
  if (tooth.state === "kept") {
    return (
      <div className="sd-tooth-inspector">
        <Button hint="Draw a new crown for this tooth in place of the one in the photo" onPress={onDesign}>Design this tooth</Button>
      </div>
    );
  }
  const tiltSpan = Math.max(15, Math.ceil(Math.abs(measures.tilt)));
  return (
    <div className="sd-tooth-inspector">
      <fieldset className="sd-tooth-values" aria-label="Tooth values" disabled={tooth.locked}>
        <Slider label="Tilt" hint="Lean the tooth's long axis to one side or the other" unit="°" step={1} centred proposed={proposed ? Math.round(proposed.tilt) : 0}
          min={-tiltSpan} max={tiltSpan}
          value={Math.round(measures.tilt)} ends={[<DirectionSign key="a" to="ccw" />, <DirectionSign key="b" to="cw" />]}
          onCommit={(v) => onField("tilt", v)} />
      </fieldset>

      {/* A locked tooth has nothing to slide: its Detailed settings stand open on what holds it. */}
      <DetailedSettings open={!!tooth.locked}>
        <div className="sd-tooth-top-row">
          <Tooltip hint={tooth.locked ? "Let this tooth be changed again" : "Keep this tooth as it is while the rest of the design changes"} side="top">
            <button type="button" className="sd-step-chip" aria-label={`Lock tooth ${tooth.fdi}`} aria-pressed={!!tooth.locked} onClick={onToggleLock}>
              {tooth.locked ? "Locked" : "Lock"}
            </button>
          </Tooltip>
        </div>
        {generatesCrown(tooth.fdi) && !tooth.pose3d && (
          <fieldset className="sd-tooth-values" aria-label="Tooth orientation" disabled={tooth.locked}>
            <Slider label="Turn about long axis" hint="Turn the tooth about its long axis, so that one side comes forward" unit="°" step={2} centred proposed={0}
              min={-HAND_POSE_LIMITS.turnDeg} max={HAND_POSE_LIMITS.turnDeg} value={Math.round(measures.turn)}
              onCommit={(v) => onField("turn", v)} />
            <Slider label="Labial inclination" hint="Lean the tooth's edge toward the lip or toward the tongue" unit="°" step={2} centred proposed={0}
              min={-HAND_POSE_LIMITS.torqueDeg} max={HAND_POSE_LIMITS.torqueDeg} value={Math.round(measures.torque)}
              onCommit={(v) => onField("torque", v)} />
          </fieldset>
        )}
        <Button disabled={tooth.locked} hint="Give this tooth back the form and pose the program proposed for it" onPress={onProposal}>Back to proposal</Button>
        {!tooth.locked && canPlace && <Button hint="Press on the scan to set how deep this crown stands" onPress={onChooseScanDepth}>Choose scan depth</Button>}
        {!tooth.locked && hasLinkedCamera && <CrownPoseFields tooth={tooth} onChange={onEditPlaced} />}
      </DetailedSettings>
    </div>
  );
}
