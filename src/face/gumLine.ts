import type { Point } from "../core/view";

/**
 * The gingival margin of the upper row on a retracted photograph, as one line
 * across the row: over each tooth its scallop with the zenith, between two
 * teeth the papilla down to its tip. It is the lower edge of the gum, read
 * from the photograph's own colours: what is gum and what is enamel is
 * learned on this photograph from the places the teeth were found at
 * (`retractedObservations.ts`), so a pale gum under a ring flash and a yellow
 * enamel are told apart by their difference and not by fixed limits.
 *
 * The line is single-valued in x (one level per column), which a margin seen
 * from the front is, the walls of a papilla included.
 */
export type GumLineSeed = {
  /** Centre of the tooth and the level of its neck, as measured. */
  readonly x: number;
  readonly neckY: number;
  /** Distance from the neck to the incisal edge. */
  readonly crownHeight: number;
  /** The columns the tooth takes. */
  readonly left: number;
  readonly right: number;
};

export type GumLine = {
  /** The margin, ordered by x, one point per column of the raster it was read on. */
  readonly points: readonly Point[];
  /** Per point: how clear the edge is there (gum above minus gum below, 0..1). */
  readonly clarity: readonly number[];
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
/**
 * The gum share under which a pixel is not gum. Below one half: a gum blanched by the lip
 * retractor or lit flat by a ring flash stands between the two colours, and it is still gum;
 * the enamel beside a margin is never pink.
 */
const CUT = 0.3;
const smooth01 = (v: number) => { const t = clamp(v, 0, 1); return t * t * (3 - 2 * t); };

function medianOf(values: number[]): number {
  if (!values.length) return 0;
  const s = values.slice().sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 2)]!;
}

/** Piecewise linear through (x, v) pairs sorted by x, held flat outside. */
function interpolate(xs: readonly number[], vs: readonly number[]): (x: number) => number {
  return (x) => {
    if (x <= xs[0]!) return vs[0]!;
    for (let i = 1; i < xs.length; i++) {
      if (x <= xs[i]!) {
        const t = (x - xs[i - 1]!) / Math.max(1e-9, xs[i]! - xs[i - 1]!);
        return vs[i - 1]! + (vs[i]! - vs[i - 1]!) * t;
      }
    }
    return vs[vs.length - 1]!;
  };
}

type Feature = readonly [number, number];

/** Chroma of a pixel, independent of how brightly it is lit: ln(R/G), ln(G/B). */
function featureAt(rgba: Uint8ClampedArray, i: number): Feature {
  const r = rgba[i]! + 4, g = rgba[i + 1]! + 4, b = rgba[i + 2]! + 4;
  return [Math.log(r / g), Math.log(g / b)];
}

/**
 * How much of a pixel is gum (0 enamel … 1 gum): the pixel's chroma on the
 * axis that best separates this photograph's gum from its enamel (Fisher's
 * linear discriminant of the two samples).
 */
function gumClassifier(gum: readonly Feature[], enamel: readonly Feature[]): ((f: Feature) => number) | null {
  if (gum.length < 12 || enamel.length < 12) return null;
  const mean = (s: readonly Feature[]): Feature => [s.reduce((a, f) => a + f[0], 0) / s.length, s.reduce((a, f) => a + f[1], 0) / s.length];
  const mg = mean(gum), me = mean(enamel);
  let sxx = 1e-5, sxy = 0, syy = 1e-5;
  for (const [s, m] of [[gum, mg], [enamel, me]] as const) {
    for (const f of s) {
      const dx = f[0] - m[0], dy = f[1] - m[1];
      sxx += dx * dx / s.length; sxy += dx * dy / s.length; syy += dy * dy / s.length;
    }
  }
  const det = sxx * syy - sxy * sxy;
  if (!(det > 1e-12)) return null;
  const dx = mg[0] - me[0], dy = mg[1] - me[1];
  const wx = (syy * dx - sxy * dy) / det, wy = (sxx * dy - sxy * dx) / det;
  const pg = wx * mg[0] + wy * mg[1], pe = wx * me[0] + wy * me[1];
  // The two samples must stand apart: their distance against their own spread on the axis.
  const spread = Math.sqrt(wx * (sxx * wx + sxy * wy) + wy * (sxy * wx + syy * wy));
  if (!(pg - pe > 1.2 * spread)) return null;
  // And by more than a photograph's own unevenness: a twentieth in the ratios of the channels.
  if (Math.hypot(dx, dy) < 0.05) return null;
  return (f) => (wx * f[0] + wy * f[1] - pe) / (pg - pe);
}

/**
 * Reads the margin between the first and the last seeded tooth. Returns null
 * when the photograph does not separate gum from enamel or shows too little.
 */
export function traceGumLine(
  rgba: Uint8ClampedArray, width: number, height: number, seeds: readonly GumLineSeed[],
): GumLine | null {
  const row = seeds.filter((s) => s.crownHeight > 8 && s.right - s.left > 6).sort((a, b) => a.x - b.x);
  if (row.length < 2 || rgba.length !== 4 * width * height) return null;
  const xs = row.map((s) => s.x);
  const neckAt = interpolate(xs, row.map((s) => s.neckY));
  const heightAt = interpolate(xs, row.map((s) => s.crownHeight));
  // The row goes on behind the last tooth that was found: two more teeth to each side are
  // looked at, and kept only as far as the margin is clear there (the end of this function).
  const reachOut = (s: GumLineSeed) => 2.2 * (s.right - s.left);
  const x0 = Math.max(1, Math.floor(row[0]!.left - reachOut(row[0]!)));
  const x1 = Math.min(width - 2, Math.ceil(row[row.length - 1]!.right + reachOut(row[row.length - 1]!)));
  const found0 = Math.floor(row[0]!.left), found1 = Math.ceil(row[row.length - 1]!.right);
  if (x1 - x0 < 24) return null;
  const at = (x: number, y: number) => 4 * (clamp(Math.round(y), 0, height - 1) * width + clamp(Math.round(x), 0, width - 1));
  const luma = (i: number) => 0.2126 * rgba[i]! + 0.7152 * rgba[i + 1]! + 0.0722 * rgba[i + 2]!;

  // What gum and enamel look like here: above the necks, and in the bodies of the crowns.
  const gum: Feature[] = [], enamel: Feature[] = [], gumLight: number[] = [], enamelLight: number[] = [];
  for (const s of row) {
    const w = s.right - s.left;
    for (let x = s.left + 0.25 * w; x <= s.right - 0.25 * w; x += Math.max(1, w / 14)) {
      for (const f of [0.14, 0.2, 0.26, 0.32]) {
        const i = at(x, s.neckY - f * s.crownHeight);
        if (s.neckY - f * s.crownHeight > 1) { gum.push(featureAt(rgba, i)); gumLight.push(luma(i)); }
      }
      for (const f of [0.28, 0.36, 0.44, 0.52]) {
        const i = at(x, s.neckY + f * s.crownHeight);
        enamel.push(featureAt(rgba, i)); enamelLight.push(luma(i));
      }
    }
  }
  // A measured neck can stand a little inside the gum or inside the enamel: the two samples
  // are cleaned of each other's strays by their own medians before the axis is laid.
  const first = gumClassifier(gum, enamel);
  if (!first) return null;
  const classify = gumClassifier(gum.filter((f) => first(f) > 0.35), enamel.filter((f) => first(f) < 0.65)) ?? first;
  const gumMedian = medianOf(gumLight), enamelMedian = medianOf(enamelLight);
  // Darker than any lit gum: the shadow between two teeth, the dark of the mouth.
  const dark = 0.5 * Math.min(gumMedian, enamelMedian);
  // A wet highlight: brighter than the enamel bodies and without colour.
  const glint = Math.max(enamelMedian * 1.12, enamelMedian + 18);

  const yTop = (x: number) => Math.max(2, Math.floor(neckAt(x) - 0.55 * heightAt(x)));
  const yBottom = (x: number) => Math.min(height - 3, Math.ceil(neckAt(x) + 0.72 * heightAt(x)));
  let lo = Infinity, hi = -Infinity;
  for (let x = x0; x <= x1; x++) { lo = Math.min(lo, yTop(x)); hi = Math.max(hi, yBottom(x)); }
  const rows = hi - lo + 1, cols = x1 - x0 + 1;
  if (rows < 12) return null;

  // Gum share of every pixel of the band; a highlight takes the value of what is above it.
  const share = new Float32Array(rows * cols);
  for (let c = 0; c < cols; c++) {
    let above = 1;
    for (let r = 0; r < rows; r++) {
      const i = at(x0 + c, lo + r), l = luma(i);
      let v = smooth01((classify(featureAt(rgba, i)) - 0.25) / 0.5);
      if (l < dark) v = 0;
      else if (l > glint && v < 0.5) v = above;
      share[r * cols + c] = v;
      above = v;
    }
  }
  // Column sums, for means over a run of rows.
  const sums = new Float32Array((rows + 1) * cols);
  for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) sums[(r + 1) * cols + c] = sums[r * cols + c]! + share[r * cols + c]!;
  const meanShare = (c: number, r0: number, r1: number) => {
    const a = clamp(r0, 0, rows), b = clamp(r1, 0, rows);
    return b > a ? (sums[b * cols + c]! - sums[a * cols + c]!) / (b - a) : 0;
  };

  // The gum is one piece hanging from above; what is not gum and stands apart in it is a wet
  // highlight. Thin strokes of "not gum" (the bright rim along a margin, a bridge from a
  // highlight to a crown) are opened away first, then the gum is everything of gum colour
  // reached from the top of the band.
  const typical = medianOf(row.map((s) => s.crownHeight));
  const radius = Math.max(1, Math.round(0.035 * typical));
  const solid = new Uint8Array(rows * cols);
  for (let c = 0; c < cols; c++) {
    const r0 = yTop(x0 + c) - lo, r1 = yBottom(x0 + c) - lo;
    for (let r = 0; r < rows; r++) solid[r * cols + c] = r > r1 ? 1 : r < r0 ? 0 : share[r * cols + c]! < CUT ? 1 : 0;
  }
  const disk: [number, number][] = [];
  for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) if (dx * dx + dy * dy <= radius * radius + 1) disk.push([dy, dx]);
  const morph = (src: Uint8Array, grow: boolean) => {
    const dst = new Uint8Array(rows * cols);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      let v = grow ? 0 : 1;
      for (const [dy, dx] of disk) {
        // Outside the raster: gum above, crown below, the same as this row at the sides.
        const rr = r + dy, cc = clamp(c + dx, 0, cols - 1);
        const s = rr < 0 ? 0 : rr >= rows ? 1 : src[rr * cols + cc]!;
        if (grow ? s : !s) { v = grow ? 1 : 0; break; }
      }
      dst[r * cols + c] = v;
    }
    return dst;
  };
  const opened = morph(morph(solid, false), true);
  const gumPiece = new Uint8Array(rows * cols);
  const stack: number[] = [];
  for (let c = 0; c < cols; c++) if (!opened[c]) { gumPiece[c] = 1; stack.push(c); }
  while (stack.length) {
    const i = stack.pop()!, r = (i / cols) | 0, c = i - r * cols;
    for (const [dy, dx] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const rr = r + dy, cc = c + dx;
      if (rr < 0 || rr >= rows || cc < 0 || cc >= cols) continue;
      const j = rr * cols + cc;
      if (!opened[j] && !gumPiece[j]) { gumPiece[j] = 1; stack.push(j); }
    }
  }
  // The margin of a column: under the lowest gum of the piece. A narrow rise of the line
  // (a highlight joined to a crown) is closed: a margin has papillae, which point down, and no
  // slits pointing up.
  const level = new Float32Array(cols);
  for (let c = 0; c < cols; c++) {
    let r = rows - 1;
    while (r >= 0 && !gumPiece[r * cols + c]) r--;
    level[c] = r + 1;
  }
  const widthAt = (c: number) => { const s = row.reduce((p, q) => (Math.abs(q.x - (x0 + c)) < Math.abs(p.x - (x0 + c)) ? q : p)); return s.right - s.left; };
  const slide = (src: Float32Array, share: number, pick: (a: number, b: number) => number) => {
    const dst = new Float32Array(cols);
    for (let c = 0; c < cols; c++) {
      const k = Math.max(2, Math.round(share * widthAt(c)));
      let v = src[c]!;
      for (let d = -k; d <= k; d++) v = pick(v, src[clamp(c + d, 0, cols - 1)]!);
      dst[c] = v;
    }
    return dst;
  };
  // A slit up to a quarter of a tooth wide is closed where it is a slit (a clear step up and
  // down again); the top of a narrow scallop, which the same closing would only shave, is kept.
  const wide = slide(slide(level, 0.12, Math.max), 0.12, Math.min);
  const closed = level.map((v, c) => (wide[c]! - v > Math.max(2, 0.04 * heightAt(x0 + c)) ? wide[c]! : v));

  // Between two rows: where the gum share crosses one half.
  const points: Point[] = [], clarity: number[] = [];
  for (let c = 0; c < cols; c++) {
    const r = clamp(Math.round(Math.max(level[c]!, closed[c]!)), 1, rows - 1);
    const k = Math.max(2, Math.round(0.06 * heightAt(x0 + c)));
    let y = r;
    if (closed[c]! <= level[c]! + 0.5) {
      for (let d = 0; d <= 2; d++) {
        const crossing = (a: number) => a >= 1 && a < rows && share[(a - 1) * cols + c]! >= CUT && share[a * cols + c]! < CUT;
        if (crossing(r + d)) { y = r + d; break; }
        if (crossing(r - d)) { y = r - d; break; }
      }
    }
    const a = share[(y - 1) * cols + c]!, b = share[y * cols + c]!;
    const t = a > b && a >= CUT && b < CUT ? clamp((a - CUT) / (a - b), 0, 1) : 0.5;
    points.push({ x: x0 + c + 0.5, y: lo + y - 1 + t + 0.5 });
    clarity.push(clamp(meanShare(c, y - k, y) - meanShare(c, y, y + 2 * k), 0, 1));
  }
  // A few stray columns (a wet highlight, a speck) are not a feature of a margin: a median over about
  // a twentieth of a tooth (five columns at least), then a light smoothing.
  const ys = points.map((p) => p.y);
  const half = Math.max(2, Math.round(0.025 * typical));
  const med = ys.map((y, i) => (i < half || i >= ys.length - half ? y : medianOf(ys.slice(i - half, i + half + 1))));
  const out = points.map((p, i) => ({
    x: p.x,
    y: i === 0 || i === med.length - 1 ? med[i]! : 0.25 * med[i - 1]! + 0.5 * med[i]! + 0.25 * med[i + 1]!,
  }));
  // Behind the teeth that were found the line is kept while its edge stays clear: in the dark
  // of the cheeks gum and enamel are no longer told apart, and a line there would be a guess.
  const clear = clarity.map((_, i) => {
    let sum = 0, n = 0;
    for (let d = -4; d <= 4; d++) if (clarity[i + d] !== undefined) { sum += clarity[i + d]!; n++; }
    return sum / n;
  });
  let a = clamp(found0 - x0, 0, cols - 1), b = clamp(found1 - x0, 0, cols - 1);
  while (a > 0 && clear[a - 1]! >= 0.45) a--;
  while (b < cols - 1 && clear[b + 1]! >= 0.45) b++;
  // A margin does not leap at its ends: end columns far from the line before them are not the margin.
  // Behind the teeth that were found they are dropped; over them the line is held at its last level.
  const leap = Math.max(3, 0.08 * typical);
  let e = b, f = a;
  while (e - a > 8 && Math.abs(out[e]!.y - out[e - 4]!.y) > 1.5 * leap) e--;
  while (b - f > 8 && Math.abs(out[f]!.y - out[f + 4]!.y) > 1.5 * leap) f++;
  const end = Math.max(e, Math.min(b, found1 - x0)), start = Math.min(f, Math.max(a, found0 - x0));
  for (let i = e + 1; i <= end; i++) out[i] = { x: out[i]!.x, y: out[e]!.y };
  for (let i = f - 1; i >= start; i--) out[i] = { x: out[i]!.x, y: out[f]!.y };
  return { points: out.slice(start, end + 1), clarity: clarity.slice(start, end + 1) };
}


/** The level of the line at a column (linear between its points), or null outside it. */
export function gumLevelAt(line: readonly Point[], x: number): number | null {
  if (line.length < 2 || x < line[0]!.x || x > line[line.length - 1]!.x) return null;
  let a = 0, b = line.length - 1;
  while (b - a > 1) { const m = (a + b) >> 1; if (line[m]!.x <= x) a = m; else b = m; }
  const p = line[a]!, q = line[b]!;
  const t = (x - p.x) / Math.max(1e-9, q.x - p.x);
  return p.y + (q.y - p.y) * t;
}

/** The columns a tooth takes in the line's raster. */
export type GumSpan = { readonly left: number; readonly right: number };

/**
 * How far the papilla between the central incisors hangs under their zeniths at least, in central widths. On
 * 43 retracted photographs (2 December 2026) it hangs 0.31–0.83 wherever the line over the centrals is the
 * margin, and 0.02–0.20 on the four where it is not: a gum blanched white by the retractor or lit flat, whose
 * colour is the enamel's (the line runs along the top of the pale zone, a third of a central's width inside
 * the gum, and over the contact with it), a wet highlight lying across the papilla, an enamel worn to the
 * dentine's colour (the line runs inside the crowns).
 */
const LEAST_PAPILLA = 0.25;
/** A lateral's zenith stands this far under the centrals', in central widths: the middle of 84 pairs marked by eye on those photographs (a quarter of them stand above, a tenth more than 0.19 under). */
const LATERAL_ZENITH_DROP = 0.04;
/** A papilla of the model hangs this far under the zeniths beside it, in central widths (the middle of the 39 read). */
const MODEL_PAPILLA = 0.45;

/**
 * The line with the margin over the two central incisors put right where it was plainly not read there.
 * Between two teeth a margin hangs down as a papilla; a line that stands over the centrals' contact about
 * as high as over the centrals themselves has followed something else (`LEAST_PAPILLA`). The centrals'
 * scallops are then drawn as two arches of a tooth's own kind, their zeniths at the level the laterals'
 * margin gives (the lower of the two: a lateral's margin is misread upward by the same pale gum, never
 * downward), each falling to the papilla on either side. Where the laterals say nothing, the line is left
 * as it was read. Spans in the line's own raster, photo-left tooth first.
 */
export function mendCentralMargin(
  points: readonly Point[], central11: GumSpan, central21: GumSpan, lateral12?: GumSpan, lateral22?: GumSpan,
): Point[] {
  const cw = (central21.right - central11.left) / 2, seam = (central11.right + central21.left) / 2;
  if (points.length < 8 || !(cw > 6)) return [...points];
  const over = (a: number, b: number, pick: (...v: number[]) => number): number | null => {
    const ys = points.filter((p) => p.x >= a && p.x <= b).map((p) => p.y);
    return ys.length ? pick(...ys) : null;
  };
  const zenithOf = (s: GumSpan) => over(s.left + 0.2 * (s.right - s.left), s.right - 0.2 * (s.right - s.left), Math.min);
  const papilla = over(seam - 0.1 * cw, seam + 0.1 * cw, Math.max);
  const z11 = zenithOf(central11), z21 = zenithOf(central21);
  if (papilla === null || z11 === null || z21 === null) return [...points];
  if (papilla - Math.min(z11, z21) >= LEAST_PAPILLA * cw) return [...points];
  // What the laterals say of the centrals' zenith: a lateral counts when its own papilla towards the central hangs.
  const said: number[] = [];
  for (const [lateral, contact] of [[lateral12, central11.left], [lateral22, central21.right]] as const) {
    if (!lateral) continue;
    const z = zenithOf(lateral), hang = over(contact - 0.1 * cw, contact + 0.1 * cw, Math.max);
    if (z !== null && hang !== null && hang - z >= 0.5 * LEAST_PAPILLA * cw) said.push(z - LATERAL_ZENITH_DROP * cw);
  }
  if (!said.length) return [...points];
  const zenith = Math.max(...said);
  const hung = zenith + MODEL_PAPILLA * cw;
  // The papillae towards the laterals: where the line has them (they are read on these photographs), else the model's.
  const endAt = (x: number) => { const y = over(x - 0.1 * cw, x + 0.1 * cw, Math.max); return y !== null && y - zenith >= 0.5 * LEAST_PAPILLA * cw ? y : hung; };
  const fullness = 2.4;
  const arch = (x: number, from: number, yFrom: number, to: number, yTo: number): number => {
    const mid = (from + to) / 2, half = (to - from) / 2;
    const t = Math.min(1, Math.abs(x - mid) / Math.max(1e-6, half)), y = x < mid ? yFrom : yTo;
    return y - (y - zenith) * Math.pow(1 - Math.pow(t, fullness), 1 / fullness);
  };
  const a = central11.left, b = central21.right, ya = endAt(a), yb = endAt(b);
  return points.map((p) => (p.x < a || p.x > b ? p : { x: p.x, y: p.x <= seam ? arch(p.x, a, ya, seam, hung) : arch(p.x, seam, hung, b, yb) }));
}
