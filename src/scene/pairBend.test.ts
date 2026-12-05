import { expect, it } from "vitest";
import { transformPoint2, type Matrix3 } from "../core/frames";
import type { Point } from "../core/view";
import { fitPhotoSimilarity } from "../project/recordAlignment";
import { bendToPortrait, fitBentMatch, unbendFromPortrait } from "./pairBend";

/** The five places of the matching step on a retracted photograph: contacts 12/13, 11/12, 11/21, 21/22, 22/23. */
const retracted: Point[] = [{ x: 143, y: 150 }, { x: 199, y: 160 }, { x: 278, y: 168 }, { x: 358, y: 160 }, { x: 414, y: 150 }];
const truth: Matrix3 = [0.18, 0.008, 165, -0.008, 0.18, 361, 0, 0, 1];
/** The same places in a portrait whose row rises by `c` per squared pixel from the midline (x = 215.4). */
const portrait = (c: number, noise: readonly number[] = [0, 0, 0, 0, 0]) => retracted.map((p, i) => {
  const q = transformPoint2(truth, p);
  return { x: q.x, y: q.y - c * (q.x - 215.4) ** 2 + noise[i]! };
});
const pairsOf = (reference: Point[]) => retracted.map((moving, i) => ({ moving, reference: reference[i]! }));

it("finds the rise of the portrait's row that a similarity leaves over, and carries points both ways", () => {
  const pairs = pairsOf(portrait(0.004));
  const plainFit = fitPhotoSimilarity(pairs).uprightReferenceFromMoving;
  const { matrix, bend } = fitBentMatch(pairs, plainFit, retracted[2]);
  expect(bend).not.toBeNull();
  expect(bend!.c).toBeCloseTo(0.004, 4);
  // The marked places are met, where the similarity alone missed them by a pixel and more.
  for (const { moving, reference } of pairs) {
    const q = bendToPortrait(transformPoint2(matrix, moving), bend);
    expect(Math.hypot(q.x - reference.x, q.y - reference.y)).toBeLessThan(0.15);
    const back = unbendFromPortrait(q, bend), plain = transformPoint2(matrix, moving);
    expect(Math.hypot(back.x - plain.x, back.y - plain.y)).toBeLessThan(1e-9);
  }
  // A premolar, behind the last marked place, rises with the row instead of standing a third of a crown low.
  const premolar = { x: 70, y: 135 }, expected = transformPoint2(truth, premolar);
  const carried = bendToPortrait(transformPoint2(matrix, premolar), bend);
  expect(carried.y).toBeCloseTo(expected.y - 0.004 * (expected.x - 215.4) ** 2, 0);
  expect(transformPoint2(plainFit, premolar).y - carried.y).toBeGreaterThan(3);
});

it("leaves a pair of photographs that agree as the similarity has them", () => {
  const pairs = pairsOf(portrait(0));
  const plainFit = fitPhotoSimilarity(pairs).uprightReferenceFromMoving;
  expect(fitBentMatch(pairs, plainFit, retracted[2])).toEqual({ matrix: plainFit, bend: null });
});

it("does not ask the rise of too few places, or of places on one side of the midline", () => {
  const pairs = pairsOf(portrait(0.004));
  const three = pairs.slice(0, 3), oneSide = pairs.slice(0, 3).concat([{ moving: { x: 230, y: 165 }, reference: { x: 206, y: 390 } }, { moving: { x: 170, y: 155 }, reference: { x: 196, y: 388 } }]);
  expect(fitBentMatch(three, truth, retracted[2]).bend).toBeNull();
  expect(fitBentMatch(oneSide, truth, retracted[2]).bend).toBeNull();
});

it("keeps to an anatomical rise when a place was marked on the wrong tooth", () => {
  const far = portrait(0.004, [-9, 0, 0, 0, -9]);
  const pairs = pairsOf(far);
  const { bend } = fitBentMatch(pairs, truth, retracted[2]);
  const half = Math.max(...far.map((p) => Math.abs(p.x - 215.4)));
  expect(Math.abs(bend!.c) * half).toBeLessThan(0.31);
});
