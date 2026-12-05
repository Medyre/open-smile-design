import { describe, expect, it } from "vitest";
import { EMPTY_PLAN, type FaceLine, type Point, type ViewPlan } from "../core/view";
import type { FaceDetection } from "../face/landmarks";
import { guidesAt, retargetSmile } from "./motion";
import { revealSplitAt } from "./video";

const p = (x: number, y: number): Point => ({ x, y });
const lines: FaceLine[] = [
  { key: "interpupillary", points: [p(10, 10), p(50, 10)] },
  { key: "upperLip", points: [p(20, 40), p(30, 42), p(40, 40)] },
  { key: "commissural", points: [p(20, 40), p(40, 40)] },
];
const mouthOpening = [p(20, 40), p(40, 40), p(30, 50)];
const face: FaceDetection = { lines, mouthOpening, landmarks: [] };

describe("video smile tracking", () => {
  it("keeps the authored shape when the video translates, rotates and scales", () => {
    const outline = [p(28, 42), p(34, 43), p(30, 47)];
    const plan: ViewPlan = { ...EMPTY_PLAN, lines, mouthOpening, teeth: [{ fdi: 11, origin: "hand", outline }] };
    const move = ({ x, y }: Point) => p(300 - 2 * y, 20 + 2 * x);
    const frame = {
      lines: lines.map((line) => ({ ...line, points: line.points.map(move) })),
      mouthOpening: mouthOpening.map(move),
    };
    expect(retargetSmile(plan, frame)?.teeth[0]?.outline).toEqual(outline.map(move));
    expect(retargetSmile(plan, frame)?.mouthOpening).toEqual(frame.mouthOpening);
    expect(plan.teeth[0]?.outline).toBe(outline);
  });

  it("interpolates two usable lip contours and holds output off across a tracking gap", () => {
    const later = { ...face, mouthOpening: face.mouthOpening.map(({ x, y }) => p(x + 4, y)) };
    expect(guidesAt([{ time: 0, face }, { time: 0.2, face: later }], 0.1)?.mouthOpening[0]?.x).toBe(22);
    expect(guidesAt([{ time: 0, face }, { time: 0.2, face: null }], 0.13)).toBeNull();
    expect(guidesAt([{ time: 0, face }, { time: 0.2, face: null }], 1)).toBeNull();
  });

  it("sweeps portrait reveal split smoothly from Before to After and settles at 50/50", () => {
    expect(revealSplitAt(0)).toBe(1);
    expect(revealSplitAt(0.15)).toBe(1);
    expect(revealSplitAt(0.36)).toBeCloseTo(0.5, 2);
    expect(revealSplitAt(0.65)).toBe(0);
    expect(revealSplitAt(1)).toBeCloseTo(0.5, 6);
  });
});
