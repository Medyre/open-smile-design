import { describe, expect, it } from "vitest";
import type { AestheticTargets } from "../core/aesthetics";
import { anteriorWidthWeights, DEFAULT_AESTHETIC_TARGETS } from "../core/aesthetics";
import type { ViewPlan } from "../core/view";
import { proposeToothFrames } from "../proportions";
import { applyAestheticTargets, proposeFromLandmarks, readAestheticObservations, readAestheticTargets } from "./propose";
import { toothFrame } from "./teeth2d";
import { createCrownForm, toCrownFormRecord } from "../teeth";
import { reproposeFromGuides } from "./propose";

const originalFace = [{x:195,y:50},{x:195,y:160}];
const upperEdge = [{x:110,y:127},{x:150,y:132},{x:200,y:138},{x:250,y:132},{x:290,y:127}];
const dentalSeam = {x:203,y:138};
const guides = {
  mouthOpening: [{x:100,y:120},{x:145,y:101},{x:200,y:95},{x:255,y:101},{x:300,y:120},{x:255,y:150},{x:200,y:158},{x:145,y:150}],
  lines: [
    {key:"midline",points:originalFace},
    {key:"interpupillary",points:[{x:100,y:50},{x:300,y:50}]},
    {key:"commissural",points:[{x:100,y:120},{x:300,y:120}]},
    {key:"smileCurve",points:[{x:110,y:130},{x:200,y:155},{x:290,y:130}]},
  ] as const,
  landmarks:[
    ...originalFace.map((point,i) => ({id:`observed-facial-midline-${i}`,point})),
    {id:"observed-upper-seam",point:dentalSeam},
    ...upperEdge.map((point,i) => ({id:`observed-upper-incisal-${i}`,point})),
  ],
};
function original() {
  return proposeFromLandmarks({url:"blob:synthetic",name:"demo.png",widthPx:400,heightPx:300},guides)!;
}
function centralGeometry(plan: ViewPlan) {
  const frames = [11,21].map(fdi => toothFrame(plan.teeth.find(t => t.fdi === fdi)!.outline));
  const incisalY = frames.reduce((sum, f) => sum + f.zenith.y + f.u.y * f.length, 0) / 2;
  return { centerX:(frames[0]!.zenith.x + frames[1]!.zenith.x)/2, incisalY, ratio:frames[0]!.width / frames[0]!.length };
}
describe("a row fitted to a second photograph", () => {
  /** The proposal made smaller about the incisal junction, as a retracted photograph measures real teeth, and marked as fitted. */
  function fitted(): ViewPlan {
    const source = original();
    const g = centralGeometry(source), k = 0.74;
    const teeth = source.teeth.map(t => ({ ...t, outline: t.outline.map(p => ({ x: g.centerX + (p.x - g.centerX) * k, y: g.incisalY + (p.y - g.incisalY) * k })) }));
    return { ...source, teeth, landmarks: [...(source.landmarks ?? []), { id: "paired-placement-11-seed", point: { x: 0, y: 0 }, origin: "detected" }] };
  }
  const widths = (plan: ViewPlan) => plan.teeth.map(t => toothFrame(t.outline).width);

  it("keeps its size when a target only places it: the horizon, the cant, the midline, the edge", () => {
    const plan = fitted();
    for (const patch of [{ horizonReference: "commissural" }, { cantOffsetDeg: 2 }, { midlineOffsetPx: 3 }, { edgeOffsetPx: 4 }, { midlineSource: "dental" }] as const) {
      const next = applyAestheticTargets(plan, patch);
      expect(next.aestheticTargets).toMatchObject(patch);
      widths(next).forEach((w, i) => expect(w).toBeCloseTo(widths(plan)[i]!, 3));
    }
    // And it goes where the target says: three pixels to the side, four down, two degrees round.
    const side = applyAestheticTargets(plan, { midlineOffsetPx: 3 });
    expect(centralGeometry(side).centerX - centralGeometry(plan).centerX).toBeCloseTo(3, 1);
    const down = applyAestheticTargets(plan, { edgeOffsetPx: 4 });
    expect(centralGeometry(down).incisalY - centralGeometry(plan).incisalY).toBeCloseTo(4, 1);
    const canted = applyAestheticTargets(plan, { cantOffsetDeg: 2 });
    const tilt = (p: ViewPlan) => { const u = toothFrame(p.teeth.find(t => t.fdi === 11)!.outline).u; return Math.atan2(u.x, u.y) * 180 / Math.PI; };
    expect(Math.abs(tilt(canted) - tilt(plan))).toBeCloseTo(2, 1);
  });

  it("leaves a tooth set by hand and a locked tooth where they are", () => {
    const plan = fitted();
    const held = { ...plan, teeth: plan.teeth.map(t => (t.fdi === 12 ? { ...t, origin: "hand" as const } : t.fdi === 22 ? { ...t, locked: true } : t)) };
    const next = applyAestheticTargets(held, { midlineOffsetPx: 5 });
    for (const fdi of [12, 22]) expect(next.teeth.find(t => t.fdi === fdi)).toBe(held.teeth.find(t => t.fdi === fdi));
    expect(next.teeth.find(t => t.fdi === 11)).not.toBe(held.teeth.find(t => t.fdi === 11));
  });

  it("is proposed anew for a target of proportion, as a row from the guides alone is", () => {
    const plan = fitted();
    const next = applyAestheticTargets(plan, { widthHeightRatio: 0.8 });
    expect(centralGeometry(next).ratio).toBeCloseTo(0.8, 1);
    // The proposal from the guides takes the mouth's opening again: wider than the fitted row.
    expect(widths(next)[0]!).toBeGreaterThan(widths(plan)[0]! * 1.15);
  });
});

describe("aesthetic targets and source observations", () => {
  it("keeps the facial midline, detectable seam and original upper edge independent of the target", () => {
    const source = original();
    expect(readAestheticObservations(source)).toEqual({facialMidline:originalFace,dentalSeam,facialAtTeeth:null,incisalCurve:upperEdge});
    expect(source.lines.find(l => l.key === "midline")!.points).toEqual(originalFace);
    expect(source.lines.find(l => l.key === "smileCurve")!.points).toEqual(upperEdge);
    const facial = applyAestheticTargets(source,{midlineSource:"facial", widthHeightRatio:0.8});
    const dental = applyAestheticTargets(source,{midlineSource:"dental", widthHeightRatio:0.8});
    expect(centralGeometry(facial).centerX).toBeCloseTo(195,4);
    expect(centralGeometry(dental).centerX).toBeCloseTo(203,4);
    const right = applyAestheticTargets(facial,{midlineOffsetPx:3});
    expect(centralGeometry(right).centerX).toBeCloseTo(198,4);
    const down = applyAestheticTargets(right,{edgeOffsetPx:4});
    expect(centralGeometry(down).incisalY - centralGeometry(right).incisalY).toBeCloseTo(4,4);
    expect(readAestheticObservations(down)).toEqual(readAestheticObservations(source));
    expect(down.lines).toBe(source.lines);
    const withoutSource = { ...source, landmarks:[], aestheticTargets:undefined };
    expect(readAestheticTargets(withoutSource).midlineSource).toBe("facial");
    expect(applyAestheticTargets(withoutSource,{midlineSource:"dental"})).toBe(withoutSource);
    expect(readAestheticObservations(withoutSource)).toEqual({facialMidline:[],dentalSeam:null,facialAtTeeth:null,incisalCurve:[]});
  });

  it.each<[Partial<AestheticTargets>,number,number]>([
    [{widthProfile:"red",redRatio:0.72},0.72,0.72**2],
    [{widthProfile:"two-thirds"},0.66,0.66*0.85],
    [{widthProfile:"quarters"},0.6,0.4],
    [{widthProfile:"custom",lateralToCentral:0.8,canineToLateral:0.6},0.8,0.48],
    [{widthProfile:"measured",measuredWidthsPx:{central:40,lateral:29,canine:18}},29/40,18/40],
  ])("feeds the chosen width method into the visible crowns", (patch,lateral,canine) => {
    const next = applyAestheticTargets(original(),{ ...patch,widthHeightRatio:0.87 });
    expect(anteriorWidthWeights(next.aestheticTargets!)).toEqual({lateral,canine});
    const w = (fdi: number) => toothFrame(next.teeth.find(t => t.fdi === fdi)!.outline).width;
    expect(w(12)/w(11)).toBeCloseTo(lateral,1);
    expect(w(13)/w(11)).toBeCloseTo(canine,1);
    expect(centralGeometry(next).ratio).toBeCloseTo(0.87,1);
  });

  it("reuses the same projected outline when the guides and form have not changed", () => {
    const source = original();
    const crown = toCrownFormRecord(createCrownForm(11, {family:"tapered"}));
    const plan = { ...source, teeth:source.teeth.map(t => t.fdi === 11 ? {...t,form:crown} : t) };
    const fitted = applyAestheticTargets(plan,{widthHeightRatio:0.91});
    expect(fitted.teeth.find(t => t.fdi === 11)!.form).toBe(crown);
    expect(reproposeFromGuides(fitted)).toBe(fitted);
  });

  it("respects protected, hand, placed, lower and excluded teeth", () => {
    const source = original();
    const plan: ViewPlan = { ...source,treatmentFdis:[11,12,13,14,15,43],teeth:[
      ...source.teeth.map(t => t.fdi === 12 ? {...t,locked:true} : t.fdi === 13 ? {...t,origin:"hand" as const}
        : t.fdi === 14 ? {...t,state:"kept" as const} : t.fdi === 15 ? {...t,pose3d:{"source<-tooth":[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1] as const}} : t),
      {...source.teeth[0]!,fdi:43},
    ]};
    const next = applyAestheticTargets(plan,{widthProfile:"red",widthHeightRatio:0.62});
    expect(next.teeth.filter((t,i) => t !== plan.teeth[i]).map(t => t.fdi)).toEqual([11]);
    expect(applyAestheticTargets(plan,{widthProfile:"measured"})).toBe(plan);
    expect(applyAestheticTargets(plan,{widthHeightRatio:NaN})).toBe(plan);
    expect(applyAestheticTargets(plan,{midlineOffsetPx:20000})).toBe(plan);
    expect(applyAestheticTargets(plan,{redRatio:0})).toBe(plan);
  });

  it("keeps the central W:H target exact under yaw; targets stay in eye-aligned axes", () => {
    const frames = proposeToothFrames(guides,{widthHeightRatio:0.9,headYawRad:0.13,fullApertureSpan:true})!;
    for (const f of frames.filter(f => f.fdi === 11 || f.fdi === 21)) expect(f.width/f.length).toBeCloseTo(0.9,8);
    expect(anteriorWidthWeights({...DEFAULT_AESTHETIC_TARGETS,widthProfile:"measured"})).toBeNull();
  });
});
