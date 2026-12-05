/**
 * The FORM of an upper canine on a retracted photograph: where the tooth is, row by row, whatever its surface
 * — sound enamel, stain, calculus, old composite. Its sides are where the tooth-coloured pixels end at an
 * interproximal line (a dark slit) or at the gum; its top is the gum, its end the dark of the mouth.
 *
 * `face/ownTeeth.ts` reads a tooth for its picture and follows its sound enamel; on a stained canine that came
 * out as a block. The form is read here instead, and also where the reader of the row left the canine without
 * marks: from the new lateral's distal side outward, the next tooth between two interproximal lines.
 *
 * Photo px in and out; the photograph as a `PhotoRaster`.
 */
import { linearToOklab, marksOf, type OwnToothOutline, type PhotoRaster, type Point } from "./ownTeeth";

type Mark = { readonly id: string; readonly point: Point };

/** Where to look: a frame from the neck down the long axis (u) and across to the photo's right (v), photo px. */
export type CanineFrame = {
  readonly origin: Point;
  readonly u: Point;
  readonly v: Point;
  /** The expected length (neck to tip) and the band of v the tooth may occupy. */
  readonly length: number;
  readonly vMin: number;
  readonly vMax: number;
  /** Where along v the tooth's middle is expected. */
  readonly vMid: number;
  /** The reader's cusp mark, when there is one. */
  readonly cusp?: Point;
};

const LIN = (() => {
  const t = new Float32Array(256);
  for (let i = 0; i < 256; i++) { const c = i / 255; t[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
  return t;
})();

function labAt(r: PhotoRaster, p: Point, out: Float32Array): boolean {
  const x = Math.floor((p.x - r.x0) * r.k), y = Math.floor((p.y - r.y0) * r.k);
  if (x < 0 || y < 0 || x >= r.width || y >= r.height) return false;
  const i = (y * r.width + x) * 4;
  linearToOklab(LIN[r.data[i]!]!, LIN[r.data[i + 1]!]!, LIN[r.data[i + 2]!]!, out, 0);
  return true;
}

/** A read form whose area is less than this share of its convex hull's is not taken. */
const CONVEX = 0.8;

function convexHull(points: { x: number; y: number }[]): { x: number; y: number }[] {
  const p = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const cross = (o: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: { x: number; y: number }[] = [], upper: { x: number; y: number }[] = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, q) <= 0) lower.pop(); lower.push(q); }
  for (const q of [...p].reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, q) <= 0) upper.pop(); upper.push(q); }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

const median = (xs: number[]) => { const s = xs.slice().sort((a, b) => a - b); return s.length ? s[s.length >> 1]! : NaN; };

/** The frame of a canine the reader marked: from its neck to its cusp, between its contacts (a little beyond). */
export function frameFromMarks(fdi: number, marks: readonly Mark[]): CanineFrame | null {
  const { contacts, neck, cusp } = marksOf(fdi, marks);
  if (!contacts || !neck || !cusp) return null;
  const len = Math.hypot(cusp.x - neck.x, cusp.y - neck.y);
  if (!(len > 8) || cusp.y <= neck.y) return null;
  const u = { x: (cusp.x - neck.x) / len, y: (cusp.y - neck.y) / len };
  const v = u.y >= 0 ? { x: u.y, y: -u.x } : { x: -u.y, y: u.x };
  const across = contacts.map((c) => (c.x - neck.x) * v.x + (c.y - neck.y) * v.y);
  const a = Math.min(...across), b = Math.max(...across), w = b - a;
  if (!(w > 0.2 * len)) return null;
  return { origin: neck, u, v, length: len, vMin: a - 0.2 * w, vMax: b + 0.2 * w, vMid: (a + b) / 2, cusp };
}

/**
 * The frame of a canine the reader left unmarked, from its lateral (`fdi - 1`): beyond the lateral's distal
 * contact, as long as the lateral and a sixth more, as wide as the lateral and up to a third more.
 */
export function frameFromLateral(fdi: number, marks: readonly Mark[]): CanineFrame | null {
  const lat = marksOf(fdi - 1, marks);
  if (!lat.contacts || !lat.neck) return null;
  const edge = lat.cusp;
  const [p, q] = lat.contacts;
  const width = Math.hypot(q.x - p.x, q.y - p.y);
  const length = edge ? Math.hypot(edge.x - lat.neck.x, edge.y - lat.neck.y) : 1.25 * width;
  if (!(width > 4 && length > 4)) return null;
  const u = edge && edge.y > lat.neck.y ? { x: (edge.x - lat.neck.x) / length, y: (edge.y - lat.neck.y) / length } : { x: 0, y: 1 };
  const v = { x: u.y, y: -u.x };
  // The lateral's distal contact: the photo's left one for the person's right side (FDI 1x).
  const distal = fdi < 20 ? (p.x < q.x ? p : q) : (p.x < q.x ? q : p);
  const out = fdi < 20 ? -1 : 1;
  const canineWidth = 1.05 * width;
  const mid = { x: distal.x + v.x * out * 0.5 * canineWidth, y: distal.y + v.y * out * 0.5 * canineWidth };
  // The neck: as far up the long axis from the canine's middle as the lateral's neck stands above its contact.
  const up = (lat.neck.x - distal.x) * u.x + (lat.neck.y - distal.y) * u.y;
  const origin = { x: mid.x + u.x * up, y: mid.y + u.y * up };
  const along = (pt: Point) => (pt.x - origin.x) * v.x + (pt.y - origin.y) * v.y;
  const d = along(distal);
  const far = d + out * 1.35 * canineWidth;
  return { origin, u, v, length: 1.15 * length, vMin: Math.min(d, far), vMax: Math.max(d, far), vMid: along(mid) };
}

/** Read the canine's form in a frame; null where no tooth stands there. */
export function readCanineForm(raster: PhotoRaster, frame: CanineFrame, fdi: number): OwnToothOutline | null {
  const { origin, u, v, length } = frame;
  const at = (vv: number, uu: number): Point => ({ x: origin.x + v.x * vv + u.x * uu, y: origin.y + v.y * vv + u.y * uu });
  const step = 1 / raster.k;
  const lab = new Float32Array(3);
  const sample = (vv: number, uu: number) => (labAt(raster, at(vv, uu), lab) ? [lab[0]!, lab[1]!, lab[2]!] as const : null);
  // The tooth's own colour in its middle, and the gum's above its neck.
  const w0 = frame.vMax - frame.vMin;
  const coreL: number[] = [], coreA: number[] = [], gumA: number[] = [];
  for (let uu = 0.3 * length; uu <= 0.6 * length; uu += 2 * step) for (let vv = frame.vMid - 0.12 * w0; vv <= frame.vMid + 0.12 * w0; vv += 2 * step) {
    const s = sample(vv, uu); if (s) { coreL.push(s[0]); coreA.push(s[1]); }
  }
  for (let uu = -0.2 * length; uu <= -0.06 * length; uu += 2 * step) for (let vv = frame.vMid - 0.2 * w0; vv <= frame.vMid + 0.2 * w0; vv += 2 * step) {
    const s = sample(vv, uu); if (s) gumA.push(s[1]);
  }
  if (coreL.length < 6) return null;
  const L0 = median(coreL), a0 = median(coreA), ga = gumA.length ? median(gumA) : a0 + 0.06;
  const aCut = ga - a0 > 0.015 ? (a0 + ga) / 2 : a0 + 0.03;
  const dark = 0.62 * L0, slit = 0.78 * L0;
  // The sides. A neighbour is often of the tooth's own colour and its interproximal line no darker than a shadow:
  // the rows are held between the tooth's two sides, found once for the whole tooth as the deepest valleys of
  // its lightness across, averaged down its middle, near where the place says they are. A marked canine's sides
  // are its read contacts.
  const expected = w0 / 1.4;
  let lo = frame.vMid - 0.5 * expected, hi = frame.vMid + 0.5 * expected;
  if (!frame.cusp) {
    const n = Math.max(3, Math.round((frame.vMax - frame.vMin) / step));
    const prof = new Float32Array(n + 1);
    for (let i = 0; i <= n; i++) {
      const vv = frame.vMin + i * step, ls: number[] = [];
      for (let uu = 0.25 * length; uu <= 0.65 * length; uu += 2 * step) { const sm = sample(vv, uu); if (sm) ls.push(sm[0]); }
      prof[i] = ls.length ? median(ls) : NaN;
    }
    const rr = Math.max(2, Math.round((0.1 * expected) / step));
    const depth = (i: number) => {
      let l = -Infinity, h = -Infinity;
      for (let k = Math.max(0, i - rr); k <= i; k++) l = Math.max(l, prof[k]!);
      for (let k = i; k <= Math.min(n, i + rr); k++) h = Math.max(h, prof[k]!);
      return Math.min(l, h) - prof[i]!;
    };
    const best = (target: number) => {
      let bi = -1, bd = 0;
      for (let i = 0; i <= n; i++) {
        const vv = frame.vMin + i * step;
        if (Math.abs(vv - target) > 0.3 * expected) continue;
        const d = depth(i);
        if (d > bd) { bd = d; bi = i; }
      }
      return bi >= 0 && bd > 0.02 ? frame.vMin + bi * step : null;
    };
    lo = best(lo) ?? lo; hi = best(hi) ?? hi;
  }
  const bandLo = lo - 0.04 * expected, bandHi = hi + 0.04 * expected;
  // A tooth is not as red as the gum and not as dark as the mouth.
  const tooth = (s: readonly [number, number, number] | null) => !!s && s[0] > dark && s[1] < aCut;
  type Row = { u: number; a: number; b: number };
  const rows: Row[] = [];
  let centre = frame.vMid, widest = 0, narrowed = false;
  for (let uu = -0.15 * length; uu <= 1.35 * length; uu += step) {
    const c = sample(centre, uu);
    if (!tooth(c)) { if (rows.length > 3) break; continue; }
    let a = centre, b = centre;
    for (let vv = centre - step; vv >= bandLo; vv -= step) { const s = sample(vv, uu); if (!tooth(s) || s![0] < slit) break; a = vv; }
    for (let vv = centre + step; vv <= bandHi; vv += step) { const s = sample(vv, uu); if (!tooth(s) || s![0] < slit) break; b = vv; }
    const w = b - a;
    if (!rows.length && w < 0.25 * w0 / 1.4) continue;
    // Past its cusp a canine narrows; widening again below that is the lower tooth it rests on.
    if (w > widest) widest = w;
    if (w < 0.6 * widest) narrowed = true;
    const prev = rows[rows.length - 1];
    if (narrowed && prev && w > 1.25 * (prev.b - prev.a)) break;
    if (frame.cusp && uu > ((frame.cusp.x - origin.x) * u.x + (frame.cusp.y - origin.y) * u.y) + 0.12 * length) break;
    rows.push({ u: uu, a, b });
    centre = (a + b) / 2;
  }
  // Below its widest row a canine only narrows to its cusp: a row wider again (or one whose middle jumps aside)
  // is the lower tooth it rests on, or a neighbour; the reading ends above it.
  {
    let k0 = 0;
    for (let k = 1; k < rows.length; k++) if (rows[k]!.b - rows[k]!.a > rows[k0]!.b - rows[k0]!.a) k0 = k;
    for (let k = k0 + 1; k < rows.length; k++) {
      const p = rows[k - 1]!, q = rows[k]!;
      if (q.b - q.a > 1.06 * (p.b - p.a) + 2 * step || Math.abs((q.a + q.b) / 2 - (p.a + p.b) / 2) > 0.12 * (frame.vMax - frame.vMin) / 1.4) { rows.length = k; break; }
    }
  }
  if (rows.length < 8) return null;
  // Smoothed sides: a running median over a few rows.
  const r = Math.max(1, Math.round(rows.length / 40));
  const med = (k: number, key: "a" | "b") => median(rows.slice(Math.max(0, k - r), k + r + 1).map((x) => x[key]));
  const sm = rows.map((row, k) => ({ u: row.u, a: med(k, "a"), b: med(k, "b") }));
  const height = sm[sm.length - 1]!.u - sm[0]!.u;
  const width = Math.max(...sm.map((x) => x.b - x.a));
  // A form is taken only when it is a canine where a canine is expected: as wide as its place (within a fifth),
  // as long as expected (within a quarter), in a canine's proportion, its top near the neck. What the rows ran
  // into (a neighbour of the same colour, the lower teeth, a lip) fails one of these.
  if (!(width > 0.8 * expected && width < 1.2 * expected)) return null;
  if (!(height > 0.75 * length && height < 1.25 * length)) return null;
  if (!(width / height > 0.42 && width / height < 0.9)) return null;
  if (Math.abs(sm[0]!.u) > 0.2 * length) return null;
  // A canine is all but convex: a reading with a step or a foot ran into something else.
  {
    const pts = sm.flatMap((x) => [{ x: x.a, y: x.u }, { x: x.b, y: x.u }]);
    const poly = [...sm.map((x) => ({ x: x.b, y: x.u })), ...[...sm].reverse().map((x) => ({ x: x.a, y: x.u }))];
    const area = (q: { x: number; y: number }[]) => Math.abs(q.reduce((acc, p, i) => { const n = q[(i + 1) % q.length]!; return acc + p.x * n.y - n.x * p.y; }, 0)) / 2;
    const hull = convexHull(pts);
    if (area(poly) < CONVEX * area(hull)) return null;
  }
  // In a designed tooth's order: the zenith (top row's middle), the mesial side down, the tip, the distal side up.
  const mesialHigh = fdi < 20; // the person's right: mesial is the photo's right (larger v)
  const top = sm[0]!, last = sm[sm.length - 1]!;
  const zen = at((top.a + top.b) / 2, top.u);
  const mesialSide = sm.map((x) => at(mesialHigh ? x.b : x.a, x.u));
  const distalSide = sm.map((x) => at(mesialHigh ? x.a : x.b, x.u));
  const outline = [zen, ...mesialSide, at((last.a + last.b) / 2, last.u + step), ...distalSide.reverse()];
  const extreme = (side: Point[], sign: number) => side.reduce((best, p) => (sign * ((p.x - origin.x) * v.x + (p.y - origin.y) * v.y) > sign * ((best.x - origin.x) * v.x + (best.y - origin.y) * v.y) ? p : best));
  return {
    fdi, outline, zenith: zen,
    mesialContact: extreme(mesialSide, mesialHigh ? 1 : -1), distalContact: extreme(distalSide, mesialHigh ? -1 : 1),
    tip: at((last.a + last.b) / 2, last.u + step),
    verdict: { usable: true, reason: "form" },
  };
}
