import { describe, expect, it } from "vitest";
import { placeTip } from "./tipPlace";

const view = { width: 1280, height: 800 };
const tip = { width: 240, height: 40 };
const overlaps = (a: { left: number; top: number; width: number; height: number }, b: { left: number; top: number; width: number; height: number }) =>
  a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;

describe("a tooltip's place", () => {
  it("stands on the asked side, centred on its anchor, where there is room", () => {
    const anchor = { left: 600, top: 400, width: 40, height: 40 };
    const at = placeTip(anchor, tip, "top", view);
    expect(at.side).toBe("top");
    expect(at.left + tip.width / 2).toBeCloseTo(anchor.left + anchor.width / 2);
    expect(at.top + tip.height).toBeLessThanOrEqual(anchor.top);
  });

  it("slides along its side to stay whole at the edge of the view", () => {
    // A switch at the bottom right, a top-bar button at the far right, a rail button at the very top.
    for (const [anchor, side] of [
      [{ left: 1250, top: 760, width: 28, height: 36 }, "top"],
      [{ left: 1240, top: 6, width: 30, height: 30 }, "bottom"],
      [{ left: 1230, top: 2, width: 44, height: 44 }, "left"],
      [{ left: 4, top: 300, width: 44, height: 44 }, "top"],
    ] as const) {
      const at = placeTip(anchor, tip, side, view);
      expect(at.left).toBeGreaterThanOrEqual(0);
      expect(at.top).toBeGreaterThanOrEqual(0);
      expect(at.left + tip.width).toBeLessThanOrEqual(view.width);
      expect(at.top + tip.height).toBeLessThanOrEqual(view.height);
      expect(overlaps({ ...at, ...tip }, anchor)).toBe(false);
    }
  });

  it("goes to the opposite side where the asked one has no room, never over its anchor", () => {
    const nearTop = { left: 600, top: 10, width: 40, height: 30 };
    expect(placeTip(nearTop, tip, "top", view).side).toBe("bottom");
    const nearLeft = { left: 8, top: 300, width: 40, height: 40 };
    const at = placeTip(nearLeft, tip, "left", view);
    expect(at.side).toBe("right");
    expect(overlaps({ ...at, ...tip }, nearLeft)).toBe(false);
  });
});
