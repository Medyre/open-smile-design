import type { Point } from "../core/view";

/**
 * The upper front row on a retracted intraoral photograph, read as a shape.
 *
 * What is enamel, what is gum or lip and what is dark is learned on the
 * photograph itself (the chroma ln R/G, ln G/B and the lightness of its
 * middle), not taken from fixed colour limits: enamel may be white, yellow,
 * brown or grey, gum pale under a ring flash or dark when pigmented, and the
 * background a black contraster or the dark of the mouth.
 *
 * The row is the enamel hanging from the gum: per column the first sustained
 * run of enamel under gum. Its upper boundary is the gingival margin, with a
 * papilla (a downward peak) at every contact; inside the row a contact is a
 * dark valley; at the lower boundary an incisal embrasure is a notch. The
 * three are summed into one evidence per column, its peaks are the seams,
 * and the teeth are numbered from the pair of centrals outward as far as the
 * widths keep to a row (a central is the widest, the two centrals alike).
 * A row that does not stand out clearly from a competing reading is not
 * numbered at all.
 */
export type UpperRowTooth = {
  readonly fdi: number;
  /** The contacts with the neighbours at mid-crown, image left and right. */
  readonly left: Point;
  readonly right: Point;
  /** The zenith of the gingival margin over the tooth. */
  readonly cervical?: Point;
  /** The middle of the incisal edge. */
  readonly incisal?: Point;
  /** The tip of a canine's or a premolar's cusp. */
  readonly cusp?: Point;
  /** The gingival margin over the tooth, one point per column. */
  readonly margin: readonly Point[];
  /** 0..1: how clearly this tooth was read. */
  readonly confidence: number;
};

export type UpperRow = {
  readonly teeth: readonly UpperRowTooth[];
  /** The 11/21 contact at mid-crown, and its two ends (papilla tip, incisal embrasure). */
  readonly seam: Point;
  readonly seamTop?: Point;
  readonly seamBottom?: Point;
};

export type UpperRowDebug = {
  enamel?: Float32Array;
  dark?: Uint8Array;
  top?: Float32Array;
  bottom?: Float32Array;
  evidence?: Float32Array;
  seams?: { x: number; s: number }[];
  hypotheses?: { mid: number; score: number; seams: number[] }[];
  edges?: Record<number, { x: number; y: number }[]>;
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
function quantile(values: ArrayLike<number>, f: number): number {
  const s = Array.from(values).sort((a, b) => a - b);
  return s.length ? s[clamp(Math.floor((s.length - 1) * f), 0, s.length - 1)]! : NaN;
}
const median = (values: ArrayLike<number>) => quantile(values, 0.5);

/** Otsu's threshold of a sample (its 1st to 99th percentile, in 128 bins). */
function otsu(values: readonly number[]): number {
  let min = Infinity, max = -Infinity;
  for (const v of values) { if (v < min) min = v; if (v > max) max = v; }
  if (!(max > min)) return min;
  // The percentiles from a fine histogram, without sorting.
  const fine = new Float64Array(1024);
  for (const v of values) { const k = Math.min(1023, Math.floor(((v - min) / (max - min)) * 1024)); fine[k] = fine[k]! + 1; }
  const at = (f: number) => { let acc = 0; for (let k = 0; k < 1024; k++) { acc += fine[k]!; if (acc >= f * values.length) return min + ((k + 0.5) / 1024) * (max - min); } return max; };
  const lo = at(0.01), hi = at(0.99);
  const bins = 128, hist = new Float64Array(bins);
  for (const v of values) { const k = clamp(Math.floor(((v - lo) / Math.max(1e-9, hi - lo)) * bins), 0, bins - 1); hist[k] = hist[k]! + 1; }
  let total = 0, sum = 0;
  for (let i = 0; i < bins; i++) { total += hist[i]!; sum += i * hist[i]!; }
  let wB = 0, sB = 0, best = 0, cut = bins / 2;
  for (let i = 0; i < bins; i++) {
    wB += hist[i]!; if (!wB) continue;
    const wF = total - wB; if (!wF) break;
    sB += i * hist[i]!;
    const between = wB * wF * (sB / wB - (sum - sB) / wF) ** 2;
    if (between > best) { best = between; cut = i + 1; }
  }
  return lo + (cut / bins) * (hi - lo);
}

type Feature = readonly [number, number];
/** Fisher's discriminant of two samples: a share 0 (first mean) .. 1 (second mean), or null when they do not stand apart. */
type Share = ((f: Feature) => number) & { readonly wx: number; readonly wy: number; readonly b: number };
function discriminant(a: readonly Feature[], b: readonly Feature[]): Share | null {
  if (a.length < 20 || b.length < 20) return null;
  const mean = (s: readonly Feature[]): Feature => [s.reduce((t, f) => t + f[0], 0) / s.length, s.reduce((t, f) => t + f[1], 0) / s.length];
  const ma = mean(a), mb = mean(b);
  let sxx = 1e-5, sxy = 0, syy = 1e-5;
  for (const [s, m] of [[a, ma], [b, mb]] as const)
    for (const f of s) {
      const dx = f[0] - m[0], dy = f[1] - m[1];
      sxx += (dx * dx) / s.length; sxy += (dx * dy) / s.length; syy += (dy * dy) / s.length;
    }
  const det = sxx * syy - sxy * sxy;
  if (!(det > 1e-12)) return null;
  const dx = mb[0] - ma[0], dy = mb[1] - ma[1];
  const wx = (syy * dx - sxy * dy) / det, wy = (sxx * dy - sxy * dx) / det;
  const pa = wx * ma[0] + wy * ma[1], pb = wx * mb[0] + wy * mb[1];
  if (!(pb - pa > 1e-9)) return null;
  const fn = (f: Feature) => (wx * f[0] + wy * f[1] - pa) / (pb - pa);
  return Object.assign(fn, { wx: wx / (pb - pa), wy: wy / (pb - pa), b: -pa / (pb - pa) });
}

export function readUpperRow(rgba: Uint8ClampedArray, width: number, height: number, debug?: UpperRowDebug): UpperRow | null {
  const W = width, H = height, N = W * H;
  if (W < 80 || H < 45 || rgba.length !== 4 * N) return null;
  const L = new Float32Array(N), c1 = new Float32Array(N), c2 = new Float32Array(N);
  const ln = new Float32Array(256);
  for (let v = 0; v < 256; v++) ln[v] = Math.log(v + 8);
  for (let i = 0, j = 0; i < N; i++, j += 4) {
    const r = rgba[j]!, g = rgba[j + 1]!, b = rgba[j + 2]!;
    L[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    c1[i] = ln[r]! - ln[g]!;
    c2[i] = ln[g]! - ln[b]!;
  }
  // --- The photograph's own classes, learned in its middle.
  // About twenty thousand samples: enough for the classes, few enough to sort several times.
  const stride = Math.max(1, Math.round(Math.sqrt((0.67 * N) / 20000)));
  const lit: number[] = [];
  const all: number[] = [];
  for (let y = Math.round(0.06 * H); y < 0.94 * H; y += stride)
    for (let x = Math.round(0.12 * W); x < 0.88 * W; x += stride) all.push(y * W + x);
  const bright = quantile(all.map((i) => L[i]!), 0.98);
  for (const i of all) if (L[i]! > 0.35 * bright && L[i]! < 252) lit.push(i);
  if (lit.length < 200) return null;
  // A first split by redness alone, then the split is refined on the axis that best parts the two
  // classes it gave, until it stands still: the pale attached gingiva by a crown goes to the gum.
  const c1cut = otsu(lit.map((i) => c1[i]!));
  let enamelSide = lit.map((i) => c1[i]! < c1cut);
  let share: Share | null = null;
  let cut = 0.5;
  for (let round = 0; round < 4; round++) {
    const enamelSeeds: Feature[] = [], gumSeeds: Feature[] = [];
    lit.forEach((i, k) => (enamelSide[k] ? enamelSeeds : gumSeeds).push([c1[i]!, c2[i]!]));
    const next = discriminant(gumSeeds, enamelSeeds);
    if (!next) break;
    share = next;
    const projected = lit.map((i) => next([c1[i]!, c2[i]!]));
    cut = otsu(projected);
    enamelSide = projected.map((p) => p > cut);
  }
  if (!share) return null;
  const projected = lit.map((i) => share!([c1[i]!, c2[i]!]));
  const gumMean = median(projected.filter((p) => p <= cut)), enamelMean = median(projected.filter((p) => p > cut));
  if (!(enamelMean - cut > 1e-6 && cut - gumMean > 1e-6)) return null;
  const enamelL = median(lit.filter((_, k) => projected[k]! > cut).map((i) => L[i]!));
  const darkLimit = 0.42 * enamelL;
  const E = new Float32Array(N), dark = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const p = share.wx * c1[i]! + share.wy * c2[i]! + share.b;
    // 0 at the gum's median, 1/2 at the cut, 1 at the enamel's median.
    E[i] = clamp(p > cut ? 0.5 + (0.5 * (p - cut)) / (enamelMean - cut) : (0.5 * (p - gumMean)) / (cut - gumMean), -0.5, 1.5);
    dark[i] = L[i]! < darkLimit ? 1 : 0;
  }
  if (debug) { debug.enamel = E; debug.dark = dark; }
  /** The body of a crown: well on the enamel side, not dark. */
  // A wet highlight: much lighter than the enamel and nearly colourless. It is neither enamel nor
  // gum: a run of enamel goes on through it, but does not begin in it or climb onto it.
  const glintL = Math.max(1.15 * enamelL, enamelL + 22);
  const glint = (i: number) => L[i]! > glintL && Math.abs(c1[i]!) < 0.12 && Math.abs(c2[i]!) < 0.15;
  const isCore = (i: number) => E[i]! > 0.75 && !dark[i] && !glint(i);

  // --- The row: per column the first sustained run of enamel hanging from gum.
  const minRun = Math.max(8, Math.round(0.06 * H));
  const gapAllowed = Math.max(2, Math.round(0.008 * H));
  const reach = Math.max(6, Math.round(0.025 * H));
  const top = new Float32Array(W).fill(NaN), bottom = new Float32Array(W).fill(NaN);
  /** What lies under the run: 0 gum or unknown, 1 dark (a free incisal edge). */
  const below = new Uint8Array(W);
  for (let x = 1; x < W - 1; x++) {
    let y = 1;
    while (y < H * 0.85) {
      while (y < H - 1 && !isCore(y * W + x)) y++;
      const start = y;
      let end = y, gap = 0;
      const inRun: number[] = [];
      while (y < H - 1 && gap <= gapAllowed) {
        const i = y * W + x;
        if (isCore(i)) { end = y; gap = 0; inRun.push(E[i]!); } else if (!glint(i)) gap++;
        y++;
      }
      // A crown begins with solid enamel: speckled highlights on a papilla do not start one.
      const q = Math.max(4, Math.round(minRun / 2));
      let start2 = start;
      for (; start2 <= end - minRun; start2++) {
        let n = 0;
        for (let k = 0; k < q; k++) if (isCore((start2 + k) * W + x)) n++;
        if (n >= 0.85 * q) break;
      }
      if (start2 > end - minRun) { y = end + 1; continue; }
      if (start2 > start) { inRun.length = 0; for (let k = start2; k <= end; k++) if (isCore(k * W + x)) inRun.push(E[k * W + x]!); }
      if (end - start2 + 1 >= minRun && start2 > reach) {
        const start = start2;
        // Above it gum: clearly less enamel-like than the crown, in this column's own terms.
        const above: number[] = [];
        for (let k = 3; k <= reach + 3 && start - k >= 0; k++) if (!dark[(start - k) * W + x] && !glint((start - k) * W + x)) above.push(E[(start - k) * W + x]!);
        const plateau = median(inRun), gumLevel = above.length >= 4 ? median(above) : NaN;
        // Pale attached gingiva can stand on the enamel side as a whole, parted from the crown only by the
        // redder band of the margin: a run followed closely by a clearly more enamel-like one is gum.
        let paler = false;
        {
          let y2 = end + 1;
          while (y2 < H - 1 && y2 - end < 0.05 * H && !isCore(y2 * W + x)) y2++;
          if (y2 - end < 0.05 * H) {
            const next: number[] = [];
            let g2 = 0, e2 = y2;
            for (let k = y2; k < H - 1 && g2 <= gapAllowed; k++) { const i = k * W + x; if (isCore(i)) { next.push(E[i]!); g2 = 0; e2 = k; } else if (!glint(i)) g2++; }
            paler = e2 - y2 + 1 >= minRun && median(next) > plateau + 0.3;
          }
        }
        if (!paler && gumLevel < plateau - 0.35) {
          const half = (gumLevel + plateau) / 2;
          let t = start;
          while (t > start - reach && t > 1 && E[(t - 1) * W + x]! > half && !dark[(t - 1) * W + x] && !glint((t - 1) * W + x)) t--;
          let b = end;
          while (b < end + reach && b < H - 2 && E[(b + 1) * W + x]! > half && !dark[(b + 1) * W + x]) b++;
          top[x] = t; bottom[x] = b;
          let d = 0;
          for (let k = 2; k <= 6 && b + k < H; k++) if (dark[(b + k) * W + x]) d++;
          below[x] = d >= 3 ? 1 : 0;
          break;
        }
      }
      y = end + 1;
    }
  }
  // A column whose run starts far from the row's run around it is a stray (a highlight, a lip).
  // Columns far from the level of the row's middle belong to something else (a lip, a cheek).
  const middleTops: number[] = [];
  for (let x = Math.round(0.3 * W); x < 0.7 * W; x++) if (Number.isFinite(top[x])) middleTops.push(top[x]!);
  if (middleTops.length >= 0.05 * W) {
    const level = median(middleTops);
    for (let x = 0; x < W; x++) if (Math.abs(top[x]! - level) > 0.25 * H) { top[x] = NaN; bottom[x] = NaN; }
  }
  const ref = Float32Array.from(top);
  const R = Math.max(6, Math.round(0.06 * W));
  for (let x = 0; x < W; x++) {
    if (!Number.isFinite(top[x])) continue;
    const around: number[] = [];
    for (let k = Math.max(0, x - 3 * R); k <= Math.min(W - 1, x + 3 * R); k += 2) if (Number.isFinite(ref[k])) around.push(ref[k]!);
    if (around.length < 6 || Math.abs(top[x]! - median(around)) > 0.16 * H) { top[x] = NaN; bottom[x] = NaN; }
  }
  // The row is the longest stretch of columns with a run, gaps of a narrow diastema allowed.
  const gapCols = Math.round(0.09 * W);
  let bestA = -1, bestB = -1, bestCount = 0;
  for (let x = 0; x < W;) {
    if (!Number.isFinite(top[x])) { x++; continue; }
    let a = x, b = x, count = 0, miss = 0;
    for (; x < W && miss <= gapCols; x++) {
      if (Number.isFinite(top[x])) { b = x; count++; miss = 0; } else miss++;
    }
    if (count > bestCount) { bestCount = count; bestA = a; bestB = b; }
  }
  if (debug) { debug.top = top; debug.bottom = bottom; }
  if (bestCount < 0.25 * W) return null;
  const x0 = bestA, x1 = bestB;
  // Holes in the margin: a short one is a stray column; a longer one is a gap in the row (a diastema, a
  // missing tooth) only where the crowns' band under it is not enamel. Where it is, the margin was hidden
  // (a pale or wet gum) and is drawn straight across.
  const runHeights: number[] = [];
  for (let x = x0; x <= x1; x++) if (Number.isFinite(top[x])) runHeights.push(bottom[x]! - top[x]!);
  const h0 = quantile(runHeights, 0.7);
  for (let x = x0; x <= x1; x++) {
    if (Number.isFinite(top[x])) continue;
    let b = x; while (b <= x1 && !Number.isFinite(top[b])) b++;
    if (!Number.isFinite(top[x - 1]) || b > x1) { x = b; continue; }
    let fill = b - x <= Math.max(3, 0.015 * W);
    if (!fill) {
      const level = Math.max(top[x - 1]!, top[b]!);
      let core = 0, n = 0;
      for (let k = x; k < b; k++)
        for (let y = Math.round(level + 0.1 * h0); y <= level + 0.4 * h0 && y < H; y += 2) { n++; if (isCore(y * W + k) || glint(y * W + k)) core++; }
      fill = n > 0 && core >= 0.7 * n;
    }
    if (fill) {
      for (let k = x; k < b; k++) {
        const t = (k - x + 1) / (b - x + 1);
        top[k] = top[x - 1]! + t * (top[b]! - top[x - 1]!); bottom[k] = bottom[x - 1]! + t * (bottom[b]! - bottom[x - 1]!);
        below[k] = below[x - 1]! & below[b]!;
      }
    }
    x = b;
  }
  // Smooth the margin a little (median of five); keep the gaps.
  const topS = Float32Array.from(top);
  for (let x = x0 + 2; x <= x1 - 2; x++) {
    const v = [top[x - 2]!, top[x - 1]!, top[x]!, top[x + 1]!, top[x + 2]!].filter(Number.isFinite);
    if (Number.isFinite(top[x]) && v.length >= 3) topS[x] = median(v);
  }
  const heights: number[] = [];
  for (let x = x0; x <= x1; x++) if (Number.isFinite(top[x])) heights.push(bottom[x]! - top[x]!);
  const typicalHeight = Math.min(quantile(heights, 0.7), 0.3 * W);
  const lum = (x: number, y: number) => L[clamp(Math.round(y), 0, H - 1) * W + clamp(Math.round(x), 0, W - 1)]!;

  // --- Evidence of a contact per column.
  const evidence = new Float32Array(W);
  const P = Math.max(3, Math.round(0.055 * W)), f = Math.max(2, Math.round(0.004 * W));
  const unit = 0.02 * W;
  const valleyAt = (x: number, y0: number, y1: number) => {
    const vs: number[] = [];
    for (let y = Math.round(y0); y <= y1 && y < H; y++) {
      // A bright reflection beside sound enamel is not a dark contact.
      // Only where a shoulder carries a glint, compare against the row's
      // diffuse brightness. A genuinely dark groove still gives evidence.
      const left = lum(x - f, y), right = lum(x + f, y);
      const shoulders = (left + right) / 2;
      const reference = Math.max(left, right) > glintL ? Math.min(enamelL, shoulders) : shoulders;
      vs.push((reference - lum(x, y)) / enamelL);
    }
    return vs.length >= 3 ? Math.max(0, quantile(vs, 0.6)) : 0;
  };
  const gaps: { a: number; b: number }[] = [];
  const edgeness = new Float32Array(W);
  const localLevel = new Float32Array(W).fill(NaN);
  for (let x = x0; x <= x1; x++) {
    const v: number[] = [];
    for (let k = Math.max(x0, x - P); k <= Math.min(x1, x + P); k += 2) if (Number.isFinite(topS[k])) v.push(topS[k]!);
    if (v.length) localLevel[x] = quantile(v, 0.3);
  }
  for (let x = x0; x <= x1; x++) {
    let e = 0;
    if (Number.isFinite(topS[x])) {
      // A papilla: the margin hangs lower here than at the scallops on both sides.
      let l = Infinity, r = Infinity;
      for (let k = 2; k <= P; k++) {
        if (x - k >= x0 && Number.isFinite(topS[x - k])) l = Math.min(l, topS[x - k]!);
        if (x + k <= x1 && Number.isFinite(topS[x + k])) r = Math.min(r, topS[x + k]!);
      }
      if (Number.isFinite(l) && Number.isFinite(r)) e += Math.min(3, Math.max(0, topS[x]! - Math.max(l, r)) / unit);
      // A contact: a dark valley down the crown.
      // Measured in the crowns, below the scallops around (not under this column's own margin, which a
      // highlight on the papilla can mislead), down to above the incisal third.
      const level = localLevel[x]!;
      e += Math.min(2, valleyAt(x, level + 0.12 * typicalHeight, level + 0.55 * typicalHeight) / 0.05);
      // Beyond the centrals a contact can be an edge instead: the next tooth stands behind and darker.
      if (Math.abs(x - W / 2) > 0.1 * W) {
        const inward = x < W / 2 ? 1 : -1, g = 2 * f;
        const st: number[] = [];
        for (let y = Math.round(level + 0.12 * typicalHeight); y <= level + 0.55 * typicalHeight && y < H; y++)
          st.push((lum(x + inward * g, y) - lum(x - inward * g, y)) / enamelL);
        if (st.length >= 3) edgeness[x] = 0.6 * Math.min(1.5, Math.max(0, quantile(st, 0.5) - 0.04) / 0.08);
      }
      // An incisal embrasure: a free edge notched upward here.
      if (below[x] && Number.isFinite(bottom[x])) {
        let bl = -Infinity, br = -Infinity;
        for (let k = 2; k <= P; k++) {
          if (x - k >= x0 && below[x - k] && Number.isFinite(bottom[x - k])) bl = Math.max(bl, bottom[x - k]!);
          if (x + k <= x1 && below[x + k] && Number.isFinite(bottom[x + k])) br = Math.max(br, bottom[x + k]!);
        }
        if (Number.isFinite(bl) && Number.isFinite(br)) e += 0.7 * Math.min(2, Math.max(0, Math.min(bl, br) - bottom[x]!) / unit);
      }
    } else {
      // No enamel hanging from the gum: a gap in the row (a diastema, a missing tooth).
      let b = x; while (b <= x1 && !Number.isFinite(topS[b])) b++;
      gaps.push({ a: x, b: b - 1 });
      x = b - 1;
      continue;
    }
    evidence[x] = e;
  }
  if (debug) debug.evidence = evidence;

  // --- Contacts: the peaks of the evidence, and the middles of the gaps.
  type Seam = { x: number; s: number; gap?: { a: number; b: number }; end?: boolean };
  const seams: Seam[] = [];
  const win = Math.max(4, Math.round(0.02 * W));
  const smooth = new Float32Array(W);
  for (let x = x0; x <= x1; x++) smooth[x] = (evidence[x - 1] ?? 0) * 0.25 + evidence[x]! * 0.5 + (evidence[x + 1] ?? 0) * 0.25;
  for (let x = x0 + 2; x <= x1 - 2; x++) {
    const v = smooth[x]!;
    if (v < 0.35) continue;
    let peak = true;
    for (let k = -win; k <= win && peak; k++) if (k && x + k >= x0 && x + k <= x1 && (smooth[x + k]! > v || (smooth[x + k] === v && k < 0))) peak = false;
    if (peak) seams.push({ x, s: Math.min(1, v / 2.5) });
  }
  for (const g of gaps) seams.push({ x: (g.a + g.b) / 2, s: 1, gap: g });
  // Edges where the next tooth stands behind: contacts only where no valley or papilla says otherwise.
  for (let x = x0 + 2; x <= x1 - 2; x++) {
    const v = edgeness[x]! + smooth[x]!;
    if (edgeness[x]! < 0.35) continue;
    let peak = true;
    for (let k = -win; k <= win && peak; k++) if (k && x + k >= x0 && x + k <= x1 && edgeness[x + k]! + smooth[x + k]! > v) peak = false;
    if (peak && seams.every((q) => Math.abs(q.x - x) > 1.5 * win)) seams.push({ x, s: Math.min(1, v / 2.5) });
  }
  seams.sort((p, q) => p.x - q.x);
  // A peak beside a gap is the gap's own edge.
  for (let i = seams.length - 1; i >= 0; i--) {
    const q = seams[i]!;
    if (!q.gap && seams.some((g) => g.gap && q.x >= g.gap.a - win && q.x <= g.gap.b + win)) seams.splice(i, 1);
  }
  // The two edges of a diastema are one contact: two strong neighbours with no enamel between them.
  for (let i = seams.length - 2; i >= 0; i--) {
    const p = seams[i]!, q = seams[i + 1]!;
    if (q.x - p.x > 0.07 * W || p.s < 0.5 || q.s < 0.5) continue;
    const level = localLevel[Math.round((p.x + q.x) / 2)]!;
    if (!Number.isFinite(level)) continue;
    let core = 0, n = 0;
    for (let x = Math.ceil(p.x + 2); x <= q.x - 2; x++)
      for (let y = Math.round(level + 0.05 * typicalHeight); y <= level + 0.25 * typicalHeight && y < H; y += 2) { n++; if (isCore(y * W + x)) core++; }
    if (n && core < 0.4 * n) seams.splice(i, 2, { x: (p.x + q.x) / 2, s: Math.max(p.s, q.s), gap: { a: Math.round(p.x), b: Math.round(q.x) } });
  }
  // Where the row's margin ends, the next tooth has gone into the shadow: often the distal contact of the
  // last tooth seen. A weak contact, offered only to the outer teeth.
  for (const x of [x0, x1]) if (seams.every((q) => Math.abs(q.x - x) > 1.5 * win)) seams.push({ x, s: 0.4, end: true });
  seams.sort((p, q) => p.x - q.x);
  if (debug) debug.seams = seams.map(({ x, s }) => ({ x, s }));
  if (seams.length < 3) return null;

  // --- Numbering: the two centrals are alike and the widest; the row narrows outward.
  // Apparent widths in a frontal photograph, against the central's (measured on the
  // 45 openly licensed photographs of 1 December 2026: lateral 0.51–0.89, canine 0.38–0.8).
  const expect = [
    { mean: 0.7, lo: 0.42, hi: 0.93, weight: 0.8 },
    { mean: 0.56, lo: 0.34, hi: 0.88, weight: 0.6 },
    { mean: 0.47, lo: 0.28, hi: 0.78, weight: 0.3 },
    { mean: 0.42, lo: 0.24, hi: 0.72, weight: 0.2 },
  ];
  const strongBetween = (a: number, b: number, c: number, except: readonly Seam[]) => {
    let sum = 0;
    for (const q of seams) if (q.x > a + 0.15 * c && q.x < b - 0.15 * c && !except.includes(q)) sum += Math.max(0, q.s - 0.2);
    return sum;
  };
  const gapWide = (q: Seam, c: number) => !!q.gap && q.gap.b - q.gap.a > 0.3 * c;
  /** How a tooth between two contacts looks: enamel in the band of its crown, lit like the row, hanging from the gum. */
  const visible = (a: number, b: number) => {
    let lit = 0, n = 0, core = 0, hung = 0, cols = 0;
    for (let x = Math.ceil(a + 0.2 * (b - a)); x <= b - 0.2 * (b - a); x++) {
      cols++;
      if (!Number.isFinite(topS[x])) continue;
      hung++;
      for (let y = Math.round(topS[x]! + 0.15 * typicalHeight); y <= topS[x]! + 0.45 * typicalHeight && y < H; y += 2) {
        n++; lit += L[y * W + x]!;
        if (isCore(y * W + x) || glint(y * W + x)) core++;
      }
    }
    return { light: n ? lit / n / enamelL : 0, hung: cols ? hung / cols : 0, enamel: n ? core / n : 0 };
  };
  const seen = (look: ReturnType<typeof visible>) => look.light >= 0.35 && look.hung >= 0.5 && look.enamel >= 0.5;
  const extend = (from: Seam, dir: -1 | 1, c: number) => {
    const chain: Seam[] = [], gains: number[] = [];
    let at = from, score = 0;
    for (const [step, e] of expect.entries()) {
      let best: { q: Seam; gain: number } | null = null;
      for (const q of seams) {
        const w = (q.x - at.x) * dir;
        if (q.s < 0.2 || w < e.lo * c || w > e.hi * c) continue;
        // The end of the row is a canine's distal contact only where the canine is not cut short by the shadow or the frame.
        if (q.end && (step < 1 || (step < 2 && (q.x < 0.02 * W || q.x > 0.98 * W || w < 0.45 * c)))) continue;
        const fit = Math.exp(-(((w / c - e.mean) / 0.13) ** 2) / 2);
        const skipped = strongBetween(Math.min(at.x, q.x), Math.max(at.x, q.x), w, []);
        const gain = 1.5 * (q.s - 0.2) + 0.5 * fit - 1.5 * skipped;
        if (!best || gain > best.gain) best = { q, gain };
      }
      if (!best || best.gain < 0.3 || gapWide(best.q, c)) break;
      // The row goes on only while the tooth is seen: not into the dark of the cheek, not off the gum.
      if (!seen(visible(Math.min(at.x, best.q.x), Math.max(at.x, best.q.x)))) break;
      chain.push(best.q); gains.push(best.gain); score += e.weight * best.gain; at = best.q;
      if (best.q.end) break;
    }
    return { chain, score, gains };
  };
  type Hypothesis = { m: Seam; r: Seam; l: Seam; c: number; score: number; right: Seam[]; left: Seam[]; rightGains: number[]; leftGains: number[] };
  const hypotheses: Hypothesis[] = [];
  for (const m of seams) {
    // A protocol photograph is centred on the midline.
    if (Math.abs(m.x - W / 2) > 0.15 * W || m.s < 0.25) continue;
    for (const r of seams) {
      const dw = m.x - r.x;
      if (r.s < 0.2 || dw < 0.07 * W || dw > 0.3 * W) continue;
      for (const l of seams) {
        const ew = l.x - m.x;
        if (l.s < 0.2 || ew < 0.07 * W || ew > 0.3 * W) continue;
        const balance = Math.min(dw, ew) / Math.max(dw, ew);
        if (balance < 0.78) continue;
        const c = (dw + ew) / 2;
        if (gapWide(m, c) || gapWide(r, c) || gapWide(l, c) || m.end || r.end || l.end) continue;
        // Inside a central there is no clear contact, and each central is a crown of enamel.
        if (seams.some((q) => q.s >= 0.7 && ((q.x > r.x + 0.2 * c && q.x < m.x - 0.2 * c) || (q.x > m.x + 0.2 * c && q.x < l.x - 0.2 * c)))) continue;
        if (!seen(visible(r.x, m.x)) || !seen(visible(m.x, l.x))) continue;
        const inside = strongBetween(r.x, m.x, c, [m]) + strongBetween(m.x, l.x, c, [m]);
        const right = extend(r, -1, c), left = extend(l, 1, c);
        // A lateral as wide as a central says the centrals were not these two.
        const wide = [right.chain[0] ? r.x - right.chain[0].x : 0, left.chain[0] ? left.chain[0].x - l.x : 0].filter((w) => w > 0.95 * c).length;
        const score = 2 * (m.s - 0.2) + 1.2 * (r.s + l.s - 0.4) + (balance - 0.78) / 0.22 - 2.5 * inside - 1.0 * wide
          - 2.5 * (Math.abs(m.x - W / 2) / (0.15 * W)) ** 2 + right.score + left.score;
        hypotheses.push({ m, r, l, c, score, right: right.chain, left: left.chain, rightGains: right.gains, leftGains: left.gains });
      }
    }
  }
  hypotheses.sort((p, q) => q.score - p.score);
  if (debug) debug.hypotheses = hypotheses.slice(0, 8).map((h) => ({ mid: h.m.x, score: h.score, seams: [...h.right.map((q) => q.x).reverse(), h.r.x, h.m.x, h.l.x, ...h.left.map((q) => q.x)] }));
  const best = hypotheses[0];
  if (!best) return null;
  const rival = hypotheses.find((h) => Math.abs(h.m.x - best.m.x) > 0.3 * best.c);
  const margin = rival ? best.score - rival.score : Infinity;
  if (best.score < 1.2 || margin < 0.4) return null;

  // --- The marks of every numbered tooth.
  const c = best.c;
  const contactAt = (q: Seam): Point => {
    if (q.gap) {
      const ys = [topS[q.gap.a - 1], topS[q.gap.b + 1]].filter((v): v is number => Number.isFinite(v));
      return { x: q.x + 0.5, y: (ys.length ? Math.max(...ys) : H / 2) + 0.3 * typicalHeight };
    }
    // The contact at mid-crown: the darkest line near the peak, a little below the papilla.
    const t = Number.isFinite(topS[Math.round(q.x)]) ? topS[Math.round(q.x)]! : median(heights);
    const y0 = t + 0.2 * Math.min(typicalHeight, 1.2 * c), y1 = t + 0.5 * Math.min(typicalHeight, 1.2 * c);
    let bx = q.x, bv = -Infinity;
    const reachX = Math.max(2, Math.round(0.08 * c));
    for (let x = Math.round(q.x) - reachX; x <= q.x + reachX; x++) {
      const v = valleyAt(x, y0, y1) - 0.002 * Math.abs(x - q.x);
      if (v > bv) { bv = v; bx = x; }
    }
    return { x: bx + 0.5, y: (y0 + y1) / 2 };
  };
  const rightSide = [best.r, ...best.right], leftSide = [best.l, ...best.left];
  const teeth: UpperRowTooth[] = [];
  /** The lower end of the crown in a column: a free edge over the dark, or the step of light (and the
   * thin shadow) where it overlaps the lower teeth. NaN where neither is clear. */
  const edgeAt = (x: number, neck: number, window?: readonly [number, number]) => {
    if (below[x] && Number.isFinite(bottom[x]) && bottom[x]! - neck > 0.35 * c && (!window || (bottom[x]! >= window[0] && bottom[x]! <= window[1])))
      return bottom[x]! + 0.5;
    const lo = Math.round(Math.max(neck + 0.45 * c, window?.[0] ?? -Infinity));
    const hi = Math.round(Math.min(H - 4, neck + 1.8 * c, Number.isFinite(bottom[x]) ? bottom[x]! + 2 : H, window?.[1] ?? Infinity));
    const vs: number[] = [];
    for (let y = lo; y <= hi; y++) {
      const step = (lum(x, y - 3) + lum(x, y - 2) + lum(x, y - 1)) / 3 - (lum(x, y + 1) + lum(x, y + 2) + lum(x, y + 3)) / 3;
      const line = (lum(x, y - 3) + lum(x, y + 3)) / 2 - lum(x, y);
      // The lower rim of a highlight is a step of light too, but nothing ends there.
      const lit = (lum(x, y - 4) + lum(x, y - 3) + lum(x, y - 2)) / 3;
      vs.push(lit > 0.97 * glintL ? 0 : (Math.max(0, step) + Math.max(0, line)) / enamelL);
    }
    const strongest = Math.max(0.08, ...vs);
    if (strongest <= 0.08) return NaN;
    // The first clear edge from the crown down: under an outer tooth in occlusion the lower teeth
    // have edges of their own, often stronger.
    const first = true;
    for (let k = 0; k < vs.length; k++) {
      const v = vs[k]!;
      if (v < (first ? Math.max(0.08, 0.55 * strongest) : strongest)) continue;
      if ((vs[k - 1] ?? 0) <= v && (vs[k + 1] ?? 0) <= v) return lo + k + 0.5;
    }
    return NaN;
  };
  /** Where the edges of the outer teeth are looked for: about the level of the incisors' edges. */
  let edgeWindow: readonly [number, number] | undefined;
  const toothOf = (fdi: number, a: Seam, b: Seam, confidence: number) => {
    const A = contactAt(a), B = contactAt(b);
    const w = B.x - A.x;
    const margin: Point[] = [];
    let zen: Point | undefined;
    for (let x = Math.ceil(A.x + 0.11 * w); x <= B.x - 0.11 * w; x += Math.max(1, Math.round(w / 24))) {
      if (!Number.isFinite(topS[x])) continue;
      margin.push({ x: x + 0.5, y: topS[x]! + 0.5 });
    }
    const inner = margin.filter((p) => p.x > A.x + 0.15 * w && p.x < B.x - 0.15 * w);
    if (inner.length >= 3) {
      const yMin = Math.min(...inner.map((p) => p.y));
      const near = inner.filter((p) => p.y <= yMin + Math.max(1, 0.01 * c));
      zen = { x: median(near.map((p) => p.x)), y: yMin };
    }
    let incisal: Point | undefined, cusp: Point | undefined;
    if (zen) {
      const neck = zen.y;
      const edge: { x: number; y: number }[] = [];
      for (let x = Math.ceil(A.x + 0.15 * w); x <= B.x - 0.15 * w; x++) {
        const y = edgeAt(x, neck, fdi % 10 >= 3 ? edgeWindow : undefined);
        if (Number.isFinite(y)) edge.push({ x, y });
      }
      if (debug) (debug.edges ??= {})[fdi] = edge;
      // One stray column is no edge: median of five along the edge.
      const smooth = edge.map((p, i) => ({ x: p.x, y: median(edge.slice(Math.max(0, i - 2), i + 3).map((q) => q.y)) }));
      const middle = smooth.filter((p) => p.x >= A.x + 0.25 * w && p.x <= B.x - 0.25 * w);
      if (middle.length >= Math.max(3, 0.3 * 0.5 * w)) {
        // The edge is the level most columns agree on; a highlight in the crown or the lower teeth
        // below give scattered levels of their own. Two in five columns must agree.
        const band = Math.max(2, 0.06 * c);
        let bestY = NaN, votes = 0;
        for (const p of middle) {
          const near = middle.filter((q) => Math.abs(q.y - p.y) <= band);
          if (near.length > votes) { votes = near.length; bestY = median(near.map((q) => q.y)); }
        }
        if (votes >= 0.4 * middle.length) incisal = { x: (A.x + B.x) / 2, y: bestY };
      }
      const pointed = fdi % 10 >= 3;
      if (pointed && edgeWindow && smooth.length >= Math.max(4, 0.4 * 0.7 * w)) {
        const inside = smooth.filter((p) => p.x >= A.x + 0.2 * w && p.x <= B.x - 0.2 * w);
        if (inside.length >= 3) {
          const tip = inside.reduce((p, q) => (q.y > p.y ? q : p));
          const near = inside.filter((p) => p.y >= tip.y - 1);
          cusp = { x: median(near.map((p) => p.x)) + 0.5, y: tip.y };
        }
      }
    }
    teeth.push({ fdi, left: A, right: B, ...(zen ? { cervical: zen } : {}), ...(incisal ? { incisal } : {}), ...(cusp ? { cusp } : {}), margin, confidence });
  };
  const conf = (q: Seam, p: Seam) => clamp(0.5 * (q.s + p.s) + Math.min(0.5, margin / 4), 0, 1);
  toothOf(11, best.r, best.m, conf(best.r, best.m));
  toothOf(21, best.m, best.l, conf(best.m, best.l));
  // A canine's tip and a premolar's cusp stand near the level of the centrals' edges, a little above
  // rather than below; with no edge read on the centrals they are not looked for in occlusion.
  {
    const edges = teeth.map((t) => t.incisal?.y).filter((y): y is number => y !== undefined);
    if (edges.length) { const e = median(edges); edgeWindow = [e - 0.6 * c, e + 0.08 * c]; }
  }
  // Outward each tooth is no surer than the one before it, nor than its own contact.
  let sure = Math.min(conf(best.r, best.m), conf(best.m, best.l));
  for (let i = 1; i < rightSide.length; i++) {
    sure = Math.min(sure, clamp(best.rightGains[i - 1]! / 1.5, 0, 1));
    toothOf(10 + i + 1, rightSide[i]!, rightSide[i - 1]!, sure);
  }
  sure = Math.min(conf(best.r, best.m), conf(best.m, best.l));
  for (let i = 1; i < leftSide.length; i++) {
    sure = Math.min(sure, clamp(best.leftGains[i - 1]! / 1.5, 0, 1));
    toothOf(20 + i + 1, leftSide[i - 1]!, leftSide[i]!, sure);
  }
  const seam = contactAt(best.m);
  const papilla = Number.isFinite(topS[Math.round(best.m.x)]) ? { x: best.m.x + 0.5, y: topS[Math.round(best.m.x)]! + 0.5 } : undefined;
  const e11 = teeth.find((t) => t.fdi === 11)?.incisal, e21 = teeth.find((t) => t.fdi === 21)?.incisal;
  const embrasure = e11 && e21 ? { x: seam.x, y: Math.min(e11.y, e21.y) - 0.08 * c } : undefined;
  return { teeth: teeth.sort((p, q) => p.left.x - q.left.x), seam, ...(papilla ? { seamTop: papilla } : {}), ...(embrasure ? { seamBottom: embrasure } : {}) };
}
