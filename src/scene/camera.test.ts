import { describe, expect, it } from "vitest";
import { classifyWheel, clampCamera, fitCamera, frameCamera, keepCentre, panBy, toPhoto, toScreen, zoomAt } from "./camera";

const photo = { w: 4000, h: 3000 };
const view = { w: 1280, h: 800 };

describe("camera", () => {
  it("fits the whole photo, centred", () => {
    const c = fitCamera(photo, view);
    const tl = toScreen(c, { x: 0, y: 0 });
    const br = toScreen(c, { x: photo.w, y: photo.h });
    expect(tl.x).toBeGreaterThanOrEqual(0);
    expect(tl.y).toBeGreaterThan(0);
    expect(br.x).toBeLessThanOrEqual(view.w);
    expect(br.y).toBeLessThan(view.h);
    expect((tl.x + br.x) / 2).toBeCloseTo(view.w / 2);
    expect((tl.y + br.y) / 2).toBeCloseTo(view.h / 2);
  });

  it("screen and photo round-trip", () => {
    const c = { s: 0.37, x: 12, y: -40 };
    const p = { x: 1234.5, y: 77 };
    const q = toPhoto(c, toScreen(c, p));
    expect(q.x).toBeCloseTo(p.x);
    expect(q.y).toBeCloseTo(p.y);
  });

  it("zoom keeps the point under the pointer", () => {
    const c = fitCamera(photo, view);
    const at = { x: 700, y: 300 };
    const before = toPhoto(c, at);
    const z = zoomAt(c, 3, at, photo, view);
    const after = toPhoto(z, at);
    expect(z.s).toBeCloseTo(c.s * 3);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it("zoom is limited", () => {
    const c = fitCamera(photo, view);
    expect(zoomAt(c, 1e-6, { x: 0, y: 0 }, photo, view).s).toBeCloseTo(c.s * 0.5);
    expect(zoomAt(c, 1e9, { x: 0, y: 0 }, photo, view).s).toBeLessThanOrEqual(Math.max(16, c.s * 2));
  });

  it("a pan cannot lose the photo", () => {
    const c = fitCamera(photo, view);
    const far = panBy(c, { x: 1e6, y: -1e6 }, photo, view);
    expect(far.x).toBeLessThan(view.w);
    expect(far.y + photo.h * far.s).toBeGreaterThan(0);
    expect(clampCamera(c, photo, view)).toEqual(c);
  });

  it("a photograph that fits stays whole in the scene; a larger one brings its edge no farther than the middle", () => {
    const fit = fitCamera(photo, view);
    for (const d of [{ x: 1e6, y: 1e6 }, { x: -1e6, y: -1e6 }]) {
      const far = panBy(fit, d, photo, view);
      expect(far.x).toBeGreaterThanOrEqual(-1e-9);
      expect(far.y).toBeGreaterThanOrEqual(-1e-9);
      expect(far.x + photo.w * far.s).toBeLessThanOrEqual(view.w + 1e-9);
      expect(far.y + photo.h * far.s).toBeLessThanOrEqual(view.h + 1e-9);
    }
    // Three times nearer: the photograph is larger than the scene both ways.
    const near = zoomAt(fit, 3, { x: view.w / 2, y: view.h / 2 }, photo, view);
    const down = panBy(near, { x: 1e6, y: 1e6 }, photo, view);
    expect(down.x).toBeCloseTo(view.w / 2);
    expect(down.y).toBeCloseTo(view.h / 2);
    const up = panBy(near, { x: -1e6, y: -1e6 }, photo, view);
    expect(up.x + photo.w * up.s).toBeCloseTo(view.w / 2);
    expect(up.y + photo.h * up.s).toBeCloseTo(view.h / 2);
    // A little nearer than the fit: its edge comes in only by as much as it is larger.
    const little = zoomAt(fit, 1.1, { x: view.w / 2, y: view.h / 2 }, photo, view);
    const over = photo.h * little.s - view.h;
    if (over > 0) expect(panBy(little, { x: 0, y: 1e6 }, photo, view).y).toBeCloseTo(Math.min(view.h / 2, over));
  });

  it("a resize keeps the centre", () => {
    const c = { s: 1, x: 10, y: 20 };
    const k = keepCentre(c, view, { w: 1380, h: 700 });
    const a = toPhoto(c, { x: view.w / 2, y: view.h / 2 });
    const b = toPhoto(k, { x: 690, y: 350 });
    expect(b).toEqual(a);
  });
});

describe("classifyWheel", () => {
  const base = { ctrlKey: false, deltaMode: 0, deltaX: 0, deltaY: 0 };
  it("pinch is zoom", () => expect(classifyWheel({ ...base, ctrlKey: true, deltaY: 2.3 })).toBe("zoom"));
  it("line mode (a mouse) is zoom", () => expect(classifyWheel({ ...base, deltaMode: 1, deltaY: 3 })).toBe("zoom"));
  it("a mouse notch is zoom, at any pixel ratio", () => {
    expect(classifyWheel({ ...base, deltaY: 100, wheelDeltaY: -120 })).toBe("zoom");
    expect(classifyWheel({ ...base, deltaY: -50, wheelDeltaY: 60 })).toBe("zoom");
  });
  it("trackpad scroll is pan", () => {
    expect(classifyWheel({ ...base, deltaY: 7, wheelDeltaY: -21 })).toBe("pan");
    expect(classifyWheel({ ...base, deltaY: -100, wheelDeltaY: 300 })).toBe("pan");
  });
  it("sideways scroll is pan", () => expect(classifyWheel({ ...base, deltaX: 4, deltaY: 100 })).toBe("pan"));
  it("without legacy data: small fractional deltas pan", () => expect(classifyWheel({ ...base, deltaY: 3.5 })).toBe("pan"));
});

describe("frameCamera", () => {
  const photo = { w: 1000, h: 1000 };
  const view = { w: 1200, h: 700 };
  const mouth = [{ x: 400, y: 680 }, { x: 600, y: 680 }, { x: 500, y: 740 }];
  it("centres the points and fills the asked share of the view", () => {
    const c = frameCamera(mouth, photo, view, 0.6);
    expect(toScreen(c, { x: 500, y: 710 })).toEqual({ x: 600, y: 350 });
    expect(200 * c.s).toBeCloseTo(720, 6);
  });
  it("never goes farther than the fit", () => {
    const whole = [{ x: 0, y: 0 }, { x: 1000, y: 1000 }];
    expect(frameCamera(whole, photo, view, 0.2).s).toBeCloseTo(fitCamera(photo, view).s, 9);
  });
});
