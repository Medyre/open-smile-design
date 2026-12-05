/**
 * The eyedropper on the photograph: while a colour is picked, a ring under the pointer shows the circle of the
 * tooth a press will take (`PICK_RADIUS_MM` on the tooth, so the same part of it at any zoom), and a small disc
 * beside it shows the colour that circle has, as the press will read it (`enamelOfCircle`: glare, dark lines and
 * gum left out). Nothing is written. While the pointer is off the scene the ring rests at its centre, which is what
 * Enter takes from the keyboard (it stands in for a crosshair there).
 */
import { useEffect, useRef, useState } from "react";
import type { Point, ViewPlan } from "../core/view";
import { toPhoto, toScreen, type Camera, type Size } from "./camera";
import { enamelOfCircle, pickRadiusPx, readCircle } from "./photoShade";
import type { Store } from "./store";
import "./shadeRing.css";

export function ShadeRing(props: { readonly store: Store; readonly plan: ViewPlan; readonly cam: Camera; readonly view: Size; readonly mirror: boolean }) {
  const ref = useRef<SVGSVGElement>(null);
  const [at, setAt] = useState<Point | null>(null);
  const mirror = useRef(props.mirror);
  mirror.current = props.mirror;
  const viewRef = useRef(props.view);
  viewRef.current = props.view;
  useEffect(() => {
    const scene = ref.current?.closest(".sd-scene");
    if (!(scene instanceof HTMLElement)) return;
    let raf = 0;
    let last: PointerEvent | null = null;
    const apply = () => {
      raf = 0;
      if (!last) return;
      const r = scene.getBoundingClientRect();
      const k = r.width / Math.max(1, viewRef.current.w);
      const x = (last.clientX - r.left) / k, y = (last.clientY - r.top) / k;
      setAt({ x: mirror.current ? viewRef.current.w - x : x, y });
    };
    const move = (e: PointerEvent) => { last = e; if (!raf) raf = requestAnimationFrame(apply); };
    const leave = () => { last = null; cancelAnimationFrame(raf); raf = 0; setAt(null); };
    scene.addEventListener("pointermove", move);
    scene.addEventListener("pointerleave", leave);
    return () => { scene.removeEventListener("pointermove", move); scene.removeEventListener("pointerleave", leave); cancelAnimationFrame(raf); };
  }, []);

  const image = props.store.get().image;
  const { cam, view } = props;
  let ring: { centre: Point; r: number; colour: string | null } | null = null;
  if (image) {
    const point = toPhoto(cam, at ?? { x: view.w / 2, y: view.h / 2 });
    if (point.x >= 0 && point.y >= 0 && point.x < image.w && point.y < image.h) {
      const radius = pickRadiusPx(props.plan, image);
      const circle = readCircle(image, point, radius);
      const rgb = circle && enamelOfCircle(circle.rgba, circle.width, circle.height, circle.centre, radius);
      ring = { centre: toScreen(cam, point), r: radius * cam.s, colour: rgb ? `rgb(${rgb.map((v) => Math.round(v * 255)).join(" ")})` : null };
    }
  }
  // The disc stands up and out of the ring, clear of what is being sampled.
  const disc = ring && { x: ring.centre.x + (ring.r + 18) * Math.SQRT1_2, y: ring.centre.y - (ring.r + 18) * Math.SQRT1_2 };
  return (
    <svg ref={ref} className="sd-shade-ring" width="100%" height="100%" viewBox={`0 0 ${view.w} ${view.h}`}
      preserveAspectRatio="none" aria-hidden="true" data-ring={ring ? `${ring.centre.x.toFixed(1)} ${ring.centre.y.toFixed(1)} ${ring.r.toFixed(2)}` : undefined}>
      {ring && (
        <>
          <circle className="sd-shade-ring-casing" cx={ring.centre.x} cy={ring.centre.y} r={ring.r} />
          <circle className="sd-shade-ring-stroke" cx={ring.centre.x} cy={ring.centre.y} r={ring.r} />
          {ring.colour && disc && (
            <>
              <circle className="sd-shade-ring-rim" cx={disc.x} cy={disc.y} r={14} />
              <circle className="sd-shade-ring-swatch" cx={disc.x} cy={disc.y} r={11} style={{ fill: ring.colour }} data-colour={ring.colour} />
            </>
          )}
        </>
      )}
    </svg>
  );
}
