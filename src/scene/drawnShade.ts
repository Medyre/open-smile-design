import type { Lch } from "../core/shade";
import type { Photo } from "../core/view";

// A pair has two light estimates. Painting the other pane, preparing an export
// or opening a second project must never change this photograph's colour readout.
// Object keys avoid retaining a photograph or a file address after closing it.
const shades = new WeakMap<Photo, Lch>();
const listeners = new Set<() => void>();

export function rememberDefault(photo: Photo | null, shade: Lch): Lch {
  if (!photo) return shade;
  const previous = shades.get(photo);
  if (previous && previous.l === shade.l && previous.c === shade.c && previous.h === shade.h) return previous;
  shades.set(photo, shade);
  for (const listener of listeners) listener();
  return shade;
}

export function drawnDefaultShade(photo: Photo | null): Lch | undefined {
  return photo ? shades.get(photo) : undefined;
}

export function watchDrawnShade(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
