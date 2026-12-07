/**
 * What Measures (at the bottom) puts on the photograph, read from the design as it is seen: the visible width of
 * each front tooth against the central on its side (13 : 12 : 11, as a frontal photograph shows them), the centrals'
 * width / length, how far the zeniths of 12 and 13 stand from the central's, and the tilt of 11 and 21; the same of
 * the lower front teeth (43 : 42 : 41, 33 : 32 : 31), under their necks. It moves nothing. Lengths are in mm only once the photograph is measured (the real width of 11); otherwise a zenith's step
 * is a share of the central's length. In photo px; the overlay draws them on the screen.
 */
import { measuredMmPerPx, type Point, type ToothDesign, type ViewPlan } from "../core/view";
import { midlineAxis, toothTiltDeg } from "./edit";
import { onPhotograph } from "./pairedDesign";
import { seatNecksOnGum } from "./seatNecks";
import { toothFrame } from "./teeth2d";

export type DesignMeasures = {
  /**
   * Under the row: each tooth's visible width as a bracket between its sides, with its share of the central, and `at`,
   * the level its row's brackets stand under (the lowest edge of the upper front teeth, the lowest neck of the lower).
   * A lower central's lines end with its tilt: its long axis has its label there, clear of the upper row's brackets.
   */
  readonly widths: readonly { readonly fdi: number; readonly from: number; readonly to: number; readonly lines: readonly string[]; readonly at: number }[];
  /** The level of the upper row's brackets, below the lowest edge of its front teeth. */
  readonly widthsAt: number;
  /** From the central's zenith level to the zenith of a lateral or canine, with how far. */
  readonly zeniths: readonly { readonly fdi: number; readonly level: Point; readonly zenith: Point; readonly label: string }[];
  /** The level of the central's zenith across its side, from the central to the canine. */
  readonly levels: readonly (readonly [Point, Point])[];
  /** A central's long axis and its tilt to the midline (a lower central's label is with its width: empty here). */
  readonly tilts: readonly { readonly fdi: number; readonly from: Point; readonly to: Point; readonly label: string }[];
};

const fmt = (v: number, digits: number) => v.toFixed(digits);
const tiltLabel = (f: ReturnType<typeof toothFrame>, axis: Point) =>
  `${toothTiltDeg(f, axis) >= 0 ? "+" : "−"}${fmt(Math.abs(toothTiltDeg(f, axis)), 1)}°`;

/** The design's measures as the photograph shows its crowns, or null where no central of either row is drawn. */
export function designMeasures(plan: ViewPlan): DesignMeasures | null {
  const drawn = plan.teeth.filter((t) => t.state !== "kept" && t.outline.length > 2
    && (!plan.treatmentFdis || plan.treatmentFdis.includes(t.fdi as never)));
  const shown: readonly ToothDesign[] = plan.exposed
    ? seatNecksOnGum(onPhotograph(plan.photo, drawn), plan.gumLine)
    : plan.gumLine ? seatNecksOnGum(drawn, plan.gumLine) : drawn;
  const byFdi = new Map(shown.map((t) => [t.fdi, t] as const));
  const mm = measuredMmPerPx(plan);
  const span = (t: ToothDesign) => {
    let lo = Infinity, hi = -Infinity, bottom = -Infinity;
    for (const p of t.outline) { lo = Math.min(lo, p.x); hi = Math.max(hi, p.x); bottom = Math.max(bottom, p.y); }
    return { lo, hi, bottom };
  };
  if (![11, 21, 31, 41].some((fdi) => byFdi.has(fdi))) return null;

  const widths: { fdi: number; from: number; to: number; lines: string[]; at: number }[] = [];
  const zeniths: DesignMeasures["zeniths"][number][] = [];
  const levels: (readonly [Point, Point])[] = [];
  const tilts: DesignMeasures["tilts"][number][] = [];
  let widthsAt = -Infinity, lowerAt = -Infinity;
  const axis = midlineAxis(plan);
  for (const [quadrant, mate] of [[1, 2], [2, 1], [4, 3], [3, 4]] as const) {
    const central = byFdi.get(quadrant * 10 + 1) ?? byFdi.get(mate * 10 + 1);
    if (!central) continue;
    const upper = quadrant <= 2;
    const cw = span(central).hi - span(central).lo;
    for (const pos of [1, 2, 3]) {
      const t = byFdi.get(quadrant * 10 + pos);
      if (!t) continue;
      const s = span(t);
      if (upper) widthsAt = Math.max(widthsAt, s.bottom);
      else lowerAt = Math.max(lowerAt, s.bottom);
      const w = s.hi - s.lo;
      const lines = [pos === 1 ? "1" : fmt(w / cw, 2)];
      if (mm !== null) lines.push(`${fmt(w * mm, 1)} mm`);
      if (pos === 1) {
        const f = toothFrame(t.outline);
        if (f.length > 0) lines.push(`W/L ${Math.round((f.width / f.length) * 100)} %`);
      }
      if (pos === 1 && !upper) lines.push(tiltLabel(toothFrame(t.outline), axis));
      widths.push({ fdi: t.fdi, from: s.lo, to: s.hi, lines, at: 0 });
    }
    // The zeniths of the lateral and the canine against the central's, along its long axis.
    const own = byFdi.get(quadrant * 10 + 1);
    if (own) {
      const f = toothFrame(own.outline);
      let far: Point | null = null;
      for (const pos of [2, 3]) {
        const t = byFdi.get(quadrant * 10 + pos);
        if (!t) continue;
        const z = toothFrame(t.outline).zenith;
        const drop = (z.x - f.zenith.x) * f.u.x + (z.y - f.zenith.y) * f.u.y;
        const level = { x: z.x - f.u.x * drop, y: z.y - f.u.y * drop };
        const label = mm !== null ? `${fmt(Math.abs(drop) * mm, 1)} mm` : `${Math.round((Math.abs(drop) / f.length) * 100)} %`;
        zeniths.push({ fdi: t.fdi, level, zenith: z, label });
        far = level;
      }
      if (far) levels.push([f.zenith, far]);
      // The central's long axis, from above its zenith to below its edge, and its tilt to the midline.
      const reach = f.length * 0.12;
      tilts.push({
        fdi: own.fdi,
        from: { x: f.zenith.x - f.u.x * reach, y: f.zenith.y - f.u.y * reach },
        to: { x: f.zenith.x + f.u.x * (f.length + reach), y: f.zenith.y + f.u.y * (f.length + reach) },
        label: upper ? tiltLabel(f, axis) : "",
      });
    }
  }
  for (const w of widths) w.at = w.fdi < 30 ? widthsAt : lowerAt;
  return { widths, widthsAt, zeniths, levels, tilts };
}
