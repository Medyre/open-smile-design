/**
 * Where two neighbouring crowns of the upper row meet, as geometry: for the painting of the contact's
 * shadow, the incisal embrasure and the papilla in the gingival embrasure (the `colour` session's
 * part), so that those are painted from where the crowns are and not from a fixed share of a box.
 *
 * Pure: outlines in photo pixels in, points in the same pixels out. For each pair of neighbours (11|21,
 * 11|12, 12|13, 13|14, 14|15, 15|16 and their twins), mesial first:
 *
 * - `contact`: the incisal end of the stretch where the two outlines touch or overlap (the contact
 *   point a dentist names), `contactTop` its gingival end; null where they do not touch (a diastema),
 *   and then `gap` is their least distance, `nearest` where it is;
 * - `incisal`: the corners of the incisal embrasure, one on each crown: where, going from the contact
 *   towards the edges, the two outlines have drawn apart by a tenth of the narrower crown's width;
 * - `gingival`: the corners of the gingival embrasure, one on each crown, where they draw apart going
 *   from the contact towards the necks (the papilla fills between them up to the gum);
 * - `nearer`: which of the two stands nearer the camera — the mesial one, except between the
 *   centrals, which stand level ("level") — and the depth of each behind the incisal contact of the
 *   centrals along the line of sight, mm, on one arch for the front four and the side teeth alike
 *   (`rowDepthOf`), else null.
 */
import type { Point, ToothDesign } from "../core/view";
import { archDepthOf } from "./crownShape";
import { toothFrame } from "./teeth2d";

export type ToothJoint = {
  readonly mesial: number;
  readonly distal: number;
  readonly contact: Point | null;
  /** The gingival end of that stretch (where the two outlines stop touching going towards the necks); null with no contact. */
  readonly contactTop: Point | null;
  /** Least distance between the two outlines, px (0 where they touch). */
  readonly gap: number;
  /** Where the two outlines stand nearest each other: the middle of the row of least gap (of the lowest such row). */
  readonly nearest: Point | null;
  readonly incisal: { readonly mesial: Point; readonly distal: Point } | null;
  readonly gingival: { readonly mesial: Point; readonly distal: Point } | null;
  readonly nearer: number | "level";
  readonly depthMm: { readonly mesial: number | null; readonly distal: number | null };
};

/** The horizontal extent of an outline at height y: [left, right], or null where it does not reach y. */
function spanAt(outline: readonly Point[], y: number): [number, number] | null {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < outline.length; i++) {
    const p = outline[i]!, q = outline[(i + 1) % outline.length]!;
    if ((p.y - y) * (q.y - y) > 0 || p.y === q.y) continue;
    const x = p.x + ((y - p.y) / (q.y - p.y)) * (q.x - p.x);
    lo = Math.min(lo, x); hi = Math.max(hi, x);
  }
  return hi >= lo ? [lo, hi] : null;
}

/**
 * On the mean arch seen from the front (`arch/archForm.ts`, `seeArch`, pitch 0–8°) a central's face stands a
 * tenth as far behind the centrals' incisal contact as the canine's does, a lateral's a little over half
 * (1.2–1.9, 5.8–6.4 and 11.3–11.9 mm).
 */
const DEPTH_SHARE = { central: 0.1, lateral: 0.52 } as const;

/**
 * How far behind the centrals' incisal contact a crown stands, mm, along the line of sight: a side tooth's
 * from the arch that placed it (`archDepthOf`); a central's and a lateral's a share of their canine's on
 * the same arch (the front four keep their own form and records: their depth is derived, not stored). Null
 * where the arch placed no side tooth of that side.
 */
export function rowDepthOf(tooth: ToothDesign, row: ReadonlyMap<number, ToothDesign>): number | null {
  const own = archDepthOf(tooth);
  if (own !== null) return own;
  if (tooth.fdi > 30) return null;
  const pos = tooth.fdi % 10, canine = row.get(Math.floor(tooth.fdi / 10) * 10 + 3);
  const c = canine ? archDepthOf(canine) : null;
  if (pos === 1) return c !== null ? DEPTH_SHARE.central * c : null;
  if (pos === 2) return c !== null ? DEPTH_SHARE.lateral * c : null;
  return null;
}

/** The neighbours of the upper row, mesial first. */
const PAIRS: readonly (readonly [number, number])[] = [
  [11, 21], [11, 12], [12, 13], [13, 14], [14, 15], [15, 16], [21, 22], [22, 23], [23, 24], [24, 25], [25, 26],
];

/** The joints of the upper row's neighbours that are both in `teeth` (the outlines as they are shown). */
export function toothJoints(teeth: readonly ToothDesign[]): ToothJoint[] {
  const by = new Map(teeth.filter((t) => t.outline.length >= 3).map((t) => [t.fdi, t]));
  const out: ToothJoint[] = [];
  const depthOf = (t: ToothDesign) => rowDepthOf(t, by);
  for (const [m, d] of PAIRS) {
    const a = by.get(m), b = by.get(d);
    if (!a || !b) continue;
    const fa = toothFrame(a.outline), fb = toothFrame(b.outline);
    // Which of the two stands on the photo's left.
    const aLeft = fa.centre.x < fb.centre.x;
    const left = aLeft ? a : b, right = aLeft ? b : a;
    const y0 = Math.max(Math.min(...a.outline.map((p) => p.y)), Math.min(...b.outline.map((p) => p.y)));
    const y1 = Math.min(Math.max(...a.outline.map((p) => p.y)), Math.max(...b.outline.map((p) => p.y)));
    if (!(y1 > y0)) continue;
    const narrow = Math.min(fa.width, fb.width), apart = 0.1 * narrow;
    // Down the shared height: the gap between the left crown's right side and the right one's left side.
    const steps = 96;
    const rows: { y: number; gap: number; l: number; r: number }[] = [];
    for (let k = 0; k <= steps; k++) {
      const y = y0 + ((y1 - y0) * k) / steps;
      const sl = spanAt(left.outline, y), sr = spanAt(right.outline, y);
      if (sl && sr) rows.push({ y, gap: sr[0] - sl[1], l: sl[1], r: sr[0] });
    }
    if (!rows.length) continue;
    const touching = rows.filter((r) => r.gap <= 0.5);
    const least = Math.min(...rows.map((r) => r.gap));
    const contactRow = touching.length ? touching.reduce((p, q) => (q.y > p.y ? q : p)) : null;
    const contact = contactRow ? { x: (contactRow.l + contactRow.r) / 2, y: contactRow.y } : null;
    const at = (row: { y: number; l: number; r: number }) => {
      const pl = { x: row.l, y: row.y }, pr = { x: row.r, y: row.y };
      return aLeft ? { mesial: pl, distal: pr } : { mesial: pr, distal: pl };
    };
    let incisal = null, gingival = null, contactTop = null;
    const nearestRow = rows.filter((r) => r.gap <= least + 0.5).reduce((p, q) => (q.y > p.y ? q : p));
    const nearest = { x: (nearestRow.l + nearestRow.r) / 2, y: nearestRow.y };
    if (contactRow) {
      const top = touching.reduce((p, q) => (q.y < p.y ? q : p));
      contactTop = { x: (top.l + top.r) / 2, y: top.y };
      const below = rows.find((r) => r.y > contactRow.y && r.gap > apart);
      const above = [...rows].reverse().find((r) => r.y < top.y && r.gap > apart);
      if (below) incisal = at(below);
      if (above) gingival = at(above);
    }
    const nearer = m === 11 && d === 21 ? "level" as const : m;
    out.push({
      mesial: m, distal: d, contact, contactTop, gap: Math.max(0, least), nearest, incisal, gingival, nearer,
      depthMm: { mesial: depthOf(a), distal: depthOf(b) },
    });
  }
  return out;
}
