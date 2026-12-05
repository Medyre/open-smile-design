/**
 * The module's own drawing: a smile curve with the upper front teeth on it,
 * from the same outline generator the scene uses. Pale line on transparent;
 * fills its box at any size. With `animate` it draws itself once.
 */
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Point } from "../core/view";
import { curveThrough, pathData } from "./geometry";
import { APPARENT_LENGTH, APPARENT_WIDTH, CENTRAL_W_TO_L, onPhotoLeft, toothClassOf, toothOutline } from "./teeth2d";
import "./smile-mark.css";

const FROM_MIDLINE = [11, 12, 13, 14, 15];

type Mark = { viewBox: string; curve: string; teeth: { fdi: number; d: string; order: number }[] };

/** The layout of the mark in its own units (a central is 10 wide). */
export function smileMarkGeometry(): Mark {
  const cw = 10;
  const cl = cw / CENTRAL_W_TO_L;
  const half = FROM_MIDLINE.reduce((s, f) => s + cw * APPARENT_WIDTH[toothClassOf(f)], 0);
  const rise = cl * 0.42;
  const arc = (x: number) => cl - rise * (x / half) ** 2;
  const teeth: Mark["teeth"] = [];
  let top = Infinity;
  for (const side of [-1, 1]) {
    let edge = 0;
    FROM_MIDLINE.forEach((base, i) => {
      const fdi = side < 0 ? base : base + 10;
      const cls = toothClassOf(fdi);
      const w = cw * APPARENT_WIDTH[cls];
      const l = cl * APPARENT_LENGTH[cls];
      const cx = side * (edge + w / 2);
      edge += w;
      const tip = ((2 + i * 1.2) * Math.PI) / 180;
      const outline = toothOutline(fdi, { zenith: { x: cx, y: arc(cx) - l }, width: w * 0.97, length: l, tilt: onPhotoLeft(fdi) ? -tip : tip });
      for (const p of outline) top = Math.min(top, p.y);
      teeth.push({ fdi, d: pathData(curveThrough(outline, true), true, r), order: i });
    });
  }
  // The smile curve: the lower lip under the edges, rising to the corners.
  const lip = (x: number) => arc(x) + cl * 0.08 + rise * 0.04 * (x / half) ** 2;
  const reach = half * 1.16;
  const pts: Point[] = [-1, -0.7, -0.35, 0, 0.35, 0.7, 1].map((t) => ({ x: t * reach, y: lip(t * reach) - (Math.abs(t) === 1 ? cl * 0.12 : 0) }));
  const curve = pathData(curveThrough(pts, false), false, r);
  const pad = 2;
  const minY = Math.min(top, ...pts.map((p) => p.y)) - pad;
  const maxY = lip(0) + pad;
  return { viewBox: `${-reach - pad} ${minY} ${2 * (reach + pad)} ${maxY - minY}`, curve, teeth };
}

const r = (p: Point): Point => ({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 });

/** Line width on screen, px; the host may set --sd-mark-stroke (a plain number). */
const STROKE_PX = 1.6;

export function SmileMark({ animate = false }: { readonly animate?: boolean }) {
  const g = useMemo(smileMarkGeometry, []);
  const ref = useRef<SVGSVGElement>(null);
  const vbW = Number(g.viewBox.split(" ")[2]);
  const vbH = Number(g.viewBox.split(" ")[3]);
  // Stroke width in the drawing's own units, so the line stays the same on
  // screen at any size (non-scaling strokes break dash drawing in WebKit).
  const [unit, setUnit] = useState(vbW / 400);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const apply = () => {
      const b = el.getBoundingClientRect();
      if (b.width > 0 && b.height > 0) setUnit(Math.max(vbW / b.width, vbH / b.height));
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, [vbW, vbH]);
  const px = Number.parseFloat(ref.current ? getComputedStyle(ref.current).getPropertyValue("--sd-mark-stroke") : "") || STROKE_PX;
  return (
    <svg ref={ref} className={animate ? "sd-smile-mark is-drawing" : "sd-smile-mark"} viewBox={g.viewBox} preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false" strokeWidth={px * unit}>
      <path className="sd-smile-mark-curve" d={g.curve} pathLength={1} />
      {g.teeth.map((t) => (
        <path key={t.fdi} className="sd-smile-mark-tooth" d={t.d} pathLength={1} style={{ ["--sd-mark-i" as string]: t.order }} />
      ))}
    </svg>
  );
}
