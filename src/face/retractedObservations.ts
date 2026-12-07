import type { GingivalReference, Point, ViewPlan } from "../core/view";
import { traceGingivalMargin } from "./gingivalMargin";
import { mendCentralMargin, traceGumLine, type GumLineSeed } from "./gumLine";
import { readUpperRow, type UpperRow } from "./upperRow";
import { readLowerRow, type LowerRowReading } from "./lowerRow";
import { readSideOcclusalLines, type SideOcclusalLine } from "./sideOcclusal";
import type { OwnToothOutline } from "./ownTeeth";
import { ownCanineShape } from "../scene/ownCanine";
import { frameFromLateral, frameFromMarks, readCanineForm } from "./canineForm";

type Mark = NonNullable<ViewPlan["landmarks"]>[number];

/**
 * Whether a row read as the upper one stands low in the photograph (its 11/21 contact below 0.6 of the height) under
 * a band of its own enamel at the top of the frame (over the columns of its centrals, at least two fifths of the top
 * quarter's pixels within the colour of the row's own enamel): then it is the lower row and the upper is cut off.
 * Its answer is then the level where that band ends going down (the upper incisal edges, over the same columns),
 * else null.
 */
export function enamelAbove(rgba: Uint8ClampedArray, width: number, height: number, row: UpperRow): { readonly edgeY: number; readonly x: number } | null {
  if (row.seam.y < 0.6 * height) return null;
  const c11 = row.teeth.find((t) => t.fdi === 11), c21 = row.teeth.find((t) => t.fdi === 21);
  if (!c11 || !c21) return null;
  const x0 = Math.max(0, Math.round(Math.min(c11.left.x, c21.left.x))), x1 = Math.min(width - 1, Math.round(Math.max(c11.right.x, c21.right.x)));
  if (!(x1 - x0 > 8)) return null;
  // The row's own enamel: the middle of each central, between its contacts' level and its edge.
  const at = (x: number, y: number) => 4 * (Math.round(y) * width + Math.round(x));
  let r = 0, g = 0, b = 0, n = 0;
  for (const t of [c11, c21]) {
    const cx = (t.left.x + t.right.x) / 2, cy = (t.left.y + t.right.y) / 2;
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
      const y = cy + dy, x = cx + dx;
      if (y < 0 || y >= height || x < 0 || x >= width) continue;
      const i = at(x, y);
      r += rgba[i]!; g += rgba[i + 1]!; b += rgba[i + 2]!; n++;
    }
  }
  if (!n) return null;
  r /= n; g /= n; b /= n;
  const lum = (rr: number, gg: number, bb: number) => 0.299 * rr + 0.587 * gg + 0.114 * bb;
  const L = lum(r, g, b);
  // Enamel: as light as the row's own within a third, and as little red over green and blue as it (the tongue and the
  // gum are far redder). The share of such pixels in each row of the columns.
  const share = (y: number) => {
    let like = 0;
    for (let x = x0; x <= x1; x++) {
      const i = at(x, y), pr = rgba[i]!, pg = rgba[i + 1]!, pb = rgba[i + 2]!;
      if (lum(pr, pg, pb) > 0.66 * L && (pr - pg) - (r - g) < 25 && (pr - pb) - (r - b) < 35) like++;
    }
    return like / (x1 - x0 + 1);
  };
  let top = 0;
  const quarter = Math.round(0.25 * height);
  for (let y = 0; y < quarter; y++) top += share(y);
  if (!(top / Math.max(1, quarter) > 0.4)) return null;
  // Down from the top until the band ends: three rows in a row under a fifth of enamel.
  let edgeY = quarter, low = 0;
  for (let y = 0; y < row.seam.y; y++) {
    if (share(y) < 0.2) { if (++low >= 3) { edgeY = y - 2; break; } } else low = 0;
  }
  return { edgeY, x: (x0 + x1) / 2 };
}

/**
 * Where no upper row was read: the level its incisal edges are seen at, from the top of the frame down over the
 * middle columns — the first band of light, not red pixels (enamel) in the upper half of the photograph, and where
 * it ends going down. Null when there is no such band. For a photograph cut through the upper crowns (no gum over
 * them) the row then stands on the person's own edges, not in the middle of the frame on the tongue.
 */
export function upperEdgeBand(rgba: Uint8ClampedArray, width: number, height: number): { readonly edgeY: number; readonly x: number } | null {
  const x0 = Math.round(0.3 * width), x1 = Math.round(0.7 * width);
  const lum = (i: number) => 0.299 * rgba[i]! + 0.587 * rgba[i + 1]! + 0.114 * rgba[i + 2]!;
  let top = 0;
  for (let i = 0; i < rgba.length; i += 16) top = Math.max(top, lum(i));
  if (!(top > 60)) return null;
  const share = (y: number) => {
    let like = 0;
    for (let x = x0; x <= x1; x++) {
      const i = 4 * (y * width + x), r = rgba[i]!, g = rgba[i + 1]!;
      if (lum(i) > 0.55 * top && r - g < 0.2 * r) like++;
    }
    return like / (x1 - x0 + 1);
  };
  const half = Math.round(0.5 * height);
  let start = -1;
  for (let y = 0; y < half; y++) if (share(y) > 0.5) { start = y; break; }
  if (start < 0) return null;
  let low = 0;
  for (let y = start; y < Math.round(0.8 * height); y++) {
    if (share(y) < 0.2) { if (++low >= 3) { const edgeY = y - 2;
      // Edges in the top quarter of the frame are not the teeth's: a pale lip or skin over the mouth (an open photograph
      // with brackets, the upper lip above them).
      return edgeY - start > 0.05 * height && edgeY > 0.25 * height ? { edgeY, x: width / 2 } : null; } } else low = 0;
  }
  return null;
}

export type RetractedObservations = {
  readonly width: number;
  readonly height: number;
  readonly landmarks: readonly Mark[];
  readonly gingivalReference?: GingivalReference;
  /** The gingival margin of the upper row as one line across it, upright photo pixels (`gumLine.ts`). */
  readonly gumLine?: readonly Point[];
  /** Where the upper side teeth end against the mouth, each side read behind its canine (`sideOcclusal.ts`), photo pixels. */
  readonly sideOcclusal?: readonly SideOcclusalLine[];
  /** The person's own upper canines as the photograph shows them (`scene/ownCanine.ts`, `ownCanineShape`), photo pixels. */
  readonly ownCanines?: readonly OwnToothOutline[];
  /** The lower row as far as its first design needs it: its gum, its contacts, its edge (`lowerRow.ts`), photo pixels. */
  readonly lowerRow?: LowerRowReading;
};
const quantile = (values: number[], f: number) => values.sort((a, b) => a - b)[Math.floor((values.length - 1) * f)]!;
const median = (values: number[]) => quantile(values, 0.5);
type Contact = { x: number; y: number; strength: number };

/**
 * The teeth of a frontal photograph as marks. On a retracted photograph the upper row is read as a
 * shape whose classes are learned on the photograph (`upperRow.ts`); the lower row, and the teeth of
 * a portrait (`portraitOcclusalY` given), by enamel bodies within fixed colour limits.
 */
export function measureRetractedDentition(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  portraitOcclusalY?: number,
): Mark[] {
  if (portraitOcclusalY !== undefined) return measureByColourLimits(rgba, width, height, portraitOcclusalY);
  if (width < 80 || height < 45 || rgba.length !== 4 * width * height) return [];
  const prefix = "observed-retracted-";
  const lower = measureByColourLimits(rgba, width, height).filter((m) => /^observed-retracted-(lower-|fdi-[34]\d-)/.test(m.id));
  const read = readUpperRow(rgba, width, height);
  // A row read low in the photograph with a band of the same enamel above it, at the top of the frame, is the lower
  // row: the upper teeth are cut by the frame and no gum shows over them, and the tongue over the lower teeth read as
  // their gum (the design stood on the tongue). It is not taken as the upper
  // row; the row is placed as on a photograph the program cannot read.
  const cut = read ? enamelAbove(rgba, width, height, read) : null;
  const row = read && !cut ? read : null;
  const marks: Mark[] = [...lower];
  // What is said of the upper row then: the level of its edges, where the band of its enamel ends.
  const edge = row ? null : cut ?? upperEdgeBand(rgba, width, height);
  if (edge) marks.push({ id: prefix + "upper-edge-level", point: { x: edge.x, y: edge.edgeY }, origin: "detected" });
  if (row) {
    const add = (id: string, point: Point) => marks.push({ id: prefix + id, point: { x: point.x, y: point.y }, origin: "detected" });
    add("upper-seam", row.seam);
    if (row.seamTop && row.seamBottom) { add("upper-seam-top", row.seamTop); add("upper-seam-bottom", row.seamBottom); }
    for (const tooth of row.teeth) {
      const id = "fdi-" + tooth.fdi + "-";
      add(id + "left", tooth.left);
      add(id + "right", tooth.right);
      if (tooth.cervical) add(id + "cervical", tooth.cervical);
      if (tooth.incisal) add(id + "incisal", tooth.incisal);
      if (tooth.cusp) add(id + "cusp", tooth.cusp);
      tooth.margin.forEach((point, index) => add(id + "gingival-margin-" + index, point));
    }
  }
  return [...marks, ...interdentalMarks(rgba, width, height, marks, false)];
}

/** Find adjacent visible enamel bodies in a frontal retractor image. Every boundary in the FDI sequence
 * requires an observed interdental shadow. A break in the sequence stops numbering on that side. */
function measureByColourLimits(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  portraitOcclusalY?: number,
): Mark[] {
  if (width < 80 || height < (portraitOcclusalY === undefined ? 45 : 18) || rgba.length !== 4 * width * height)
    return [];
  const pixel = (x: number, y: number) =>
    (Math.max(0, Math.min(height - 1, Math.round(y))) * width + Math.max(0, Math.min(width - 1, Math.round(x)))) * 4;
  const luma = (x: number, y: number) => {
    const i = pixel(x, y);
    return 0.3 * rgba[i]! + 0.6 * rgba[i + 1]! + 0.1 * rgba[i + 2]!;
  };
  const red = (x: number, y: number) => {
    const i = pixel(x, y);
    return rgba[i]! - rgba[i + 1]!;
  };
  const enamel = (x: number, y: number) => {
    const i = pixel(x, y),
      g = rgba[i + 1]!;
    return rgba[i + 3]! > 240 && g > 56 && rgba[i]! - g < Math.max(27, g * 0.32) && rgba[i + 2]! > 0.45 * g;
  };
  const top = new Float64Array(width).fill(NaN),
    bottom = new Float64Array(width).fill(NaN);
  const upperGum = new Uint8Array(width),
    lowerGum = new Uint8Array(width);
  const columns: number[] = [];
  for (let x = Math.round(width * 0.055); x < width * 0.945; x++) {
    const ys: number[] = [];
    for (let y = 2; y < height - 2; y++) if (enamel(x, y) && enamel(x, y - 1) && enamel(x, y + 1)) ys.push(y);
    if (ys.length < height * 0.12) continue;
    // Specular highlights in gingiva can have enamel colour. Keep sustained bands only.
    const runs: { a: number; b: number }[] = [];
    for (const v of ys) {
      const last = runs.at(-1);
      if (last && v - last.b <= 2) last.b = v;
      else runs.push({ a: v, b: v });
    }
    const bodies = runs.filter((run) => run.b - run.a >= Math.max(4, height * 0.029));
    if (!bodies.length) continue;
    const a = bodies[0]!.a,
      b = bodies.at(-1)!.b;
    if (b - a < height * 0.16 || b - a > height * 0.94 || ys.length / (b - a + 1) < 0.32) continue;
    const pad = Math.max(3, Math.min(9, Math.round((b - a) * 0.055)));
    upperGum[x] = a > pad && red(x, a - pad) - red(x, a + pad) > 13 && red(x, a - pad) > 25 ? 1 : 0;
    lowerGum[x] = b + pad < height && red(x, b + pad) - red(x, b - pad) > 13 && red(x, b + pad) > 25 ? 1 : 0;
    top[x] = a;
    bottom[x] = b;
    if (portraitOcclusalY !== undefined || upperGum[x] || lowerGum[x]) columns.push(x);
  }
  if (columns.length < width * 0.1) return [];
  const left = quantile(columns, 0.03),
    right = quantile(columns, 0.97),
    span = right - left,
    center = (left + right) / 2;
  if (span < width * 0.2) return [];
  const central = columns.filter((x) => Math.abs(x - center) < span * 0.23);
  if (central.length < 10) return [];
  // One arch alone or two arches with no visible gingiva lack the vertical context needed for numbering.
  if (
    portraitOcclusalY === undefined &&
    (central.filter((x) => upperGum[x]).length < central.length * 0.12 ||
      central.filter((x) => lowerGum[x]).length < central.length * 0.12)
  )
    return [];
  const lowerVisible =
    portraitOcclusalY === undefined ||
    median(central.map((x) => bottom[x]!)) - portraitOcclusalY >= Math.max(6, span * 0.045);
  const commonOcclusal = portraitOcclusalY ?? median(central.map((x) => top[x]! + (bottom[x]! - top[x]!) * 0.59));
  const pitchUpper = span * 0.156;
  const marks: Mark[] = [];
  for (const jaw of ["upper", "lower"] as const) {
    if (jaw === "lower" && !lowerVisible) continue;
    const maxilla = jaw === "upper",
      pitch = pitchUpper * (maxilla ? 1 : 0.63),
      tipSign = maxilla ? 1 : -1;
    const rowColumns = columns.filter((x) =>
      maxilla
        ? upperGum[x] && top[x]! < commonOcclusal - 0.15 * pitch
        : lowerGum[x] && bottom[x]! > commonOcclusal + 0.16 * pitch,
    );
    const rowCenter =
      rowColumns.length >= span * 0.12 ? (quantile(rowColumns, 0.03) + quantile(rowColumns, 0.97)) / 2 : center;
    const flank = Math.max(2, Math.round(pitch * 0.11));
    const candidates: Contact[] = [];
    for (let x = Math.max(flank, Math.round(0.045 * width)); x < width * 0.955 - flank; x++) {
      const a = x - flank,
        b = x + flank;
      const tops = [top[a]!, top[b]!].filter(Number.isFinite),
        bases = [bottom[a]!, bottom[b]!].filter(Number.isFinite);
      if (!tops.length || !bases.length) continue;
      const ceiling = median(tops),
        floor = median(bases);
      const hits: { y: number; v: number }[] = [];
      const lo = maxilla ? ceiling : commonOcclusal,
        hi = maxilla ? commonOcclusal : floor;
      if (hi - lo < 6) continue;
      for (const fraction of [0.18, 0.29, 0.4, 0.51, 0.62, 0.73, 0.84]) {
        const y = Math.round(lo + (hi - lo) * fraction);
        const paleFlank = (xx: number) =>
          enamel(xx, y) || (rgba[pixel(xx, y) + 1]! > 45 && red(xx, y) < Math.max(34, rgba[pixel(xx, y) + 1]! * 0.49));
        if (!paleFlank(a) || !paleFlank(b)) continue;
        const v = Math.min(luma(a, y), luma(b, y)) - luma(x, y);
        if (v >= 6.5) hits.push({ y, v });
      }
      if (hits.length >= 3)
        candidates.push({
          x,
          y: median(hits.map((hit) => hit.y)),
          strength: (median(hits.map((hit) => hit.v)) * hits.length) / 7,
        });
    }
    const peaks: Contact[] = [];
    for (const p of candidates.sort((a, b) => b.strength - a.strength)) {
      if (peaks.every((q) => Math.abs(p.x - q.x) > Math.max(3, pitch * 0.25))) peaks.push(p);
    }
    // The visible span may end at either a canine or a premolar. Estimate central pitch from
    // flanking shadows instead of assuming a particular number of visible teeth or a fixed ratio.
    const byStrength = (p: Contact) => Math.min(1, p.strength / 16);
    const choices: { seam: Contact; r: Contact; l: Contact; score: number; pitch: number }[] = [];
    for (const seam of peaks.filter((p) => Math.abs(p.x - rowCenter) < span * 0.16 && p.strength >= 5)) {
      const neighbors = (sign: number) =>
        peaks.filter((p) => {
          const dx = (p.x - seam.x) * sign;
          return dx > span * (maxilla ? 0.085 : 0.057) && dx < span * (maxilla ? 0.32 : 0.23) && p.strength >= 5;
        });
      for (const r of neighbors(-1))
        for (const l of neighbors(1)) {
          const dw = seam.x - r.x,
            ew = l.x - seam.x,
            spacing = (dw + ew) / 2;
          const balance = Math.min(dw, ew) / Math.max(dw, ew);
          if (balance < 0.63) continue;
          const skipped = peaks.some(
            (p) =>
              p !== seam &&
              p !== r &&
              p !== l &&
              p.x > r.x &&
              p.x < l.x &&
              p.strength > Math.max(6, 0.6 * Math.min(r.strength, l.strength)),
          );
          if (skipped) continue;
          const score =
            2 * Math.exp(-(((seam.x - rowCenter) / (span * 0.15)) ** 2)) +
            0.9 * balance +
            0.7 * byStrength(seam) +
            0.95 * (byStrength(r) + byStrength(l));
          choices.push({ seam, r, l, score, pitch: spacing });
        }
    }
    choices.sort((a, b) => b.score - a.score);
    const best = choices[0];
    if (!best || best.score < 3.6 || (choices[1] && best.score - choices[1].score < 0.12)) continue;
    const next = (from: Contact, sign: number, spacing: number) => {
      const expected = spacing * best.pitch;
      const ordered = peaks
        .filter((p) => {
          const dx = (p.x - from.x) * sign;
          return p.strength >= 5 && dx >= 0.57 * expected && dx <= 1.43 * expected;
        })
        .sort((a, b) => quality(b) - quality(a));
      const selected = ordered[0];
      if (!selected) return;
      // A supported closer seam is the adjacent boundary; do not jump across a narrow crown.
      return (
        ordered
          .filter(
            (p) => Math.abs(p.x - from.x) < Math.abs(selected.x - from.x) && p.strength >= 0.5 * selected.strength,
          )
          .sort((a, b) => Math.abs(a.x - from.x) - Math.abs(b.x - from.x))[0] ?? selected
      );
      function quality(p: Contact) {
        const ratio = ((p.x - from.x) * sign) / expected;
        return byStrength(p) * 0.85 + Math.exp(-((ratio - 1) ** 2) / 0.14);
      }
    };
    const prefix = portraitOcclusalY === undefined ? "observed-retracted-" : "observed-portrait-";
    const add = (id: string, point: Point) =>
      marks.push({ id: prefix + id, point: { x: point.x, y: point.y }, origin: "detected" });
    add(jaw + "-seam", { x: best.seam.x, y: best.seam.y });
    const track: Point[] = [];
    const depth = Math.max(6, Math.round(best.pitch * 0.37));
    for (let y = Math.max(1, Math.round(best.seam.y - depth)); y < Math.min(height - 1, best.seam.y + depth); y++) {
      let bestX = 0,
        maxScore = 0;
      const range = Math.max(2, Math.round(0.1 * best.pitch));
      for (let x = Math.round(best.seam.x) - range; x <= best.seam.x + range; x++) {
        if (!enamel(x - flank, y) || !enamel(x + flank, y)) continue;
        const contrast = Math.min(luma(x - flank, y), luma(x + flank, y)) - luma(x, y);
        if (contrast > Math.max(6, maxScore)) {
          bestX = x;
          maxScore = contrast;
        }
      }
      if (maxScore) track.push({ x: bestX, y });
    }
    if (track.length >= depth && track.at(-1)!.y - track[0]!.y > best.pitch * 0.3) {
      const n = Math.max(2, Math.floor(track.length * 0.22));
      for (const [name, segment] of [
        ["top", track.slice(0, n)],
        ["bottom", track.slice(-n)],
      ] as const) {
        add(jaw + "-seam-" + name, { x: median(segment.map((p) => p.x)), y: median(segment.map((p) => p.y)) });
      }
    }
    /** The level of the last neck found in this arch: where to look for the next one that the colour test missed. */
    let neckLevel: number | undefined;
    for (const sign of [-1, 1]) {
      let prior = best.seam;
      const quadrant = maxilla ? (sign === -1 ? 1 : 2) : sign === -1 ? 4 : 3;
      for (let pos = 1; pos <= 6; pos++) {
        const boundary =
          pos === 1
            ? sign === -1
              ? best.r
              : best.l
            : next(
                prior,
                sign,
                (maxilla ? [1, 0.77, 0.72, 0.5, 0.4, 0.34] : [1, 1.04, 1.02, 0.82, 0.69, 0.56])[pos - 1]!,
              );
        if (!boundary) break;
        const a = prior.x < boundary.x ? prior : boundary,
          b = prior.x < boundary.x ? boundary : prior;
        const fdi = quadrant * 10 + pos,
          prefix = "fdi-" + fdi + "-";
        const necks: Point[] = [],
          tips: Point[] = [];
        for (let x = Math.ceil(a.x + 0.17 * (b.x - a.x)); x <= b.x - 0.17 * (b.x - a.x); x++) {
          if (!Number.isFinite(top[x]) || !Number.isFinite(bottom[x])) continue;
          if (maxilla ? upperGum[x] : lowerGum[x]) necks.push({ x, y: maxilla ? top[x]! : bottom[x]! });
          const h = bottom[x]! - top[x]!;
          // Both enamel–cavity transitions can be resolved in an open smile. In a closed pose
          // a lower edge hidden behind upper enamel remains missing.
          let strength = 0,
            found = 0;
          const step = Math.max(2, Math.round(h * 0.019));
          const begin =
            portraitOcclusalY === undefined
              ? top[x]! + 0.33 * h
              : Math.max(top[x]! + step, commonOcclusal - 0.3 * pitch);
          const end =
            portraitOcclusalY === undefined
              ? top[x]! + 0.81 * h
              : Math.min(bottom[x]! - step, commonOcclusal + 0.4 * pitch);
          for (let y = Math.ceil(begin); y < end; y++) {
            const inside = y - tipSign * step,
              outside = y + tipSign * step;
            if (
              rgba[pixel(x, outside) + 3] !== 255 ||
              !enamel(x, inside) ||
              !enamel(x, inside - tipSign * step) ||
              red(x, outside) > 58
            )
              continue;
            if (!maxilla && portraitOcclusalY !== undefined && y < portraitOcclusalY - step) continue;
            const v = luma(x, inside) - luma(x, outside);
            const outsideDark = luma(x, outside) < luma(x, inside) * (maxilla ? 0.93 : 0.84);
            if (v > Math.max(10, luma(x, inside) * (maxilla ? 0.078 : 0.12)) && outsideDark && v > strength) {
              strength = v;
              found = y;
            }
          }
          if (strength) tips.push({ x, y: found });
        }
        if (necks.length < 3 && tips.length < 3) break;
        if (pos > 3 && (necks.length < 5 || tips.length < 5 || b.x - a.x < 10)) break;
        // Two neighbouring tooth spans refer to the same measured seam coordinate.
        add(prefix + "left", { x: a.x, y: a.y });
        add(prefix + "right", { x: b.x, y: b.y });
        const edgePoint = (pts: Point[], extremum: boolean) => {
          if (pts.length < Math.max(4, 0.19 * (b.x - a.x))) return null;
          const y0 = quantile(
            pts.map((p) => p.y),
            extremum ? (maxilla ? 0.13 : 0.87) : 0.5,
          );
          const close = pts.filter((p) => Math.abs(p.y - y0) <= Math.max(2, pitch * 0.07));
          if (close.length < Math.max(3, pts.length * 0.25)) return null;
          const targetX = median(close.map((p) => p.x));
          return close.reduce((p, q) => (Math.abs(p.x - targetX) < Math.abs(q.x - targetX) ? p : q));
        };
        const cervical = edgePoint(necks, true),
          incisal = edgePoint(tips, false);
        if (cervical && portraitOcclusalY === undefined) {
          const crownHeight = incisal ? Math.abs(incisal.y - cervical.y) : Math.abs(commonOcclusal - cervical.y);
          const margin = traceGingivalMargin(rgba, width, height, {
            left: a.x, right: b.x, neck: cervical, crownHeight, upper: maxilla,
          });
          const traceZenith = edgePoint(margin.map((sample) => sample.margin), true);
          // The sustained enamel band starts inside the tooth. Refine its boundary using
          // paired gingival/enamel colour changes; a bright sulcular reflection may leave two plausible transitions.
          const radius = Math.max(3, Math.round((b.x - a.x) * 0.2)),
            stride = Math.max(2, Math.round((b.x - a.x) * 0.043));
          const shifts: { x: number; low: number; high: number }[] = [];
          for (
            let x = Math.max(a.x + 1, Math.floor(cervical.x - radius * 0.6));
            x <= Math.min(b.x - 1, cervical.x + radius * 0.6);
            x++
          ) {
            const seed = maxilla ? top[x]! : bottom[x]!;
            if (!Number.isFinite(seed) || Math.abs(seed - cervical.y) > radius) continue;
            const scored: { y: number; score: number }[] = [];
            for (let delta = -radius; delta <= radius * 0.28; delta++) {
              const y = Math.round(seed + tipSign * delta);
              const ys = [0.6, 1, 1.7].map((t) => Math.max(1, Math.round(stride * t)));
              const gain = median(
                ys.map((step) => {
                  const outside = y - tipSign * step,
                    inside = y + tipSign * step;
                  const yellow = (yy: number) => rgba[pixel(x, yy) + 1]! - rgba[pixel(x, yy) + 2]!;
                  return (
                    red(x, outside) -
                    red(x, inside) +
                    0.32 * (luma(x, inside) - luma(x, outside)) +
                    0.38 * (yellow(inside) - yellow(outside))
                  );
                }),
              );
              if (gain > 13) scored.push({ y, score: gain });
            }
            if (!scored.length) continue;
            const peak = Math.max(...scored.map((q) => q.score));
            const ys = scored.filter((q) => q.score >= Math.max(16, 0.68 * peak)).map((q) => q.y);
            if (ys.length) shifts.push({ x, low: Math.min(...ys), high: Math.max(...ys) });
          }
          if (shifts.length >= Math.max(3, radius * 0.28)) {
            const low = median(shifts.map((p) => p.low)),
              high = median(shifts.map((p) => p.high)),
              x = median(shifts.map((p) => p.x));
            add(prefix + "cervical", traceZenith ?? { x, y: (low + high) / 2 });
            if (!traceZenith || (traceZenith.y >= low - stride && traceZenith.y <= high + stride)) {
              add(prefix + "cervical-band-top", { x, y: low });
              add(prefix + "cervical-band-bottom", { x, y: high });
            }
          } else add(prefix + "cervical", traceZenith ?? cervical);
          margin.forEach((sample, index) => {
            add(prefix + "gingival-margin-" + index, sample.margin);
            if (sample.shadow) add(prefix + "gingival-shadow-" + index, sample.shadow);
          });
        }
        if (!cervical && portraitOcclusalY === undefined) {
          // Gingiva lit by a ring flash can be as pale as the enamel limit: the enamel run then
          // begins inside the gum, the columns are not read as lying under gingiva and the tooth
          // has no neck. The contacts on both sides still say where the tooth is, so the margin
          // is traced between them, starting from the end of the run or, where the run reaches
          // the edge of the picture, from the level of a neck already found in this arch.
          const ends: number[] = [];
          for (let x = Math.ceil(a.x + 0.17 * (b.x - a.x)); x <= b.x - 0.17 * (b.x - a.x); x++) {
            const end = maxilla ? top[x]! : bottom[x]!;
            if (Number.isFinite(end)) ends.push(end);
          }
          const seedY = ends.length >= Math.max(4, 0.3 * (b.x - a.x)) ? median(ends) : neckLevel;
          if (seedY !== undefined) {
            const crownHeight = Math.abs((incisal?.y ?? commonOcclusal) - seedY);
            const redness = (x: number, y: number) => {
              const i = pixel(x, y);
              return (rgba[i]! - rgba[i + 1]!) / Math.max(45, rgba[i + 1]!);
            };
            // A wet highlight on the gum is as pale as enamel, and the tracer can take its upper
            // rim for the margin. Under the real margin there is only enamel: a sample with gum
            // colour again between it and the body of the crown is not the margin.
            const margin = traceGingivalMargin(rgba, width, height, {
              left: a.x, right: b.x, neck: { x: (a.x + b.x) / 2, y: seedY }, crownHeight, upper: maxilla,
            }).filter(({ margin: m }) => {
              const gum = redness(m.x, m.y - tipSign * 0.06 * crownHeight);
              const body = redness(m.x, m.y + tipSign * 0.3 * crownHeight);
              if (gum - body < 0.08) return false;
              const limit = body + 0.6 * (gum - body);
              for (let d = 0.08 * crownHeight; d <= 0.25 * crownHeight; d++)
                if (redness(m.x, m.y + tipSign * d) > limit) return false;
              return true;
            });
            if (margin.length >= 3) {
              const level = quantile(margin.map((sample) => sample.margin.y), maxilla ? 0.2 : 0.8);
              const near = margin.filter((sample) => Math.abs(sample.margin.y - level) <= Math.max(2, pitch * 0.05));
              add(prefix + "cervical", { x: median(near.map((sample) => sample.margin.x)), y: level });
              margin.forEach((sample, index) => add(prefix + "gingival-margin-" + index, sample.margin));
            }
          }
        }
        for (const mark of marks) if (mark.id.endsWith(prefix + "cervical")) neckLevel = mark.point.y;
        if (incisal) add(prefix + "incisal", incisal);
        if (pos === 3 && incisal) {
          const trace = tips.filter((p) => Math.abs(p.y - incisal.y) < 0.23 * (b.x - a.x));
          const radius = Math.max(2, 0.05 * (b.x - a.x));
          const smooth = trace.flatMap((p) => {
            const neighbors = trace.filter((n) => Math.abs(n.x - p.x) <= radius);
            return neighbors.length >= 3 ? [{ x: p.x, y: median(neighbors.map((n) => n.y)) }] : [];
          });
          if (smooth.length >= 7) {
            const limit = quantile(
              smooth.map((p) => p.y),
              maxilla ? 0.91 : 0.09,
            );
            const plateau = smooth.filter((p) => tipSign * (p.y - limit) >= -1);
            const mid = median(plateau.map((p) => p.x));
            const apex = plateau.reduce((p, q) => (Math.abs(p.x - mid) < Math.abs(q.x - mid) ? p : q));
            const shoulders = [
              smooth.filter((p) => p.x < apex.x - 2 * radius),
              smooth.filter((p) => p.x > apex.x + 2 * radius),
            ];
            if (
              shoulders.every(
                (ps) =>
                  ps.length >= 2 && tipSign * (apex.y - median(ps.map((p) => p.y))) >= Math.max(1, 0.025 * (b.x - a.x)),
              )
            )
              add(prefix + "cusp", apex);
          }
        }
        prior = boundary;
      }
    }
  }
  return portraitOcclusalY === undefined ? marks : [...marks, ...interdentalMarks(rgba, width, height, marks, true)];
}

/** Papilla tips and incisal embrasures between numbered neighbours, read beside their shared contact. */
function interdentalMarks(rgba: Uint8ClampedArray, width: number, height: number, marks: readonly Mark[], portrait: boolean): Mark[] {
  const portraitOcclusalY = portrait ? 0 : undefined;
  const pixel = (x: number, y: number) =>
    (Math.max(0, Math.min(height - 1, Math.round(y))) * width + Math.max(0, Math.min(width - 1, Math.round(x)))) * 4;
  const luma = (x: number, y: number) => {
    const i = pixel(x, y);
    return 0.3 * rgba[i]! + 0.6 * rgba[i + 1]! + 0.1 * rgba[i + 2]!;
  };
  const red = (x: number, y: number) => {
    const i = pixel(x, y);
    return rgba[i]! - rgba[i + 1]!;
  };
  const enamel = (x: number, y: number) => {
    const i = pixel(x, y),
      g = rgba[i + 1]!;
    return rgba[i + 3]! > 240 && g > 56 && rgba[i]! - g < Math.max(27, g * 0.32) && rgba[i + 2]! > 0.45 * g;
  };
  const out: Mark[] = [];
  const source = portraitOcclusalY === undefined ? "retracted" : "portrait",
    prefix = "observed-" + source + "-";
  const identified = new Map(marks.map((m) => [m.id.slice(prefix.length), m.point]));
  for (const row of [
    [16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26],
    [46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36],
  ]) {
    for (let i = 1; i < row.length; i++) {
      const l = row[i - 1]!,
        r = row[i]!,
        sign = l < 30 ? 1 : -1;
      const get = (id: number, k: string) => identified.get("fdi-" + id + "-" + k);
      const seam = get(l, "right"),
        outerL = get(l, "left"),
        outerR = get(r, "right"),
        c1 = get(l, "cervical"),
        c2 = get(r, "cervical");
      if (!seam || !outerL || !outerR || !get(r, "left")) continue;
      const spacing = (outerR.x - outerL.x) / 2;
      if (spacing < 10) continue;
      const tip1 = get(l, "incisal"),
        tip2 = get(r, "incisal");
      const gumY = c1 && c2 ? (c1.y + c2.y) / 2 : undefined,
        edgeY = tip1 && tip2 ? (tip1.y + tip2.y) / 2 : undefined;
      const h = gumY !== undefined && edgeY !== undefined ? Math.abs(edgeY - gumY) : spacing * 1.23;
      const id = prefix + "interdental-" + l + "-" + r + "-";
      for (const tissue of ["papilla", "notch"] as const) {
        const papilla = tissue === "papilla",
          start = papilla ? gumY : edgeY;
        if (start === undefined || (!papilla && portraitOcclusalY === undefined && !maxillaryGap())) continue;
        const step = papilla ? sign : -sign,
          flank = Math.max(3, Math.round(0.2 * spacing));
        const region = Math.max(2, Math.round(0.12 * spacing));
        let lastRun: { x: number; y: number; w: number }[] = [];
        const maximum = Math.max(4, Math.round(h * (papilla ? 0.68 : 0.27)));
        for (let j = 0; j <= maximum; j++) {
          const y = Math.round(start + j * step);
          const misses = () => lastRun.length && Math.abs(lastRun.at(-1)!.y - y) > Math.max(2, 0.045 * spacing);
          if (!enamel(seam.x - flank, y) || !enamel(seam.x + flank, y)) {
            if (misses()) break;
            continue;
          }
          const samples: number[] = [];
          const sideRed = Math.max(red(seam.x - flank, y), red(seam.x + flank, y));
          const sideLight = Math.min(luma(seam.x - flank, y), luma(seam.x + flank, y));
          for (let x = Math.round(seam.x - region); x <= seam.x + region; x++) {
            if (rgba[pixel(x, y) + 3] !== 255) continue;
            const isTissue = papilla
              ? red(x, y) > sideRed + 14 && red(x, y) > 32 && luma(x, y) > 42
              : luma(x, y) < Math.min(112, 0.64 * sideLight) && red(x, y) < 54;
            if (isTissue) samples.push(x);
          }
          if (samples.length >= 2) {
            lastRun.push({ x: median(samples), y, w: samples.length });
          } else if (misses()) break;
        }
        if (lastRun.length >= Math.max(4, 0.065 * h)) {
          const initial = median(lastRun.slice(0, Math.ceil(lastRun.length / 3)).map((p) => p.w));
          const last = lastRun.at(-1)!;
          // Confirm the tip ended in enamel. A dark vertical stain or a continuously open slot is ambiguous.
          if (
            initial >= last.w + Math.max(1, spacing * 0.025) &&
            Math.abs(last.y - (start + step * maximum)) > 2 &&
            Math.abs(last.y - start) > 3
          )
            out.push({ id: id + tissue, point: { x: last.x, y: last.y }, origin: "detected" });
        }
        function maxillaryGap() {
          // An incisal embrasure is visible here only against oral darkness.
          return edgeY !== undefined && luma(seam!.x, edgeY + sign * Math.max(3, spacing * 0.07)) < 105;
        }
      }
    }
  }
  return out;
}

/** Anchor both colours in the same exposure. Gum samples stay apical to a
 * measured margin. Enamel samples use the interior, away from the sulcus. */
export function sampleRetractedGingiva(
  pixels: Uint8ClampedArray, width: number, height: number, marks: readonly Mark[],
): GingivalReference | undefined {
  type Rgb = GingivalReference["gingiva"];
  const gingiva: Rgb[] = [], enamel: Rgb[] = [];
  const canonical = new Map(marks.map((mark) => [mark.id, mark.point]));
  const read = (x: number, y: number) => {
    x = Math.round(x); y = Math.round(y);
    const i = 4 * (y * width + x);
    if (x < 0 || x >= width || y < 0 || y >= height || pixels[i + 3]! < 230) return;
    const [r, g, b] = [pixels[i]! / 255, pixels[i + 1]! / 255, pixels[i + 2]! / 255];
    const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return { rgb: [r, g, b] as const, light, pink: r - g - 0.65 * Math.max(0, g - b) };
  };
  for (const mark of marks) {
    const tooth = /^(observed-retracted-fdi-(?:1|2)\d-)gingival-margin-\d+$/.exec(mark.id)?.[1];
    if (!tooth) continue;
    const end = canonical.get(tooth + "incisal");
    const start = canonical.get(tooth + "cervical");
    if (!start || !end || end.y - start.y < 12) continue;
    const crownHeight = end.y - start.y;
    for (const fraction of [0.035, 0.065, 0.095]) {
      const s = read(mark.point.x, mark.point.y - crownHeight * fraction);
      if (s && s.pink > 0.055 && s.light > 0.12 && s.light < 0.80) gingiva.push(s.rgb);
    }
    for (const fraction of [0.38, 0.58]) {
      const x = mark.point.x * 0.66 + end.x * 0.34;
      const s = read(x, start.y + crownHeight * fraction);
      if (s && s.pink < 0.10 && s.light > 0.38 && s.light < 0.93) enamel.push(s.rgb);
    }
  }
  if (gingiva.length < 12 || enamel.length < 12) return;
  const colour = (samples: readonly Rgb[]): Rgb =>
    [median(samples.map((s) => s[0])), median(samples.map((s) => s[1])), median(samples.map((s) => s[2]))];
  return { gingiva: colour(gingiva), enamel: colour(enamel) };
}

/**
 * The gingival margin of the upper row, read between the outermost teeth the
 * measurement numbered (`traceGumLine`), in the raster the marks are in. A
 * tooth without a measured neck takes its neighbours' level as the place to
 * look around.
 */
export function gumLineOfMarks(rgba: Uint8ClampedArray, width: number, height: number, marks: readonly Mark[]): Point[] | null {
  const at = new Map(marks.map((m) => [m.id, m.point]));
  type Found = { fdi: number; x: number; left: number; right: number; neckY?: number; incisalY?: number };
  const found: Found[] = [];
  for (const fdi of [17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27]) {
    const prefix = "observed-retracted-fdi-" + fdi + "-";
    const a = at.get(prefix + "left"), b = at.get(prefix + "right");
    if (!a || !b || !(b.x - a.x > 6)) continue;
    found.push({ fdi, x: (a.x + b.x) / 2, left: a.x, right: b.x, neckY: at.get(prefix + "cervical")?.y, incisalY: at.get(prefix + "incisal")?.y });
  }
  found.sort((p, q) => p.x - q.x);
  const necks = found.filter((f) => f.neckY !== undefined);
  if (necks.length < 2) return null;
  const heights = necks.filter((f) => f.incisalY !== undefined).map((f) => f.incisalY! - f.neckY!).filter((h) => h > 8);
  // Without a measured edge the crown of a central stands about 1.2 times as tall as it is wide.
  const widest = Math.max(...found.map((f) => f.right - f.left));
  const typical = heights.length ? median(heights) : 1.2 * widest;
  if (!(typical > 8)) return null;
  const seeds: GumLineSeed[] = found.map((f) => {
    const nearest = necks.reduce((p, q) => (Math.abs(q.x - f.x) < Math.abs(p.x - f.x) ? q : p));
    const neckY = f.neckY ?? nearest.neckY!;
    const own = f.incisalY !== undefined ? f.incisalY - neckY : NaN;
    // A canine or premolar seen from the side is shorter than the centrals but not by half.
    const crownHeight = own > 0.5 * typical && own < 1.6 * typical ? own : typical;
    return { x: f.x, left: f.left, right: f.right, neckY, crownHeight };
  });
  const line = traceGumLine(rgba, width, height, seeds)?.points.map((p) => ({ x: p.x, y: p.y })) ?? null;
  // Over the centrals a line that has no papilla between them was not the margin (`mendCentralMargin`).
  const span = (fdi: number) => found.find((f) => f.fdi === fdi);
  const c11 = span(11), c21 = span(21);
  return line && c11 && c21 ? mendCentralMargin(line, c11, c21, span(12), span(22)) : line;
}

/** The longer side, pixels, at which a photograph is read (the reading's own scale). */
const READ_SIZE = 768;

/** The size a photograph of `width` x `height` is read at. */
export function readSize(width: number, height: number): { readonly w: number; readonly h: number } {
  const scale = Math.min(1, READ_SIZE / Math.max(width, height));
  return { w: Math.max(1, Math.round(width * scale)), h: Math.max(1, Math.round(height * scale)) };
}

export function retractedImageObservations(image: HTMLImageElement): RetractedObservations {
  const width = image.naturalWidth,
    height = image.naturalHeight;
  const { w, h } = readSize(width, height);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return { width, height, landmarks: [] };
  ctx.drawImage(image, 0, 0, w, h);
  const pixels = ctx.getImageData(0, 0, w, h).data;
  canvas.width = canvas.height = 0;
  return observationsFromPixels(pixels, w, h, width, height);
}

/**
 * What a retracted photograph shows, read from its pixels at the reading's size (`readSize`): `pixels` are
 * `cw` x `ch` RGBA, the photograph itself `width` x `height`; everything returned is in the photograph's pixels.
 * Pure: it runs in a worker as well (`retractedObservations.worker.ts`).
 */
export function observationsFromPixels(pixels: Uint8ClampedArray, cw: number, ch: number, width: number, height: number): RetractedObservations {
  const canvas = { width: cw, height: ch };
  const marks = measureRetractedDentition(pixels, canvas.width, canvas.height);
  const gingivalReference = sampleRetractedGingiva(pixels, canvas.width, canvas.height, marks);
  const landmarks = marks.map((m) => ({
    ...m,
    point: { x: ((m.point.x + 0.5) * width) / canvas.width, y: ((m.point.y + 0.5) * height) / canvas.height },
  }));
  // The line's points stand at pixel centres already.
  const gumLine = gumLineOfMarks(pixels, canvas.width, canvas.height, marks)
    ?.map((p) => ({ x: (p.x * width) / canvas.width, y: (p.y * height) / canvas.height }));
  const sideOcclusal = readSideOcclusalLines(pixels, canvas.width, canvas.height, marks).map((line) => ({
    ...line, points: line.points.map((p) => ({ x: (p.x * width) / canvas.width, y: (p.y * height) / canvas.height })),
  }));
  // The canines' own outlines, read on the same pixels (the reading's marks are in photo pixels).
  const raster = { data: pixels, width: canvas.width, height: canvas.height, x0: 0, y0: 0, k: canvas.width / width };
  // A canine whose enamel is sound is taken as `ownTeeth.ts` reads it; a stained one, or one the reader left
  // unmarked, by its form (`canineForm.ts`): its surface is no matter for its outline. Only its extent is used: the new
  // canine covers it (`scene/ownCanine.ts`).
  const ownCanines = [13, 23].flatMap((fdi) => {
    const own = ownCanineShape(raster, landmarks, fdi);
    if (own?.verdict.usable) return [own];
    const frame = frameFromMarks(fdi, landmarks) ?? frameFromLateral(fdi, landmarks);
    const form = frame ? readCanineForm(raster, frame, fdi) : null;
    return form ? [form] : own ? [own] : [];
  });
  // The lower row, read on the same pixels and given at pixel centres as the marks are.
  const sx = width / canvas.width, sy = height / canvas.height;
  const lower = readLowerRow(pixels, canvas.width, canvas.height);
  const lowerRow: LowerRowReading | null = lower && {
    margin: lower.margin.map((p) => ({ x: (p.x + 0.5) * sx, y: (p.y + 0.5) * sy })),
    edge: lower.edge.map((p) => ({ x: (p.x + 0.5) * sx, y: (p.y + 0.5) * sy, free: p.free })),
    seams: lower.seams.map((q) => ({ x: (q.x + 0.5) * sx, s: q.s })),
    cover: lower.cover.map((p) => ({ x: (p.x + 0.5) * sx, y: (p.y + 0.5) * sy })),
  };
  return { width, height, landmarks, gingivalReference, ...(gumLine ? { gumLine } : {}), ...(sideOcclusal.length ? { sideOcclusal } : {}), ...(ownCanines.length ? { ownCanines } : {}), ...(lowerRow ? { lowerRow } : {}) };
}
/**
 * The photograph read in a worker, so the page goes on answering meanwhile (the reading takes one to two seconds);
 * on the page itself where a worker cannot draw a picture.
 */
export async function detectRetractedObservations(file: Blob, signal?: AbortSignal): Promise<RetractedObservations> {
  signal?.throwIfAborted();
  if (typeof Worker !== "undefined" && typeof OffscreenCanvas !== "undefined") {
    const worker = new Worker(new URL("./retractedObservations.worker.ts", import.meta.url), { type: "module" });
    try {
      const read = await new Promise<RetractedObservations | null>((resolve, reject) => {
        const abort = () => reject(signal?.reason);
        signal?.addEventListener("abort", abort, { once: true });
        const finish = (result: RetractedObservations | null) => { signal?.removeEventListener("abort", abort); resolve(result); };
        worker.onmessage = (event: MessageEvent<RetractedObservations | null>) => finish(event.data);
        worker.onerror = worker.onmessageerror = () => finish(null);
        worker.postMessage(file);
      });
      if (read) return read;
    } finally {
      worker.terminate();
    }
  }
  return detectOnPage(file, signal);
}

async function detectOnPage(file: Blob, signal?: AbortSignal): Promise<RetractedObservations> {
  const image = new Image(),
    url = URL.createObjectURL(file);
  try {
    signal?.throwIfAborted();
    image.src = url;
    await image.decode();
    signal?.throwIfAborted();
    return retractedImageObservations(image);
  } finally {
    URL.revokeObjectURL(url);
  }
}
