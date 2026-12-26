import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { MagnifyingGlassPlus, MagnifyingGlassMinus, X } from "@phosphor-icons/react";
import type { ViewPlan } from "../core/view";
import { pairRow } from "../export/comparison";
import { projectPairedDesign, type PairedPhoto } from "../scene/pairedDesign";
import "./smilePreview.css";

/** A clean look at the pictures that go into the PNG. The editor (its framing,
 * working tooth, layers and guides) stays mounted and untouched underneath. */
export function SmilePreview({ plan, pair, onClose }: {
  readonly plan: ViewPlan;
  readonly pair?: PairedPhoto;
  readonly onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const photo = useRef<HTMLCanvasElement>(null);
  const [detail, setDetail] = useState(!!pair?.alone);
  const [after, setAfter] = useState(true);
  const [close, setClose] = useState(false);
  const [held, setHeld] = useState(false);
  const [failure, setFailure] = useState(false);
  const [frame, setFrame] = useState<HTMLCanvasElement | null>(null);
  const source = useMemo(() => pair && detail ? projectPairedDesign(plan, pair) : plan, [detail, pair, plan]);
  // Freeze the same crop for both pictures. The designed row defines the
  // centre even on the original, so holding the image never shifts a pixel.
  const crop = useMemo(() => {
    const points = source.teeth.filter(t => t.state !== "kept").flatMap(t => t.outline);
    if (!source.photo || !points.length) return null;
    const { widthPx: w, heightPx: h } = source.photo;
    const xs = points.map(p => p.x), ys = points.map(p => p.y);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const side = Math.max((x1 - x0) * 1.22, (y1 - y0) * 1.45);
    if (!(side > 0) || !Number.isFinite(side)) return null;
    const width = Math.min(w, side), height = Math.min(h, side * .62);
    const x = Math.min(w - width, Math.max(0, (x0 + x1 - width) / 2));
    const y = Math.min(h - height, Math.max(0, (y0 + y1 - height) / 2));
    return { x: x/w, y: y/h, w: width/w, h: height/h };
  }, [source]);
  const ZoomIcon = close ? MagnifyingGlassMinus : MagnifyingGlassPlus;
  const showAfter = after && !held;

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    const release = () => setHeld(false);
    window.addEventListener("blur", release);
    return () => { window.removeEventListener("blur", release); el.close(); };
  }, []);
  useEffect(() => {
    let cancelled = false;
    let row: HTMLCanvasElement | undefined;
    const release = () => { if (row) row.width = row.height = 0; };
    pairRow(source, dialog.current!).then(result => {
      row = result;
      if (cancelled) release();
      else setFrame(result);
    }).catch(() => { if (!cancelled) setFailure(true); });
    return () => { cancelled = true; release(); };
  }, [source]);
  useLayoutEffect(() => {
    const canvas = photo.current;
    if (!canvas || !frame) return;
    const photoWidth = frame.width / 2;
    const area = close && crop ? crop : { x: 0, y: 0, w: 1, h: 1 };
    const w = Math.max(1, Math.round(photoWidth * area.w));
    const h = Math.max(1, Math.round(frame.height * area.h));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    canvas.getContext("2d")?.drawImage(frame, (showAfter ? photoWidth : 0) + Math.round(area.x * photoWidth),
      Math.round(area.y * frame.height), w, h, 0, 0, w, h);
  }, [frame, showAfter, crop, close]);

  return (
    <dialog ref={dialog} className="sd-preview" aria-label="Smile preview"
      onCancel={e => { e.preventDefault(); onClose(); }}
      onKeyDown={e => {
        e.stopPropagation();
        if (e.altKey || e.metaKey || e.ctrlKey) return;
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          setAfter(e.key === "ArrowRight");
        }
      }}>
      <div className="sd-preview-head">
        {crop && <button type="button" className="sd-preview-zoom" aria-label="Close view of teeth"
          aria-pressed={close} onClick={() => setClose(v => !v)}><ZoomIcon aria-hidden="true" /></button>}
        {pair && !pair.alone && <div className="sd-preview-options" role="group" aria-label="Photograph">
          {[false, true].map(isDetail =>
            <button type="button" key={String(isDetail)} aria-pressed={detail === isDetail}
              onClick={() => {
                if (detail === isDetail) return;
                setFrame(null); setFailure(false); setDetail(isDetail);
              }}>{isDetail ? "Retracted" : "Portrait"}</button>)}
        </div>}
        <button type="button" className="sd-preview-exit" aria-label="Close preview" onClick={onClose}><X aria-hidden="true" /></button>
      </div>
      <div className="sd-preview-picture">
        {!frame && <span role="status">{failure ? "The preview could not be drawn." : "Preparing the preview"}</span>}
        <canvas ref={photo} hidden={!frame} aria-label={showAfter ? "Designed smile" : "Original photograph"}
          onPointerDown={e => {
            if (!e.isPrimary || e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            setHeld(true);
          }}
          onLostPointerCapture={() => setHeld(false)}
          onPointerCancel={() => setHeld(false)}
          onPointerUp={() => setHeld(false)} />
      </div>
      <div className="sd-preview-options" role="group" aria-label="Compare smile">
        <button type="button" aria-pressed={!showAfter} onClick={() => setAfter(false)}>Before</button>
        <button type="button" aria-pressed={showAfter} onClick={() => setAfter(true)}>After</button>
      </div>
    </dialog>
  );
}
