import type { ToothDesign } from "../core/view";
import { isUserCrownFormId } from "../library";
import { userCrownPreview } from "../library/runtimeCatalogue";
import { readCrownPose, type CrownPlacementEdit } from "../placement";
import { CROWN_PARAMETER_RANGES, createCrownFormFromRecord, isCrownFdi } from "../teeth";
import { NumberField } from "../ui/controls";

const AXES = ["x", "y", "z"] as const;
const SIZES = [
  { key: "widthMm", label: "Width" },
  { key: "lengthMm", label: "Length" },
  { key: "depthMm", label: "Depth" },
] as const;

export function CrownPoseFields({ tooth, onChange }: { readonly tooth: ToothDesign; readonly onChange: (edit: CrownPlacementEdit) => void }) {
  if (!tooth.pose3d || !tooth.form || !isCrownFdi(tooth.fdi)) return null;
  const imported = isUserCrownFormId(tooth.form.id);
  const form = imported ? userCrownPreview(tooth.fdi, tooth.form) : createCrownFormFromRecord(tooth.fdi, tooth.form);
  if (!form) return null;
  const pose = readCrownPose(tooth.pose3d);
  return (
    <>
      <div className="sd-crown-fields" role="group" aria-label="Size">
        {SIZES.map(({ key, label }) => (
          <NumberField key={key} label={label} value={form.parameters[key]}
            min={imported ? 0.1 : CROWN_PARAMETER_RANGES[key][0]} max={imported ? 60 : CROWN_PARAMETER_RANGES[key][1]} step={0.1}
            onCommit={(value) => onChange({ parameters: { [key]: value } })} />
        ))}
      </div>
      <div className="sd-crown-fields" role="group" aria-label="Position in scan">
        {AXES.map((axis) => (
          <NumberField key={axis} label={`Source ${axis.toUpperCase()}`} value={pose.translationMm[axis]}
            min={pose.translationMm[axis] - 100} max={pose.translationMm[axis] + 100} step={0.1} decimals={2}
            onCommit={(value) => onChange({ sourcePose: { translationMm: { ...pose.translationMm, [axis]: value } } })} />
        ))}
      </div>
      <div className="sd-crown-fields" role="group" aria-label="Rotation in scan">
        {AXES.map((axis) => (
          <NumberField key={axis} label={`Rotation ${axis.toUpperCase()}`} value={pose.rotationDeg[axis]}
            min={-180} max={180} step={1} unit="°"
            onCommit={(value) => onChange({ sourcePose: { rotationDeg: { ...pose.rotationDeg, [axis]: value } } })} />
        ))}
      </div>
    </>
  );
}
