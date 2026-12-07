/// <reference lib="webworker" />
import { paintSilk, type SilkPainter } from "./silk";

// The haze drawn off the page's thread: the page hands its canvas over and tells the size and whether it is seen.
type Told = { canvas: OffscreenCanvas; calm: boolean } | { size: [number, number, number] } | { visible: boolean } | { redraw: true } | { rest: boolean };

const worker = self as unknown as DedicatedWorkerGlobalScope;
let painter: SilkPainter | null = null;
// The page is told once the first frame is on the screen, not when it is drawn: two frames later.
const shown = () => {
  const tell = () => worker.postMessage("frame");
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => requestAnimationFrame(tell));
  else setTimeout(tell, 70);
};
worker.onmessage = ({ data }: MessageEvent<Told>) => {
  if ("canvas" in data) {
    try { painter = paintSilk(data.canvas, data.calm, shown, () => worker.postMessage("failed")); }
    catch { painter = null; }
    if (!painter) worker.postMessage("failed");
  } else if ("size" in data) painter?.size(...data.size);
  else if ("visible" in data) painter?.show(data.visible);
  else if ("rest" in data) painter?.rest(data.rest);
  else painter?.redraw();
};
