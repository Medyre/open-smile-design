import { expect, it } from "vitest";
import { invertMatrix3, transformPoint2, type Matrix3 } from "../core/frames";
import { EMPTY_PLAN, type Point, type ToothDesign, type ViewPlan } from "../core/view";
import { fitPairedCrowns, clearPairedCrownFit } from "./fitPairedCrowns";
import { projectPairedDesign, commitPairedCrowns, crownsForRetractedPhoto, crownBodiesForRetractedPhoto, onPhotograph, type PairedPhoto } from "./pairedDesign";

const tooth = (fdi: number, cy: number): ToothDesign => {
  const s = fdi > 30 ? -1 : 1;
  return { fdi, origin:"proposed", outline:[[0,0],[-5,3],[-4,11],[0,12],[5,11],[6,4]].map(([x,y])=>({x:50+x!,y:cy+s*y!})) };
};
const photo = { url:"fixture", name:"synthetic.jpg", widthPx:640, heightPx:480 };
const plan: ViewPlan = { ...EMPTY_PLAN, photo, teeth:[tooth(11,45),tooth(41,75)], treatmentFdis:[11,41] };
const upper: Matrix3 = [.45,-.04,20,.04,.45,23,0,0,1], lower: Matrix3 = [.47,.03,13,-.03,.47,34,0,0,1];
const pair: PairedPhoto = {assetId:"fixture", photo:{...photo,url:"other"},upper,lower,observations:[],manual:[]};
function same(a:Point,b:Point){ expect(a.x).toBeCloseTo(b.x,7);expect(a.y).toBeCloseTo(b.y,7); }

it("projects each arch through its own accepted relation; a drag in the second image edits the canonical tooth once",()=>{
  const retracted=projectPairedDesign(plan,pair);
  for (const [i,m] of [upper,lower].entries()) same(retracted.teeth[i]!.outline[0]!, transformPoint2(invertMatrix3(m),plan.teeth[i]!.outline[0]!));
  const old=retracted.teeth[1]!;
  const moved={...old,origin:"hand" as const,outline:old.outline.map(p=>({x:p.x+4,y:p.y-3}))};
  const canonical=commitPairedCrowns(plan,retracted,{...retracted,teeth:[retracted.teeth[0]!,moved]},pair);
  expect(canonical.teeth[0]).toBe(plan.teeth[0]);
  same(canonical.teeth[1]!.outline[2]!, transformPoint2(lower,moved.outline[2]!));
  same(projectPairedDesign(canonical,pair).teeth[1]!.outline[2]!,moved.outline[2]!);
  expect(projectPairedDesign(plan,{...pair,lower:null}).teeth.map(t=>t.fdi)).toEqual([11]);
});
it("uses native cervical and incisal measurements for initial placement, restores originals on detach and protects hand edits",()=>{
  const observations = [["cervical",{x:65,y:55}],["incisal",{x:66,y:86}],["left",{x:55,y:70}],["right",{x:76,y:72}]] as const;
  const evidence = {...pair,observations:observations.map(([k,point])=>({id:"observed-retracted-fdi-11-"+k,point,origin:"detected" as const}))};
  const fitted=fitPairedCrowns(plan,evidence);
  same(projectPairedDesign(fitted,evidence).teeth[0]!.outline[0]!,observations[0][1]);
  expect(fitted.teeth[1]).toBe(plan.teeth[1]);
  const restored=clearPairedCrownFit(fitted);
  restored.teeth[0]!.outline.forEach((p,i)=>same(p,plan.teeth[0]!.outline[i]!));
  expect(fitPairedCrowns(fitted,evidence)).toBe(fitted);
  const hand:ViewPlan={...plan,teeth:plan.teeth.map(t=>({...t,origin:"hand"}))};
  expect(fitPairedCrowns(hand,evidence)).toBe(hand);
});

it("draws every designed tooth over the retracted photograph, measured there or not; a kept tooth stays the photograph's", () => {
  const portrait = { ...plan, treatmentFdis: undefined, teeth: [
    tooth(11, 45), tooth(14, 45), tooth(15, 45), { ...tooth(24, 45), origin: "hand" as const },
    { ...tooth(25, 45), state: "kept" as const },
  ] };
  const evidence = { ...pair, observations: ["left", "right", "cervical", "incisal"].map((feature) => ({
    id: "observed-retracted-fdi-14-" + feature, point: { x: 20, y: 20 }, origin: "detected" as const,
  })) };
  const retracted = projectPairedDesign(portrait, evidence);
  expect(crownsForRetractedPhoto(retracted).map((t) => t.fdi)).toEqual([11, 14, 15, 24]);
  expect(retracted.teeth.map((t) => t.fdi)).toEqual([11, 14, 15, 24, 25]);
});

it("draws on a close-up the crowns it has room for: a tooth past the photograph's edge is not drawn, one the edge cuts is", () => {
  // A row of five crowns 60 px wide on a photograph 200 px wide: the outer two stand past its edges, one wholly, one mostly.
  const box = (fdi: number, x: number): ToothDesign => ({ fdi, origin: "proposed", outline: Array.from({ length: 40 }, (_, i) => {
    const a = (2 * Math.PI * i) / 40;
    return { x: x + 30 * Math.cos(a), y: 100 + 45 * Math.sin(a) };
  }) });
  const close = { ...photo, widthPx: 200, heightPx: 200 };
  const row = [box(13, -40), box(12, 22), box(11, 85), box(21, 148), box(22, 224)];
  // 13 is out of the picture; 12 (cut a little) and 21 stay; 22 shows a fifth of itself and is not a tooth there.
  expect(onPhotograph(close, row).map((t) => t.fdi)).toEqual([12, 11, 21]);
  expect(onPhotograph(null, row)).toHaveLength(5);
  const shown = { ...EMPTY_PLAN, photo: close, teeth: row, exposed: true };
  expect(crownsForRetractedPhoto(shown).map((t) => t.fdi)).toEqual([12, 11, 21]);
  expect(crownBodiesForRetractedPhoto(shown).map((t) => t.fdi)).toEqual([12, 11, 21]);
  // The design keeps them all.
  expect(shown.teeth).toHaveLength(5);
});
