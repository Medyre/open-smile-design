/**
 * One gingival scallop: the smooth arch that fits the margin read between two
 * points of it (the tips of two papillae, or the gum over two contacts).
 *
 * A margin read from a photograph (`face/gumLine.ts`) is rough where the gum
 * is wet, where plaque lies on it and where a highlight sits on the edge: it
 * steps, saws and now and then leaps. The margin of a tooth is none of that:
 * it is one arch, highest at the zenith and falling to both papillae. So the
 * neck of a crown that follows the gum is the arch that fits the line read,
 * not the line: the convex curve through the two ends nearest to the line,
 * points the line has for itself alone (a highlight, a speck, a leap) left
 * out of the fit.
 *
 * The arch is a sum of smooth ramps hung between the two ends, each with a
 * weight that cannot be negative, so it is convex whatever the weights are
 * (least squares with non-negative unknowns, Lawson CL, Hanson RJ, Solving
 * Least Squares Problems, 1974, chapter 23), and the weights are found again
 * with the far points weighted down (Tukey's biweight).
 */
import type { Point } from "../core/view";

/** Ramps per arch: enough for a square scallop with steep sides, few enough to hold no step. */
const RAMPS = 12;
/** Columns the line is read at between the ends. */
const SAMPLES = 49;

/** A smooth ramp: 0 left of -d, z right of d, a parabola between. Convex. */
function ramp(z: number, d: number): number {
  if (z <= -d) return 0;
  if (z >= d) return z;
  return ((z + d) * (z + d)) / (4 * d);
}

/** Least squares with non-negative unknowns (Lawson & Hanson), on the normal equations: min |A c - r| with c >= 0. */
function nonNegativeLeastSquares(gram: readonly number[][], rhs: readonly number[]): number[] {
  const n = rhs.length;
  const x = new Array<number>(n).fill(0);
  const passive = new Array<boolean>(n).fill(false);
  const gradient = () => rhs.map((b, i) => b - gram[i]!.reduce((s, g, j) => s + g * x[j]!, 0));
  const solvePassive = (): number[] => {
    const idx = passive.flatMap((p, i) => (p ? [i] : []));
    const m = idx.length;
    // Gaussian elimination with partial pivoting on the passive block.
    const a = idx.map((i) => [...idx.map((j) => gram[i]![j]!), rhs[i]!]);
    for (let c = 0; c < m; c++) {
      let pivot = c;
      for (let r = c + 1; r < m; r++) if (Math.abs(a[r]![c]!) > Math.abs(a[pivot]![c]!)) pivot = r;
      [a[c], a[pivot]] = [a[pivot]!, a[c]!];
      const d = a[c]![c]!;
      if (Math.abs(d) < 1e-12) continue;
      for (let r = 0; r < m; r++) {
        if (r === c) continue;
        const f = a[r]![c]! / d;
        if (f !== 0) for (let k = c; k <= m; k++) a[r]![k]! -= f * a[c]![k]!;
      }
    }
    const s = new Array<number>(n).fill(0);
    idx.forEach((i, k) => { const d = a[k]![k]!; s[i] = Math.abs(d) < 1e-12 ? 0 : a[k]![m]! / d; });
    return s;
  };
  const scale = Math.max(1e-12, ...rhs.map(Math.abs));
  for (let outer = 0; outer < 3 * n; outer++) {
    const w = gradient();
    let best = -1;
    for (let i = 0; i < n; i++) if (!passive[i] && w[i]! > 1e-9 * scale && (best < 0 || w[i]! > w[best]!)) best = i;
    if (best < 0) break;
    passive[best] = true;
    for (let inner = 0; inner < 3 * n; inner++) {
      const s = solvePassive();
      let alpha = 1, any = false;
      for (let i = 0; i < n; i++) if (passive[i] && s[i]! <= 0) { any = true; alpha = Math.min(alpha, x[i]! / Math.max(1e-300, x[i]! - s[i]!)); }
      if (!any) { for (let i = 0; i < n; i++) x[i] = passive[i] ? s[i]! : 0; break; }
      for (let i = 0; i < n; i++) if (passive[i]) x[i] = x[i]! + alpha * (s[i]! - x[i]!);
      for (let i = 0; i < n; i++) if (passive[i] && x[i]! <= 1e-12) { passive[i] = false; x[i] = 0; }
    }
  }
  return x;
}

function medianOf(values: readonly number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s.length ? s[(s.length - 1) >> 1]! : 0;
}

export type Scallop = {
  /** The arch, from the end with the smaller x to the other, both ends included. */
  readonly points: Point[];
  /** How far the line read stands from the arch, typically (median distance, the line's own pixels). */
  readonly misfit: number;
};

/**
 * The arch between `a` and `b` that fits `level` (the margin's level at a
 * column, null where it was not read). y grows towards the incisal edge, so
 * the arch is a convex function of x. The ends are kept exactly.
 */
export function fitScallop(level: (x: number) => number | null, a: Point, b: Point): Scallop | null {
  const from = a.x <= b.x ? a : b, to = a.x <= b.x ? b : a;
  const span = to.x - from.x;
  if (!(span > 1e-6)) return null;
  const xs: number[] = [], ys: number[] = [];
  for (let i = 0; i < SAMPLES; i++) {
    const x = from.x + (span * i) / (SAMPLES - 1);
    const y = level(x);
    if (y === null) continue;
    xs.push(x); ys.push(y);
  }
  if (xs.length < SAMPLES / 2) return null;
  const chord = (x: number) => from.y + ((to.y - from.y) * (x - from.x)) / span;
  // Ramps crowd towards the ends, where a scallop turns down into its papillae.
  const knots: { t: number; d: number }[] = [];
  for (let k = 0; k < RAMPS; k++) {
    const at = (j: number) => from.x + (span * (1 - Math.cos((Math.PI * j) / RAMPS))) / 2;
    knots.push({ t: at(k + 0.5), d: Math.max(1e-6, (at(k + 1) - at(k)) / 2) });
  }
  // Each ramp less its own chord: zero at both ends, hanging between them.
  const basis = (k: number, x: number) => {
    const { t, d } = knots[k]!;
    const r0 = ramp(from.x - t, d), r1 = ramp(to.x - t, d);
    return ramp(x - t, d) - (r0 + ((r1 - r0) * (x - from.x)) / span);
  };
  const A = xs.map((x) => knots.map((_, k) => basis(k, x)));
  const r = xs.map((x, i) => ys[i]! - chord(x));
  let c = new Array<number>(RAMPS).fill(0);
  const fitted = (i: number) => A[i]!.reduce((s, v, k) => s + v * c[k]!, 0);
  // The least a line read from a photograph is off by: a hundred-and-fiftieth of the span, a quarter pixel.
  const floor = Math.max(0.25, span / 150);
  const weigh = (off: readonly number[]) => {
    const cut = 4.5 * Math.max(floor, 1.4826 * medianOf(off.map(Math.abs)));
    return off.map((e) => { const u = e / cut; return Math.abs(u) >= 1 ? 0 : (1 - u * u) ** 2; });
  };
  // A convex curve can rise to meet a piece of the line lifted into the gum, and a fit that has met it
  // no longer sees it as stray. So the first look is at the line against its own running middle (the
  // median over a little less than half the span, which a lifted piece up to a fifth of the span wide
  // cannot move): what stands far from that waits outside the fit, and comes back in when the fitted
  // arch passes near it. Past the ends the line is carried on through each end, so that the middle of a
  // steep flank is the flank.
  const n = ys.length, half = Math.max(2, Math.round(0.225 * (n - 1)));
  const padded = (j: number) => (j < 0 ? 2 * ys[0]! - ys[Math.min(n - 1, -j)]! : j >= n ? 2 * ys[n - 1]! - ys[Math.max(0, 2 * (n - 1) - j)]! : ys[j]!);
  const running = ys.map((_y, i) => {
    const window: number[] = [];
    for (let j = i - half; j <= i + half; j++) window.push(padded(j));
    return medianOf(window);
  });
  let weights = weigh(ys.map((y, i) => y - running[i]!));
  let misfit = 0;
  for (let pass = 0; pass < 5; pass++) {
    const gram = knots.map((_, p) => knots.map((__, q) => xs.reduce((s, _x, i) => s + weights[i]! * A[i]![p]! * A[i]![q]!, 0)));
    // A whisper of ridge keeps ramps the data does not speak of at rest.
    for (let p = 0; p < RAMPS; p++) gram[p]![p]! += 1e-9 * (1 + gram[p]![p]!);
    const rhs = knots.map((_, p) => xs.reduce((s, _x, i) => s + weights[i]! * A[i]![p]! * r[i]!, 0));
    c = nonNegativeLeastSquares(gram, rhs);
    const off = xs.map((_x, i) => r[i]! - fitted(i));
    misfit = medianOf(off.map(Math.abs));
    weights = weigh(off);
  }
  const points: Point[] = [];
  const count = 2 * (SAMPLES - 1) + 1;
  for (let i = 0; i < count; i++) {
    const x = from.x + (span * i) / (count - 1);
    points.push({ x, y: chord(x) + knots.reduce((s, _k, k) => s + c[k]! * basis(k, x), 0) });
  }
  points[0] = { ...from };
  points[count - 1] = { ...to };
  return { points, misfit };
}
