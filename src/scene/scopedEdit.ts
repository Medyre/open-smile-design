import type { ImportedPhoto } from "../app/photo";
import {
  backProjectPhotoToSource, IDENTITY_4, invertMatrix4, multiplyMatrix4, transformPoint2, transformPoint3,
  type Matrix4, type PhotoCamera, type Point3,
} from "../core/frames";
import type { EditScope, ViewPlan } from "../core/view";
import type { CrownPlacementEdit } from "../placement";
import { applyPoseEdit, readCrownPose, type CrownPose } from "../placement/pose";
import type { CrownParameters } from "../teeth";
import { changePlacedCrown, readToothMorph } from "./designCrowns";
import { midlineAxis } from "./edit";
import { resolveEditTargets } from "./editScope";

export type { EditScope } from "../core/view";
export { applyScopedEdit, resolveEditTargets, isEditLocked } from "./editScope";

function rotationOf(m: Matrix4): Matrix4 {
  return [m[0], m[1], m[2], 0, m[4], m[5], m[6], 0, m[8], m[9], m[10], 0, 0, 0, 0, 1];
}

/** Reflection of a source-frame vector across the midline and camera-depth axes.
 * The face may be canted, the photo EXIF-rotated and the scan arbitrarily oriented. */
function sourceReflection(plan: ViewPlan, camera: PhotoCamera): Matrix4 {
  const photo = plan.photo as ImportedPhoto;
  const raw = photo.upright["photo<-upright"];
  const axis = midlineAxis(plan);
  const a = backProjectPhotoToSource(camera, transformPoint2(raw, { x: 0, y: 0 }), 1);
  const b = backProjectPhotoToSource(camera, transformPoint2(raw, axis), 1);
  const u = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
  const m = invertMatrix4(camera.extrinsics["camera<-source"]);
  const n = { x: u.y * m[10] - u.z * m[6], y: u.z * m[2] - u.x * m[10], z: u.x * m[6] - u.y * m[2] };
  const length = Math.hypot(n.x, n.y, n.z);
  if (!(length > 0)) throw new RangeError("The facial reflection plane is undefined");
  const x = n.x / length, y = n.y / length, z = n.z / length;
  return [1-2*x*x, -2*x*y, -2*x*z, 0, -2*y*x, 1-2*y*y, -2*y*z, 0, -2*z*x, -2*z*y, 1-2*z*z, 0, 0, 0, 0, 1];
}

/** Transport only the active change to a second crown; keep its own starting pose. */
function transportedPose(before: CrownPose, after: CrownPose, target: CrownPose, reflection: Matrix4) {
  const a = before["source<-tooth"], b = after["source<-tooth"], t = target["source<-tooth"];
  const rotationDelta = multiplyMatrix4(rotationOf(b), invertMatrix4(rotationOf(a)));
  const mirrored = multiplyMatrix4(reflection, multiplyMatrix4(rotationDelta, reflection));
  const rotation = multiplyMatrix4(mirrored, rotationOf(t));
  const d = transformPoint3(reflection, { x: b[3] - a[3], y: b[7] - a[7], z: b[11] - a[11] });
  const translationMm: Point3 = { x: t[3] + d.x, y: t[7] + d.y, z: t[11] + d.z };
  return { translationMm, rotationDeg: readCrownPose({ "source<-tooth": rotation }).rotationDeg };
}

/** A failed projection or unsupported placement rolls back the whole action. */
export function changeScopedPlacedCrown(
  plan: ViewPlan, fdi: number, scope: EditScope, camera: PhotoCamera, edit: CrownPlacementEdit,
): ViewPlan | null {
  const { affected } = resolveEditTargets(plan, fdi, scope);
  if (!affected.length) return plan;
  const active = plan.teeth.find(tooth => tooth.fdi === fdi);
  if (!active?.pose3d || !active.form || !plan.photo || !("upright" in plan.photo)) return null;
  try {
    const poseEdit = edit.sourcePose || edit.translationMm || edit.rotationDeg;
    const after = applyPoseEdit(active.pose3d, edit.sourcePose, edit.translationMm, edit.rotationDeg);
    const mirror = scope.kind === "pair" && affected.length > 1 && poseEdit ? sourceReflection(plan, camera) : IDENTITY_4;
    const base = edit.parameters && readToothMorph(active, plan.crownFamily)?.parameters;
    let working = plan;
    for (const targetFdi of affected) {
      let targetEdit = edit;
      if (targetFdi !== fdi) {
        const target = plan.teeth.find(t => t.fdi === targetFdi);
        if (!target?.pose3d || !target.form) return null;
        let parameters: Partial<CrownParameters> | undefined;
        if (edit.parameters && base) {
          const current = readToothMorph(target, plan.crownFamily)?.parameters;
          if (!current) return null;
          parameters = Object.fromEntries(Object.entries(edit.parameters).map(([key, requested]) => {
            const field = key as keyof CrownParameters;
            const now = current[field], from = base[field];
            return [key, now !== undefined && from !== undefined && requested !== undefined ? now + (requested - from) : requested];
          }));
        }
        targetEdit = {
          ...(edit.family && { family: edit.family }),
          ...(parameters && { parameters }),
          ...(poseEdit && { sourcePose: transportedPose(active.pose3d, after, target.pose3d, mirror) }),
        };
      }
      const projected = changePlacedCrown(working, targetFdi, camera, targetEdit);
      if (!projected) return null;
      working = projected;
    }
    return working;
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}
