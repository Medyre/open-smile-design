/**
 * The scene's own fast state: camera, the plan being dragged, what is under
 * the pointer, the length beside a drag. Lives outside React's props so a
 * drag or a zoom repaints the picture and the small overlay only.
 */
import type { Point, ViewPlan } from "../core/view";
import type { Camera, Size } from "./camera";
import type { PhotoImage } from "./paint";

export type SceneState = {
  readonly cam: Camera;
  /** True while the camera is the fitted one; a resize then fits again. */
  readonly atFit: boolean;
  readonly view: Size;
  readonly image: PhotoImage | null;
  readonly imageUrl: string | null;
  /** The plan as the hand has it mid-gesture; null when the props' plan stands. */
  readonly draft: ViewPlan | null;
  /** Divider position while it is being dragged. */
  readonly split: number | null | undefined;
  readonly hot: string | null;
  readonly active: string | null;
  /** Alt temporarily edits one tooth, regardless of the current scope. */
  readonly singleTooth?: boolean;
  /** The pointer is over the chosen tooth or close beside it: the fine points of its form show (Points). */
  readonly nearTooth?: boolean;
  /** The length beside a drag: where (photo px) and what. */
  readonly measure: { readonly at: Point; readonly text: string } | null;
  /** The frame being drawn to choose teeth, screen px. */
  readonly marquee?: { readonly a: Point; readonly b: Point } | null;
  readonly pointer: "mouse" | "pen" | "touch";
};

export type Store = {
  get(): SceneState;
  set(patch: Partial<SceneState>): void;
  subscribe(fn: () => void): () => void;
};

export function createStore(initial: SceneState): Store {
  let state = initial;
  const subs = new Set<() => void>();
  return {
    get: () => state,
    set(patch) {
      let changed = false;
      for (const k in patch) {
        if ((patch as Record<string, unknown>)[k] !== (state as Record<string, unknown>)[k]) {
          changed = true;
          break;
        }
      }
      if (!changed) return;
      state = { ...state, ...patch };
      subs.forEach((f) => f());
    },
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
}

/** The camera and size the photo was last painted with; the overlay draws with them so the two move together. */
export type Painted = { readonly cam: Camera; readonly view: Size };
export type PaintedStore = {
  get(): Painted | null;
  set(next: Painted): void;
  subscribe(fn: () => void): () => void;
};

export function createPaintedStore(): PaintedStore {
  let state: Painted | null = null;
  const subs = new Set<() => void>();
  return {
    get: () => state,
    set(next) {
      if (state && state.cam === next.cam && state.view === next.view) return;
      state = next;
      subs.forEach((f) => f());
    },
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
}
