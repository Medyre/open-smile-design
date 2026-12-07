import { useEffect, useRef, useState } from "react";
import { runSilk } from "./silk";

/** The haze at the top and the foot of the home screen: the same field of paint as the site's first screen. */
export function SilkHaze() {
  const canvas = useRef<HTMLCanvasElement>(null);
  // "off": the browser cannot draw it, and the room stands on its plain ground.
  const [state, setState] = useState<"waiting" | "live" | "off">("waiting");
  useEffect(() => {
    const surface = canvas.current;
    if (!surface) return;
    // The screen is drawn and answers first; the haze starts after its first frame.
    let stop: (() => void) | null = null;
    const frame = requestAnimationFrame(() => { stop = runSilk(surface, () => setState("live")); if (!stop) setState("off"); });
    return () => { cancelAnimationFrame(frame); stop?.(); setState("waiting"); };
  }, []);
  return <canvas className="sd-home-haze" aria-hidden="true" ref={canvas} data-live={state === "live" ? "" : undefined} data-off={state === "off" ? "" : undefined} />;
}
