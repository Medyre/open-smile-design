import type { Locator, Page } from "@playwright/test";

/**
 * The scene draws in screen pixels and the picture moves: it goes to the mouth
 * once the teeth are chosen, and it moves over when a window docks beside it.
 * Geometry is therefore compared in the photo's own pixels, read back through
 * the camera the overlay states in `data-camera` (scale, x, y).
 */
export type PhotoPaths = Record<string, number[]>;

const EPS = 0.05;

/** Every number of a drawn path, as photo pixels. */
export function photoNumbers(path: Locator): Promise<number[]> {
  return path.evaluate((node) => {
    const [s, x, y] = (node.closest("svg")?.getAttribute("data-camera") ?? "1 0 0").split(" ").map(Number);
    return (node.getAttribute("d") ?? "").match(/-?\d+(?:\.\d+)?/g)!.map((n, i) => (Number(n) - (i % 2 ? y! : x!)) / s!);
  });
}

/** The outline of every tooth on the photo, by FDI number, in photo pixels. */
export function toothPaths(page: Page): Promise<PhotoPaths> {
  return page.locator(".sd-scene-tooth").evaluateAll((nodes) => Object.fromEntries(nodes.map((node) => {
    const [s, x, y] = (node.closest("svg")?.getAttribute("data-camera") ?? "1 0 0").split(" ").map(Number);
    const d = node.querySelector(".sd-scene-stroke")!.getAttribute("d")!;
    return [node.getAttribute("data-fdi")!, d.match(/-?\d+(?:\.\d+)?/g)!.map((n, i) => (Number(n) - (i % 2 ? y! : x!)) / s!)];
  })));
}

export function samePath(a: readonly number[] | undefined, b: readonly number[] | undefined): boolean {
  return !!a && !!b && a.length === b.length && a.every((v, i) => Math.abs(v - b[i]!) < EPS);
}

/** The teeth whose outline differs between two readings. */
export function changedTeeth(before: PhotoPaths, after: PhotoPaths): string[] {
  return Object.keys(before).filter((fdi) => !samePath(before[fdi], after[fdi])).sort();
}

/** Where a point of the photo is on the page now. */
export function pagePoint(page: Page, photo: { x: number; y: number }): Promise<{ x: number; y: number }> {
  return page.locator("svg.sd-scene-overlay").first().evaluate((svg, p) => {
    const [s, x, y] = (svg.getAttribute("data-camera") ?? "1 0 0").split(" ").map(Number);
    const box = svg.getBoundingClientRect();
    const view = (svg as SVGSVGElement).viewBox.baseVal;
    return { x: box.left + ((p.x * s! + x!) * box.width) / view.width, y: box.top + ((p.y * s! + y!) * box.height) / view.height };
  }, photo);
}

/** The box of something on the photo once the picture stands still (it moves over when a window opens or closes beside it). */
export async function stillBox(target: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  let box = (await target.boundingBox())!;
  for (;;) {
    await target.page().waitForTimeout(120);
    const next = (await target.boundingBox())!;
    const still = Math.abs(next.x - box.x) < 0.5 && Math.abs(next.y - box.y) < 0.5;
    box = next;
    if (still) return box;
  }
}

/** Where a handle (its circle) stands across the photo, in photo pixels. */
export function photoX(circle: Locator): Promise<number> {
  return circle.evaluate((node) => {
    const [s, x] = (node.closest("svg")?.getAttribute("data-camera") ?? "1 0 0").split(" ").map(Number);
    return (Number(node.getAttribute("cx")) - x!) / s!;
  });
}

/**
 * The camera a photograph is shown with, in the CSS px of its group (scale, x, y), read from its overlay: the
 * picture is fitted into the room left of the stage windows and then stays where the hand leaves it, so a test
 * places a point by the camera the screen uses rather than by a fit of its own.
 */
export function shownCamera(group: Locator): Promise<{ s: number; x: number; y: number }> {
  return group.locator("svg.sd-scene-overlay").first().evaluate((svg) => {
    const [s, x, y] = (svg.getAttribute("data-camera") ?? "1 0 0").split(" ").map(Number);
    const k = svg.getBoundingClientRect().width / (svg as SVGSVGElement).viewBox.baseVal.width;
    return { s: s! * k, x: x! * k, y: y! * k };
  });
}
