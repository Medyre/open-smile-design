import { useEffect, useRef, useState } from "react";
import { runSignalArch, type ArchSource } from "./signalArch";
import { HOLOGRAM_LOOK } from "./archLooks";

const folder = `${import.meta.env.BASE_URL}studio-glass/`;
const sources: readonly ArchSource[] = [800, 1536, 2560].map(width => ({ width, url: `${folder}rose-${width}.webp` }));
const roseSources = sources.map(source => `${source.url} ${source.width}w`).join(", ");

/**
 * The arch of crowns on the home screen. The plain render is the picture until
 * the module's own drawing of it (`signalArch.ts` runs the Hologram of
 * `archLooks.ts`) has a frame, and stays the picture where that drawing is not
 * possible.
 */
export function GlassArch() {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [live, setLive] = useState(false);
  useEffect(() => {
    const arch = host.current, surface = canvas.current, stage = arch?.parentElement;
    if (!arch || !surface || !stage) return;
    // The screen is drawn and answers first; the artwork starts after its first frame.
    let stop: (() => void) | undefined, later = 0;
    const frame = requestAnimationFrame(() => {
      later = window.setTimeout(() => { stop = runSignalArch(stage, arch, surface, sources, setLive, HOLOGRAM_LOOK); }, 0);
    });
    return () => { cancelAnimationFrame(frame); clearTimeout(later); stop?.(); setLive(false); };
  }, []);
  return (
    <div className="sd-glass-arch" aria-hidden="true" ref={host} data-live={live ? "" : undefined}>
      <img className="sd-glass-base" alt="" draggable={false} src={folder + "rose-1536.webp"}
        srcSet={roseSources} sizes="(max-width: 38rem) 96vw, 66vw" />
      <canvas className="sd-glass-signal" ref={canvas} />
    </div>
  );
}
