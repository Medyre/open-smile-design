/**
 * A tooth of the person as the photograph shows it: where its enamel is (between its neighbours, under the gum,
 * above the mouth) and which of it is sound enamel. Read for the person's canines, which a new design covers
 * (`scene/ownCanine.ts`).
 *
 * Everything is read in the tooth's own frame: a grid laid along the tooth's long axis (u, towards
 * the edge) and across it (v, to the photo's right), one cell about one photo pixel. The grid holds
 * the photograph's colour in Oklab, sampled from the photograph and nothing else.
 */
export type Point = { readonly x: number; readonly y: number };

/** An RGBA raster of a part of the photograph: raster (rx, ry) is photo (x0 + rx / k, y0 + ry / k). */
export type PhotoRaster = {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
  readonly x0: number;
  readonly y0: number;
  readonly k: number;
};

/** Where to look for the tooth, photo px: the frame of its place and what the reading of the row found. */
export type OwnToothGuide = {
  /** The frame: an origin at the crown's neck, the long axis u (unit, towards the edge) and v (unit, u turned to the photo's right). */
  readonly origin: Point;
  readonly u: Point;
  readonly v: Point;
  /** The expected crown along u from the origin and across v, photo px. */
  readonly length: number;
  readonly vMin: number;
  readonly vMax: number;
  /** Read contacts with the neighbours (mid-crown), the cusp tip and the gingival margin, when the row was read. */
  readonly contacts?: readonly [Point, Point];
  readonly cusp?: Point;
  readonly margin?: readonly Point[];
  /**
   * The designed crown's outline over this tooth, photo px. The design puts a canine up to its neighbours, so
   * what of the old tooth lies well beyond its sides is the neighbour's edge or the slit, not this tooth.
   */
  readonly place?: readonly Point[];
};

export type OwnTooth = {
  /** The grid: `cols` × `rows` cells of `cell` photo px; cell (i, j) centres at v = v0 + (i + 0.5) cell, u = u0 + (j + 0.5) cell. */
  readonly cols: number;
  readonly rows: number;
  readonly cell: number;
  readonly v0: number;
  readonly u0: number;
  readonly guide: OwnToothGuide;
  /** Oklab per cell (L, a, b), the tooth's own sound enamel carried over what is not tooth or not sound. */
  readonly lab: Float32Array;
  /** Per column the tooth's enamel from row `top[i]` to row `bottom[i]` (inclusive); -1 outside the tooth. */
  readonly top: Int16Array;
  readonly bottom: Int16Array;
  /** The columns the tooth spans. */
  readonly first: number;
  readonly last: number;
  /** 1 where the tooth's own sound enamel was seen. */
  readonly sound: Uint8Array;
  readonly stats: OwnToothStats;
};

export type OwnToothStats = {
  /** The enamel of the crown's middle, Oklab medians. */
  readonly core: readonly [number, number, number];
  /** The share of the expected crown seen as this tooth's enamel. */
  readonly seen: number;
  /** The share of what was seen that is sound enamel. */
  readonly soundShare: number;
  /** Mean absolute Laplacian of L in the crown's middle (fine detail, a measure of focus). */
  readonly detail: number;
  /** Blotches of colour in the tooth (stains, decalcification, mottling): the mean departure of its chroma from the chroma round it, Oklab. */
  readonly mottle: number;
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** The cells across a tooth's width in its grid (the grid's resolution, the same on every photograph). */
export const CELLS_ACROSS = 220;

const LINEAR = (() => {
  const t = new Float32Array(256);
  for (let i = 0; i < 256; i++) { const c = i / 255; t[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
  return t;
})();

/** Linear sRGB → Oklab. */
export function linearToOklab(r: number, g: number, b: number, out: Float32Array | number[], at = 0): void {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  out[at] = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  out[at + 1] = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  out[at + 2] = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
}

/** The photograph's colour at a photo point, bilinear in linear light, as Oklab; false outside the raster. */
function sampleOklab(r: PhotoRaster, x: number, y: number, out: Float32Array, at: number): boolean {
  const fx = (x - r.x0) * r.k - 0.5, fy = (y - r.y0) * r.k - 0.5;
  const x0 = Math.floor(fx), y0 = Math.floor(fy);
  if (x0 < 0 || y0 < 0 || x0 + 1 >= r.width || y0 + 1 >= r.height) return false;
  const tx = fx - x0, ty = fy - y0, d = r.data;
  const i00 = (y0 * r.width + x0) * 4, i10 = i00 + 4, i01 = i00 + 4 * r.width, i11 = i01 + 4;
  const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
  const c = (k: number) => LINEAR[d[i00 + k]!]! * w00 + LINEAR[d[i10 + k]!]! * w10 + LINEAR[d[i01 + k]!]! * w01 + LINEAR[d[i11 + k]!]! * w11;
  linearToOklab(c(0), c(1), c(2), out, at);
  return true;
}

function medianOf(values: number[]): number {
  if (!values.length) return NaN;
  const s = values.slice().sort((a, b) => a - b);
  return s[(s.length - 1) >> 1]!;
}
const mad = (values: number[], m: number) => medianOf(values.map((v) => Math.abs(v - m))) * 1.4826;

/**
 * For each index k of `values`, the median (as `medianOf`) of values[max(0, k − reach) … k + reach]: one sorted window
 * slid along the column. Sorting a fresh slice for every cell held the page for about two seconds on reading a
 * photograph.
 */
export function slidingMedians(values: readonly number[], reach: number): number[] {
  const n = values.length, out = new Array<number>(n), win: number[] = [];
  const insert = (v: number) => { let lo = 0, hi = win.length; while (lo < hi) { const m = (lo + hi) >> 1; if (win[m]! < v) lo = m + 1; else hi = m; } win.splice(lo, 0, v); };
  const remove = (v: number) => { let lo = 0, hi = win.length; while (lo < hi) { const m = (lo + hi) >> 1; if (win[m]! < v) lo = m + 1; else hi = m; } win.splice(lo, 1); };
  for (let k = 0; k <= Math.min(n - 1, reach); k++) insert(values[k]!);
  for (let k = 0; k < n; k++) {
    out[k] = win[(win.length - 1) >> 1]!;
    if (k + 1 + reach < n) insert(values[k + 1 + reach]!);
    if (k - reach >= 0) remove(values[k - reach]!);
  }
  return out;
}

/**
 * Read the tooth the guide points at. Null when there is no tooth to read there (too small, off the
 * photograph, no enamel in the crown's middle).
 */
export function readOwnTooth(raster: PhotoRaster, guide: OwnToothGuide): OwnTooth | null {
  const width = guide.vMax - guide.vMin;
  if (!(width > 6) || !(guide.length > 8)) return null;
  // A fixed number of cells across the tooth, whatever the photograph's or the raster's size: the reading and
  // its verdict are a function of the photograph and the marks alone (a raster read at another scale gave another
  // grid, and a stained tooth's verdict flipped between two views of one design).
  const cell = width / CELLS_ACROSS;
  const v0 = guide.vMin - 0.45 * width, v1 = guide.vMax + 0.45 * width;
  const u0 = -0.3 * guide.length, u1 = 1.3 * guide.length;
  const cols = Math.ceil((v1 - v0) / cell), rows = Math.ceil((u1 - u0) / cell);
  const n = cols * rows;
  const lab = new Float32Array(3 * n);
  const valid = new Uint8Array(n);
  const at = (i: number, j: number): Point => {
    const v = v0 + (i + 0.5) * cell, u = u0 + (j + 0.5) * cell;
    return { x: guide.origin.x + guide.v.x * v + guide.u.x * u, y: guide.origin.y + guide.v.y * v + guide.u.y * u };
  };
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const p = at(i, j);
    if (sampleOklab(raster, p.x, p.y, lab, 3 * (j * cols + i))) valid[j * cols + i] = 1;
  }
  const colOf = (v: number) => Math.floor((v - v0) / cell);
  const rowOf = (u: number) => Math.floor((u - u0) / cell);
  const frame = (p: Point) => {
    const dx = p.x - guide.origin.x, dy = p.y - guide.origin.y;
    return { v: dx * guide.v.x + dy * guide.v.y, u: dx * guide.u.x + dy * guide.u.y };
  };

  // The sides: the read contacts, else the guide's place.
  let sideA = guide.vMin, sideB = guide.vMax;
  if (guide.contacts) {
    const a = frame(guide.contacts[0]).v, b = frame(guide.contacts[1]).v;
    if (Math.abs(b - a) > 0.4 * width && Math.abs(b - a) < 2 * width) { sideA = Math.min(a, b); sideB = Math.max(a, b); }
  }
  const first = clamp(colOf(sideA) + 1, 0, cols - 1), last = clamp(colOf(sideB) - 1, 0, cols - 1);
  if (last - first < 6) return null;

  // The enamel of the crown's middle.
  const coreL: number[] = [], coreA: number[] = [], coreB: number[] = [];
  const span = last - first;
  const jc0 = rowOf(0.3 * guide.length), jc1 = rowOf(0.62 * guide.length);
  for (let j = jc0; j <= jc1; j++) for (let i = first + Math.round(0.25 * span); i <= last - Math.round(0.25 * span); i++) {
    const c = j * cols + i;
    if (!valid[c]) continue;
    coreL.push(lab[3 * c]!); coreA.push(lab[3 * c + 1]!); coreB.push(lab[3 * c + 2]!);
  }
  if (coreL.length < 30) return null;
  const mL = medianOf(coreL), mA = medianOf(coreA), mB = medianOf(coreB);
  const sL = Math.max(0.02, mad(coreL, mL)), sA = Math.max(0.006, mad(coreA, mA)), sB = Math.max(0.008, mad(coreB, mB));
  // Gum: pinker than enamel (Oklab a is red–green). Dark: the mouth, a shadow, a gap.
  const gumA = mA + Math.max(0.035, 4 * sA);
  const darkL = mL - Math.max(0.13, 4 * sL);
  // Gum is pink: red without the yellow of a brown stain or of a neck's dentin.
  const isGum = (c: number) => lab[3 * c + 1]! > gumA && lab[3 * c + 2]! < 1.2 * lab[3 * c + 1]! && lab[3 * c]! < mL + 0.08;
  const isDark = (c: number) => lab[3 * c]! < darkL;

  const top = new Int16Array(cols).fill(-1), bottom = new Int16Array(cols).fill(-1);
  // The tip is the lowest point of a canine or a premolar: nothing below the read cusp is this tooth.
  const tipU = guide.cusp ? frame(guide.cusp).u : guide.length;
  const capRow = clamp(rowOf(tipU + 0.06 * guide.length), 0, rows - 1);
  // The edge rises from the tip towards the sides: at a side a cusp's edge stands well above its tip. Below that
  // line, at the sides, is a lower tooth in a closed bite, not this tooth's enamel.
  const tipV = guide.cusp ? frame(guide.cusp).v : (guide.vMin + guide.vMax) / 2;
  const halfW = Math.max(1e-6, (guide.vMax - guide.vMin) / 2);
  const capAt = (i: number) => Math.min(capRow, rowOf(tipU + 0.06 * guide.length - 0.12 * guide.length * Math.min(1, Math.abs(v0 + (i + 0.5) * cell - tipV) / halfW)));
  const marginU = guide.margin && guide.margin.length > 2 ? guide.margin.map(frame).sort((a, b) => a.v - b.v) : null;
  const marginAt = (v: number): number | null => {
    if (!marginU) return null;
    if (v <= marginU[0]!.v) return marginU[0]!.u;
    for (let k = 1; k < marginU.length; k++) if (v <= marginU[k]!.v) {
      const a = marginU[k - 1]!, b = marginU[k]!, t = (v - a.v) / Math.max(1e-6, b.v - a.v);
      return a.u + t * (b.u - a.u);
    }
    return marginU[marginU.length - 1]!.u;
  };
  const midRow = clamp(rowOf(0.45 * guide.length), 0, rows - 1);
  for (let i = first; i <= last; i++) {
    let start = midRow;
    // Start where this column is enamel near the crown's middle.
    for (let d = 0; d < rows / 4; d++) {
      const j = midRow + (d % 2 ? -(d + 1) / 2 : d / 2);
      const c = j * cols + i;
      if (j >= 0 && j < rows && valid[c] && !isGum(c) && !isDark(c)) { start = j; break; }
    }
    if (!valid[start * cols + i] || isGum(start * cols + i) || isDark(start * cols + i)) continue;
    // Up to the gum: a stain or a dark spot near the neck is part of the tooth (it is masked as not sound
    // below); only a long dark run (the slit between two teeth, a black triangle) ends the tooth.
    let t = start, miss = 0, darkRun = 0;
    const longDark = Math.max(3, (0.1 * guide.length) / cell);
    for (let j = start - 1; j >= 0; j--) {
      const c = j * cols + i;
      if (!valid[c] || isGum(c)) { if (++miss > 2) break; continue; }
      if (isDark(c)) { if (++darkRun > longDark) break; continue; }
      miss = 0; darkRun = 0; t = j;
    }
    const m = marginAt(v0 + (i + 0.5) * cell);
    // The read margin is a floor for the top: the enamel does not go up into the gum the reading saw.
    if (m !== null) t = Math.max(t, rowOf(m));
    // Down to the edge: the mouth's dark or the gum, held for a few cells (a relative drop was tried for the line over
    // a lower tooth in a closed bite: it stopped at every incisor's darker translucent edge).
    let b = start; miss = 0;
    const gap = Math.max(2, Math.round((0.012 * guide.length) / cell));
    for (let j = start + 1; j <= capAt(i); j++) {
      const c = j * cols + i;
      if (!valid[c] || isDark(c) || isGum(c)) { if (++miss > gap) break; } else { miss = 0; b = j; }
    }
    if (b - t >= 3) { top[i] = t; bottom[i] = b; }
  }
  // One tooth is one continuous shape: from its middle outward, a column whose edge jumps from its neighbour's
  // is another tooth (a premolar behind the canine, the lateral in front) and ends the tooth there. The neck
  // may step (a stain or a cleft at the margin), so it is not taken for a boundary.
  const jump = Math.max(3, (0.06 * guide.length) / cell);
  cutAtJumps(top, bottom, first, last, jump);
  smoothColumns(top, first, last);
  smoothColumns(bottom, first, last);
  cutAtSideValleys(lab, top, bottom, cols, first, last, sL);

  // What of the seen tooth is sound enamel: not gum, not dark (a stain, a wedge, a gap), not a brown line.
  const sound = new Uint8Array(n);
  // A stain is brown: yellower and redder than the enamel and darker; a neck's own dentin is yellower but hardly redder.
  const brownB = mB + Math.max(0.02, 2.5 * sB), brownA = mA + 0.015;
  // A line or a spot darker than the enamel round it (a crack, a stain, a calculus or a wedge line at the
  // neck) is not sound even where it is not dark as the mouth is: the median of its column round it is the measure.
  const paleGumA = mA + Math.max(0.02, 3 * sA);
  const reach = Math.max(3, Math.round((0.05 * guide.length) / cell));
  const lineL = Math.max(0.05, 3 * sL);
  let seenCells = 0, soundCells = 0;
  for (let i = first; i <= last; i++) {
    if (top[i]! < 0) continue;
    const t = top[i]!, bt = bottom[i]!;
    const col: number[] = [];
    for (let j = t; j <= bt; j++) col.push(lab[3 * (j * cols + i)]!);
    const rounds = slidingMedians(col, reach);
    // A cell or two inside the boundary, the edge's own blur is not taken for the tooth.
    for (let j = t + 1; j <= bt - 1; j++) {
      const c = j * cols + i;
      seenCells++;
      if (!valid[c] || isGum(c) || isDark(c) || (lab[3 * c + 2]! > brownB && lab[3 * c + 1]! > brownA && lab[3 * c]! < mL - 0.03)) continue;
      // Pale gum (under a ring flash, or thin over the root) is pinker than the enamel without being as red as gum
      // in the shade: as pink as that and not as yellow as a neck, it is not enamel.
      if (lab[3 * c + 1]! > paleGumA && lab[3 * c + 2]! < 1.5 * lab[3 * c + 1]!) continue;
      const round = rounds[j - t]!;
      if (lab[3 * c]! < round - lineL) continue;
      sound[c] = 1; soundCells++;
    }
  }
  // What the neighbour's edge takes away is not this tooth: neither seen nor sound.
  const notThis = cutRowValleys(lab, sound, top, bottom, cols, first, last);
  soundCells -= notThis;
  seenCells -= notThis;
  // The expected crown's cells (the guide's box, a crown fills about four fifths of its box).
  const expected = 0.8 * ((guide.vMax - guide.vMin) / cell) * (Math.min(tipU, guide.length) / cell);
  let detail = 0, dn = 0;
  for (let j = Math.max(1, jc0); j <= Math.min(rows - 2, jc1); j++) for (let i = first + Math.round(0.25 * span); i <= last - Math.round(0.25 * span); i++) {
    const c = j * cols + i;
    if (!sound[c] || !sound[c - 1] || !sound[c + 1] || !sound[c - cols] || !sound[c + cols]) continue;
    detail += Math.abs(4 * lab[3 * c]! - lab[3 * (c - 1)]! - lab[3 * (c + 1)]! - lab[3 * (c - cols)]! - lab[3 * (c + cols)]!);
    dn++;
  }
  const mottle = blotches(lab, top, bottom, cols, first, last, Math.max(2, Math.round((0.05 * guide.length) / cell)));
  // The designed place limits what is carried, after the verdict: the verdict does not depend on the design.
  if (guide.place) cutBeyondPlace(guide, sound, top, bottom, cols, first, last, v0, u0, cell);
  fillFromSound(lab, sound, top, bottom, cols, rows, first, last);
  return {
    cols, rows, cell, v0, u0, guide, lab, top, bottom, first, last, sound,
    stats: {
      core: [mL, mA, mB],
      seen: clamp(seenCells / Math.max(1, expected), 0, 2),
      soundShare: soundCells / Math.max(1, seenCells),
      detail: dn ? detail / dn : 0,
      mottle,
    },
  };
}

/**
 * Where the reading's contact lies on the neighbour, a strip of the neighbour and the dark line between
 * the two teeth come into the columns: the tooth ends at a valley of its columns' lightness near either side
 * (darker than its middle and lighter again beyond).
 */
function cutAtSideValleys(lab: Float32Array, top: Int16Array, bottom: Int16Array, cols: number, first: number, last: number, sL: number): void {
  const mean = new Float32Array(cols).fill(NaN);
  for (let i = first; i <= last; i++) {
    if (top[i]! < 0) continue;
    const h = bottom[i]! - top[i]!;
    let s = 0, n = 0;
    for (let j = top[i]! + Math.round(0.3 * h); j <= top[i]! + Math.round(0.7 * h); j++) { s += lab[3 * (j * cols + i)]!; n++; }
    if (n) mean[i] = s / n;
  }
  const read: number[] = [];
  for (let i = first; i <= last; i++) if (!Number.isNaN(mean[i]!)) read.push(i);
  if (read.length < 12) return;
  const a = read[0]!, z = read[read.length - 1]!, span = z - a;
  const middle = medianOf(read.filter((i) => i > a + 0.3 * span && i < z - 0.3 * span).map((i) => mean[i]!));
  void sL;
  const deep = 0.02;
  const cut = (from: number, to: number, dir: 1 | -1) => {
    // `from` is the outer end, `to` a third of the way in.
    let best = -1, bestL = Infinity;
    for (let i = from; dir > 0 ? i <= to : i >= to; i += dir) if (!Number.isNaN(mean[i]!) && mean[i]! < bestL) { bestL = mean[i]!; best = i; }
    if (best < 0 || best === from || bestL > middle - deep) return;
    let outer = -Infinity;
    for (let i = from; i !== best; i += dir) if (!Number.isNaN(mean[i]!)) outer = Math.max(outer, mean[i]!);
    if (!(outer > bestL + deep)) return;
    for (let i = from; i !== best + dir; i += dir) { top[i] = -1; bottom[i] = -1; }
  };
  cut(a, a + Math.round(0.3 * span), 1);
  cut(z, z - Math.round(0.3 * span), -1);
}

/**
 * The neighbour in front (the lateral before a canine) may lie over the tooth's side along a slanted line:
 * row by row, a valley of lightness near either side with lighter enamel beyond it is that line, and what
 * lies beyond it is not this tooth. It is marked not sound (to be filled from the tooth's own enamel of the
 * same column). Returns the number of sound cells taken away.
 */
function cutRowValleys(lab: Float32Array, sound: Uint8Array, top: Int16Array, bottom: Int16Array, cols: number, first: number, last: number): number {
  let jTop = Infinity, jBottom = -Infinity;
  for (let i = first; i <= last; i++) if (top[i]! >= 0) { jTop = Math.min(jTop, top[i]!); jBottom = Math.max(jBottom, bottom[i]!); }
  if (!(jBottom > jTop)) return 0;
  let removed = 0;
  for (let j = jTop; j <= jBottom; j++) {
    const xs: number[] = [];
    for (let i = first; i <= last; i++) if (top[i]! >= 0 && top[i]! <= j && bottom[i]! >= j) xs.push(i);
    if (xs.length < 12) continue;
    const a = xs[0]!, z = xs[xs.length - 1]!;
    // Lightness across the row, smoothed over three columns.
    const L = (i: number) => {
      let s = 0, n = 0;
      for (let q = Math.max(a, i - 1); q <= Math.min(z, i + 1); q++) { s += lab[3 * (j * cols + q)]!; n++; }
      return s / n;
    };
    const span = z - a;
    const inner: number[] = [];
    for (let i = a + Math.round(0.3 * span); i <= z - Math.round(0.3 * span); i++) inner.push(L(i));
    const middle = medianOf(inner);
    for (const [from, dir] of [[a, 1], [z, -1]] as const) {
      const to = from + dir * Math.round(0.4 * span);
      let best = -1, bestL = Infinity;
      for (let i = from + dir; dir > 0 ? i <= to : i >= to; i += dir) { const l = L(i); if (l < bestL) { bestL = l; best = i; } }
      if (best < 0 || bestL > middle - 0.02) continue;
      let outer = -Infinity;
      for (let i = from; i !== best; i += dir) outer = Math.max(outer, L(i));
      if (!(outer > bestL + 0.025)) continue;
      // The valley itself and what is beyond it.
      for (let i = from; i !== best + 2 * dir; i += dir) { const c = j * cols + i; if (sound[c]) { sound[c] = 0; removed++; } }
    }
  }
  return removed;
}

/** The mean distance in (a, b) of each cell of the tooth from the mean of the square of side 2r+1 round it (of the tooth's cells). */
export function blotches(lab: Float32Array, top: Int16Array, bottom: Int16Array, cols: number, first: number, last: number, r: number): number {
  // Each cell's neighbourhood mean (every other cell within r, inside the tooth) from summed-area tables, one per
  // parity of column and row: the sums the loops once took cell by cell (about half a second on a photograph).
  const rows = Math.floor(lab.length / 3 / cols), W = cols + 1;
  const inside = (i: number, j: number) => i >= first && i <= last && top[i]! >= 0 && j > top[i]! + 1 && j < bottom[i]! - 1;
  const tables = [0, 1, 2, 3].map(() => ({ a: new Float64Array(W * (rows + 1)), b: new Float64Array(W * (rows + 1)), m: new Float64Array(W * (rows + 1)) }));
  for (const [parity, t] of tables.entries()) {
    const px = parity & 1, py = parity >> 1;
    for (let k = 0; k < rows; k++) for (let q = 0; q < cols; q++) {
      const take = (q & 1) === px && (k & 1) === py && inside(q, k), c = k * cols + q, o = (k + 1) * W + q + 1;
      const up = k * W + q + 1, left = (k + 1) * W + q, diag = k * W + q;
      t.a[o] = (take ? lab[3 * c + 1]! : 0) + t.a[up]! + t.a[left]! - t.a[diag]!;
      t.b[o] = (take ? lab[3 * c + 2]! : 0) + t.b[up]! + t.b[left]! - t.b[diag]!;
      t.m[o] = (take ? 1 : 0) + t.m[up]! + t.m[left]! - t.m[diag]!;
    }
  }
  const box = (t: Float64Array, q0: number, k0: number, q1: number, k1: number) => {
    const x0 = Math.max(0, q0), y0 = Math.max(0, k0), x1 = Math.min(cols - 1, q1), y1 = Math.min(rows - 1, k1);
    if (x1 < x0 || y1 < y0) return 0;
    return t[(y1 + 1) * W + x1 + 1]! - t[y0 * W + x1 + 1]! - t[(y1 + 1) * W + x0]! + t[y0 * W + x0]!;
  };
  let sum = 0, n = 0;
  for (let i = first; i <= last; i += 2) {
    if (top[i]! < 0) continue;
    for (let j = top[i]! + 2; j < bottom[i]! - 1; j += 2) {
      const t = tables[(((i - r) & 1)) | (((j - r) & 1) << 1)]!;
      const m = box(t.m, i - r, j - r, i + r, j + r);
      if (m < 4) continue;
      const ma = box(t.a, i - r, j - r, i + r, j + r), mb = box(t.b, i - r, j - r, i + r, j + r);
      const c = j * cols + i;
      sum += Math.hypot(lab[3 * c + 1]! - ma / m, lab[3 * c + 2]! - mb / m); n++;
    }
  }
  return n ? sum / n : 0;
}

/** Marks not sound the cells of the tooth beyond the sides of its designed place (widened by a twentieth of its width). */
function cutBeyondPlace(guide: OwnToothGuide, sound: Uint8Array, top: Int16Array, bottom: Int16Array, cols: number, first: number, last: number, v0: number, u0: number, cell: number): number {
  const pts = guide.place!.map((p) => {
    const dx = p.x - guide.origin.x, dy = p.y - guide.origin.y;
    return { v: dx * guide.v.x + dy * guide.v.y, u: dx * guide.u.x + dy * guide.u.y };
  });
  let vMin = Infinity, vMax = -Infinity, uMin = Infinity, uMax = -Infinity;
  for (const p of pts) { vMin = Math.min(vMin, p.v); vMax = Math.max(vMax, p.v); uMin = Math.min(uMin, p.u); uMax = Math.max(uMax, p.u); }
  const pad = 0.05 * (vMax - vMin);
  const span = (u: number): [number, number] => {
    // Rows above or below the place take its widest extent: the place limits the sides only.
    const uu = Math.max(uMin + 1e-3, Math.min(uMax - 1e-3, u));
    let lo = Infinity, hi = -Infinity;
    for (let k = 0; k < pts.length; k++) {
      const p = pts[k]!, q = pts[(k + 1) % pts.length]!;
      if ((p.u <= uu) === (q.u <= uu)) continue;
      const v = p.v + ((uu - p.u) / (q.u - p.u)) * (q.v - p.v);
      lo = Math.min(lo, v); hi = Math.max(hi, v);
    }
    return hi > lo ? [lo, hi] : [vMin, vMax];
  };
  let removed = 0, jTop = Infinity, jBottom = -Infinity;
  for (let i = first; i <= last; i++) if (top[i]! >= 0) { jTop = Math.min(jTop, top[i]!); jBottom = Math.max(jBottom, bottom[i]!); }
  for (let j = jTop; j <= jBottom; j++) {
    // Within the place's length its own row; beyond it (the old tooth longer than the new) its widest middle.
    const u = u0 + (j + 0.5) * cell;
    const [a, b] = u < uMin + 0.3 * (uMax - uMin) || u > uMin + 0.7 * (uMax - uMin) ? span(uMin + 0.5 * (uMax - uMin)) : span(u);
    for (let i = first; i <= last; i++) {
      const v = v0 + (i + 0.5) * cell, c = j * cols + i;
      if ((v < a - pad || v > b + pad) && sound[c]) { sound[c] = 0; removed++; }
    }
  }
  return removed;
}

function cutAtJumps(top: Int16Array, bottom: Int16Array, first: number, last: number, jump: number): void {
  const med3 = (a: Int16Array) => {
    const c = Int16Array.from(a);
    for (let i = first + 1; i < last; i++) if (a[i - 1]! >= 0 && a[i]! >= 0 && a[i + 1]! >= 0) c[i] = [a[i - 1]!, a[i]!, a[i + 1]!].sort((x, y) => x - y)[1]!;
    return c;
  };
  const t = med3(top), b = med3(bottom);
  const mid = Math.round((first + last) / 2);
  let centre = -1;
  for (let d = 0; d <= last - first; d++) for (const i of [mid - d, mid + d]) if (centre < 0 && i >= first && i <= last && t[i]! >= 0) centre = i;
  if (centre < 0) return;
  for (const dir of [-1, 1]) {
    let prev = centre, cut = false;
    for (let i = centre + dir; i >= first && i <= last; i += dir) {
      if (cut) { top[i] = -1; bottom[i] = -1; continue; }
      if (t[i]! < 0) { if (Math.abs(i - prev) > 3) cut = true; continue; }
      if (Math.abs(b[i]! - b[prev]!) > jump * Math.abs(i - prev)) { cut = true; top[i] = -1; bottom[i] = -1; continue; }
      prev = i;
    }
  }
}

/** A running median of five over the tooth's columns, then a mean of three; columns without a reading take their neighbours'. */
function smoothColumns(a: Int16Array, firstCol: number, lastCol: number): void {
  const read: number[] = [];
  for (let i = firstCol; i <= lastCol; i++) if (a[i]! >= 0) read.push(i);
  if (!read.length) return;
  // Only between the outermost columns read: beyond them is not this tooth.
  const first = read[0]!, last = read[read.length - 1]!;
  const val = (i: number) => {
    if (a[i]! >= 0) return a[i]!;
    let best = read[0]!;
    for (const r of read) if (Math.abs(r - i) < Math.abs(best - i)) best = r;
    return a[best]!;
  };
  const filled: number[] = [];
  for (let i = first; i <= last; i++) filled.push(val(i));
  const med = filled.map((_, k) => medianOf(filled.slice(Math.max(0, k - 2), k + 3)));
  for (let k = 0; k < med.length; k++) {
    const lo = Math.max(0, k - 1), hi = Math.min(med.length - 1, k + 1);
    let s = 0; for (let q = lo; q <= hi; q++) s += med[q]!;
    a[first + k] = Math.round(s / (hi - lo + 1));
  }
}

/**
 * The grid outside the tooth's sound enamel takes the tooth's own sound enamel: within the tooth a cell
 * that is not sound takes the nearest sound cell of its column (along the long axis); beyond the tooth
 * the grid is the tooth mirrored at its boundary (its edge, its neck, its sides), so the sampling of a
 * crown larger than what was seen continues the tooth's own texture and never takes the gum or the mouth.
 */
function fillFromSound(lab: Float32Array, sound: Uint8Array, top: Int16Array, bottom: Int16Array, cols: number, rows: number, first: number, last: number): void {
  const copy = (from: number, to: number) => { lab[3 * to] = lab[3 * from]!; lab[3 * to + 1] = lab[3 * from + 1]!; lab[3 * to + 2] = lab[3 * from + 2]!; };
  let anyCol = -1;
  for (let i = first; i <= last; i++) {
    if (top[i]! < 0) continue;
    const t = top[i]! + 1, b = bottom[i]! - 1;
    if (b < t) { top[i] = -1; continue; }
    const soundRows: number[] = [];
    for (let j = t; j <= b; j++) if (sound[j * cols + i]) soundRows.push(j);
    if (!soundRows.length) { top[i] = -1; bottom[i] = -1; continue; }
    anyCol = i;
    // A run of cells that is not sound takes the sound enamel next to it mirrored into it (its texture, not a
    // streak of one cell): about the run's end nearer the tooth's middle.
    const middle = (t + b) / 2;
    for (let j = t; j <= b; ) {
      if (sound[j * cols + i]) { j++; continue; }
      let e = j; while (e + 1 <= b && !sound[(e + 1) * cols + i]) e++;
      const below = e + 1 <= b, above = j - 1 >= t;
      const fromBelow = below && (!above || Math.abs(e + 1 - middle) < Math.abs(j - 1 - middle));
      for (let q = j; q <= e; q++) {
        let src = fromBelow ? e + 1 + (e - q) : j - 1 - (q - j);
        if (src < t || src > b || !sound[src * cols + i]) {
          // Beyond the sound part on that side: the nearest sound cell of the column.
          let best = soundRows[0]!;
          for (const r of soundRows) if (Math.abs(r - q) < Math.abs(best - q)) best = r;
          src = best;
        }
        copy(src * cols + i, q * cols + i);
      }
      j = e + 1;
    }
    // Mirrored beyond the tooth along its long axis.
    const h = b - t + 1;
    for (let j = t - 1; j >= 0; j--) copy(reflect(j, t, b, h) * cols + i, j * cols + i);
    for (let j = b + 1; j < rows; j++) copy(reflect(j, t, b, h) * cols + i, j * cols + i);
    top[i] = t; bottom[i] = b;
  }
  if (anyCol < 0) return;
  // Columns without the tooth, and the sides beyond it: mirrored across from the tooth's own columns.
  const has = (i: number) => i >= first && i <= last && top[i]! >= 0;
  let a = first; while (!has(a)) a++;
  let z = last; while (!has(z)) z--;
  for (let i = a + 1; i < z; i++) if (!has(i)) {
    let p = i - 1; while (!has(p)) p--;
    for (let j = 0; j < rows; j++) copy(j * cols + p, j * cols + i);
  }
  const w = z - a + 1;
  for (let i = 0; i < cols; i++) {
    if (i >= a && i <= z) continue;
    const s = reflect(i, a, z, w);
    for (let j = 0; j < rows; j++) copy(j * cols + s, j * cols + i);
  }
}

/** Mirror an index into [lo, hi] (span h), as often as needed. */
function reflect(j: number, lo: number, hi: number, h: number): number {
  if (h <= 1) return lo;
  const period = 2 * h;
  let d = (j - lo) % period;
  if (d < 0) d += period;
  const r = d < h ? lo + d : hi - (d - h);
  return clamp(r, lo, hi);
}

export type OwnToothVerdict = { readonly usable: boolean; readonly reason: string };

/**
 * Whether the tooth's picture may be carried into a designed crown: enough of it seen and sound, in
 * focus, not a dark (non-vital) tooth and not a metal or grey crown. `reference` is the same reading of
 * a front tooth of the same photograph (a central or a lateral), when there is one.
 */
export function ownToothUsable(tooth: OwnTooth | null, reference?: OwnTooth | null, twin?: OwnTooth | null, lowers?: readonly [number, number, number] | null): OwnToothVerdict {
  if (!tooth) return { usable: false, reason: "not read" };
  const { core, seen, soundShare, detail } = tooth.stats;
  if (seen < 0.5) return { usable: false, reason: "too little seen" };
  if (soundShare < 0.9) return { usable: false, reason: "not sound enamel" };
  // Stains, decalcification or mottling spread over the tooth cannot be masked away: its picture is not carried.
  // On a panel of real photographs clean canines measure up to 0.0040 and stained ones from 0.0048; the line is drawn
  // between them, and a tooth on either side of it still gives its relief (`ownReliefUsable`).
  if (tooth.stats.mottle > MOST_MOTTLE) return { usable: false, reason: "stained" };
  const chroma = Math.hypot(core[1], core[2]);
  if (core[0] < 0.45 || (chroma < 0.012 && core[0] < 0.75)) return { usable: false, reason: "grey or metal" };
  // Old work: a crown or a veneer is not the person's enamel. Where the lower incisors are read, a canine much darker
  // than they are is taken for it (an upper canine is darker than the lower incisors by its own colour, about 0.05;
  // a crowned one measured, by 0.13).
  if (lowers && core[0] < lowers[0] - 0.1) return { usable: false, reason: "old work" };
  if (reference) {
    const ref = reference.stats;
    // A canine is darker than an incisor by its own colour; a non-vital one is darker than its twin too.
    const twinL = twin?.stats.core[0];
    const dark = twinL !== undefined ? core[0] < ref.core[0] - 0.08 && core[0] < twinL - 0.06 : core[0] < ref.core[0] - 0.15;
    if (dark) return { usable: false, reason: "darker than the front teeth" };
    if (ref.detail > 0 && detail < 0.35 * ref.detail) return { usable: false, reason: "out of focus" };
  }
  return { usable: true, reason: "own" };
}

/** The most colour blotching (`OwnToothStats.mottle`) a tooth whose picture is carried may have. */
export const MOST_MOTTLE = 0.00435;

/**
 * Whether the tooth's fine relief may be carried onto the drawn crown (the third rung): a tooth stained, patchy,
 * dark or old work still has the relief of its surface. Not where too little of it is seen, where it is mostly
 * not enamel, grey metal, or out of focus.
 */
export function ownReliefUsable(tooth: OwnTooth | null, reference?: OwnTooth | null): OwnToothVerdict {
  if (!tooth) return { usable: false, reason: "not read" };
  const { core, seen, soundShare, detail } = tooth.stats;
  // As much of the tooth seen as for its picture: a relief read from a small part of a tooth was its highlights,
  // laid on the drawn crown as pale streaks.
  if (seen < 0.5) return { usable: false, reason: "too little seen" };
  if (soundShare < 0.5) return { usable: false, reason: "not sound enamel" };
  if (core[0] < 0.45 || (Math.hypot(core[1], core[2]) < 0.012 && core[0] < 0.75)) return { usable: false, reason: "grey or metal" };
  if (reference && reference.stats.detail > 0 && detail < 0.35 * reference.stats.detail) return { usable: false, reason: "out of focus" };
  return { usable: true, reason: "relief" };
}

type Mark = { readonly id: string; readonly point: Point };

/** What the reading of the row (`retractedObservations.ts`) says of one upper tooth, photo px. */
export function marksOf(fdi: number, marks: readonly Mark[]): { contacts?: readonly [Point, Point]; neck?: Point; cusp?: Point; margin?: readonly Point[] } {
  const prefix = "observed-retracted-fdi-" + fdi + "-";
  const at = new Map<string, Point>();
  const margin: { k: number; p: Point }[] = [];
  for (const m of marks) {
    if (!m.id.startsWith(prefix)) continue;
    const key = m.id.slice(prefix.length);
    const g = /^gingival-margin-(\d+)$/.exec(key);
    if (g) margin.push({ k: Number(g[1]), p: m.point });
    else at.set(key, m.point);
  }
  const left = at.get("left"), right = at.get("right"), neck = at.get("cervical"), cusp = at.get("cusp") ?? at.get("incisal");
  const marginPts = margin.sort((a, b) => a.k - b.k).map((m) => m.p);
  return { ...(left && right ? { contacts: [left, right] as const } : {}), ...(neck ? { neck } : {}), ...(cusp ? { cusp } : {}), ...(marginPts.length ? { margin: marginPts } : {}) };
}

/** The frame of a tooth from the reading of the row: from its gum zenith to its cusp tip, across between its contacts; null where the reading lacks them. */
export function guideFromMarks(fdi: number, marks: readonly Mark[]): OwnToothGuide | null {
  const { contacts, neck, cusp: tip, margin } = marksOf(fdi, marks);
  if (!neck || !tip || !contacts) return null;
  const len = Math.hypot(tip.x - neck.x, tip.y - neck.y);
  if (!(len > 8) || !(tip.y > neck.y)) return null;
  const u = { x: (tip.x - neck.x) / len, y: (tip.y - neck.y) / len };
  // v is u turned to the photo's right.
  const v = { x: -u.y, y: u.x }, vr = v.x >= 0 ? v : { x: -v.x, y: -v.y };
  const across = contacts.map((c) => (c.x - neck.x) * vr.x + (c.y - neck.y) * vr.y);
  const vMin = Math.min(...across), vMax = Math.max(...across);
  if (!(vMax - vMin > 0.25 * len)) return null;
  return { origin: neck, u, v: vr, length: len, vMin, vMax, contacts, cusp: tip, ...(margin && margin.length > 2 ? { margin } : {}) };
}

export type OwnToothOutline = {
  readonly fdi: number;
  /** Closed, photo px, in a designed tooth's order: the zenith first, then down the mesial side, along the edge, up the distal side, back along the neck. */
  readonly outline: readonly Point[];
  readonly zenith: Point;
  readonly mesialContact: Point;
  readonly distalContact: Point;
  readonly tip: Point;
  readonly verdict: OwnToothVerdict;
};

/** The outline of a read tooth's own sound enamel (photo px, in a designed tooth's order), from its sound cells column by column. */
export function outlineOfTooth(tooth: OwnTooth, fdi: number): Omit<OwnToothOutline, "verdict"> | null {
  const { cols, cell, v0, u0, guide, sound } = tooth;
  const tops: { i: number; a: number; b: number }[] = [];
  for (let i = tooth.first; i <= tooth.last; i++) {
    let a = -1, b = -1, n = 0;
    for (let j = 0; j < tooth.rows; j++) if (sound[j * cols + i]) { if (a < 0) a = j; b = j; n++; }
    if (n >= 3) tops.push({ i, a, b });
  }
  if (tops.length < 4) return null;
  const at = (i: number, j: number): Point => {
    const v = v0 + (i + 0.5) * cell, u = u0 + (j + 0.5) * cell;
    return { x: guide.origin.x + guide.v.x * v + guide.u.x * u, y: guide.origin.y + guide.v.y * v + guide.u.y * u };
  };
  // Mesial is towards the midline: the photo's right for the person's right side (FDI 1x), else the left.
  const mesialHigh = Math.floor(fdi / 10) % 2 === 1;
  const step = Math.max(1, Math.round(tops.length / 40));
  const pick = tops.filter((_, k) => k % step === 0 || k === tops.length - 1);
  const zenithK = pick.reduce((best, c, k) => (c.a < pick[best]!.a ? k : best), 0);
  const ordered = mesialHigh ? pick : [...pick].reverse();
  const z = mesialHigh ? zenithK : pick.length - 1 - zenithK;
  // From the zenith along the neck to the mesial end, down the mesial side, along the edge to the distal end, up, and back.
  const neckToMesial = ordered.slice(z).map((c) => at(c.i, c.a));
  const edge = [...ordered].reverse().map((c) => at(c.i, c.b));
  const neckFromDistal = ordered.slice(0, z).map((c) => at(c.i, c.a));
  const outline = [...neckToMesial, ...edge, ...neckFromDistal];
  const tipCol = tops.reduce((best, c) => (c.b > best.b ? c : best));
  const mid = (c: { i: number; a: number; b: number }) => at(c.i, Math.round((c.a + c.b) / 2));
  const mesialEnd = ordered[ordered.length - 1]!, distalEnd = ordered[0]!;
  return { fdi, outline, zenith: outline[0]!, mesialContact: mid(mesialEnd), distalContact: mid(distalEnd), tip: at(tipCol.i, tipCol.b) };
}

/**
 * The person's own tooth as the photograph shows it, for a first proposal of its form: its outline (photo px),
 * its zenith, contacts and tip, and whether its picture is usable. `raster` is the photograph or a part of it;
 * `marks` are the reading of the row (`plan.landmarks`). Null where the reading has no contacts, zenith and tip
 * for the tooth, or nothing is read there.
 */
export function ownToothOutline(raster: PhotoRaster, marks: readonly Mark[], fdi: number): OwnToothOutline | null {
  const guide = guideFromMarks(fdi, marks);
  const tooth = guide ? readOwnTooth(raster, guide) : null;
  if (!tooth) return null;
  const shape = outlineOfTooth(tooth, fdi);
  if (!shape) return null;
  const refGuide = [11, 21, 12, 22].map((f) => guideFromMarks(f, marks)).find((g) => g !== null);
  const twinGuide = guideFromMarks(fdi < 20 ? fdi + 10 : fdi - 10, marks);
  const verdict = ownToothUsable(tooth, refGuide ? readOwnTooth(raster, refGuide) : null, twinGuide ? readOwnTooth(raster, twinGuide) : null);
  return { ...shape, verdict };
}
