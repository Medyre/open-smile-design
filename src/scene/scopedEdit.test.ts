import { describe, expect, it } from "vitest";
import type { ImportedPhoto } from "../app/photo";
import { current, historyReducer, type History } from "../app/history";
import { getExifTransform, IDENTITY_4, type Matrix4, type PhotoCamera } from "../core/frames";
import { EMPTY_PLAN, type EditScope, type ViewPlan } from "../core/view";
import { readCrownPose } from "../placement";
import { createCrownForm, toCrownFormRecord } from "../teeth";
import { applyArchShade, applyCrownLibrary, changePlacedCrown, crownFamilyOf, linkPortraitEdit, morphSingleTooth } from "./designCrowns";
import { proposeDemoPlan, reproposeFromGuides } from "./propose";
import { editTooth } from "./edit";
import { applyScopedEdit, changeScopedPlacedCrown, resolveEditTargets } from "./scopedEdit";

const pair: EditScope = { kind: "pair" };
const outline = [{ x: 56, y: 40 }, { x: 60, y: 55 }, { x: 51, y: 54 }];
const initial: ViewPlan = { ...EMPTY_PLAN, teeth: [13,23,33,43,11].map(fdi => ({ fdi, origin: "proposed", outline })) };
const camera: PhotoCamera = {
  intrinsics: [300, 0, 160, 0, 300, 120, 0, 0, 1],
  extrinsics: { "camera<-source": IDENTITY_4 }, residual: { px: 0, mm: 0 },
};
function withPlacements(exifOrientation: 1 | 6 = 1): ViewPlan {
  const source = { mediaType: "image/jpeg", exifOrientation, widthPx: 320, heightPx: 240 } as const;
  const upright = getExifTransform(exifOrientation, 320, 240);
  const photo: ImportedPhoto = { name: "test.jpg", url: "blob:test", source, upright, widthPx: upright.widthPx, heightPx: upright.heightPx };
  return { ...initial, photo, teeth: ([13,23] as const).map((fdi,i) => ({
    fdi, origin: "hand", outline, form: toCrownFormRecord(createCrownForm(fdi)),
    pose3d: { "source<-tooth": [1,0,0,i*9-4, 0,1,0,i*2, 0,0,1,80+i, 0,0,0,1] as Matrix4 },
  })) };
}

describe("scoped dental edits", () => {
  it.each([[13,23],[23,13],[33,43],[43,33]])("mirrors canine %i to %i with signed motion and one undo", (fdi, twin) => {
    const edited = editTooth(initial, fdi, { kind:"move", d:{ x:3,y:-2 } }, pair);
    expect(edited.teeth.find(t => t.fdi === fdi)?.outline[0]).toEqual({x:59,y:38});
    expect(edited.teeth.find(t => t.fdi === twin)?.outline[0]).toEqual({x:53,y:38});
    expect(edited.teeth.filter(t => t.outline !== outline)).toHaveLength(2);
    const history: History = {entries:[initial], index:0};
    const committed = historyReducer(history,{type:"push", plan:edited});
    expect(committed.entries).toHaveLength(2);
    expect(current(historyReducer(committed,{type:"undo"}))).toBe(initial);
  });

  it("lists absent, locked and opposite-jaw targets; locks survive arch actions", () => {
    const plan = { ...initial, teeth: initial.teeth.map(t => t.fdi === 23 ? { ...t,locked:true } : t) };
    const group: EditScope = { kind:"group",fdis:[13,23,45,12,11,11] };
    expect(resolveEditTargets(plan,13,group)).toEqual({affected:[13,11],locked:[23],missing:[12],otherJaw:[45]});
    expect(resolveEditTargets(plan,12,pair).affected).toEqual([]);
    expect(editTooth(plan,23,{kind:"rotate",a:0.2},pair)).toBe(plan);
    const shape = applyScopedEdit(plan,13,group,(p,id) => morphSingleTooth(p,id,{incisalRoundness:0.8}));
    expect(shape.teeth.filter(t => t.form).map(t => t.fdi)).toEqual([13,11]);
    const shaded = applyArchShade(shape,"A1");
    expect(shaded.teeth.find(t => t.fdi === 23)).toBe(plan.teeth.find(t => t.fdi === 23));
    const withoutTwin = { ...initial, teeth: initial.teeth.filter(t => t.fdi !== 23) };
    expect(resolveEditTargets(withoutTwin,13,pair)).toEqual({ affected:[13],missing:[23],locked:[],otherJaw:[] });
  });

  it("retains a locked legacy crown's implicit form during an arch change and its outline during refits", () => {
    const demo = proposeDemoPlan({url:"blob:test", name:"sample.jpg", widthPx:1024,heightPx:1024});
    const plan: ViewPlan = {
      ...demo, crownFamily:"tapered", teeth:demo.teeth.map(t => t.fdi === 13 ? {...t, form:undefined,locked:true} : t),
      lines:demo.lines.map(line => line.key === "smileCurve" ? {...line,points:line.points.map(p => ({ x:p.x,y:p.y + 15 }))} : line),
    };
    const before = plan.teeth.find(t => t.fdi === 13)!;
    const change = applyCrownLibrary(plan,"square");
    const preserved = change.teeth.find(t => t.fdi === 13)!;
    expect(preserved.outline).toBe(before.outline);
    expect(crownFamilyOf(preserved)).toBe("tapered");
    expect(reproposeFromGuides(plan).teeth.find(t => t.fdi === 13)).toBe(before);
  });

  it("preserves each placed crown's position and reflects relative rotation about its own center", () => {
    const plan = withPlacements();
    const edited = changeScopedPlacedCrown(plan,13,pair,camera,{
      sourcePose:{translationMm:{x:-3,y:2,z:83},rotationDeg:{x:8,y:6,z:11}},
    });
    expect(edited).not.toBeNull();
    const [a,b] = edited!.teeth.map(t => readCrownPose(t.pose3d!));
    expect(a!.translationMm).toEqual({x:-3,y:2,z:83});
    expect(b!.translationMm).toEqual({x:4,y:4,z:84});
    expect(b!.rotationDeg.x).toBeCloseTo(8,8);
    expect(b!.rotationDeg.y).toBeCloseTo(-6,8);
    expect(b!.rotationDeg.z).toBeCloseTo(-11,8);
    expect(edited!.teeth[1]!.form).toBe(plan.teeth[1]!.form);
  });

  it("keeps the original form and its surface controls during linked portrait movement and resizing", () => {
    const initial = withPlacements();
    const plan: ViewPlan = { ...initial, teeth: initial.teeth.map(t => ({...t, form:{
      ...t.form!, params:{ ...t.form!.params, collectionIndex:2, gloss:0.63 },
    }})) };
    const moved = linkPortraitEdit(plan, editTooth(plan,13,{kind:"move",d:{x:1.5,y:2}},pair),camera)!;
    expect(moved.teeth[0]!.form).toBe(plan.teeth[0]!.form);
    expect(moved.teeth[1]!.form).toBe(plan.teeth[1]!.form);
    const resized = changeScopedPlacedCrown(plan,13,pair,camera,{parameters:{widthMm:8}})!;
    for (const t of resized.teeth) expect(t.form!.params).toMatchObject({collectionIndex:2,gloss:0.63});
  });

  it("uses the upright midline even where raw-camera and display axes differ", () => {
    const plan = withPlacements(6);
    const edited = changeScopedPlacedCrown(plan,13,pair,camera,{translationMm:{x:2,y:1,z:3}});
    expect(edited).not.toBeNull();
    expect(readCrownPose(edited!.teeth[1]!.pose3d!).translationMm).toEqual({x:7,y:1,z:84});
  });

  it("rejects a grouped crown family change if the second crown cannot project", () => {
    const original = withPlacements();
    const plan: ViewPlan = { ...original, teeth:original.teeth.map(t => t.fdi === 23 ? {
      ...t, pose3d:{ "source<-tooth":[1,0,0,5, 0,1,0,0, 0,0,1,-80, 0,0,0,1] },
    } : t) };
    const change = (working: ViewPlan, id: number) => changePlacedCrown(working,id,camera,{family:"tapered"});
    expect(change(plan,13)).not.toBeNull();
    expect(change(plan,23)).toBeNull();
    expect(applyScopedEdit(plan,13,pair,change)).toBeNull();
    expect(plan.teeth[0]!.form).toBe(original.teeth[0]!.form);
  });

  it("rejects the entire posed gesture if a designed counterpart lacks a placement", () => {
    const placed = withPlacements();
    const plan = { ...placed, teeth:[placed.teeth[0]!,initial.teeth[1]!] };
    const original = structuredClone(plan);
    expect(changeScopedPlacedCrown(plan,13,pair,camera,{translationMm:{x:1,y:0,z:0}})).toBeNull();
    expect(plan).toEqual(original);
  });
});
