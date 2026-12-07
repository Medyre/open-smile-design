import { useLayoutEffect, useRef } from "react";
import { runSilk, type Silk } from "./silk";

/**
 * One haze for all the screens that stand in it (home, project files, the teeth to design): one canvas, handed from
 * screen to screen, so the haze neither starts again nor comes in a second late on the next page. It is drawn off the
 * page's thread where the browser can, and the work of the page does not hold it still.
 */
type Slot = { el: HTMLElement; still: boolean };
type Shared = { canvas: HTMLCanvasElement; silk: Silk | null; slots: Slot[]; parked: number; start: number };
let shared: Shared | null = null;

function newCanvas(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.className = "sd-home-haze";
  canvas.setAttribute("aria-hidden", "true");
  return canvas;
}

/** Starts the haze on the shared canvas: off the page's thread first, on the page if that cannot be, else none. */
function run(haze: Shared, offMain: boolean) {
  const canvas = haze.canvas;
  const off = () => {
    if (shared !== haze || haze.canvas !== canvas) return;
    haze.silk?.stop();
    haze.silk = null;
    if (!offMain) { canvas.dataset.off = ""; return; } // the room stands on its plain ground
    // A canvas handed to a worker cannot be drawn from the page: a fresh one takes its place.
    const next = newCanvas();
    canvas.replaceWith(next);
    haze.canvas = next;
    run(haze, false);
  };
  haze.silk = runSilk(canvas, offMain, () => { if (haze.canvas === canvas) canvas.dataset.live = ""; }, off);
  if (!haze.silk) { if (offMain) run(haze, false); else canvas.dataset.off = ""; }
  else haze.silk.rest(!!haze.slots.at(-1)?.still);
}

/** The haze stands in the screen that asked for it last: moving, or held still behind work. */
function place(haze: Shared) {
  const top = haze.slots.at(-1);
  if (!top) return;
  if (haze.canvas.parentElement !== top.el) top.el.append(haze.canvas);
  haze.silk?.rest(top.still);
  haze.silk?.redraw();
}

function take(slot: Slot): Shared {
  if (!shared) {
    const haze: Shared = { canvas: newCanvas(), silk: null, slots: [], parked: 0, start: 0 };
    // The screen is drawn and answers first; the haze starts after its first frame.
    haze.start = requestAnimationFrame(() => { haze.start = 0; run(haze, true); });
    shared = haze;
  }
  window.clearTimeout(shared.parked);
  shared.slots.push(slot);
  place(shared);
  return shared;
}

function release(haze: Shared, slot: Slot) {
  haze.slots = haze.slots.filter(other => other !== slot);
  if (haze.slots.length) { place(haze); return; }
  if (shared !== haze) return;
  // The next screen takes the haze in the same breath; left alone it is put out.
  haze.parked = window.setTimeout(() => {
    if (haze.slots.length || shared !== haze) return;
    cancelAnimationFrame(haze.start);
    haze.silk?.stop();
    haze.canvas.remove();
    shared = null;
  }, 1500);
}

/**
 * The haze of a screen: the same field of paint as the site's first screen. `still`: held as it stands, behind work
 * (the editor): nothing moves beside a photograph.
 */
export function SilkHaze({ still = false }: { still?: boolean }) {
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!slot.current) return;
    const mine: Slot = { el: slot.current, still };
    const haze = take(mine);
    return () => release(haze, mine);
  }, [still]);
  // The canvas is the screen's own child in all but the tree: the slot takes no place.
  return <div className="sd-home-haze-slot" ref={slot} />;
}
