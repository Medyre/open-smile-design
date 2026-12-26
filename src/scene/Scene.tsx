/**
 * The photo viewport and everything drawn on the photo.
 *
 * Fast state (camera, the plan mid-drag, what is under the pointer) lives in
 * a small store; the canvas repaints from it on the next animation frame and
 * only the overlay re-renders. The plan goes out once per finished gesture.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { inTreatmentScope, type Display, type EditScope, type Point, type SceneProps, type ToothDesign, type ViewPlan } from "../core/view";
import { classifyWheel, fitCamera, frameCamera, panBy, toPhoto, toScreen, wheelZoomFactor, zoomAt, type Camera, type Size } from "./camera";
import { dragResult, type DragStart } from "./drag";
import { editTooth, insertMouthPoint, removeMouthPoint } from "./edit";
import { curveThrough, distToPolyline, pointInPolygon, sampleCurve } from "./geometry";
import { isEditLocked } from "./editScope";
import { Overlay } from "./Overlay";
import { estimateDesignPhotoLighting, loadPhoto, paintScene, scenePalette, type Palette } from "./paint";
import { crownsForRetractedPhoto } from "./pairedDesign";
import { pickRadiusPx, samplePhotoShade } from "./photoShade";
import { createPaintedStore, createStore, type SceneState } from "./store";
import { buildTargets, hitTest, inDrawingOrder, zoneId, type Pointer, type Target } from "./targets";
import { toothFrame } from "./teeth2d";
import { drawnAsBody } from "./crownShape";
import { groupOf } from "./groupScale";
import { BURST_MS, changedCells, drawChangedCells, FLASH_MS } from "./changeFlash";
import "./scene.css";

type Gesture =
  | { kind: "pan"; id: number; last: Point; down: Point; moved: boolean; hit: Target | null; aux?: boolean }
  | { kind: "pinch"; startDist: number; startMid: Point; startCam: Camera }
  | { kind: "edit"; id: number; drag: DragStart; down: Point; moved: boolean }
  | { kind: "divider"; id: number; moved: boolean }
  /** Shift and a drag off the teeth's handles: a frame that chooses the teeth inside it. */
  | { kind: "marquee"; id: number; down: Point };

type PaintCache = {
  readonly whole: HTMLCanvasElement; readonly photo: HTMLCanvasElement;
  readonly cam: Camera; readonly view: Size; readonly image: unknown; readonly plan: ViewPlan;
  readonly W: number; readonly H: number; readonly split: number | null; readonly after: boolean;
  readonly hidden: Display["hidden"];
};

function sameTooth(a: ToothDesign | undefined, b: ToothDesign): boolean {
  if (a === b) return true;
  if (!a || a.outline.length !== b.outline.length) return false;
  for (let i = 0; i < a.outline.length; i++) {
    const p = a.outline[i]!, q = b.outline[i]!;
    if (Math.abs(p.x - q.x) > 1e-3 || Math.abs(p.y - q.y) > 1e-3) return false;
  }
  const { outline: _a, ...restA } = a, { outline: _b, ...restB } = b;
  return JSON.stringify(restA) === JSON.stringify(restB);
}

/** Two plans that differ in their teeth at most (everything else the painter reads is the same). */
function sameButTeeth(a: ViewPlan, b: ViewPlan): boolean {
  if (a === b) return true;
  const { teeth: _a, ...restA } = a, { teeth: _b, ...restB } = b;
  return JSON.stringify(restA) === JSON.stringify(restB);
}

/**
 * The crowns a drag changed, carried from the picture painted last into their new places: the photograph is
 * put back where each stood, and its rendered pixels are laid into its new box (an affine map of box onto box),
 * cut to its new outline. False when there is nothing it can carry (the full painter runs).
 */
function carryCrowns(ctx: CanvasRenderingContext2D, c: PaintCache, draft: ViewPlan, dpr: number, cam: Camera, exposed: boolean): boolean {
  const shown = (plan: ViewPlan) => (exposed ? crownsForRetractedPhoto(plan) : plan.teeth);
  // What the drag changed is told by the plan's own teeth (an edit leaves the others as they were); what is laid is
  // the tooth as it is shown (on a retracted photograph, its neck seated on the gum).
  const was = new Map(c.plan.teeth.map((t) => [t.fdi, t]));
  // Told by content, not by identity: the plan written on release is made anew, every tooth a new object, and
  // read by identity all ten had changed, nothing was carried and the tooth stood back in its old place until the
  // whole painting came (about a second on a retracted photograph).
  const moved = new Set(draft.teeth.filter((t) => !sameTooth(was.get(t.fdi), t)).map((t) => t.fdi));
  if (!moved.size || moved.size > 6 || draft.teeth.length !== was.size || [...moved].some((f) => !was.has(f))) return false;
  const before = new Map(shown(c.plan).filter((t) => moved.has(t.fdi)).map((t) => [t.fdi, t]));
  const changed = shown(draft).filter((t) => moved.has(t.fdi) && before.has(t.fdi));
  if (!changed.length) return false;
  const s = dpr * cam.s, ox = dpr * cam.x, oy = dpr * cam.y;
  const pathOf = (outline: readonly Point[]) => {
    const path = new Path2D();
    outline.forEach((q, i) => (i ? path.lineTo(q.x * s + ox, q.y * s + oy) : path.moveTo(q.x * s + ox, q.y * s + oy)));
    path.closePath();
    return path;
  };
  // A side tooth drawn as a body reaches behind its mesial neighbour, which covers that part of it: what is
  // carried of it is what is seen, the outline without the neighbour's.
  const nearer = (plan: ViewPlan, t: { fdi: number }) => {
    const n = drawnAsBody(t) ? shown(plan).find((m) => m.fdi === t.fdi - 1) : undefined;
    if (!n || n.outline.length < 3) return null;
    const cut = new Path2D();
    cut.rect(-1e5, -1e5, 2e5, 2e5);
    cut.addPath(pathOf(n.outline));
    return cut;
  };
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(c.whole, 0, 0);
  // Where the changed crowns stood: the photograph.
  for (const t of changed) {
    ctx.save();
    ctx.clip(pathOf(before.get(t.fdi)!.outline));
    const cut = nearer(c.plan, t);
    if (cut) ctx.clip(cut, "evenodd");
    ctx.drawImage(c.photo, 0, 0);
    ctx.restore();
  }
  // On a portrait the crowns are seen inside the mouth opening only.
  const opening = exposed ? draft.detailOpening : draft.mouthOpening;
  const mouth = opening && opening.length >= 3 ? pathOf(sampleCurve(curveThrough(opening, true), 8)) : null;
  for (const t of inDrawingOrder(changed)) {
    const a = toothFrame(before.get(t.fdi)!.outline), b = toothFrame(t.outline);
    if (!(a.width > 1e-6 && a.length > 1e-6)) continue;
    // Photo px: box of a → box of b.
    const map = (q: Point): Point => {
      const d = { x: q.x - a.zenith.x, y: q.y - a.zenith.y };
      const along = (d.x * a.u.x + d.y * a.u.y) / a.length, across = (d.x * a.v.x + d.y * a.v.y - a.vMin) / a.width;
      const vv = b.vMin + across * b.width, uu = along * b.length;
      return { x: b.zenith.x + b.u.x * uu + b.v.x * vv, y: b.zenith.y + b.u.y * uu + b.v.y * vv };
    };
    // The same map on canvas px (camera on both sides).
    const toPhoto = (x: number, y: number) => ({ x: (x - ox) / s, y: (y - oy) / s });
    const m0 = map(toPhoto(0, 0)), m1 = map(toPhoto(1, 0)), m2 = map(toPhoto(0, 1));
    const e = m0.x * s + ox, f = m0.y * s + oy;
    ctx.save();
    if (mouth) ctx.clip(mouth);
    ctx.clip(pathOf(t.outline));
    const cut = nearer(draft, t);
    if (cut) ctx.clip(cut, "evenodd");
    ctx.setTransform(m1.x * s + ox - e, m1.y * s + oy - f, m2.x * s + ox - e, m2.y * s + oy - f, e, f);
    ctx.drawImage(c.whole, 0, 0);
    ctx.restore();
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return true;
}

/** The scope a drag reaches: the one chosen; with ⌥ the other way, the tooth alone or with its twin. */
function gestureScope(props: SceneProps, _target: Target, altKey: boolean): EditScope | boolean {
  const scope = props.shapeScope ?? props.editScope ?? false;
  if (!altKey) return scope;
  return typeof scope === "object" && scope.kind === "single" ? { kind: "pair" } : false;
}

/** Where the canvas's width and height stand in the list of what a whole painting is made of (`look` in the painter). */
const LOOK_W = 7, LOOK_H = 8;

/** A tilt: a turning arrow in the program's handle colours, centred. */
const TILT_CURSOR = `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><g fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M5 14a7 7 0 1 0 2-7" stroke="#1b1220" stroke-width="4"/><path d="M3 4v5h5" stroke="#1b1220" stroke-width="4"/><path d="M5 14a7 7 0 1 0 2-7" stroke="#fff" stroke-width="1.8"/><path d="M3 4v5h5" stroke="#fff" stroke-width="1.8"/></g></svg>')}") 12 12, alias`;

const ZONE_CURSOR: Readonly<Record<string, string>> = {
  line: "crosshair", body: "move", turn: "all-scroll", "side-m": "ew-resize", "side-d": "ew-resize", edge: "ns-resize", neck: "ns-resize", tilt: TILT_CURSOR,
};

/** Inside a tooth with ⌘ (Ctrl) held, a drag turns and inclines it instead of moving it. */
function withModifier(hit: Target | null, e: { metaKey: boolean; ctrlKey: boolean }): Target | null {
  if (hit?.kind !== "tooth-zone" || hit.zone.kind !== "body" || !(e.metaKey || e.ctrlKey)) return hit;
  const zone = { kind: "turn" as const };
  return { ...hit, zone, id: zoneId(hit.fdi, zone) };
}

const CLICK_SLOP = 4;
const DOUBLE_MS = 350;

type SavedCamera = { cam: Camera; atFit: boolean };

/** Leave the greatest possible part of the span between the near inset and the panel. */
function clearPanelDelta(min: number, max: number, panelEdge: number): number {
  const near = 12;
  const far = panelEdge - near;
  if (max <= far) return 0;
  return max - min > far - near ? (near + far - min - max) / 2 : far - max;
}

export function Scene(props: SceneProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const layer = useMemo(() => (typeof document === "undefined" ? null : document.createElement("canvas")), []);
  const store = useMemo(
    () =>
      createStore({
        cam: { s: 1, x: 0, y: 0 },
        atFit: true,
        view: { w: 0, h: 0 },
        image: null,
        imageUrl: null,
        draft: null,
        split: undefined,
        hot: null,
        active: null,
        measure: null,
        pointer: "mouse",
      } satisfies SceneState),
    [],
  );
  const cache = useRef<PaintCache | null>(null);
  // The light over what an edit of the form or the colour changed: the picture at rest before it, the edit last seen.
  const flashRef = useRef<HTMLCanvasElement>(null);
  const flash = useRef<{
    base: HTMLCanvasElement | null; look: readonly unknown[] | null; anchor: HTMLCanvasElement | null; anchorLook: readonly unknown[] | null;
    seen: number | undefined; lastEdit: number; timer: number; cam: Camera | null;
  }>({ base: null, look: null, anchor: null, anchorLook: null, seen: undefined, lastEdit: -Infinity, timer: 0, cam: null });
  const hideFlash = () => {
    const f = flashRef.current;
    window.clearTimeout(flash.current.timer);
    flash.current.cam = null;
    if (f && f.dataset.on !== undefined) delete f.dataset.on;
  };
  // The camera the photo was last painted with: the overlay follows it, so lines never run ahead of the photo.
  const painted = useMemo(createPaintedStore, []);
  const propsRef = useRef(props);
  propsRef.current = props;
  useEffect(() => {
    let previous: ViewPlan | null = null;
    return store.subscribe(() => {
      const next = store.get().draft;
      if (previous === next) return;
      previous = next;
      propsRef.current.onDraftChange?.(next);
    });
  }, [store]);
  const gesture = useRef<Gesture | null>(null);
  const pointers = useRef(new Map<number, Point>());
  const lastClick = useRef<{ t: number; at: Point } | null>(null);
  const palette = useRef<Palette | null>(null);
  const schedule = useRef<() => void>(() => {});

  const photoSize = (): Size => {
    const ph = propsRef.current.plan.photo;
    return ph ? { w: ph.widthPx, h: ph.heightPx } : { w: 1, h: 1 };
  };
  const planNow = (): ViewPlan => store.get().draft ?? propsRef.current.plan;
  const splitNow = (): number | null => {
    const s = store.get().split;
    return s !== undefined ? s : propsRef.current.display.split;
  };
  const targetsNow = () => {
    const st = store.get();
    return buildTargets({ plan: planNow(), tool: propsRef.current.tool, cam: st.cam, selectedTooth: propsRef.current.selectedTooth, split: splitNow(), view: st.view,
      way: propsRef.current.toothWay, near: !!st.nearTooth || !!st.active?.includes(":pt:"), gum: propsRef.current.gum, lineKeys: propsRef.current.lineKeys, group: groupOf(propsRef.current) });
  };
  // The designed teeth whose middle lies inside a frame drawn on the screen (screen px).
  const teethInFrame = (a: Point, b: Point): number[] => {
    const cam = store.get().cam, plan = planNow();
    const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
    return plan.teeth.filter((t) => {
      if (!inTreatmentScope(plan, t.fdi) || t.state === "kept" || t.outline.length < 3) return false;
      const c = toScreen(cam, toothFrame(t.outline).centre);
      return c.x >= x0 && c.x <= x1 && c.y >= y0 && c.y <= y1;
    }).map((t) => t.fdi);
  };
  // The scene's own unit: one CSS px at the type size the screen was drawn
  // for (16 px), more when the page is scaled up for a wide window. Handles,
  // lines and the camera live in these units, so they grow with the rails.
  const unit = useRef(1);
  const local = (e: { clientX: number; clientY: number }): Point => {
    const r = rootRef.current!.getBoundingClientRect();
    const x = (e.clientX - r.left) / unit.current;
    const y = (e.clientY - r.top) / unit.current;
    return { x: propsRef.current.display.mirror ? store.get().view.w - x : x, y };
  };
  const beforePanel = useRef<SavedCamera | null>(null);
  const beforePlacing = useRef<(SavedCamera & { plan: ViewPlan }) | null>(null);
  const currentCamera = (): SavedCamera => {
    const { cam, atFit } = beforePanel.current ?? store.get();
    return { cam, atFit };
  };
  const setCam = (cam: Camera, atFit = false) => {
    beforePanel.current = null;
    store.set({ cam, atFit });
  };
  const toothPanel = () => rootRef.current?.closest("main.sd-scene")?.querySelector<HTMLElement>(":scope > :is(.sd-tooth-window, .sd-aesthetic-window, .sd-library-window, .sd-scope-stage-window)");
  const clearOfToothPanel = (cam: Camera, atFit: boolean) => {
    const { revealTooth, asleep, display, plan } = propsRef.current;
    const sheet = window.matchMedia("(max-width: 780px)").matches;
    // A window beside the picture is cleared for its chosen tooth; a sheet over the bottom, for the whole picture.
    if ((!revealTooth && !sheet) || asleep || !rootRef.current) return cam;
    const panel = toothPanel()?.getBoundingClientRect();
    if (!panel?.width || !panel.height) return cam;
    const pane = rootRef.current.getBoundingClientRect();
    const { w, h } = store.get().view;
    const top = (panel.top - pane.top) / unit.current;
    const bottom = (panel.bottom - pane.top) / unit.current;
    if (sheet && atFit && top > 24 && top < h) {
      const photo = photoSize();
      const room = top - 12;
      if (photo.h * cam.s + 12 <= room) {
        const dy = Math.min(0, room - (cam.y + photo.h * cam.s));
        return dy ? { ...cam, y: cam.y + dy } : cam;
      }
      return fitCamera(photo, { w, h: room });
    }

    if (sheet && !revealTooth) {
      // A stage's sheet: the designed row in the middle of the room above it.
      const row = plan.teeth.filter((t) => t.state !== "kept" && inTreatmentScope(plan, t.fdi)).flatMap((t) => t.outline);
      if (row.length < 3 || top <= 24) return cam;
      const ys = row.map((p) => toScreen(cam, p).y);
      const dy = (top - 12) / 2 - (Math.min(...ys) + Math.max(...ys)) / 2;
      return Math.abs(dy) > 1 ? { ...cam, y: cam.y + dy } : cam;
    }
    const tooth = plan.teeth.find(t => t.fdi === revealTooth);
    if (!tooth?.outline.length) return cam;
    const hull = tooth.outline.map(p => toScreen(cam, p));
    const ys = hull.map(p => p.y);
    const minY = Math.min(...ys), maxY = Math.max(...ys) + 24; // the tilt handle below the tooth
    if (minY >= bottom || maxY <= top - 12) return cam;
    if (sheet) {
      const dy = clearPanelDelta(minY, maxY, top);
      return dy ? { ...cam, y: cam.y + dy } : cam;
    }
    const xs = hull.map(p => display.mirror ? w - p.x : p.x);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const left = (panel.left - pane.left) / unit.current, right = (panel.right - pane.left) / unit.current;
    if (minX >= right) return cam;
    const dx = clearPanelDelta(minX, maxX, left);
    return dx ? { ...cam, x: cam.x + (display.mirror ? -dx : dx) } : cam;
  };
  const setFramedCamera = (cam: Camera, atFit: boolean) => {
    const shown = clearOfToothPanel(cam, atFit);
    beforePanel.current = shown === cam ? null : { cam, atFit };
    store.set({ cam: shown, atFit });
  };
  // Where a stage window stands, from the scene's right edge, in scene units: `--sd-stage-window-room` (the window's
  // width, set with its look in tokens.css, and its offsets), measured on a probe so that any unit or calc resolves;
  // nothing on a narrow screen, where windows are sheets.
  const windowReserve = (): number => {
    if (typeof window === "undefined" || window.innerWidth < 781 || !rootRef.current) return 0;
    const probe = document.createElement("div");
    probe.style.cssText = "position:absolute;visibility:hidden;inline-size:var(--sd-stage-window-room, 19.3rem)";
    rootRef.current.appendChild(probe);
    const px = probe.getBoundingClientRect().width;
    probe.remove();
    return px / unit.current;
  };
  /**
   * The picture at rest: as large as the pane allows, and placed so that the designed row (with a small margin)
   * stands clear of where a stage window takes its place; the cheek beside it may lie under the window. The
   * photograph is moved left only as far as its left edge allows, and made smaller only as far as the row needs.
   * So no window ever covers the teeth worked on, and opening one never has to move the picture.
   */
  const clearOfWindow = (cam: Camera, view: Size): Camera => {
    const reserve = windowReserve();
    const placed = settled(beside(cam, view, reserve), view, reserve ? view.w - reserve - 16 : view.w);
    return centred(placed, view, reserve) ?? placed;
  };
  /**
   * No empty band on one side only. A photograph whose right edge is inside the pane (whole in it, or slid left
   * for the window's place and cut by the pane's left edge) stands whole in the pane's middle instead, with the
   * same margin on both sides, as large as leaves the designed row clear of the window's place. The teeth are
   * smaller for it at first (by a third where the row fills the photograph); the wheel brings them near. Where
   * it would cost more than two fifths (a row at the photograph's very edge) the placement by the room left of
   * the window stays, band and all.
   */
  const centred = (cam: Camera, view: Size, reserve: number): Camera | null => {
    const photo = photoSize(), clear = view.w - reserve - 16;
    const right = cam.x + photo.w * cam.s;
    if (!reserve || right > view.w + 0.5 || (cam.x < 0 && right > view.w - 1)) return null;
    const plan = propsRef.current.plan;
    const row = plan.teeth.filter((t) => inTreatmentScope(plan, t.fdi) && t.state !== "kept").flatMap((t) => t.outline);
    // The row's right edge, measured from the photograph's middle: what the window's place limits.
    const lever = row.length < 3 ? 0 : Math.max(...row.map((p) => p.x)) - photo.w / 2;
    const s = Math.min(cam.s, view.w / photo.w, lever > 0 ? (clear - view.w / 2) / lever : Infinity);
    if (!(s >= cam.s * 0.6)) return null;
    // Upright: a photograph lower than the pane in its middle, a taller one about what was in the pane's middle.
    const ph = photo.h * s, midY = (view.h / 2 - cam.y) / cam.s;
    const y = ph <= view.h ? (view.h - ph) / 2 : Math.min(0, Math.max(view.h - ph, view.h / 2 - midY * s));
    return { s, x: (view.w - photo.w * s) / 2, y };
  };
  /**
   * No empty band where the photograph could fill the room: a photograph smaller than the room (left of a stage
   * window's place) stands in its middle, a larger one reaches its edges. (Placed by the row alone, a retracted
   * photograph stood low with an empty band above it and cut on the left.)
   */
  const settled = (cam: Camera, view: Size, roomW: number): Camera => {
    const photo = photoSize(), pw = photo.w * cam.s, ph = photo.h * cam.s;
    const y = ph <= view.h ? (view.h - ph) / 2 : Math.min(0, Math.max(view.h - ph, cam.y));
    const x = pw <= roomW ? (roomW - pw) / 2 : Math.min(0, Math.max(roomW - pw, cam.x));
    return x === cam.x && y === cam.y ? cam : { ...cam, x, y };
  };
  const beside = (cam: Camera, view: Size, reserve: number): Camera => {
    const plan = propsRef.current.plan;
    const row = plan.teeth.filter((t) => inTreatmentScope(plan, t.fdi) && t.state !== "kept").flatMap((t) => t.outline);
    const clear = view.w - reserve - 16;
    if (row.length < 3 || clear >= view.w) return cam;
    const left = Math.min(...row.map((p) => p.x)), right = Math.max(...row.map((p) => p.x));
    const over = cam.x + right * cam.s - clear;
    if (over <= 0) return cam;
    // Slide left: as far as the photograph's left edge allows when it stands whole in the pane, and never past the
    // row's own left edge with its margin when the picture is near (a photograph already cut by the pane).
    const room = cam.x >= 0 ? cam.x : cam.x + left * cam.s - 16;
    if (over <= room) return { ...cam, x: cam.x - over };
    // Still over: smaller about the row, its right edge at the window's, its left at the pane's (or the photo's).
    const s = Math.max(cam.s * 0.5, Math.min(cam.s, (clear - 16) / Math.max(1, right - (cam.x >= 0 ? 0 : left))));
    const x = cam.x >= 0 ? 0 : 16 - left * s;
    const midY = (view.h / 2 - cam.y) / cam.s;
    return { s, x, y: cam.x >= 0 ? (view.h - photoSize().h * s) / 2 : view.h / 2 - midY * s };
  };
  const fitInRoom = (view: Size): Camera => {
    const fitted = fitCamera(photoSize(), view);
    return propsRef.current.placingRow ? fitted : clearOfWindow(fitted, view);
  };
  const fit = () => setFramedCamera(fitInRoom(store.get().view), true);
  // The camera the mouth framing set (until a hand moves it), and a glide on its way: a scene that changes size
  // (a stage gives its photograph the room) frames the same thing again instead of keeping a stale camera.
  const mouthCam = useRef<Camera | null>(null);
  const gliding = useRef<{ to: Camera; atFit: boolean; view: Size; mouth: boolean } | null>(null);
  const glideRaf = useRef(0);

  /** One short eased move of the picture to `to` (at once with reduced motion). */
  const glideTo = (to: Camera, atFit: boolean, mouth = false) => {
    cancelAnimationFrame(glideRaf.current);
    const from = store.get().cam;
    const view = store.get().view;
    const arrive = () => { gliding.current = null; mouthCam.current = mouth ? to : null; setFramedCamera(to, atFit); };
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return arrive();
    gliding.current = { to, atFit, view, mouth };
    const mid = { x: view.w / 2, y: view.h / 2 };
    const a = toPhoto(from, mid);
    const visible = clearOfToothPanel(to, atFit);
    const b = toPhoto(visible, mid);
    const t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / 260);
      const e = 1 - (1 - k) ** 3;
      const s = from.s * (visible.s / from.s) ** e;
      const c = { x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e };
      if (k < 1) {
        store.set({ cam: { s, x: mid.x - c.x * s, y: mid.y - c.y * s }, atFit: false });
        glideRaf.current = requestAnimationFrame(step);
      } else arrive();
    };
    glideRaf.current = requestAnimationFrame(step);
  };

  // Size of the scene: fill the parent, whatever it is. The picture stays where the person left it: windows lie over
  // the scene and do not resize it, a photograph put aside (size 0) keeps its camera for when it comes back, and
  // only a browser window resized fits a fitted picture again. Only the hand moves it (wheel, drag, double press).
  useLayoutEffect(() => {
    const el = rootRef.current!;
    const apply = () => {
      const r = el.getBoundingClientRect();
      const k = Math.max(0.5, parseFloat(getComputedStyle(document.documentElement).fontSize) / 16 || 1);
      unit.current = k;
      el.style.setProperty("--sd-scene-unit", `${k}px`);
      const next = { w: Math.round(r.width / k), h: Math.round(r.height / k) };
      const st = store.get();
      if (next.w === st.view.w && next.h === st.view.h) return;
      if (next.w === 0 || next.h === 0) return;
      const g = gliding.current;
      if (st.view.w === 0 || st.atFit || (g && g.atFit)) {
        if (g) { cancelAnimationFrame(glideRaf.current); gliding.current = null; }
        store.set({ view: next });
        setFramedCamera(fitInRoom(next), true);
        return;
      }
      store.set({ view: next });
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    palette.current = scenePalette(el);
    return () => ro.disconnect();
  }, [store]);

  // A different photo: fit it, then load its pixels.
  const url = props.plan.photo?.url ?? null;
  useLayoutEffect(() => {
    gesture.current = null;
    store.set({ draft: null, measure: null, active: null, image: null, imageUrl: url });
    if (store.get().view.w > 0) fit();
    if (!url) return;
    let cancelled = false;
    loadPhoto(url)
      .then((image) => {
        if (!cancelled && store.get().imageUrl === url) store.set({ image });
      })
      .catch(() => {
        /* the screen reports unreadable files; the scene stays empty */
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  // The panel can move the painted view just enough to expose the work; a close restores the camera
  // unless the person panned or zoomed while the panel was open.
  useLayoutEffect(() => {
    const narrow = () => window.matchMedia("(max-width: 780px)").matches;
    const adjust = () => {
      if (gesture.current || gliding.current) return;
      const { cam, atFit } = currentCamera();
      if (props.revealTooth || beforePanel.current || (narrow() && toothPanel())) setFramedCamera(cam, atFit);
    };
    adjust();
    // On a narrow screen a stage's sheet comes and goes over the picture: the picture is lifted above it and put back.
    const scene = rootRef.current?.closest("main.sd-scene");
    const opened = scene ? new MutationObserver(() => { if (narrow()) adjust(); }) : null;
    if (scene) opened!.observe(scene, { childList: true });
    const panel = props.revealTooth ? toothPanel() : null;
    const observer = panel ? new ResizeObserver(adjust) : null;
    if (panel) observer!.observe(panel);
    return () => { observer?.disconnect(); opened?.disconnect(); };
  }, [props.revealTooth, props.asleep, props.display.mirror, store]);

  useLayoutEffect(() => {
    if (props.placingRow && !props.asleep) {
      if (beforePlacing.current) return;
      beforePlacing.current = { ...currentCamera(), plan: props.plan };
      cancelAnimationFrame(glideRaf.current);
      gliding.current = null;
      fit();
      rootRef.current?.focus({ preventScroll: true });
    } else if (beforePlacing.current) {
      const saved = beforePlacing.current;
      beforePlacing.current = null;
      // A confirmed placement can move the row away from the previous close-up.
      if (saved.plan !== props.plan) {
        const row = props.plan.teeth.filter(t => t.fdi < 30 && t.fdi % 10 <= 3 && t.state !== "kept").flatMap(t => t.outline);
        if (row.length) {
          const xs = row.map(p => p.x), ys = row.map(p => p.y);
          const middle = toScreen(saved.cam, { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 });
          const { view } = store.get();
          if (middle.x < 12 || middle.x > view.w - 12 || middle.y < 12 || middle.y > view.h - 12) {
            setFramedCamera(clearOfWindow(frameCamera(row, photoSize(), view), view), false);
            return;
          }
        }
      }
      setFramedCamera(saved.cam, saved.atFit);
    }
  }, [props.placingRow, props.asleep, store]);

  // A new plan from outside ends any draft; a drag in progress is abandoned.
  useLayoutEffect(() => {
    if (gesture.current?.kind === "edit") gesture.current = null;
    store.set({ draft: null, measure: null, active: null });
  }, [props.plan, store]);

  /** The cells over the crowns that changed between two pictures of the same view, lit and fading. */
  const showChange = (before: HTMLCanvasElement, after: HTMLCanvasElement, plan: ViewPlan, cam: Camera, dpr: number) => {
    const target = flashRef.current;
    // With reduced motion nothing lights and fades over the picture.
    if (!target || (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false)) return;
    // Only over the crowns (with a margin for the gum fitted to them): the rest of the photograph is not the design's.
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const t of plan.teeth) {
      if (t.state === "kept" || !inTreatmentScope(plan, t.fdi)) continue;
      for (const q of t.outline) {
        const at = toScreen(cam, q);
        x0 = Math.min(x0, at.x); y0 = Math.min(y0, at.y); x1 = Math.max(x1, at.x); y1 = Math.max(y1, at.y);
      }
    }
    if (!(x1 > x0 && y1 > y0)) return;
    const pad = 12;
    const bx = Math.max(0, Math.floor((x0 - pad) * dpr)), by = Math.max(0, Math.floor((y0 - pad) * dpr));
    const bw = Math.min(after.width, Math.ceil((x1 + pad) * dpr)) - bx, bh = Math.min(after.height, Math.ceil((y1 + pad) * dpr)) - by;
    if (bw < 4 || bh < 4) return;
    const a = before.getContext("2d")!.getImageData(bx, by, bw, bh).data;
    const b = after.getContext("2d")!.getImageData(bx, by, bw, bh).data;
    const cell = Math.max(4, Math.round(6 * dpr));
    const cells = changedCells(a, b, bw, bh, cell);
    target.dataset.cells = String(cells.count);
    if (!cells.count) return;
    if (target.width !== after.width || target.height !== after.height) { target.width = after.width; target.height = after.height; }
    drawChangedCells(target, cells, { x: bx, y: by }, cell, dpr);
    window.clearTimeout(flash.current.timer);
    delete target.dataset.on;
    void target.offsetWidth;
    target.dataset.on = "";
    flash.current.cam = cam;
    flash.current.timer = window.setTimeout(hideFlash, FLASH_MS);
  };

  // Paint on the next frame whenever anything drawn changes.
  useEffect(() => {
    let raf = 0;
    // What the last whole painting was made of: the camera and view apart, everything `paintScene` reads.
    let lastWhole: { look: readonly unknown[]; cam: Camera; view: Size; at: number } | null = null;
    // The whole painting waits for the view (or a run of edits) to rest: one painting, not one per wheel tick.
    let settleTimer = 0;
    let settling = false;
    // When the plan last changed: edits in a run (a slider dragged, keys held, steps pressed in a row) are shown by
    // the light preview painter and painted whole once they rest.
    let lastEdit = -Infinity;
    let lastPlan: unknown = null;
    const settleSoon = (ms: number) => {
      window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(() => { settling = true; schedule.current(); }, ms);
    };
    // A drag carries its crowns from the picture painted last if that picture differs from the plan in its teeth at
    // most (the carry tells the teeth apart by content). A plan written on release or by an undo is a new object,
    // and a drag begun before the picture at rest was painted again (within a quarter of a second) painted the whole
    // picture at each move of the pointer instead.
    let compared: { painted: ViewPlan; plan: ViewPlan; same: boolean } | null = null;
    const carriesFor = (c: PaintCache, plan: ViewPlan) => {
      if (c.plan === plan) return true;
      if (compared?.painted !== c.plan || compared.plan !== plan) compared = { painted: c.plan, plan, same: sameButTeeth(c.plan, plan) };
      return compared.same;
    };
    const draw = () => {
      raf = 0;
      const canvas = canvasRef.current;
      if (!canvas || !layer || !palette.current) return;
      // A photograph put aside (the other of a pair, under its thumbnail) is not painted until it is shown again.
      if (propsRef.current.asleep) return;
      const st = store.get();
      const dpr = (window.devicePixelRatio || 1) * unit.current;
      const W = Math.round(st.view.w * dpr);
      const H = Math.round(st.view.h * dpr);
      if (canvas.width !== W || canvas.height !== H) {
        canvas.width = W;
        canvas.height = H;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const p = propsRef.current;
      // The light stands on the picture it was made for: the view moved, it goes.
      if (flash.current.cam && flash.current.cam !== st.cam) hideFlash();
      const settle = settling;
      settling = false;
      const split = st.split !== undefined ? st.split : p.display.split;
      const look = [st.image, st.draft ?? p.plan, p.display.after, split, p.contourPreview, p.exposedDentition, p.waxupLayer, W, H, dpr, p.display.hidden];
      const sameLook = !!lastWhole && look.every((v, i) => v === lastWhole!.look[i]);
      // The scene alone changed its size (a window resized; a browser's own bar sliding in and out of a full-screen
      // window, which changes the height for a second): W and H apart, the look is the same.
      const resized = !sameLook && !!lastWhole && look.every((v, i) => i === LOOK_W || i === LOOK_H || v === lastWhole!.look[i]);
      const sameView = !!lastWhole && lastWhole.cam === st.cam && lastWhole.view === st.view;
      // A camera can be restored before the full painter catches up with the temporary view.
      const drawn = painted.get();
      if (sameLook && sameView && drawn?.cam === st.cam && drawn.view === st.view) return;
      // The camera or the view alone moved (the wheel, a pinch, a pan, a glide): the last whole painting is laid
      // at the new camera in one draw, over the photograph drawn there, at the screen's rate; the whole painting
      // follows once the view rests. Its pixels at rest are those of a painting made at that camera.
      // So is it when the scene changed its size: the whole painting costs hundreds of milliseconds, and until it was
      // done the old picture stood stretched to the new size — the photograph grew and shrank for a second when a
      // bar passed (7 December 2026).
      const held = cache.current;
      if ((sameLook || resized) && !settle && !st.draft && held && held.image === st.image && held.plan === p.plan && held.split === split
        && held.after === p.display.after && held.hidden === p.display.hidden) {
        paintScene({ ctx, layer, dpr, view: st.view, cam: st.cam, image: st.image, plan: p.plan, after: false, split: null, palette: palette.current, hidden: p.display.hidden });
        const k = st.cam.s / held.cam.s;
        ctx.save();
        ctx.setTransform(k, 0, 0, k, dpr * (st.cam.x - k * held.cam.x), dpr * (st.cam.y - k * held.cam.y));
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(held.whole, 0, 0);
        ctx.restore();
        painted.set({ cam: st.cam, view: st.view });
        settleSoon(220);
        return;
      }
      // An edit in a run (the plan changed again within a moment of the last change), or a window's slider held: the
      // last whole picture stays until the new one is painted, once the edits rest. Crowns whose box changed are
      // carried into their new boxes from it; nothing is drawn by a lighter painter (its flat crowns flashed white
      // between button presses).
      const plan = st.draft ?? p.plan;
      const now = performance.now();
      const inRun = plan !== lastPlan && lastPlan !== null && now - lastEdit < 700;
      if (plan !== lastPlan) { lastEdit = now; lastPlan = plan; }
      const kept = cache.current;
      if ((inRun || p.contourPreview) && !settle && !st.draft && lastWhole && kept && kept.cam === st.cam && kept.view === st.view
        && kept.image === st.image && kept.W === W && kept.H === H && kept.split === split && kept.after === p.display.after && kept.hidden === p.display.hidden) {
        if (!carryCrowns(ctx, kept, plan, dpr, st.cam, !!(p.exposedDentition || plan.exposed))) {
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.drawImage(kept.whole, 0, 0);
        }
        painted.set({ cam: st.cam, view: st.view });
        settleSoon(250);
        return;
      }
      // While a tooth is dragged, the picture painted last (whole, on release or at rest) is carried: each crown the
      // drag changes is taken from it and laid into its new box, over the photograph where it stood. The full
      // painter (`paintScene`) costs hundreds of milliseconds on a retracted photograph and runs again on release.
      const c = cache.current;
      if (st.draft && c && c.cam === st.cam && c.view === st.view && c.image === st.image && carriesFor(c, p.plan)
        && c.W === W && c.H === H && c.split === (st.split !== undefined ? st.split : p.display.split) && c.after === p.display.after && c.hidden === p.display.hidden) {
        if (carryCrowns(ctx, c, st.draft, dpr, st.cam, !!(p.exposedDentition || p.plan.exposed))) {
          painted.set({ cam: st.cam, view: st.view });
          return;
        }
      }
      // How many times the whole picture was painted: a browser test holds hover and drag to the overlay and the carry.
      canvas.dataset.paints = String(Number(canvas.dataset.paints ?? 0) + 1);
      paintScene({
        ctx,
        layer,
        dpr,
        view: st.view,
        cam: st.cam,
        image: st.image,
        plan: st.draft ?? p.plan,
        after: p.display.after,
        // The whole painter always: a held slider's steps are carried above, and painted whole when they rest.
        contourPreview: false,
        exposedDentition: p.exposedDentition,
        split: st.split !== undefined ? st.split : p.display.split,
        palette: palette.current,
        waxup: p.waxupLayer ? { layer: p.waxupLayer } : p.waxupLayer,
        hidden: p.display.hidden,
      });
      lastWhole = { look, cam: st.cam, view: st.view, at: performance.now() };
      painted.set({ cam: st.cam, view: st.view });
      // The picture at rest, kept for the drags to come: the whole of it, and the photograph alone.
      if (!st.draft && st.image) {
        const whole = c?.whole ?? document.createElement("canvas"), photo = c?.photo ?? document.createElement("canvas");
        for (const k of [whole, photo]) { if (k.width !== W || k.height !== H) { k.width = W; k.height = H; } }
        // Cleared first: where the picture is transparent (round the photograph) an older camera's pixels would stay.
        const wg = whole.getContext("2d")!;
        wg.clearRect(0, 0, W, H);
        wg.drawImage(canvas, 0, 0);
        const pg = photo.getContext("2d")!;
        pg.setTransform(1, 0, 0, 1, 0, 0);
        pg.clearRect(0, 0, W, H);
        // With the photograph's layer off, where a crown stood is the scene's ground.
        paintScene({ ctx: pg, layer, dpr, view: st.view, cam: st.cam, image: st.image, plan: p.plan, after: false, split: null, palette: palette.current, hidden: p.display.hidden });
        cache.current = { whole, photo, cam: st.cam, view: st.view, image: st.image, plan: p.plan, W, H,
          split: st.split !== undefined ? st.split : p.display.split, after: p.display.after, hidden: p.display.hidden };
        // The design at rest (no preview over it): an edit of the form or the colour since the last such picture is
        // lit where it changed it; this picture is the one the next edit is told against.
        const asked = p.changeFlash;
        if (asked?.resting) {
          const f = flash.current;
          const frame = [st.cam, st.view, st.image, W, H, split, p.display.after, p.display.hidden, p.display.mirror, p.display.monochrome];
          if (asked.key !== f.seen) {
            // Edits in a row (steps pressed, keys held) are told against the picture before the first of them: each
            // step alone may change too little to be seen.
            const now = performance.now();
            if (now - f.lastEdit > BURST_MS || !f.anchor) {
              const was = f.anchor;
              f.anchor = f.base;
              f.anchorLook = f.look;
              f.base = was;
            }
            f.lastEdit = now;
            if (f.anchor && f.anchorLook && frame.every((v, i) => v === f.anchorLook![i])) showChange(f.anchor, canvas, p.plan, st.cam, dpr);
          }
          f.seen = asked.key;
          const base = f.base ?? document.createElement("canvas");
          if (base.width !== W || base.height !== H) { base.width = W; base.height = H; }
          const bg = base.getContext("2d")!;
          bg.clearRect(0, 0, W, H);
          bg.drawImage(canvas, 0, 0);
          f.base = base;
          f.look = frame;
        }
      } else if (!st.draft) cache.current = null;
    };
    schedule.current = () => {
      if (!raf) raf = requestAnimationFrame(draw);
    };
    // Only what is painted asks for a paint: the camera, the view, the photograph, the plan being dragged and the
    // divider. What the hand only hovers (the lit zone, the cursor, the number beside a drag) is the overlay's.
    let seen: unknown[] = [];
    const unsub = store.subscribe(() => {
      const st = store.get();
      const now = [st.cam, st.view, st.image, st.draft, st.split];
      if (now.every((v, i) => v === seen[i])) return;
      seen = now;
      schedule.current();
    });
    schedule.current();
    return () => {
      unsub();
      cancelAnimationFrame(raf);
      window.clearTimeout(settleTimer);
    };
  }, [store, layer, painted]);
  useLayoutEffect(() => schedule.current(), [props.plan, props.display, props.waxupLayer, props.contourPreview, props.exposedDentition, props.asleep]);
  useLayoutEffect(() => {
    if (!props.onPickPhotoShade) return;
    setCursor("crosshair");
    if (props.focusPhotoShadePicker) rootRef.current?.focus({ preventScroll: true });
    return () => setCursor("");
  }, [!!props.onPickPhotoShade, props.focusPhotoShadePicker]);

  // The teeth are worked on close: the screen says which framing it wants,
  // the whole face or the mouth, and the picture glides there. Without that
  // word the tool decides, and leaving it puts the picture back where it was.
  // A camera already nearer than the mouth framing is left alone, and a hand
  // on the picture is never overruled until the wanted framing changes.
  const backCam = useRef<{ cam: Camera; atFit: boolean } | null>(null);
  const framed = useRef<{ url: string | null; framing: "face" | "mouth" } | null>(null);
  const wanted = props.framing ?? (props.tool === "teeth" || props.tool === "mouth" ? "mouth" : "face");
  const framable = props.plan.teeth.length > 0 || props.plan.mouthOpening.length >= 3;
  useEffect(() => {
    const st = store.get();
    const p = propsRef.current;
    if (!p.plan.photo || p.placingRow || st.view.w === 0) return;
    const samePhoto = framed.current?.url === url;
    if (samePhoto && framed.current?.framing === wanted) return;
    const glide = glideTo;
    if (wanted === "mouth") {
      const pts = [...p.plan.mouthOpening, ...p.plan.teeth.flatMap((t) => t.outline)];
      if (pts.length < 3) {
        // Nothing to frame yet: the fitted photo stands until the teeth are known.
        if (!samePhoto) framed.current = { url, framing: "face" };
        return;
      }
      framed.current = { url, framing: "mouth" };
      const to = clearOfWindow(frameCamera(pts, photoSize(), st.view), st.view);
      const actual = currentCamera();
      if (actual.cam.s >= to.s * 0.9) return;
      backCam.current = actual;
      glide(to, false, true);
      return;
    }
    framed.current = { url, framing: "face" };
    const back = backCam.current;
    backCam.current = null;
    if (!samePhoto) return; // a new photo arrives fitted
    if (p.framing === undefined) {
      if (back) glide(back.atFit ? fitInRoom(st.view) : back.cam, back.atFit);
    } else if (!st.atFit) glide(fitInRoom(st.view), true);
  }, [wanted, url, framable, store]);
  // A hand on the picture takes it over from a glide.
  useEffect(() => {
    const el = rootRef.current!;
    const stop = () => { cancelAnimationFrame(glideRaf.current); gliding.current = null; };
    el.addEventListener("pointerdown", stop, true);
    el.addEventListener("wheel", stop, { capture: true, passive: true });
    return () => {
      stop();
      el.removeEventListener("pointerdown", stop, true);
      el.removeEventListener("wheel", stop, true);
    };
  }, []);

  // Wheel and Safari's trackpad pinch need non-passive listeners.
  useEffect(() => {
    const el = rootRef.current!;
    const onWheel = (e: WheelEvent) => {
      if (!propsRef.current.plan.photo) return;
      e.preventDefault();
      const st = store.get();
      const at = local(e);
      const kind = classifyWheel({ ctrlKey: e.ctrlKey, metaKey: e.metaKey, deltaMode: e.deltaMode, deltaX: e.deltaX, deltaY: e.deltaY, wheelDeltaY: (e as unknown as { wheelDeltaY?: number }).wheelDeltaY });
      if (kind === "zoom") setCam(zoomAt(st.cam, wheelZoomFactor(e), at, photoSize(), st.view));
      else setCam(panBy(st.cam, { x: -e.deltaX / unit.current, y: -e.deltaY / unit.current }, photoSize(), st.view));
    };
    let gestureStart: { cam: Camera } | null = null;
    type GestureEv = Event & { scale: number; clientX: number; clientY: number };
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      gestureStart = { cam: store.get().cam };
    };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      const g = e as GestureEv;
      if (!gestureStart || !propsRef.current.plan.photo) return;
      const st = store.get();
      const factor = (gestureStart.cam.s * g.scale) / st.cam.s;
      setCam(zoomAt(st.cam, factor, local(g), photoSize(), st.view));
    };
    const onGestureEnd = (e: Event) => {
      e.preventDefault();
      gestureStart = null;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("gesturestart", onGestureStart);
    el.addEventListener("gesturechange", onGestureChange);
    el.addEventListener("gestureend", onGestureEnd);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", onGestureStart);
      el.removeEventListener("gesturechange", onGestureChange);
      el.removeEventListener("gestureend", onGestureEnd);
    };
  }, [store]);

  // Escape abandons the drag in progress, wherever focus is.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Alt") store.set({ singleTooth: e.altKey });
      if (e.type !== "keydown" || e.key !== "Escape") return;
      const g = gesture.current;
      if (!g || (g.kind !== "edit" && g.kind !== "divider" && g.kind !== "marquee")) return;
      e.preventDefault();
      e.stopPropagation();
      if (g.kind === "marquee") store.set({ marquee: null });
      if (g.kind === "divider") store.set({ split: undefined });
      gesture.current = null;
      store.set({ draft: null, measure: null, active: null });
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKey, true);
    };
  }, [store]);

  const setCursor = (c: string) => {
    if (rootRef.current && rootRef.current.style.cursor !== c) rootRef.current.style.cursor = c;
  };

  // Over the chosen tooth or close beside it: its fine points show.
  const nearChosen = (at: Point): boolean => {
    const p = propsRef.current;
    if (p.tool !== "teeth" || p.selectedTooth === null) return false;
    const tooth = planNow().teeth.find((t) => t.fdi === p.selectedTooth);
    if (!tooth || tooth.outline.length < 3) return false;
    const cam = store.get().cam, w = toPhoto(cam, at);
    return pointInPolygon(w, tooth.outline) || distToPolyline(w, tooth.outline, true).d * cam.s < 34;
  };
  const targetAt = (at: Point, pointer: Pointer, modifiers: { metaKey: boolean; ctrlKey: boolean }) => {
    const hit = hitTest(targetsNow(), at, pointer);
    // An unchosen design has the same body drag as the chosen tooth. Protected teeth can still be selected.
    if (hit?.kind === "tooth" && propsRef.current.tool === "teeth") {
      const tooth = planNow().teeth.find(item => item.fdi === hit.fdi);
      if (tooth && !isEditLocked(tooth)) {
        const zone = { kind: "body" } as const;
        return withModifier({ kind: "tooth-zone", id: zoneId(hit.fdi, zone), fdi: hit.fdi, zone, at }, modifiers);
      }
    }
    return withModifier(hit, modifiers);
  };
  const cursorFor = (t: Target | null): string => {
    if (propsRef.current.registration?.onPick || propsRef.current.onPickPhotoShade) return "crosshair";
    // Over the photograph in the Teeth stage a drag draws a frame; elsewhere it moves the photograph.
    if (!t) return !propsRef.current.plan.photo ? "default" : propsRef.current.tool === "teeth" && propsRef.current.onSelectTeeth ? "crosshair" : "grab";
    switch (t.kind) {
      case "divider":
        return "ew-resize";
      case "line-point":
      case "mouth-point":
        return "move";
      case "line-body":
        return "move";
      case "mouth-edge":
        return "copy";
      case "tooth":
        return "pointer";
      case "tooth-zone":
        return ZONE_CURSOR[t.zone.kind] ?? "move";
      case "tooth-zones":
        return "default";
      case "tooth-point":
        return t.name === "cusp" ? "ns-resize" : t.name === "turn" ? "all-scroll" : t.name === "tilt" ? TILT_CURSOR : "move";
      case "group-handle":
      case "tooth-handle": {
        if (t.kind === "tooth-handle" && t.role === "rotate") return "grab";
        const a = ((Math.atan2(t.dir.y, t.dir.x) * 180) / Math.PI + 180) % 180;
        return a < 22.5 || a >= 157.5 ? "ew-resize" : a < 67.5 ? "nwse-resize" : a < 112.5 ? "ns-resize" : "nesw-resize";
      }
    }
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    // A hand on the picture takes the light of the last change away: it does not flash under a drag.
    hideFlash();
    const p = propsRef.current;
    // The wheel held down moves the photograph, as in the 3D view, wherever it is pressed.
    const middle = e.pointerType === "mouse" && e.button === 1;
    if (!p.plan.photo || (e.pointerType === "mouse" && e.button !== 0 && !middle)) return;
    if (middle) e.preventDefault();
    const at = local(e);
    const pointer = e.pointerType as Pointer;
    store.set({ pointer });
    pointers.current.set(e.pointerId, at);
    try {
      rootRef.current!.setPointerCapture(e.pointerId);
    } catch {
      /* a pointer the browser no longer tracks: the gesture still works without capture */
    }

    if (pointers.current.size === 2) {
      // A second finger: whatever the first began is abandoned for a pinch.
      const [a, b] = [...pointers.current.values()] as [Point, Point];
      if (gesture.current?.kind === "divider") store.set({ split: undefined });
      gesture.current = { kind: "pinch", startDist: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)), startMid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, startCam: store.get().cam };
      store.set({ draft: null, measure: null, active: null });
      return;
    }
    if (pointers.current.size > 2) return;
    if (middle) {
      gesture.current = { kind: "pan", id: e.pointerId, last: at, down: at, moved: false, hit: null, aux: true };
      setCursor("grabbing");
      return;
    }

    const hit = p.registration?.onPick || p.onPickPhotoShade ? null : targetAt(at, pointer, e);
    const cam = store.get().cam;
    const start = toPhoto(cam, at);

    if (hit?.kind === "divider") {
      gesture.current = { kind: "divider", id: e.pointerId, moved: false };
      store.set({ active: hit.id, split: splitNow() });
      return;
    }
    // In the Teeth stage a drag that does not start on a tooth or a handle draws a frame that chooses the teeth inside
    // it; the photograph moves with two fingers on a trackpad or with the wheel held.
    // A finger on a touch screen still moves the photograph.
    if ((e.pointerType !== "touch" || e.shiftKey) && p.tool === "teeth" && p.onSelectTeeth && !p.gum && !(p.registration?.onPick || p.onPickPhotoShade)
      && (!hit || hit.kind === "tooth-zones" || (hit.kind !== "tooth" && hit.kind !== "tooth-zone" && hit.kind !== "group-handle" && hit.kind !== "tooth-point"))) {
      gesture.current = { kind: "marquee", id: e.pointerId, down: at };
      store.set({ marquee: { a: at, b: at }, hot: null });
      setCursor("crosshair");
      return;
    }
    const editable =
      hit &&
      (hit.kind === "line-point" ||
        hit.kind === "line-body" ||
        hit.kind === "mouth-point" ||
        hit.kind === "mouth-edge" ||
        hit.kind === "tooth-handle" ||
        hit.kind === "group-handle" ||
        hit.kind === "tooth-zone" ||
        hit.kind === "tooth-point");
    if (hit && editable) {
      if (hit.kind === "tooth-point" && hit.gum && p.selectedTooth !== hit.fdi) p.onSelectTooth(hit.fdi);
      let plan = planNow();
      let target: Target = hit;
      if (hit.kind === "mouth-edge") {
        plan = insertMouthPoint(plan, hit.index, start);
        target = { kind: "mouth-point", id: `mouth:${hit.index + 1}`, index: hit.index + 1, at };
        store.set({ draft: plan });
      }
      gesture.current = { kind: "edit", id: e.pointerId, drag: { target, plan, start, scale: cam.s, memo: {} }, down: at, moved: false };
      store.set({ active: target.id, hot: target.id, singleTooth: e.altKey });
      setCursor(cursorFor(target) === "grab" ? "grabbing" : cursorFor(target));
      // After the browser's own focus on press, so arrows go on with this handle.
      const id = target.id;
      setTimeout(() => rootRef.current?.querySelector<SVGGElement>(`[data-target="${id}"]`)?.focus({ preventScroll: true }), 0);
      return;
    }
    gesture.current = { kind: "pan", id: e.pointerId, last: at, down: at, moved: false, hit };
  };

  // The drag's latest position, applied once per animation frame (and at once on release).
  const dragAt = useRef<{ at: Point; alt: boolean } | null>(null);
  const dragRaf = useRef(0);
  const flushDrag = () => {
    if (dragRaf.current) cancelAnimationFrame(dragRaf.current);
    dragRaf.current = 0;
    const g = gesture.current, next = dragAt.current;
    dragAt.current = null;
    if (!g || g.kind !== "edit" || !next) return;
    const r = dragResult(g.drag, next.at, gestureScope(propsRef.current, g.drag.target, next.alt));
    store.set({ draft: r.plan, measure: r.measure, singleTooth: next.alt });
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = propsRef.current;
    const at = local(e);
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, at);
    const g = gesture.current;
    const st = store.get();

    if (!g) {
      if (e.pointerType === "mouse" && p.plan.photo) {
        const hit = targetAt(at, "mouse", e);
        store.set({ hot: hit ? hit.id : null, nearTooth: nearChosen(at), singleTooth: e.altKey });
        setCursor(cursorFor(hit));
      }
      return;
    }
    switch (g.kind) {
      case "pinch": {
        if (pointers.current.size < 2) return;
        const [a, b] = [...pointers.current.values()] as [Point, Point];
        const dist = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const panned = panBy(g.startCam, { x: mid.x - g.startMid.x, y: mid.y - g.startMid.y }, photoSize(), st.view);
        setCam(zoomAt(panned, (g.startCam.s * (dist / g.startDist)) / panned.s, mid, photoSize(), st.view));
        return;
      }
      case "pan": {
        if (e.pointerId !== g.id) return;
        if (!g.moved && Math.hypot(at.x - g.down.x, at.y - g.down.y) < CLICK_SLOP) return;
        g.moved = true;
        setCursor("grabbing");
        setCam(panBy(st.cam, { x: at.x - g.last.x, y: at.y - g.last.y }, photoSize(), st.view));
        g.last = at;
        return;
      }
      case "marquee": {
        if (e.pointerId !== g.id) return;
        store.set({ marquee: { a: g.down, b: at } });
        return;
      }
      case "divider": {
        if (e.pointerId !== g.id || !p.plan.photo) return;
        g.moved = true;
        const x = toPhoto(st.cam, at).x / p.plan.photo.widthPx;
        const split = Math.max(0, Math.min(1, x));
        store.set({ split });
        p.onDisplayChange({ ...p.display, split });
        return;
      }
      case "edit": {
        if (e.pointerId !== g.id) return;
        if (!g.moved && Math.hypot(at.x - g.down.x, at.y - g.down.y) < CLICK_SLOP) return;
        g.moved = true;
        // Pointer moves come faster than frames: the latest one is taken once per frame.
        dragAt.current = { at: toPhoto(st.cam, at), alt: e.altKey };
        if (!dragRaf.current) dragRaf.current = requestAnimationFrame(flushDrag);
        return;
      }
    }
  };

  const finish = (e: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const p = propsRef.current;
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (!g) return;
    if (g.kind === "pinch") {
      if (pointers.current.size === 0) gesture.current = null;
      return;
    }
    if (g.id !== e.pointerId) return;
    gesture.current = null;
    const at = local(e);

    if (g.kind === "marquee") {
      store.set({ marquee: null });
      setCursor(cursorFor(targetAt(at, store.get().pointer, e)));
      if (cancelled || !p.onSelectTeeth) return;
      // A press without a drag is a click on the photograph: nothing is chosen; two of them fit the photograph.
      if (Math.hypot(at.x - g.down.x, at.y - g.down.y) < CLICK_SLOP) {
        if (isDouble(at)) fit(); else p.onSelectTooth(null);
        return;
      }
      p.onSelectTeeth(teethInFrame(g.down, at));
      return;
    }
    if (g.kind === "divider") {
      const split = store.get().split;
      store.set({ active: null });
      if (!cancelled && split !== undefined && split !== p.display.split) p.onDisplayChange({ ...p.display, split });
      requestAnimationFrame(() => store.set({ split: undefined }));
      return;
    }
    if (g.kind === "edit") {
      cancelAnimationFrame(dragRaf.current);
      dragRaf.current = 0;
      dragAt.current = null;
      // What was lit for the drag goes with it: the next move of the pointer lights what is under it on the new outline.
      store.set({ measure: null, active: null, hot: null });
      if (cancelled) { store.set({ draft: null }); return; }
      const moved = g.moved || Math.hypot(at.x - g.down.x, at.y - g.down.y) >= CLICK_SLOP;
      const target = g.drag.target;
      const draft = moved
        ? dragResult(g.drag, toPhoto(store.get().cam, at), gestureScope(p, target, e.altKey)).plan
        : g.drag.plan;
      if (draft !== p.plan) {
        store.set({ draft });
        p.onPlanChange(draft);
        // If the screen took it, the new plan prop already cleared the draft.
        requestAnimationFrame(() => {
          if (!gesture.current) store.set({ draft: null });
        });
      } else {
        store.set({ draft: null });
        if (!moved && target.kind === "mouth-point" && isDouble(at)) {
          const next = removeMouthPoint(p.plan, target.index);
          if (next !== p.plan) p.onPlanChange(next);
        }
      }
      if (!moved && e.shiftKey && target.kind === "tooth-zone" && p.tool === "teeth" && p.onSelectTeeth) {
        // Shift and a press on a tooth: it joins the teeth chosen, or leaves them.
        const now = new Set(groupOf(p) ?? (p.selectedTooth !== null ? [p.selectedTooth] : []));
        if (now.has(target.fdi)) now.delete(target.fdi); else now.add(target.fdi);
        p.onSelectTeeth([...now]);
        return;
      }
      if (target.kind === "tooth-zone" && p.selectedTooth !== target.fdi) p.onSelectTooth(target.fdi);
      return;
    }
    // A pan that did not move is a click.
    if (cancelled) return;
    setCursor(cursorFor(targetAt(at, store.get().pointer, e)));
    if (g.moved || g.aux) return;
    if (p.registration?.onPick || p.onPickPhotoShade) {
      pickPhotoPoint(at, p);
      return;
    }
    if (isDouble(at) && !g.hit) {
      fit();
      return;
    }
    if (!p.gum && (p.tool === "none" || p.tool === "teeth")) {
      const fdi = g.hit?.kind === "tooth" ? g.hit.fdi : null;
      if (fdi !== p.selectedTooth) p.onSelectTooth(fdi);
    }
  };

  const pickPhotoPoint = (at: Point, p: SceneProps) => {
    const { cam, image } = store.get();
    const point = toPhoto(cam, at);
    if (p.onPickPhotoShade) {
      // The same crowns, and the same light, as the painter reads for this photograph (paint.ts).
      const designed = p.exposedDentition || p.plan.exposed ? crownsForRetractedPhoto(p.plan) : undefined;
      const extent = designed?.flatMap(t => t.outline);
      const lighting = estimateDesignPhotoLighting(image?.levels[0], p.plan, extent, designed);
      p.onPickPhotoShade(samplePhotoShade(image, point, lighting, pickRadiusPx(p.plan, image ?? { w: 0, h: 0 })));
      return;
    }
    if (p.plan.photo && point.x >= 0 && point.y >= 0 && point.x <= p.plan.photo.widthPx && point.y <= p.plan.photo.heightPx) {
      p.registration?.onPick?.(point);
    }
  };

  const isDouble = (at: Point): boolean => {
    const now = performance.now();
    const prev = lastClick.current;
    const dbl = !!prev && now - prev.t < DOUBLE_MS && Math.hypot(at.x - prev.at.x, at.y - prev.at.y) < 8;
    lastClick.current = dbl ? null : { t: now, at };
    return dbl;
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const p = propsRef.current;
    if (!p.plan.photo) return;
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key] as [number, number] | undefined;
    const st = store.get();
    if ((p.registration?.onPick || p.onPickPhotoShade) && e.target === rootRef.current) {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        pickPhotoPoint({ x: st.view.w / 2, y: st.view.h / 2 }, p);
      } else if (step) {
        e.preventDefault();
        const distance = e.shiftKey ? 32 : 8;
        const mirrored = p.display.mirror ? -1 : 1;
        setCam(panBy(st.cam, { x: -step[0] * distance * mirrored, y: -step[1] * distance }, photoSize(), st.view));
      } else if (e.key === "+" || e.key === "-") {
        e.preventDefault();
        setCam(zoomAt(st.cam, e.key === "+" ? 1.15 : 1 / 1.15, { x: st.view.w / 2, y: st.view.h / 2 }, photoSize(), st.view));
      }
      return;
    }
    const focused = (e.target as Element).closest?.("[data-target]")?.getAttribute("data-target");
    const focusedGum = p.gum && focused ? targetsNow().find((target) => target.id === focused && target.kind === "tooth-point" && target.gum) : undefined;
    if (focusedGum?.kind === "tooth-point" && (step || e.key === "Enter" || e.key === " ")) {
      if (p.selectedTooth !== focusedGum.fdi) p.onSelectTooth(focusedGum.fdi);
      if (!step) { e.preventDefault(); return; }
    }
    if (focused === "divider") {
      const amount = e.shiftKey ? 0.05 : 0.01;
      const current = splitNow() ?? 0.5;
      const next = e.key === "Home" ? 0 : e.key === "End" ? 1 : step ? current + (step[0] - step[1]) * amount : null;
      if (next === null) return;
      e.preventDefault();
      p.onDisplayChange({ ...p.display, split: Math.max(0, Math.min(1, next)) });
      return;
    }
    if (!step) return;
    const cam = store.get().cam;
    const k = (e.shiftKey ? 10 : 1) / cam.s;
    const d = { x: step[0] * k, y: step[1] * k };
    if (focused) {
      const t = targetsNow().find((x) => x.id === focused);
      if (!t || !("at" in t)) return;
      e.preventDefault();
      const start = toPhoto(cam, t.at);
      const r = dragResult({ target: t, plan: p.plan, start }, { x: start.x + d.x, y: start.y + d.y }, gestureScope(p, t, e.altKey));
      if (r.plan !== p.plan) p.onPlanChange(r.plan);
      return;
    }
    if (p.tool === "teeth" && p.selectedTooth !== null) {
      e.preventDefault();
      const next = editTooth(p.plan, p.selectedTooth, { kind: "move", d }, e.altKey ? false : (p.shapeScope ?? p.editScope ?? false));
      if (next !== p.plan) p.onPlanChange(next);
    }
  };

  return (
    <div
      ref={rootRef}
      className="sd-scene"
      data-monochrome={props.display.monochrome ? "true" : undefined}
      data-mirror={props.display.mirror ? "true" : undefined}
      tabIndex={0}
      role="group"
      aria-label={props.photoLabel ?? "Photo"}
      aria-description={props.onPickPhotoShade
        ? "Sample a tooth on the original photo. Arrow keys pan, plus and minus zoom, Enter samples the centre."
        : props.placingRow ? "Mark the places on the original photo. Arrow keys pan, plus and minus zoom, Enter marks the centre."
        : props.registration?.onPick ? "Choose the matching point. Arrow keys pan, plus and minus zoom, Enter marks the centre." : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => finish(e, false)}
      onPointerCancel={(e) => finish(e, true)}
      onPointerLeave={() => {
        if (!gesture.current) store.set({ hot: null });
      }}
      onKeyDown={onKeyDown}
    >
      <div className="sd-scene-stage">
        <canvas ref={canvasRef} className="sd-scene-canvas" />
        <canvas ref={flashRef} className="sd-scene-flash" aria-hidden="true" />
        {/* A scene put to sleep (the other photograph of a pair, waiting as a thumbnail) draws no outlines or handles. */}
        {!props.asleep && <Overlay store={store} painted={painted} plan={props.plan} tool={props.tool} display={props.display} selectedTooth={props.selectedTooth} editScope={props.editScope} shapeScope={props.shapeScope} toothWay={props.toothWay} gum={props.gum} photoGumCurves={props.photoGumCurves} lineKeys={props.lineKeys} registration={props.registration} pickingPhotoShade={!!props.onPickPhotoShade} />}
      </div>
    </div>
  );
}
