/**
 * One record on the matching screen: a photograph to mark and look at closely (`PhotoPane`: zoom, pan, pins to
 * drag, a loupe), or a scan in 3D; `pane` gives the one the record is. Apart from the screen because it is the
 * largest single piece of it and knows nothing of the pairs.
 */
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import type { PhotoBox } from "../face/matchPhotos";
import type { Point2 } from "../core/frames";
import { pickScan } from "../scan";
import { wheelZoomFactor } from "../scene/camera";
import type { ScanOverlay } from "../scene/ScanScene";
import type { ImportedPhoto } from "./photo";
import { is3D, type Mark, type Medium } from "./recordMedium";
import { Tooltip } from "../ui/controls";

const ScanScene = lazy(async () => ({ default: (await import("../scene/ScanScene")).ScanScene }));

const ZOOM_MAX = 16;
const DRAG_SLOP = 4;
/** The loupe shows the place under the pointer this many times nearer, up to this many screen pixels per photo pixel. */
const LOUPE_NEARER = 3;
const LOUPE_PIXEL = 12;

/**
 * A photo to mark and to look at closely. The wheel or a pinch zooms at the
 * pointer, two fingers or a held button move the picture, a press that does
 * not move marks a point, and a pin is moved by dragging it. Where a press
 * would put a point, and while a pin is dragged, a loupe shows the place
 * nearer. The pin that is chosen is drawn in the accent colour, in this pane
 * and in its pair's; the pin under the pointer lights its pair as well.
 */
export function PhotoPane({
  photo,
  marks,
  onPick,
  overlay,
  label,
  focus,
  numbered = false,
  selected = null,
  pendingIndex = null,
  hot = null,
  fresh = null,
  odd = null,
  onSelect,
  onMove,
  onHover,
}: {
  photo: ImportedPhoto;
  marks: readonly Mark[];
  /** A press that does not move marks a point here. */
  onPick?: (p: Point2) => void;
  overlay?: ReactNode;
  label: string;
  /** The part of the photo to bring near, until a hand has moved the picture. */
  focus?: PhotoBox;
  numbered?: boolean;
  selected?: number | null;
  pendingIndex?: number | null;
  hot?: number | null;
  fresh?: number | null;
  odd?: number | null;
  onSelect?: (index: number | null) => void;
  onMove?: (index: number, p: Point2) => void;
  onHover?: (index: number | null) => void;
}) {
  const [zoom, setZoom] = useState(1);
  const [center, setCenter] = useState({ x: photo.widthPx / 2, y: photo.heightPx / 2 });
  const [cursor, setCursor] = useState(center);
  const [dragged, setDragged] = useState<{ index: number; at: Point2 } | null>(null);
  const [panning, setPanning] = useState(false);
  /** Where a press would land, in the photo, while the pointer is over a pane that takes points. */
  const [aim, setAim] = useState<Point2 | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [viewport, setViewport] = useState<{ width: number; height: number } | null>(null);
  // The pins are drawn in the unit of the screen's type, like everything else: larger on a larger interface.
  const [unit, setUnit] = useState(1);
  useEffect(() => {
    const node = svg.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      setViewport({ width: entry.contentRect.width, height: entry.contentRect.height });
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      setUnit(rem > 0 ? rem / 16 : 1);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const vw = Math.max(viewport?.width ?? 480, 1),
    vh = Math.max(viewport?.height ?? 320, 1);
  // Photo pixels per screen pixel: the whole photo fits at zoom 1, and a nearer view fills the pane.
  const fit = Math.max(photo.widthPx / vw, photo.heightPx / vh);
  const scale = fit / zoom;
  const w = vw * scale,
    h = vh * scale;
  const hold = (value: number, shown: number, whole: number) =>
    shown >= whole ? whole / 2 : Math.max(shown / 2, Math.min(whole - shown / 2, value));
  const middle = { x: hold(center.x, w, photo.widthPx), y: hold(center.y, h, photo.heightPx) };
  const x = middle.x - w / 2,
    y = middle.y - h / 2;
  const inPhoto = (p: Point2): Point2 => ({
    x: Math.max(0, Math.min(photo.widthPx, p.x)),
    y: Math.max(0, Math.min(photo.heightPx, p.y)),
  });
  const isInside = (p: Point2) => p.x >= 0 && p.x <= photo.widthPx && p.y >= 0 && p.y <= photo.heightPx;
  const photoPoint = (event: { clientX: number; clientY: number }): Point2 | null => {
    const ctm = svg.current?.getScreenCTM();
    if (!ctm) return null;
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(ctm.inverse());
    return { x: p.x, y: p.y };
  };
  const handled = useRef(false);
  // Zoom keeping the photo point under `offset` (screen px from the pane's middle) where it is.
  const zoomAbout = (factor: number, offset: Point2 = { x: 0, y: 0 }) => {
    const next = Math.max(1, Math.min(ZOOM_MAX, zoom * factor));
    if (next === zoom) return;
    handled.current = true;
    const nextScale = fit / next;
    setCenter({ x: middle.x + offset.x * (scale - nextScale), y: middle.y + offset.y * (scale - nextScale) });
    setZoom(next);
  };
  const live = useRef({ zoomAbout });
  live.current = { zoomAbout };
  const framed = useRef("");
  const focusKey = focus ? [focus.x0, focus.y0, focus.x1, focus.y1].map((v) => v.toFixed(1)).join("/") : "";
  useEffect(() => {
    // What the program offers is brought near at once; a picture the hand has moved is left where it is.
    if (!focus || !viewport || handled.current || framed.current === focusKey) return;
    framed.current = focusKey;
    const need = Math.max(
      (focus.x1 - focus.x0) / (viewport.width * 0.62),
      (focus.y1 - focus.y0) / (viewport.height * 0.5),
      fit / ZOOM_MAX,
    );
    if (fit / need <= 1.15) return;
    setZoom(fit / need);
    setCenter({ x: (focus.x0 + focus.x1) / 2, y: (focus.y0 + focus.y1) / 2 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey, viewport, fit]);
  // The wheel must be refused to the page, which a listener given by React cannot do.
  useEffect(() => {
    const node = svg.current;
    if (!node) return;
    const onWheel = (event: WheelEvent) => {
      // As on a map: two fingers, a wheel or a pinch bring the picture nearer at the pointer; a held button moves it.
      event.preventDefault();
      const box = node.getBoundingClientRect();
      live.current.zoomAbout(wheelZoomFactor(event), {
        x: event.clientX - (box.left + box.width / 2),
        y: event.clientY - (box.top + box.height / 2),
      });
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => node.removeEventListener("wheel", onWheel);
  }, []);

  type Gesture =
    | { kind: "pan"; id: number; x: number; y: number; moved: boolean; from: Point2; scale: number }
    | { kind: "pin"; id: number; x: number; y: number; moved: boolean; index: number; grab: Point2 };
  const gesture = useRef<Gesture | null>(null);
  const pick = (p: Point2) => {
    if (!isInside(p)) return;
    setCursor(p);
    onPick?.(p);
  };
  const marking = !!onPick && selected === null;
  // The loupe: the place a press would mark, or the pin being dragged.
  const seen = dragged?.at ?? (marking && !panning ? aim : null);
  const nearer = Math.min(LOUPE_NEARER, LOUPE_PIXEL * scale);
  const loupeSize = Math.max(96, Math.min(132 * unit, Math.min(vw, vh) * 0.3));
  const loupe =
    seen && nearer >= 1.4
      ? (() => {
          const px = (seen.x - x) / scale,
            py = (seen.y - y) / scale;
          const gap = loupeSize / 2 + 26;
          return {
            left: Math.max(loupeSize / 2 + 4, Math.min(vw - loupeSize / 2 - 4, px)),
            top: py - gap - loupeSize / 2 < 4 ? py + gap : py - gap,
            reach: (loupeSize / 2) * (scale / nearer),
            unit: scale / nearer,
          };
        })()
      : null;
  return (
    <div className="sd-record-photo">
      <svg
        ref={svg}
        viewBox={`${x} ${y} ${w} ${h}`}
        aria-label={label}
        role="group"
        tabIndex={0}
        data-panning={panning || undefined}
        data-marking={marking ? "" : undefined}
        onDragStart={(event) => event.preventDefault()}
        onPointerDown={(event) => {
          if (event.button !== 0 || gesture.current) return;
          const at = photoPoint(event);
          if (!at) return;
          const pin = (event.target as Element).closest<SVGGElement>("[data-pin]");
          const index = pin ? Number(pin.dataset.pin) : -1;
          const mark = marks[index];
          const base = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
          if (mark && onMove) {
            gesture.current = { ...base, kind: "pin", index, grab: { x: mark.x - at.x, y: mark.y - at.y } };
            onSelect?.(index);
          } else gesture.current = { ...base, kind: "pan", from: middle, scale };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const g = gesture.current;
          if (!g || g.id !== event.pointerId) {
            if (!g && onPick) {
              const at = photoPoint(event);
              const overPin = !!(event.target as Element).closest?.("[data-pin]");
              setAim(at && isInside(at) && !overPin ? at : null);
            }
            return;
          }
          const dx = event.clientX - g.x,
            dy = event.clientY - g.y;
          if (!g.moved && Math.hypot(dx, dy) < DRAG_SLOP) return;
          g.moved = true;
          if (g.kind === "pan") {
            handled.current = true;
            setPanning(true);
            setCenter({ x: g.from.x - dx * g.scale, y: g.from.y - dy * g.scale });
          } else {
            const at = photoPoint(event);
            if (at) setDragged({ index: g.index, at: inPhoto({ x: at.x + g.grab.x, y: at.y + g.grab.y }) });
          }
        }}
        onPointerUp={(event) => {
          const g = gesture.current;
          if (!g || g.id !== event.pointerId) return;
          gesture.current = null;
          setPanning(false);
          if (g.kind === "pin") {
            if (g.moved && dragged) onMove?.(g.index, dragged.at);
            setDragged(null);
          } else if (!g.moved) {
            // A press that did not move: put the chosen pin away, or mark a point.
            if (selected !== null && onSelect) onSelect(null);
            else {
              const at = photoPoint(event);
              if (at) pick(at);
            }
          }
        }}
        onPointerCancel={() => {
          gesture.current = null;
          setPanning(false);
          setDragged(null);
        }}
        onPointerLeave={() => setAim(null)}
        onPointerOver={(event) => {
          const pin = (event.target as Element).closest<SVGGElement>("[data-pin]");
          if (pin) onHover?.(Number(pin.dataset.pin));
        }}
        onPointerOut={(event) => {
          if ((event.target as Element).closest("[data-pin]")) onHover?.(null);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            onPick?.(cursor);
            return;
          }
          const d = (event.shiftKey ? 10 : 1) * scale;
          const step: Record<string, Point2> = {
            ArrowRight: { x: d, y: 0 },
            ArrowLeft: { x: -d, y: 0 },
            ArrowUp: { x: 0, y: -d },
            ArrowDown: { x: 0, y: d },
          };
          const s = step[event.key];
          if (!s) return;
          event.preventDefault();
          const chosen = selected === null ? undefined : marks[selected];
          if (chosen && onMove) {
            // The chosen pin goes with the arrows; without one they move the crosshair.
            onMove(selected!, inPhoto({ x: chosen.x + s.x, y: chosen.y + s.y }));
            return;
          }
          const next = inPhoto({ x: cursor.x + s.x, y: cursor.y + s.y });
          setCursor(next);
          if (next.x < x || next.y < y || next.x > x + w || next.y > y + h) setCenter(next);
        }}
      >
        <image href={photo.url} x={0} y={0} width={photo.widthPx} height={photo.heightPx} pointerEvents="none" />
        {/* A point is put on the photograph itself: what lies over it steps aside while one is placed or moved. */}
        {!dragged && !(marking && aim) && overlay}
        {marks.map((mark, i) => {
          const at = dragged?.index === i ? dragged.at : mark;
          return (
            <g
              key={i}
              data-pin={i}
              transform={`translate(${at.x} ${at.y}) scale(${scale * unit})`}
              className={
                "sd-record-pin" +
                (i === selected ? " is-selected" : "") +
                (i === pendingIndex ? " is-pending" : "") +
                (i === hot ? " is-hot" : "") +
                (i === fresh ? " is-fresh" : "") +
                (i === odd ? " is-odd" : "")
              }
            >
              <circle className="sd-record-pin-hit" r="11" />
              <circle className="sd-record-pin-ring" r="9" />
              <circle className="sd-record-pin-dot" r="4" />
              {numbered && (
                <text x="8" y="-6">
                  {i + 1}
                </text>
              )}
            </g>
          );
        })}
        <path
          className="sd-record-cursor"
          d={`M${cursor.x - 5 * scale} ${cursor.y}h${10 * scale}M${cursor.x} ${cursor.y - 5 * scale}v${10 * scale}`}
        />
      </svg>
      {loupe && seen && (
        <div
          className="sd-record-loupe"
          aria-hidden="true"
          style={{ left: loupe.left, top: loupe.top, width: loupeSize, height: loupeSize }}
        >
          <svg viewBox={`${seen.x - loupe.reach} ${seen.y - loupe.reach} ${2 * loupe.reach} ${2 * loupe.reach}`}>
            <image href={photo.url} x={0} y={0} width={photo.widthPx} height={photo.heightPx} />
            {marks.map((mark, i) =>
              dragged?.index === i ? null : (
                <circle key={i} className="sd-record-loupe-pin" cx={mark.x} cy={mark.y} r={3 * unit * loupe.unit} />
              ),
            )}
            <path
              className="sd-record-loupe-cross"
              d={[
                [-1, 0],
                [1, 0],
                [0, -1],
                [0, 1],
              ]
                .map(
                  ([ux, uy]) =>
                    `M${seen.x + ux! * 5 * loupe.unit} ${seen.y + uy! * 5 * loupe.unit}L${seen.x + ux! * loupe.reach} ${seen.y + uy! * loupe.reach}`,
                )
                .join("")}
            />
          </svg>
        </div>
      )}
      <div className="sd-record-zoom" role="group" aria-label={label + " zoom"}>
        <Tooltip hint="Show the whole photo again" side="top">
          <button
            type="button"
            aria-label={"Fit " + label}
            disabled={zoom === 1}
            onClick={() => {
              handled.current = true;
              setZoom(1);
              setCenter({ x: photo.widthPx / 2, y: photo.heightPx / 2 });
            }}
          >
            Fit
          </button>
        </Tooltip>
        <Tooltip label="Zoom out" hint="Show more of the photo, smaller" side="top">
          <button type="button" aria-label={"Zoom out " + label} disabled={zoom === 1} onClick={() => zoomAbout(1 / 1.5)}>
            −
          </button>
        </Tooltip>
        <Tooltip label="Zoom in" hint="Bring the photo nearer to mark a place exactly" side="top">
          <button
            type="button"
            aria-label={"Zoom in " + label}
            disabled={zoom === ZOOM_MAX}
            onClick={() => zoomAbout(1.5)}
          >
            +
          </button>
        </Tooltip>
      </div>
    </div>
  );
}

export type PinHandling = {
  selected: number | null;
  pendingIndex?: number | null;
  hot?: number | null;
  fresh?: number | null;
  odd?: number | null;
  numbered?: boolean;
  focus?: PhotoBox;
  onSelect: (index: number | null) => void;
  onMove: (index: number, p: Point2) => void;
  onHover?: (index: number | null) => void;
};

export function pane(
  medium: Medium,
  label: string,
  marks: readonly Mark[],
  onPick: ((p: Mark) => void) | undefined,
  pins: PinHandling,
  overlay?: ReactNode,
  scanOverlay?: ScanOverlay,
) {
  if (medium.kind === "photo")
    return <PhotoPane photo={medium.photo} label={label} marks={marks} onPick={onPick} overlay={overlay} {...pins} />;
  return (
    <Suspense fallback={<p>Opening scan…</p>}>
      <ScanScene
        label={label}
        mesh={medium.scan.mesh}
        waxup={scanOverlay}
        markers={marks.filter(is3D).map((point, i) => ({ point, label: String(i + 1) }))}
        onPickRay={
          onPick
            ? (ray) => {
                const hit = pickScan(medium.scan.mesh, ray);
                if (hit) onPick(hit.point);
              }
            : undefined
        }
      />
    </Suspense>
  );
}
