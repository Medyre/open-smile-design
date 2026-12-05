/**
 * The values of the chosen tooth that the Tooth window lets a hand type:
 * width, length, tilt, rotation about the long axis and inclination to the lip.
 * Each typed value is one change of the plan, made by the same edits as a drag
 * (`drag.ts`), on the teeth the scope reaches.
 */
import type { EditScope, ToothDesign, ViewPlan } from "../core/view";
import { handPoseOf, HAND_POSE_KEYS, HAND_POSE_LIMITS } from "./crownShape";
import { regenerateTooth } from "./crownSkeleton";
import { morphSingleTooth } from "./designCrowns";
import { editTooth, midlineAxis, toothTiltDeg } from "./edit";
import { applyScopedEdit } from "./editScope";
import { toothFrame } from "./teeth2d";
import { clearPull, hasPull } from "./toothPull";

export type ToothField = "width" | "length" | "tilt" | "turn" | "torque";

export type ToothMeasures = {
  /**
   * Width and length along the tooth's axes, at the photograph's scale (photo px where it has none). Never shown: a
   * typed or morphed width is taken against them as a ratio, and no window offers them as lengths.
   */
  readonly width: number;
  readonly length: number;
  readonly tilt: number;
  readonly turn: number;
  readonly torque: number;
};

export function toothMeasures(plan: ViewPlan, tooth: ToothDesign): ToothMeasures {
  const f = toothFrame(tooth.outline);
  const k = plan.mmPerPx ?? 1;
  const pose = handPoseOf(tooth);
  return {
    width: f.width * k, length: f.length * k,
    tilt: toothTiltDeg(f, midlineAxis(plan)), turn: pose.turnDeg, torque: pose.torqueDeg,
  };
}

const tiltOf = (plan: ViewPlan, fdi: number) => {
  const t = plan.teeth.find((x) => x.fdi === fdi);
  return t ? toothTiltDeg(toothFrame(t.outline), midlineAxis(plan)) : 0;
};

/** The plan with one value of the tooth typed (for the twin: its mirror image). */
export function setToothField(plan: ViewPlan, fdi: number, field: ToothField, value: number, scope: EditScope): ViewPlan {
  const tooth = plan.teeth.find((x) => x.fdi === fdi);
  if (!tooth || !Number.isFinite(value)) return plan;
  const now = toothMeasures(plan, tooth);
  switch (field) {
    case "width":
    case "length": {
      const current = field === "width" ? now.width : now.length;
      if (!(value > 0) || !(current > 0)) return plan;
      const k = value / current;
      if (Math.abs(k - 1) < 1e-4) return plan;
      return editTooth(plan, fdi, field === "width" ? { kind: "width", k, hold: "axis" } : { kind: "length", k, anchor: "cervical" }, scope);
    }
    case "tilt": {
      const delta = value - now.tilt;
      if (Math.abs(delta) < 1e-3) return plan;
      // The edit's sign against the reading's is found by trying it: the tooth turns about its zenith.
      const a = (delta * Math.PI) / 180;
      const tried = editTooth(plan, fdi, { kind: "tilt", a: -a }, scope);
      return Math.abs(tiltOf(tried, fdi) - value) <= Math.abs(delta) ? tried : editTooth(plan, fdi, { kind: "tilt", a }, scope);
    }
    case "turn":
    case "torque": {
      const key = field === "turn" ? "turnDeg" : "torqueDeg";
      const limit = HAND_POSE_LIMITS[key];
      const v = Math.max(-limit, Math.min(limit, Math.round(value)));
      return applyScopedEdit(plan, fdi, scope, (working, id) => morphSingleTooth(working, id, { [key]: v }));
    }
  }
}

/** The outline back to its form: what a hand pulled is taken away (each tooth the scope reaches). */
export function smoothOutline(plan: ViewPlan, fdi: number, scope: EditScope): ViewPlan {
  return applyScopedEdit(plan, fdi, scope, (working, id) => {
    const t = working.teeth.find((x) => x.fdi === id);
    if (!t || !hasPull(t)) return working;
    return { ...working, teeth: working.teeth.map((x) => (x === t ? clearPull(t) : x)) };
  });
}

/**
 * The tooth's form as the program proposes it, in the place it stands: nothing
 * pulled, no turn or inclination by hand, the corners and contacts of its form.
 */
export function proposalForm(plan: ViewPlan, fdi: number, scope: EditScope): ViewPlan {
  return applyScopedEdit(plan, fdi, scope, (working, id) => {
    const t = working.teeth.find((x) => x.fdi === id);
    if (!t || !t.form) return working;
    const smooth = clearPull(t);
    const params = { ...smooth.form!.params };
    for (const key of Object.values(HAND_POSE_KEYS)) delete params[key];
    const bare: ToothDesign = { ...smooth, form: { ...smooth.form!, params } };
    const next = regenerateTooth(bare, { freshContacts: true });
    return { ...working, teeth: working.teeth.map((x) => (x === t ? next : x)) };
  });
}
