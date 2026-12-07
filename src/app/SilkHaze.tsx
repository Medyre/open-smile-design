import { useLayoutEffect, useRef } from "react";
import { runSilk, type Silk } from "./silk";

/**
 * One haze for all the screens that stand in it (home, project files, the teeth to design): one canvas, handed from
 * screen to screen, so the haze neither starts again nor comes in a second late on the next page. It is drawn off the
 * page's thread where the browser can, and the work of the page does not hold it still.
 */
type Shared = { canvas: HTMLCanvasElement; silk: Silk | null; users: number; parked: number; start: number };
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
}

function take(): Shared {
  if (!shared) {
    const haze: Shared = { canvas: newCanvas(), silk: null, users: 0, parked: 0, start: 0 };
    // The screen is drawn and answers first; the haze starts after its first frame.
    haze.start = requestAnimationFrame(() => { haze.start = 0; run(haze, true); });
    shared = haze;
  }
  window.clearTimeout(shared.parked);
  shared.users++;
  return shared;
}

function release(haze: Shared) {
  haze.users--;
  if (haze.users > 0 || shared !== haze) return;
  // The next screen takes the haze in the same breath; left alone it is put out.
  haze.parked = window.setTimeout(() => {
    if (haze.users > 0 || shared !== haze) return;
    cancelAnimationFrame(haze.start);
    haze.silk?.stop();
    haze.canvas.remove();
    shared = null;
  }, 1500);
}

/** The haze at the top and the foot of a screen: the same field of paint as the site's first screen. */
export function SilkHaze() {
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const haze = take();
    slot.current?.append(haze.canvas);
    haze.silk?.redraw();
    return () => release(haze);
  }, []);
  // The canvas is the screen's own child in all but the tree: the slot takes no place.
  return <div className="sd-home-haze-slot" ref={slot} />;
}
