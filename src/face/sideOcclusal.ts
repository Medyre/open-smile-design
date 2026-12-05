import type { Point, ViewPlan } from "../core/view";

/**
 * The occlusal line of the upper side teeth on a retracted photograph: where the canines, premolars
 * and first molars end against the dark of the mouth (or the gap above the lower teeth), read column
 * by column behind each canine, as a dentist looks at it: by its contrast with the mouth. One smooth curve per side, from the canine's cusp outward, in the photograph's
 * own pixels; null for a side where the boundary is not readable (the lower teeth cover it in a closed
 * bite, the side is in shadow, the photograph ends).
 *
 * In each column the brightness down the crown is compared with the darkest the mouth is beside it:
 * the boundary is the first place, going down from the middle of the crown, where it falls below
 * `CUT` of the way from the dark to the enamel and stays there. Columns where enamel and mouth differ
 * too little say nothing. The columns that agree are joined by a straight line through the canine's
 * cusp (its slope is free: a side's cusps rise or fall behind the canine as the camera sees them).
 */
export type SideOcclusalLine = {
  /** 1: the patient's right (the photograph's left), 2: the left. */
  readonly quadrant: 1 | 2;
  /** The curve, from the canine's cusp outward, photo pixels. */
  readonly points: readonly Point[];
  /** Share of the columns behind the canine where the boundary was read. */
  readonly read: number;
};

type Mark = NonNullable<ViewPlan["landmarks"]>[number];

/** How far below the enamel, as a share of enamel to the mouth's dark, a valley must fall to be the boundary. */
const CUT = 0.3;
/** Least difference of brightness (0–255) between enamel and the mouth for a column to say anything. */
const LEAST_CONTRAST = 34;
/** How far outward from the canine's cusp a side is read, in the canine's crown lengths. */
const REACH = 1.7;
/** Least share of the columns that must be read for a side to have a line. */
const LEAST_READ = 0.3;

const luma = (rgba: Uint8ClampedArray, width: number, x: number, y: number) => {
  const o = 4 * (y * width + x);
  return 0.2126 * rgba[o]! + 0.7152 * rgba[o + 1]! + 0.0722 * rgba[o + 2]!;
};

function quantile(values: number[], f: number): number {
  const s = values.slice().sort((a, b) => a - b);
  return s[Math.max(0, Math.min(s.length - 1, Math.floor((s.length - 1) * f)))]!;
}

/** The boundary in one column: the y where enamel gives way to the mouth below it, or null. */
export function boundaryInColumn(rgba: Uint8ClampedArray, width: number, height: number, x: number, from: number, to: number, enamelTo: number): { y: number; contrast: number } | null {
  const y0 = Math.max(0, Math.floor(from)), y1 = Math.min(height - 1, Math.ceil(to));
  if (y1 - y0 < 8 || x < 1 || x > width - 2) return null;
  // Three columns averaged, three rows smoothed.
  const raw: number[] = [];
  for (let y = y0; y <= y1; y++) raw.push((luma(rgba, width, x - 1, y) + luma(rgba, width, x, y) + luma(rgba, width, x + 1, y)) / 3);
  const prof = raw.map((_, i) => (raw[Math.max(0, i - 1)]! + raw[i]! + raw[Math.min(raw.length - 1, i + 1)]!) / 3);
  const upper = prof.slice(0, Math.max(3, Math.round(enamelTo - y0)));
  const enamel = quantile(upper, 0.8), dark = quantile(prof, 0.08);
  if (!(enamel - dark >= LEAST_CONTRAST)) return null;
  // Going down from the brightest place of the crown's middle, the first place that falls well below the
  // enamel and is a valley there: the mouth's dark, or the crease where the upper teeth meet the lower ones
  // in a closed bite (darker than either enamel, never as dark as the mouth). The boundary is the edge of
  // that fall, half way from the enamel to the valley's floor.
  let start = 0;
  for (let i = 1; i < upper.length; i++) if (prof[i]! > prof[start]!) start = i;
  const deep = enamel - CUT * (enamel - dark);
  for (let i = start + 1; i + 3 < prof.length; i++) {
    if (!(prof[i]! < deep)) continue;
    // The valley's floor: the lowest within the next few pixels.
    let floor = i;
    for (let j = i; j < Math.min(prof.length, i + 6); j++) if (prof[j]! < prof[floor]!) floor = j;
    const half = (prof[start]! + prof[floor]!) / 2;
    let k = floor;
    while (k > start && prof[k - 1]! < half) k--;
    const t = k > start ? (prof[k - 1]! - half) / Math.max(1e-6, prof[k - 1]! - prof[k]!) : 0;
    return { y: y0 + k - 1 + t, contrast: enamel - prof[floor]! };
  }
  return null;
}

/** Least squares y = y0 + b·(x − x0) through (x0, y0) exactly, weighted: a side's cusps along one line. */
function lineThrough(x0: number, y0: number, pts: readonly { x: number; y: number; w: number }[]): ((x: number) => number) | null {
  let sdd = 0, sdr = 0;
  for (const p of pts) { const d = p.x - x0; sdd += p.w * d * d; sdr += p.w * d * (p.y - y0); }
  if (!(sdd > 1e-9)) return null;
  const b = sdr / sdd;
  return (x) => y0 + b * (x - x0);
}

/**
 * The occlusal line of each side, from the marks of the reader (`retractedObservations.ts`) in the
 * raster's own pixels: the canine's cusp (or edge) and neck, the gum line where it is known.
 */
export function readSideOcclusalLines(rgba: Uint8ClampedArray, width: number, height: number, marks: readonly Mark[]): SideOcclusalLine[] {
  const at = new Map(marks.map((m) => [m.id, m.point]));
  const out: SideOcclusalLine[] = [];
  for (const q of [1, 2] as const) {
    const id = `observed-retracted-fdi-${q * 10 + 3}-`;
    const tip = at.get(id + "cusp") ?? at.get(id + "incisal");
    const neck = at.get(id + "cervical");
    const lateral = at.get(`observed-retracted-fdi-${q * 10 + 2}-incisal`);
    if (!tip) continue;
    // The canine's crown length: from its neck, or from the lateral's edge, or a share of the photograph.
    const length = neck && tip.y - neck.y > 6 ? tip.y - neck.y : lateral ? Math.max(12, 0.9 * Math.abs(tip.y - lateral.y) + 0.06 * height) : 0.1 * height;
    const outward = q === 1 ? -1 : 1;
    const top = tip.y - 0.75 * length;
    const pts: { x: number; y: number; w: number }[] = [];
    let columns = 0;
    const span = Math.round(REACH * length);
    for (let k = Math.round(0.25 * length); k <= span; k++) {
      const x = Math.round(tip.x + outward * k);
      if (x < 2 || x > width - 3) break;
      columns++;
      const found = boundaryInColumn(rgba, width, height, x, top, tip.y + 0.7 * length, tip.y - 0.25 * length);
      if (found) pts.push({ x, y: found.y, w: found.contrast });
    }
    if (columns < 8 || pts.length < LEAST_READ * columns) continue;
    // The columns that agree: within a sixth of the crown's length of their neighbours' median.
    const kept = pts.filter((p, i) => {
      const near = pts.slice(Math.max(0, i - 6), i + 7).map((r) => r.y);
      return Math.abs(p.y - quantile(near, 0.5)) < length / 6;
    });
    if (kept.length < LEAST_READ * columns) continue;
    // The cusps are the lowest places of the boundary; between them it rises into the embrasures. In each
    // stretch of a quarter of the canine's length the lowest point stands for the cusp line.
    const bins = new Map<number, { x: number; y: number; w: number }>();
    for (const p of kept) {
      const b = Math.floor(Math.abs(p.x - tip.x) / (0.25 * length)), was = bins.get(b);
      if (!was || p.y > was.y) bins.set(b, p);
    }
    const lows = [...bins.values()];
    if (lows.length < 3) continue;
    const curve = lineThrough(tip.x, tip.y, lows);
    if (!curve) continue;
    const far = Math.max(...lows.map((p) => outward * (p.x - tip.x)));
    const line: Point[] = [];
    for (let d = 0; d <= far + 1e-9; d += Math.max(1, far / 40)) line.push({ x: tip.x + outward * d, y: curve(tip.x + outward * d) });
    // A side's cusps rise behind the canine by at most two fifths of its length over its length, and do not fall much.
    const slope = far > 0 ? (line[line.length - 1]!.y - tip.y) / far : 0;
    if (slope < -0.45 || slope > 0.15) continue;
    out.push({ quadrant: q, points: line, read: kept.length / columns });
  }
  return out;
}

/** The level of a side's occlusal line at x, or null outside it (a few pixels of slack at its far end). */
export function occlusalLevelAt(line: SideOcclusalLine | undefined, x: number): number | null {
  if (!line || line.points.length < 2) return null;
  const pts = line.points, first = pts[0]!, last = pts[pts.length - 1]!;
  const lo = Math.min(first.x, last.x), hi = Math.max(first.x, last.x), slack = 0.08 * (hi - lo);
  if (x < lo - slack || x > hi + slack) return null;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!, b = pts[i + 1]!;
    if ((x - a.x) * (x - b.x) <= 0) return Math.abs(b.x - a.x) < 1e-9 ? a.y : a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x);
  }
  return Math.abs(x - first.x) < Math.abs(x - last.x) ? first.y : last.y;
}
