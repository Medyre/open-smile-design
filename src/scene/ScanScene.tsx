import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { Matrix4, Point2, Point3 } from "../core/frames";
import {
  combineScanBounds,
  sliceMeshByPlane,
  type ScanMesh,
  type SectionPlane,
  type SectionSlice,
  type SourceTriangleMesh,
} from "../scan";
import { classifyWheel, wheelZoomFactor, type Size } from "./camera";
import {
  DEFAULT_SCAN_CAMERA,
  SCAN_CAMERA_PRESETS,
  orbitScan,
  panScan,
  projectScanPoint,
  scanPickRay,
  scanView,
  zoomScan,
  type ScanCameraPreset,
  type ScanRay,
} from "./scanCamera";
import type { CrownOverlayMesh } from "./designCrowns";
import { createScanRenderer, crownPickCheck, scanBufferSize } from "./scanRender";
import "./scanScene.css";

export type ScanOverlay = {
  readonly mesh: SourceTriangleMesh;
  readonly sourceFromMesh: Matrix4;
};

export type ScanLayers = {
  readonly scan?: boolean;
  readonly opposing?: boolean;
  readonly crowns?: boolean;
  readonly waxup?: boolean;
};

export type ScanSceneProps = {
  readonly mesh: ScanMesh;
  readonly opposing?: ScanMesh | null;
  readonly crowns?: CrownOverlayMesh | null;
  readonly selectedTooth?: number | null;
  readonly affectedTeeth?: readonly number[];
  readonly onSelectTooth?: (fdi: number) => void;
  readonly waxup?: ScanOverlay | null;
  readonly showOriginal?: boolean;
  readonly layers?: ScanLayers;
  readonly section?: SectionPlane | null;
  readonly cameraPreset?: { readonly id: ScanCameraPreset; readonly seq: number } | null;
  readonly label?: string;
  readonly visible?: boolean;
  readonly resetKey?: number;
  /** The ray is in the original scan's source frame. */
  readonly onPickRay?: (ray: ScanRay) => void;
  readonly markers?: readonly { readonly point: Point3; readonly label: string }[];
};

type Pointer = ReactPointerEvent<HTMLDivElement>;
type Drag = { id: number; start: Point2; last: Point2; pan: boolean; moved: boolean };
type Pinch = { midpoint: Point2; distance: number };
type RendererStatus = "preparing" | "ready" | "lost" | "unavailable";

const distance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);
const delta = (a: Point2, b: Point2) => ({ x: a.x - b.x, y: a.y - b.y });
const directions: Partial<Record<string, Point2>> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

const AXIS_LABELS: Record<SectionPlane["axis"], string> = {
  x: "Sagittal (X)",
  y: "Occlusal (Y)",
  z: "Frontal (Z)",
};

function readPinch(pointers: Map<number, Point2>): Pinch | null {
  const iterator = pointers.values();
  const a = iterator.next().value;
  const b = iterator.next().value;
  if (!a || !b) return null;
  return { midpoint: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, distance: Math.max(1, distance(a, b)) };
}

function slicePath(slice: SectionSlice): string {
  const parts: string[] = [];
  for (const [a, b] of slice.segments) {
    parts.push(`M${a.x.toFixed(2)} ${a.y.toFixed(2)}L${b.x.toFixed(2)} ${b.y.toFixed(2)}`);
  }
  return parts.join("");
}

export function ScanScene({
  mesh,
  opposing = null,
  crowns,
  selectedTooth, affectedTeeth, onSelectTooth,
  waxup,
  showOriginal = true,
  layers,
  section = null,
  cameraPreset = null,
  label = "3D scan",
  visible = true,
  resetKey,
  onPickRay,
  markers,
}: ScanSceneProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const markersRef = useRef<SVGSVGElement>(null);
  const description = useId();
  const [status, setStatus] = useState<RendererStatus>("preparing");
  const [overlayFailed, setOverlayFailed] = useState(false);

  const showScanLayer = layers?.scan ?? showOriginal;
  const showOpposingLayer = (layers?.opposing ?? true) && !!opposing;
  const showCrownsLayer = (layers?.crowns ?? true) && !!crowns;
  const showWaxupLayer = (layers?.waxup ?? true) && !!waxup;

  const sceneBounds = useMemo(
    () => (opposing ? combineScanBounds([mesh.bounds, opposing.bounds]) : mesh.bounds),
    [mesh.bounds, opposing],
  );

  const camera = useRef(DEFAULT_SCAN_CAMERA);
  const schedule = useRef(() => {});
  const ready = useRef(false);
  const pickCrown = useRef<(at: Point2) => number | undefined>(() => undefined);
  const current = useRef({
    visible,
    markers,
    opposing,
    crowns, selectedTooth, affectedTeeth,
    waxup,
    showScanLayer,
    showOpposingLayer,
    showCrownsLayer,
    showWaxupLayer,
    section,
    sceneBounds,
  });
  current.current = {
    visible,
    markers,
    opposing,
    crowns, selectedTooth, affectedTeeth,
    waxup,
    showScanLayer,
    showOpposingLayer,
    showCrownsLayer,
    showWaxupLayer,
    section,
    sceneBounds,
  };
  const pointers = useRef(new Map<number, Point2>());
  const drag = useRef<Drag | null>(null);
  const pinch = useRef<Pinch | null>(null);

  function resetView() {
    camera.current = DEFAULT_SCAN_CAMERA;
    schedule.current();
  }

  function resetGesture() {
    pointers.current.clear();
    drag.current = null;
    pinch.current = null;
    rootRef.current?.removeAttribute("data-dragging");
  }

  useLayoutEffect(() => {
    resetGesture();
    resetView();
  }, [mesh, resetKey]);

  useLayoutEffect(() => {
    if (!cameraPreset) return;
    resetGesture();
    camera.current = SCAN_CAMERA_PRESETS[cameraPreset.id];
    schedule.current();
  }, [cameraPreset]);

  useLayoutEffect(() => {
    if (!visible) resetGesture();
    schedule.current();
  }, [visible, markers, opposing, crowns, selectedTooth, affectedTeeth, waxup, showScanLayer, showOpposingLayer, showCrownsLayer, showWaxupLayer, section, sceneBounds]);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const root = rootRef.current!;
    let renderer: ReturnType<typeof createScanRenderer> | null = null;
    let opposingRenderer: ReturnType<typeof createScanRenderer> | null = null;
    let opposingMesh: ScanMesh | null | undefined;
    let designRenderer: ReturnType<typeof createScanRenderer> | null = null;
    let designMesh: SourceTriangleMesh | null | undefined;
    let waxupRenderer: ReturnType<typeof createScanRenderer> | null = null;
    let waxupMesh: ScanOverlay | null | undefined;
    let opposingFailed = false;
    let waxupFailed = false;
    let crownsFailed = false;
    let context: WebGL2RenderingContext | null = null;
    let raf = 0;
    let lost = false;
    let unavailable = false;
    setStatus("preparing");

    function draw(pickAt?: Point2): number | undefined {
      const view = root.getBoundingClientRect();
      const state = current.current;
      const shown = state.visible && view.width > 0 && view.height > 0;
      const size = shown ? { w: view.width, h: view.height } : { w: 0, h: 0 };
      const pixels = scanBufferSize(size, window.devicePixelRatio || 1);
      if (canvas.width !== pixels.w) canvas.width = pixels.w;
      if (canvas.height !== pixels.h) canvas.height = pixels.h;
      if (!shown || lost || unavailable) return;

      const bounds = state.sceneBounds;

      if (!renderer) {
        try {
          const gl = canvas.getContext("webgl2", { alpha: true, depth: true, antialias: true, powerPreference: "low-power" });
          if (!gl) throw new Error("WebGL 2 is unavailable");
          context = gl;
          renderer = createScanRenderer(gl, { ...mesh, bounds });
          ready.current = true;
          setStatus("ready");
        } catch {
          unavailable = true;
          setStatus("unavailable");
          return;
        }
      }
      const viewCamera = scanView(camera.current, size);
      if (opposingMesh !== state.opposing) {
        opposingRenderer?.dispose();
        opposingRenderer = null;
        opposingMesh = state.opposing;
        try {
          if (opposingMesh && context) opposingRenderer = createScanRenderer(context, { ...opposingMesh, bounds });
          opposingFailed = false;
        } catch {
          opposingFailed = true;
        }
      }
      if (designMesh !== state.crowns) {
        designRenderer?.dispose();
        designRenderer = null;
        designMesh = state.crowns;
        try {
          if (designMesh && context) designRenderer = createScanRenderer(context, { ...designMesh, bounds }, true);
          crownsFailed = false;
        } catch {
          crownsFailed = true;
        }
      }
      if (waxupMesh !== state.waxup) {
        waxupRenderer?.dispose();
        waxupRenderer = null;
        waxupMesh = state.waxup;
        try {
          if (waxupMesh && context) {
            waxupRenderer = createScanRenderer(context, { ...waxupMesh.mesh, bounds }, false, waxupMesh.sourceFromMesh);
          }
          waxupFailed = false;
        } catch {
          waxupFailed = true;
        }
      }
      setOverlayFailed(opposingFailed || crownsFailed || waxupFailed);
      const gl = context;
      if (!gl) return;
      let pickedFdi: number | undefined;
      const drawLayers = (picking: boolean) => {
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        const drawOpts = { section: state.section, picking } as const;
        const anyOther = (state.showOpposingLayer && !!opposingRenderer)
          || (state.showCrownsLayer && !!designRenderer)
          || (state.showWaxupLayer && !!waxupRenderer);
        if (state.showScanLayer || !anyOther) renderer?.draw(viewCamera, "scan", drawOpts);
        if (state.showOpposingLayer) opposingRenderer?.draw(viewCamera, "opposing", drawOpts);
        if (state.showCrownsLayer) designRenderer?.draw(viewCamera, "crowns", {
          ...drawOpts, ranges: state.crowns?.crownRanges, selected: state.selectedTooth, affected: state.affectedTeeth,
        });
        if (state.showWaxupLayer) waxupRenderer?.draw(viewCamera, "waxup", drawOpts);
      };
      if (pickAt && state.showCrownsLayer && state.crowns?.crownRanges) {
        // Draw only the clicked pixel with FDI colours. All other visible layers
        // write depth too, so covered or sectioned crowns cannot be selected.
        const x = Math.min(pixels.w - 1, Math.floor(pickAt.x * pixels.w / size.w));
        const y = Math.max(0, pixels.h - 1 - Math.floor(pickAt.y * pixels.h / size.h));
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(x, y, 1, 1);
        gl.disable(gl.DITHER);
        drawLayers(true);
        const pixel = new Uint8Array(4);
        gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        gl.disable(gl.SCISSOR_TEST);
        gl.enable(gl.DITHER);
        const fdi = pixel[0]!;
        if (pixel[2] === 255 && pixel[1] === crownPickCheck(fdi) &&
          state.crowns.crownRanges.some(range => range.fdi === fdi)) pickedFdi = fdi;
      }
      drawLayers(false);
      const layer = markersRef.current;
      state.markers?.forEach(({ point }, index) => {
        const node = layer?.children[index] as SVGGElement | undefined;
        if (!node) return;
        const at = projectScanPoint(point, bounds, viewCamera, size);
        node.style.display = at ? "" : "none";
        if (at) node.setAttribute("transform", `translate(${at.x} ${at.y})`);
      });
      return pickedFdi;
    }

    function requestDraw() {
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); });
    }

    function onLost(event: Event) {
      event.preventDefault();
      renderer = null;
      opposingRenderer = null;
      opposingMesh = undefined;
      designRenderer = null;
      designMesh = undefined;
      waxupRenderer = null;
      waxupMesh = undefined;
      context = null;
      lost = true;
      ready.current = false;
      resetGesture();
      setStatus("lost");
    }

    function onRestored() {
      lost = false;
      unavailable = false;
      requestDraw();
    }

    canvas.addEventListener("webglcontextlost", onLost);
    canvas.addEventListener("webglcontextrestored", onRestored);
    const observer = new ResizeObserver(requestDraw);
    observer.observe(root);
    window.addEventListener("resize", requestDraw);
    pickCrown.current = draw;
    schedule.current = requestDraw;
    requestDraw();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", requestDraw);
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      cancelAnimationFrame(raf);
      renderer?.dispose();
      opposingRenderer?.dispose();
      designRenderer?.dispose();
      waxupRenderer?.dispose();
      ready.current = false;
      pickCrown.current = () => undefined;
      schedule.current = () => {};
    };
  }, [mesh, sceneBounds]);

  useEffect(() => {
    const root = rootRef.current!;
    const handleWheel = (event: WheelEvent) => {
      if (!ready.current || !current.current.visible) return;
      event.preventDefault();
      const { at, size } = pointerIn(root, event);
      if (size.w <= 0 || size.h <= 0) return;
      const kind = classifyWheel({
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        deltaMode: event.deltaMode,
        deltaX: event.deltaX,
        deltaY: event.deltaY,
        wheelDeltaY: (event as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY,
      });
      camera.current = kind === "zoom"
        ? zoomScan(camera.current, wheelZoomFactor(event), at, size)
        : panScan(camera.current, { x: -event.deltaX, y: -event.deltaY }, size);
      schedule.current();
    };
    let lastScale = 1;
    const beginPinch = (event: Event) => {
      if (!ready.current || !current.current.visible) return;
      event.preventDefault();
      lastScale = 1;
    };
    const changePinch = (event: Event) => {
      if (!ready.current || !current.current.visible) return;
      event.preventDefault();
      // Safari trackpad magnification is reported as a proprietary GestureEvent.
      const gesture = event as Event & { clientX: number; clientY: number; scale: number };
      const { at, size } = pointerIn(root, gesture);
      if (size.w <= 0 || size.h <= 0 || !(gesture.scale > 0)) return;
      camera.current = zoomScan(camera.current, gesture.scale / lastScale, at, size);
      lastScale = gesture.scale;
      schedule.current();
    };
    root.addEventListener("wheel", handleWheel, { passive: false });
    root.addEventListener("gesturestart", beginPinch);
    root.addEventListener("gesturechange", changePinch);
    return () => {
      root.removeEventListener("wheel", handleWheel);
      root.removeEventListener("gesturestart", beginPinch);
      root.removeEventListener("gesturechange", changePinch);
    };
  }, []);

  const sectionProfile = useMemo(() => {
    if (!section || !visible) return null;
    const entries: { kind: "scan" | "opposing" | "crowns" | "waxup"; label: string; slice: SectionSlice }[] = [];
    if (showScanLayer) entries.push({ kind: "scan", label: "Scan", slice: sliceMeshByPlane(mesh, section) });
    if (showOpposingLayer && opposing) {
      entries.push({ kind: "opposing", label: "Opposing", slice: sliceMeshByPlane(opposing, section) });
    }
    if (showCrownsLayer && crowns) {
      entries.push({ kind: "crowns", label: "Crowns", slice: sliceMeshByPlane(crowns, section) });
    }
    if (showWaxupLayer && waxup) {
      entries.push({ kind: "waxup", label: "Wax-up", slice: sliceMeshByPlane(waxup.mesh, section, waxup.sourceFromMesh) });
    }
    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (const { slice } of entries) {
      if (!slice.bounds) continue;
      if (slice.bounds.minU < minU) minU = slice.bounds.minU;
      if (slice.bounds.maxU > maxU) maxU = slice.bounds.maxU;
      if (slice.bounds.minV < minV) minV = slice.bounds.minV;
      if (slice.bounds.maxV > maxV) maxV = slice.bounds.maxV;
    }
    const hasContours = Number.isFinite(minU) && Number.isFinite(minV);
    const pad = hasContours ? Math.max(2, Math.max(maxU - minU, maxV - minV) * 0.12) : 5;
    const viewMinU = hasContours ? minU - pad : -10;
    const viewMinV = hasContours ? minV - pad : -10;
    const spanU = hasContours ? Math.max(4, maxU - minU + 2 * pad) : 20;
    const spanV = hasContours ? Math.max(4, maxV - minV + 2 * pad) : 20;
    return {
      axisLabel: AXIS_LABELS[section.axis],
      offsetMm: section.offsetMm,
      hasContours,
      viewBox: `${viewMinU.toFixed(2)} ${viewMinV.toFixed(2)} ${spanU.toFixed(2)} ${spanV.toFixed(2)}`,
      strokeWidth: Math.max(spanU, spanV) * 0.014,
      scaleMm: spanU >= 16 ? 5 : 2,
      scaleOrigin: { u: viewMinU + spanU * 0.06, v: viewMinV + spanV * 0.92 },
      paths: entries.map((entry) => ({
        kind: entry.kind,
        label: entry.label,
        d: slicePath(entry.slice),
        count: entry.slice.segments.length,
      })),
    };
  }, [section, visible, showScanLayer, showOpposingLayer, showCrownsLayer, showWaxupLayer, mesh, opposing, crowns, waxup]);

  function pick(at: Point2, size: Size) {
    if (size.w <= 0 || size.h <= 0) return;
    if (at.x < 0 || at.y < 0 || at.x > size.w || at.y > size.h) return;
    if (onPickRay) {
      const ray = scanPickRay(at, sceneBounds, scanView(camera.current, size), size);
      if (ray) onPickRay(ray);
    } else if (onSelectTooth && showCrownsLayer) {
      const fdi = pickCrown.current(at);
      if (fdi !== undefined) onSelectTooth(fdi);
    }
  }

  function pointerDown(event: Pointer) {
    if (!ready.current || !visible || event.button > 2) return;
    const root = event.currentTarget;
    const { at } = pointerIn(root, event);
    pointers.current.set(event.pointerId, at);
    root.focus({ preventScroll: true });
    try {
      root.setPointerCapture(event.pointerId);
    } catch {
      // The browser can cancel an input before its pointer is captured.
    }
    if (pointers.current.size === 1) {
      drag.current = { id: event.pointerId, start: at, last: at, moved: false, pan: event.button !== 0 || event.shiftKey };
    } else {
      drag.current = null;
      pinch.current = readPinch(pointers.current);
      root.dataset.dragging = "";
    }
  }

  function pointerMove(event: Pointer) {
    if (!pointers.current.has(event.pointerId)) return;
    const root = event.currentTarget;
    const { at, size } = pointerIn(root, event);
    if (size.w <= 0 || size.h <= 0) return;
    pointers.current.set(event.pointerId, at);

    const previousPinch = pinch.current;
    if (previousPinch) {
      const next = readPinch(pointers.current);
      if (!next) return;
      pinch.current = next;
      camera.current = zoomScan(
        panScan(camera.current, delta(next.midpoint, previousPinch.midpoint), size),
        next.distance / previousPinch.distance,
        next.midpoint,
        size,
      );
    } else {
      const gesture = drag.current;
      if (!gesture || gesture.id !== event.pointerId || (!gesture.moved && distance(at, gesture.start) < 4)) return;
      gesture.moved = true;
      root.dataset.dragging = "";
      const movement = delta(at, gesture.last);
      camera.current = gesture.pan || event.shiftKey
        ? panScan(camera.current, movement, size)
        : orbitScan(camera.current, movement, size);
      gesture.last = at;
    }
    schedule.current();
  }

  function finishPointer(event: Pointer, cancelled: boolean) {
    if (!pointers.current.delete(event.pointerId)) return;
    const root = event.currentTarget;
    if (pinch.current) {
      if (pointers.current.size === 0) resetGesture();
      else pinch.current = readPinch(pointers.current);
      if (!pinch.current) root.removeAttribute("data-dragging");
      return;
    }
    const gesture = drag.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    resetGesture();
    if (cancelled || gesture.moved || gesture.pan) return;
    const { at, size } = pointerIn(root, event);
    if (distance(at, gesture.start) < 4) pick(at, size);
  }

  function keyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (!ready.current || event.ctrlKey || event.altKey || event.metaKey) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const size = { w: rect.width, h: rect.height };
    if (size.w <= 0 || size.h <= 0) return;
    const center = { x: size.w / 2, y: size.h / 2 };
    const step = directions[event.key];
    if (step) {
      const movement = { x: step.x * 18, y: step.y * 18 };
      camera.current = event.shiftKey ? panScan(camera.current, movement, size) : orbitScan(camera.current, movement, size);
    } else if (event.key === "+" || event.key === "=" || event.key === "-") {
      camera.current = zoomScan(camera.current, event.key === "-" ? 1 / 1.2 : 1.2, center, size);
    } else if (event.key === "Home" || event.key === "0") {
      resetView();
    } else if (onPickRay && (event.key === "Enter" || event.key === " ")) {
      if (!event.repeat) pick(center, size);
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    schedule.current();
  }

  return (
    <div
      ref={rootRef}
      className={`sd-scan-scene${onPickRay ? " sd-scan-scene-pick" : ""}`}
      data-renderer={status}
      hidden={!visible}
      tabIndex={status === "ready" ? 0 : undefined}
      role="group"
      aria-label={label}
      aria-describedby={status === "ready" ? description : undefined}
      onPointerDown={pointerDown}
      onPointerMove={pointerMove}
      onPointerUp={(event) => finishPointer(event, false)}
      onPointerCancel={(event) => finishPointer(event, true)}
      onLostPointerCapture={(event) => finishPointer(event, true)}
      onContextMenu={(event) => { if (ready.current) event.preventDefault(); }}
      onDoubleClick={() => { if (ready.current && !onPickRay) resetView(); }}
      onKeyDown={keyDown}
    >
      <span className="sd-visually-hidden" id={description}>
        Arrow keys rotate the scan. Shift and arrow keys pan. Plus and minus zoom. Home resets the view.
        {onPickRay && " Press Enter to pick the surface at the center crosshair."}
      </span>
      <canvas ref={canvasRef} className="sd-scan-canvas" width={1} height={1} aria-hidden="true" />
      <svg ref={markersRef} className="sd-scan-markers" aria-hidden="true">
        {markers?.map(({ label: mark }, index) => (
          <g key={index}>
            <circle r="5" />
            <text x="10" y="0" dominantBaseline="central">{mark}</text>
          </g>
        ))}
      </svg>
      {sectionProfile && (
        <aside
          className="sd-section-card"
          aria-label="Cross-section profile"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <div className="sd-section-head">
            <span>{sectionProfile.axisLabel}</span>
            <span>{sectionProfile.offsetMm.toFixed(1)} mm</span>
          </div>
          <svg
            className="sd-section-svg"
            viewBox={sectionProfile.viewBox}
            preserveAspectRatio="xMidYMid meet"
            role="img"
            aria-label={`Cross-section along ${sectionProfile.axisLabel} at ${sectionProfile.offsetMm.toFixed(1)} mm`}
          >
            {sectionProfile.paths.map((entry) => entry.d ? (
              <path
                key={entry.kind}
                d={entry.d}
                className={`sd-section-path sd-section-${entry.kind}`}
                strokeWidth={sectionProfile.strokeWidth}
              />
            ) : null)}
            {sectionProfile.hasContours && (
              <line
                x1={sectionProfile.scaleOrigin.u}
                y1={sectionProfile.scaleOrigin.v}
                x2={sectionProfile.scaleOrigin.u + sectionProfile.scaleMm}
                y2={sectionProfile.scaleOrigin.v}
                className="sd-section-scale"
                strokeWidth={sectionProfile.strokeWidth}
              />
            )}
          </svg>
          <div className="sd-section-foot">
            <div className="sd-section-legend">
              {sectionProfile.paths.map((entry) => (
                <span key={entry.kind} className="sd-section-key" data-empty={entry.count === 0 ? "" : undefined}>
                  <i className={`sd-section-dot sd-section-dot-${entry.kind}`} aria-hidden="true" />
                  {entry.label}
                </span>
              ))}
            </div>
            {sectionProfile.hasContours && <span className="sd-section-scale-label">{sectionProfile.scaleMm} mm</span>}
          </div>
        </aside>
      )}
      {onPickRay && <span className="sd-scan-crosshair" aria-hidden="true" />}
      <div className="sd-scan-message" role="status">
        {status === "lost" && "Restoring the 3D view…"}
        {status === "unavailable" && "The 3D view is unavailable on this device."}
        {status === "ready" && overlayFailed && "The design overlay could not be drawn."}
      </div>
    </div>
  );
}

function pointerIn(element: HTMLDivElement, event: { clientX: number; clientY: number }): { at: Point2; size: Size } {
  const { width, height, left, top } = element.getBoundingClientRect();
  return { at: { x: event.clientX - left, y: event.clientY - top }, size: { w: width, h: height } };
}
