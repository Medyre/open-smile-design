/**
 * The person's own upper canine on a retracted photograph, read for where it stands.
 *
 * A new design's canine is the row's canine, the same on every photograph ("simply
 * put normal aesthetic canines, in proportion to the central incisors"); nothing of the person's canine is drawn.
 * Its extent is read all the same, because the new canine must cover it: an old tooth showing round a new one reads
 * as a double image (`fitPairedCrowns.ts`, `coverOwnCanine`). And a canine of the row is held to a canine's
 * proportion (`withinProportion`).
 *
 * Pure: points in the retracted photograph's pixels.
 */
import type { Point } from "../core/view";
import { guideFromMarks, ownToothUsable, readOwnTooth, type OwnTooth, type OwnToothOutline, type PhotoRaster } from "../face/ownTeeth";

/**
 * A canine's visible width over its visible length (gum zenith to cusp tip) on frontal retracted photographs:
 * the 5th and 95th percentiles of the 63 canines of the open set's truth (`reader/out/truth.json`: 0.42 and
 * 0.72, median 0.56, all 0.40–0.95).
 */
export const LENGTH_TO_WIDTH = { least: 0.42, most: 0.72 } as const;
type Frame = { readonly o: Point; readonly u: Point; readonly v: Point };

const toLocal = (f: Frame, p: Point) => ({ v: (p.x - f.o.x) * f.v.x + (p.y - f.o.y) * f.v.y, u: (p.x - f.o.x) * f.u.x + (p.y - f.o.y) * f.u.y });

/** Width and length of an outline in a frame. */
function extent(f: Frame, outline: readonly Point[]) {
  const l = outline.map((p) => toLocal(f, p));
  const vs = l.map((p) => p.v), us = l.map((p) => p.u);
  return { v0: Math.min(...vs), v1: Math.max(...vs), u0: Math.min(...us), u1: Math.max(...us) };
}

/** A canine's visible width over its length, in its own frame (zenith to tip). */
export function widthToLength(outline: readonly Point[]): number {
  const z = outline[0]!;
  let tip = outline[0]!;
  for (const p of outline) if (p.y > tip.y) tip = p;
  const dx = tip.x - z.x, dy = tip.y - z.y, n = Math.hypot(dx, dy) || 1;
  const f: Frame = { o: z, u: { x: dx / n, y: dy / n }, v: { x: dy / n, y: -dx / n } };
  const e = extent(f, outline);
  return (e.v1 - e.v0) / Math.max(1e-9, e.u1 - e.u0);
}

type Mark = { readonly id: string; readonly point: Point };

/**
 * The person's canine as a shape: the reading of the tooth (`readOwnTooth`) taken column by column from the top
 * of its enamel to the bottom — its whole crown, stained or not (the outline of `ownToothOutline` follows its
 * sound enamel, which is what its picture is made of, and on a stained canine came out as a block). Smoothed over
 * a few columns; in a designed tooth's order (the zenith first, then down the mesial side).
 */
export function ownCanineShape(raster: PhotoRaster, marks: readonly Mark[], fdi: number): OwnToothOutline | null {
  const guide = guideFromMarks(fdi, marks);
  const tooth = guide ? readOwnTooth(raster, guide) : null;
  if (!tooth) return null;
  const shape = enamelOutline(tooth, fdi);
  if (!shape) return null;
  const twinGuide = guideFromMarks(fdi < 20 ? fdi + 10 : fdi - 10, marks);
  return { ...shape, verdict: ownToothUsable(tooth, null, twinGuide ? readOwnTooth(raster, twinGuide) : null) };
}

function enamelOutline(tooth: OwnTooth, fdi: number): Omit<OwnToothOutline, "verdict"> | null {
  const { cell, v0, u0, guide } = tooth;
  const cols: { i: number; a: number; b: number }[] = [];
  for (let i = tooth.first; i <= tooth.last; i++) if (tooth.top[i]! >= 0) cols.push({ i, a: tooth.top[i]!, b: tooth.bottom[i]! });
  if (cols.length < 4) return null;
  // A running median over a few columns: the column grid's steps and single misread columns out.
  const r = Math.max(1, Math.round(cols.length / 30));
  const med = (k: number, key: "a" | "b") => {
    const xs = cols.slice(Math.max(0, k - r), k + r + 1).map((c) => c[key]).sort((p, q) => p - q);
    return xs[xs.length >> 1]!;
  };
  const smooth = cols.map((c, k) => ({ i: c.i, a: med(k, "a"), b: med(k, "b") }));
  const at = (i: number, j: number): Point => {
    const v = v0 + (i + 0.5) * cell, u = u0 + (j + 0.5) * cell;
    return { x: guide.origin.x + guide.v.x * v + guide.u.x * u, y: guide.origin.y + guide.v.y * v + guide.u.y * u };
  };
  // Mesial is the photo's right for the person's right side (FDI 1x).
  const mesialHigh = Math.floor(fdi / 10) % 2 === 1;
  const step = Math.max(1, Math.round(smooth.length / 48));
  const pick = smooth.filter((_, k) => k % step === 0 || k === smooth.length - 1);
  const zenithK = pick.reduce((best, c, k) => (c.a < pick[best]!.a ? k : best), 0);
  const ordered = mesialHigh ? pick : [...pick].reverse();
  const z = mesialHigh ? zenithK : pick.length - 1 - zenithK;
  const outline = [
    ...ordered.slice(z).map((c) => at(c.i, c.a)),
    ...[...ordered].reverse().map((c) => at(c.i, c.b + 1)),
    ...ordered.slice(0, z).map((c) => at(c.i, c.a)),
  ];
  const tipCol = smooth.reduce((best, c) => (c.b > best.b ? c : best));
  const mid = (c: { i: number; a: number; b: number }) => at(c.i, Math.round((c.a + c.b) / 2));
  return { fdi, outline, zenith: outline[0]!, mesialContact: mid(ordered[ordered.length - 1]!), distalContact: mid(ordered[0]!), tip: at(tipCol.i, tipCol.b + 1) };
}

/**
 * A canine of the row's (where the person's own is not taken) held to a canine's proportion: one longer than
 * the longest real canine's (`LENGTH_TO_WIDTH.least`) is shortened from its neck down, its neck where it was.
 */
export function withinProportion(outline: readonly Point[]): Point[] {
  const ratio = widthToLength(outline);
  if (!(ratio > 0) || ratio >= LENGTH_TO_WIDTH.least) return [...outline];
  const z = outline[0]!;
  let tip = outline[0]!;
  for (const p of outline) if (p.y > tip.y) tip = p;
  const dx = tip.x - z.x, dy = tip.y - z.y, n = Math.hypot(dx, dy) || 1, u = { x: dx / n, y: dy / n };
  const k = ratio / LENGTH_TO_WIDTH.least;
  return outline.map((p) => {
    const along = (p.x - z.x) * u.x + (p.y - z.y) * u.y;
    return { x: p.x - u.x * along * (1 - k), y: p.y - u.y * along * (1 - k) };
  });
}

