import type { Point } from "../core/view";
import { readUpperRow, type UpperRowDebug } from "./upperRow";

/**
 * The lower row on a retracted photograph, as far as a first design needs it.
 *
 * A lower row is an upper one upside down: enamel standing on gum, a papilla
 * (an upward peak of the margin) at every contact, a dark valley between two
 * crowns. So it is read by the upper row's reader (`upperRow.ts`) on the
 * photograph turned upside down, with the same classes learned on the
 * photograph itself. What that reader sees before it numbers teeth is taken:
 * the margin, the contacts, the edge. Its numbering is not: it holds a row to
 * an upper row's widths (a central the widest), and the lower incisors are
 * four alike. The teeth are numbered where the row is laid (`scene/lowerRow.ts`).
 */
export type LowerRowReading = {
  /** The gingival margin under the lower teeth, one point per column read, left to right. */
  readonly margin: readonly Point[];
  /**
   * Where the lower teeth's enamel ends upward, one point per column of the margin's, and whether the mouth stands
   * open over it there (`free`: dark above the edge). Where it is not free the enamel runs on into the upper teeth
   * and the point says nothing of the lower edge.
   */
  readonly edge: readonly (Point & { readonly free: boolean })[];
  /** The contacts between the lower teeth, left to right: the column, and how clearly it was read (0..1). */
  readonly seams: readonly { readonly x: number; readonly s: number }[];
  /**
   * Where the upper teeth stand over the lower ones (a closed mouth): the upper teeth's edge against the lower
   * crowns, one point per column, left to right. Above it a lower tooth is behind an upper one. Empty where the
   * mouth is open or no such edge shows.
   */
  readonly cover: readonly Point[];
};

/** How far the cover's line may step from one column to the next, reading pixels, and what a step costs (luminance levels). */
const COVER_STEP = { most: 2, cost: 5 } as const;
/** The line is taken where its edge is at least this strong on average (luminance levels across it, 0–255). */
const COVER_LEAST = 5;

/**
 * The upper teeth's edge over the lower crowns, between the two gums: per column the place where the picture goes
 * from light above to darker below (an upper tooth stands in front and shades the lower one under its edge), joined
 * into the one line across the row that is strongest and steps least. `top` and `margin` are the two gums' levels
 * per column (NaN where the column is not part of a closed row).
 */
function coverLine(rgba: Uint8ClampedArray, W: number, H: number, top: Float32Array, margin: Float32Array): Point[] {
  const lum = (x: number, y: number) => { const i = 4 * (Math.max(0, Math.min(H - 1, y)) * W + Math.max(0, Math.min(W - 1, x))); return 0.299 * rgba[i]! + 0.587 * rgba[i + 1]! + 0.114 * rgba[i + 2]!; };
  const out: Point[] = [];
  // The two gums as the row's own levels: a short stretch not read (a slit of dark between the arches, a wet
  // highlight) is joined across, and each level is the middle of the columns about it, so a papilla or a stray
  // column does not move the band the edge is looked for in.
  const levelled = (given: Float32Array): Float32Array => {
    const filled = Float32Array.from(given), most = Math.round(0.06 * W);
    for (let x = 0; x < W; x++) {
      if (Number.isFinite(filled[x]) || x === 0 || !Number.isFinite(filled[x - 1])) continue;
      let e = x; while (e < W && !Number.isFinite(given[e])) e++;
      if (e < W && e - x <= most) for (let k = x; k < e; k++) filled[k] = filled[x - 1]! + ((given[e]! - filled[x - 1]!) * (k - x + 1)) / (e - x + 1);
      x = e - 1;
    }
    const outLevel = new Float32Array(W).fill(NaN), half = Math.max(3, Math.round(0.04 * W));
    for (let x = 0; x < W; x++) {
      if (!Number.isFinite(filled[x])) continue;
      const around: number[] = [];
      for (let k = Math.max(0, x - half); k <= Math.min(W - 1, x + half); k++) if (Number.isFinite(filled[k])) around.push(filled[k]!);
      around.sort((p, q) => p - q);
      outLevel[x] = around[around.length >> 1]!;
    }
    return outLevel;
  };
  top = levelled(top); margin = levelled(margin);
  for (let a = 0; a < W;) {
    if (!Number.isFinite(top[a]) || !Number.isFinite(margin[a])) { a++; continue; }
    let b = a; while (b + 1 < W && Number.isFinite(top[b + 1]) && Number.isFinite(margin[b + 1])) b++;
    const n = b - a + 1;
    if (n >= 8) {
      let lo = Infinity, hi = -Infinity;
      const from = new Int32Array(n), to = new Int32Array(n);
      for (let k = 0; k < n; k++) {
        const t = top[a + k]!, m = margin[a + k]!;
        from[k] = Math.round(t + 0.35 * (m - t)); to[k] = Math.round(m - 0.12 * (m - t));
        lo = Math.min(lo, from[k]!); hi = Math.max(hi, to[k]!);
      }
      const R = hi - lo + 1;
      if (R >= 3) {
        const gain = (k: number, y: number) => {
          if (y < from[k]! || y > to[k]!) return -1e3;
          let g = 0;
          for (let d = -2; d <= 2; d++) g += lum(a + k + d, y - 2) + lum(a + k + d, y - 1) - lum(a + k + d, y + 1) - lum(a + k + d, y + 2);
          return g / 10;
        };
        let best = new Float32Array(R);
        const back: Int8Array[] = [];
        for (let r = 0; r < R; r++) best[r] = gain(0, lo + r);
        for (let k = 1; k < n; k++) {
          const next = new Float32Array(R), step = new Int8Array(R);
          for (let r = 0; r < R; r++) {
            let top1 = -Infinity, d1 = 0;
            for (let d = -COVER_STEP.most; d <= COVER_STEP.most; d++) {
              if (r + d < 0 || r + d >= R) continue;
              const v = best[r + d]! - COVER_STEP.cost * Math.abs(d);
              if (v > top1) { top1 = v; d1 = d; }
            }
            next[r] = top1 + gain(k, lo + r); step[r] = d1;
          }
          best = next; back.push(step);
        }
        let r = 0;
        for (let q = 1; q < R; q++) if (best[q]! > best[r]!) r = q;
        const path = new Int32Array(n);
        for (let k = n - 1; k >= 0; k--) { path[k] = lo + r; if (k > 0) r += back[k - 1]![r]!; }
        let sum = 0;
        for (let k = 0; k < n; k++) sum += gain(k, path[k]!);
        if (sum / n >= COVER_LEAST) for (let k = 0; k < n; k++) out.push({ x: a + k, y: path[k]! });
      }
    }
    a = b + 1;
  }
  return out;
}

/** A row with this share of its columns open (dark over the lower edge) is an open mouth: nothing stands over the lower teeth. */
const OPEN_SHARE = 0.5;

/**
 * The cover as one line across a closed row: the stretches read, joined straight across the columns between them
 * (a slit of dark between the arches, a column not read), and carried level from the row's two ends to the
 * photograph's sides, where the teeth behind the row's last stand under the upper ones as well. An open mouth has none.
 */
function wholeCover(read: readonly Point[], edge: readonly (Point & { readonly free: boolean })[], W: number): Point[] {
  if (read.length < 8 || edge.filter((p) => p.free).length >= OPEN_SHARE * edge.length) return [];
  const out: Point[] = [];
  for (let x = 0; x < read[0]!.x; x++) out.push({ x, y: read[0]!.y });
  for (let i = 0; i < read.length; i++) {
    const p = read[i]!, q = read[i + 1];
    out.push(p);
    if (q) for (let x = p.x + 1; x < q.x; x++) out.push({ x, y: p.y + ((q.y - p.y) * (x - p.x)) / (q.x - p.x) });
  }
  const last = read[read.length - 1]!;
  for (let x = last.x + 1; x < W; x++) out.push({ x, y: last.y });
  return out;
}

/** The lower row of an upright retracted photograph (`rgba`, `width` x `height`), in its pixels; null where none stands on gum. */
export function readLowerRow(rgba: Uint8ClampedArray, width: number, height: number): LowerRowReading | null {
  const W = width, H = height;
  if (W < 80 || H < 45 || rgba.length !== 4 * W * H) return null;
  const turned = new Uint8ClampedArray(rgba.length);
  for (let y = 0; y < H; y++) turned.set(rgba.subarray(4 * W * (H - 1 - y), 4 * W * (H - y)), 4 * W * y);
  const seen: UpperRowDebug = {};
  readUpperRow(turned, W, H, seen);
  const { top, bottom, dark, seams } = seen;
  if (!top || !bottom || !dark || !seams || seams.length < 2) return null;
  const x0 = Math.max(0, Math.floor(seams[0]!.x)), x1 = Math.min(W - 1, Math.ceil(seams[seams.length - 1]!.x));
  const margin: Point[] = [], edge: (Point & { free: boolean })[] = [];
  // Per column of a closed row: the upper gum (where the enamel ends upward) and the lower one, upright.
  const closedTop = new Float32Array(W).fill(NaN), closedMargin = new Float32Array(W).fill(NaN);
  for (let x = x0; x <= x1; x++) {
    const t = top[x]!, b = bottom[x]!;
    if (!Number.isFinite(t) || !Number.isFinite(b)) continue;
    let d = 0;
    for (let k = 2; k <= 6 && b + k < H; k++) if (dark[(Math.round(b) + k) * W + x]) d++;
    margin.push({ x, y: H - 1 - t });
    edge.push({ x, y: H - 1 - b, free: d >= 3 });
    if (d < 3) { closedTop[x] = H - 1 - b; closedMargin[x] = H - 1 - t; }
  }
  if (margin.length < 0.1 * W) return null;
  return { margin, edge, seams: seams.map(({ x, s }) => ({ x, s })), cover: wholeCover(coverLine(rgba, W, H, closedTop, closedMargin), edge, W) };
}
