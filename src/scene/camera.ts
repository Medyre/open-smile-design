/**
 * The scene's camera: a uniform scale and a translation from the photo frame
 * (pixels of the original image) to screen pixels of the scene element.
 *
 *   screen = photo · s + (x, y)
 */
import type { Point } from "../core/view";

export type Camera = { readonly s: number; readonly x: number; readonly y: number };
export type Size = { readonly w: number; readonly h: number };

export const toScreen = (c: Camera, p: Point): Point => ({ x: p.x * c.s + c.x, y: p.y * c.s + c.y });
export const toPhoto = (c: Camera, p: Point): Point => ({ x: (p.x - c.x) / c.s, y: (p.y - c.y) / c.s });

/** Margin around a fitted photo, in screen px, as a share of the smaller side. */
const FIT_MARGIN = 0.04;

/** The whole photo centred in the view with a small margin. */
export function fitCamera(photo: Size, view: Size): Camera {
  if (photo.w <= 0 || photo.h <= 0 || view.w <= 0 || view.h <= 0) return { s: 1, x: 0, y: 0 };
  const m = Math.min(view.w, view.h) * FIT_MARGIN;
  const s = Math.min((view.w - 2 * m) / photo.w, (view.h - 2 * m) / photo.h);
  return { s, x: (view.w - photo.w * s) / 2, y: (view.h - photo.h * s) / 2 };
}

/** Allowed scale: from half the fit to 16 screen px per photo px. */
export function scaleLimits(photo: Size, view: Size): { min: number; max: number } {
  const fit = fitCamera(photo, view).s;
  return { min: fit * 0.5, max: Math.max(16, fit * 2) };
}

/** Zoom by `factor` keeping the photo point under `at` (screen) where it is. */
export function zoomAt(c: Camera, factor: number, at: Point, photo: Size, view: Size): Camera {
  const { min, max } = scaleLimits(photo, view);
  const s = Math.min(max, Math.max(min, c.s * factor));
  const k = s / c.s;
  return clampCamera({ s, x: at.x - (at.x - c.x) * k, y: at.y - (at.y - c.y) * k }, photo, view);
}

export function panBy(c: Camera, d: Point, photo: Size, view: Size): Camera {
  return clampCamera({ s: c.s, x: c.x + d.x, y: c.y + d.y }, photo, view);
}

/**
 * The photograph stays in the scene. Along an axis where it fits, it stays whole in view; where it is larger than
 * the scene, its edge may come into the scene by as much as it is larger, and no farther than the scene's middle
 * (teeth at the photograph's edge can be brought out from under a window). A strip of 96 px was all that had to
 * stay before: a scroll on a trackpad, with its momentum, sent the photograph almost out of the scene.
 */
export function clampCamera(c: Camera, photo: Size, view: Size): Camera {
  const along = (at: number, size: number, room: number): number => {
    const over = size - room;
    if (over <= 0) return Math.min(room - size, Math.max(0, at));
    const slack = Math.min(room / 2, over);
    return Math.min(slack, Math.max(room - size - slack, at));
  };
  return { s: c.s, x: along(c.x, photo.w * c.s, view.w), y: along(c.y, photo.h * c.s, view.h) };
}

/**
 * The camera that brings a part of the photo near: the points fill `fill` of
 * the view (by whichever side binds), centred; never farther than the fit.
 */
export function frameCamera(points: readonly Point[], photo: Size, view: Size, fill = 0.62): Camera {
  const fit = fitCamera(photo, view);
  if (points.length === 0 || view.w <= 0 || view.h <= 0) return fit;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of points) {
    x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
  }
  const { max } = scaleLimits(photo, view);
  const want = Math.min((view.w * fill) / Math.max(1, x1 - x0), (view.h * fill) / Math.max(1, y1 - y0));
  const s = Math.min(max, Math.max(fit.s, want));
  return clampCamera({ s, x: view.w / 2 - ((x0 + x1) / 2) * s, y: view.h / 2 - ((y0 + y1) / 2) * s }, photo, view);
}

/** After the view changes size: keep the same photo point at the view's centre. */
export function keepCentre(c: Camera, from: Size, to: Size): Camera {
  return { s: c.s, x: c.x + (to.w - from.w) / 2, y: c.y + (to.h - from.h) / 2 };
}

export type WheelKind = "zoom" | "pan";

/**
 * A wheel event is a pinch (ctrl set by the browser), a mouse wheel, or a
 * two-finger scroll on a trackpad. Chrome and Safari report a trackpad's
 * legacy `wheelDeltaY` as exactly −3 × deltaY; a mouse notch is not (Chrome
 * also scales its values by the pixel ratio, so no fixed notch size is used).
 */
export function classifyWheel(e: {
  readonly ctrlKey: boolean;
  readonly metaKey?: boolean;
  readonly deltaMode: number;
  readonly deltaX: number;
  readonly deltaY: number;
  readonly wheelDeltaY?: number;
}): WheelKind {
  if (e.ctrlKey || e.metaKey) return "zoom";
  if (e.deltaMode !== 0) return "zoom";
  if (e.deltaX !== 0) return "pan";
  const legacy = e.wheelDeltaY;
  if (typeof legacy === "number" && legacy !== 0) return Math.abs(legacy + 3 * e.deltaY) < 1 ? "pan" : "zoom";
  return Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 50 ? "zoom" : "pan";
}

/** Zoom factor for a wheel step: pinch deltas are small and smooth, notches big. */
export function wheelZoomFactor(e: { readonly ctrlKey: boolean; readonly deltaMode: number; readonly deltaY: number }): number {
  const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
  const k = e.ctrlKey ? 0.01 : 0.0022;
  return Math.exp(-Math.max(-300, Math.min(300, dy)) * k);
}
