import { expect, it } from "vitest";
import { measureToothEdges, PATCH_SIZE } from "../face/toothEdges";
import { toothFrame } from "./teeth2d";
import { clearPatientPhotoFit, confirmToothEdges, fitToothAtEdges } from "./patientPhotoFit";
import { proposeDemoPlan } from "./propose";
import { libraryCoverage, toothFitReference } from "../library/coverage";
import type { UserCrownRecord } from "../library";

function patch(seams: boolean, darkBelow = true) {
  const bytes = new Uint8ClampedArray(PATCH_SIZE ** 2 * 4);
  for (let y = 0; y < PATCH_SIZE; y++) for (let x = 0; x < PATCH_SIZE; x++) {
    const color = y < 19 ? [160, 80, 90] : y >= 77 && darkBelow ? [64, 28, 31]
      : seams && (x === 19 || x === 76) ? [90, 86, 83] : [197, 190, 176];
    bytes.set([...color, 255], (y * PATCH_SIZE + x) * 4);
  }
  return bytes;
}
it("requires coherent proximal and incisal edges, and only measures a cervical margin in a retracted record", () => {
  const fit = measureToothEdges(patch(true), true)!;
  expect([fit.left, fit.right]).toEqual([19, 76]);
  expect(Math.abs(fit.incisal - 77)).toBeLessThanOrEqual(2);
  expect(Math.abs(fit.cervical! - 19)).toBeLessThanOrEqual(2);
  expect(measureToothEdges(patch(true), false)?.cervical).toBeUndefined();
  expect(measureToothEdges(patch(false), true)?.left).toBeUndefined();
  expect(measureToothEdges(patch(false), true)?.incisal).toBeGreaterThan(73);
  expect(measureToothEdges(patch(false, false), true)).toBeNull();
  expect(measureToothEdges(patch(true, false), true)).toBeNull();
});
const base = proposeDemoPlan({ url: "fixture", name: "synthetic", widthPx: 640, heightPx: 640 });
const tooth = base.teeth.find(t => t.fdi === 11)!;

it("preserves acquired edges and can undo only their fit when a registered photo is removed", () => {
  const fit = fitToothAtEdges(tooth, toothFrame(tooth.outline), { left:20, right:73, incisal:74, cervical:17 }, "retracted");
  const plan = { ...base, teeth:[fit.tooth], landmarks:fit.marks };
  expect(fit.tooth.outline).not.toEqual(tooth.outline);
  expect(toothFitReference(plan,11)).toBe("Visible edges on aligned retracted photo");
  const restored = clearPatientPhotoFit(plan,"retracted");
  expect(restored.landmarks).toHaveLength(0);
  tooth.outline.forEach((p,i) => {
    expect(restored.teeth[0]!.outline[i]!.x).toBeCloseTo(p.x,8);
    expect(restored.teeth[0]!.outline[i]!.y).toBeCloseTo(p.y,8);
  });
  const hand = { ...fit.tooth, origin:"hand" as const };
  expect(clearPatientPhotoFit({...plan,teeth:[hand]},"retracted").teeth[0]).toBe(hand);
});
it("uses four doctor-marked points for one FDI, preserving the selected mesh, other teeth and source photo", () => {
  const model = { id:"user-crown-fixture", version:1 as const, params:{ widthMm:8, lengthMm:10, depthMm:4 } };
  const source = { ...base, teeth:base.teeth.map(t => t === tooth ? {...t,form:model} : t) };
  const points = [{x:270,y:480},{x:270,y:507},{x:264,y:498},{x:279,y:501}];
  const result = confirmToothEdges(source,11,points)!;
  expect(result.teeth.find(t=>t.fdi===11)?.outline[0]).toEqual(points[0]);
  expect(result.teeth.find(t=>t.fdi===11)?.form).toBe(model);
  expect(result.teeth.find(t=>t.fdi===21)).toBe(source.teeth.find(t=>t.fdi===21));
  expect(result.photo).toBe(source.photo);
  expect(toothFitReference(result,11)).toBe("Hand-marked photo edges");
  expect(confirmToothEdges(source,11,[points[0]!,points[1]!,points[2]!,points[2]!])).toBeNull();
});
it("reports a sparse library's matched, missing and not-yet-positioned FDI independently", () => {
  const crowns = [12,46].map(fdi => ({ fdi }) as UserCrownRecord);
  expect(libraryCoverage({ ...base, treatmentFdis:[12,22,46] }, { crowns })).toEqual({matched:[12],missing:[22],pending:[46]});
});
