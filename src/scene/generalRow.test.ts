import { describe, expect, it } from "vitest";
import type { Point } from "../core/view";
import type { MeasuredTooth } from "../arch/placeRow";
import { EXPECTED_WIDTH_RATIO } from "./fitPairedCrowns";
import { generalRowAnchors, rowPlacesFromReading, type RowReading } from "./generalRow";
import { LATERAL_EDGE_STEP } from "./placeRow";

const RATIO = EXPECTED_WIDTH_RATIO.upper;
const UNIT = 90, MID = 500, EDGE = 400, NECK = EDGE - UNIT / 0.8;

/** A regular row as a photograph would measure it: a central 90 px wide, edges at 400, necks at the centrals' level. */
function regular(change: (fdi: number, tooth: { l: Point; r: Point; neck: Point; edge: Point }) => Partial<MeasuredTooth> | null = () => ({})): Map<number, MeasuredTooth> {
  const teeth = new Map<number, MeasuredTooth>();
  for (const q of [1, 2]) {
    const sign = q === 1 ? -1 : 1;
    let start = 0;
    for (let pos = 1; pos <= 4; pos++) {
      const w = RATIO[pos - 1]! * UNIT, a = MID + sign * start, b = MID + sign * (start + w);
      const rise = pos === 1 ? 0 : pos === 2 ? 5 : pos === 3 ? 2 : 14;
      const tooth = { l: { x: Math.min(a, b), y: EDGE - 50 }, r: { x: Math.max(a, b), y: EDGE - 50 }, neck: { x: (a + b) / 2, y: NECK + (pos === 2 ? 8 : 0) }, edge: { x: (a + b) / 2, y: EDGE - rise } };
      const changed = change(q * 10 + pos, tooth);
      if (changed) teeth.set(q * 10 + pos, { ...tooth, ...changed });
      start += w;
    }
  }
  return teeth;
}
const reading = (teeth: Map<number, MeasuredTooth>, gum: number | null = NECK): RowReading => ({ teeth, seam: { x: MID, y: EDGE - 50 }, gumZenith: () => gum });
const widthOf = (a: readonly Point[]) => Math.abs(a[3]!.x - a[2]!.x);

describe("an ideal row on what a retracted photograph gives", () => {
  it("stands on the midline, the centrals' edge and the canines' tips, in the proportions of a proposed row", () => {
    const anchors = generalRowAnchors(reading(regular()))!;
    const c = anchors.get(11)!, d = anchors.get(21)!;
    expect(c[3].x).toBeCloseTo(MID, 3);
    expect(d[2].x).toBeCloseTo(MID, 3);
    expect(c[1].y).toBeCloseTo(EDGE, 0);
    expect(widthOf(c)).toBeCloseTo(UNIT, 0);
    expect(widthOf(anchors.get(12)!) / widthOf(c)).toBeCloseTo(RATIO[1], 2);
    expect(widthOf(anchors.get(13)!) / widthOf(c)).toBeCloseTo(RATIO[2], 2);
    // The two sides are mirror images.
    for (const pos of [1, 2, 3, 4, 5]) {
      const r = anchors.get(10 + pos)!, l = anchors.get(20 + pos)!;
      expect(MID - r[1].x).toBeCloseTo(l[1].x - MID, 3);
      expect(r[1].y).toBeCloseTo(l[1].y, 3);
      expect(r[0].y).toBeCloseTo(l[0].y, 3);
    }
    // The centrals reach from their edge to the gum.
    expect(c[0].y).toBeCloseTo(NECK, 0);
  });

  it("is not a tracing: one narrow, short or tilted tooth leaves the row as it was", () => {
    const ideal = generalRowAnchors(reading(regular()))!;
    // The person's 12 is a peg: half as wide and short; 21 is worn by a fifth of its length; 22 is read tilted.
    const crooked = generalRowAnchors(reading(regular((fdi, t) => {
      if (fdi === 12) return { l: { x: t.l.x + 0.5 * (t.r.x - t.l.x), y: t.l.y }, edge: { x: t.edge.x, y: t.edge.y - 30 } };
      if (fdi === 21) return { edge: { x: t.edge.x, y: t.edge.y - 22 } };
      if (fdi === 22) return { edge: { x: t.edge.x + 12, y: t.edge.y - 9 } };
      return {};
    })))!;
    for (const fdi of [13, 12, 11, 21, 22, 23]) {
      const a = ideal.get(fdi)!, b = crooked.get(fdi)!;
      for (let i = 0; i < 4; i++) {
        expect(Math.abs(a[i]!.x - b[i]!.x)).toBeLessThan(0.04 * UNIT);
        expect(Math.abs(a[i]!.y - b[i]!.y)).toBeLessThan(0.04 * UNIT);
      }
      // And each tooth keeps the width of its place in the row.
      expect(widthOf(b) / widthOf(crooked.get(11)!)).toBeCloseTo(RATIO[(fdi % 10) - 1]!, 2);
    }
  });

  it("covers the person's own teeth: the lower central edge sets the level; a longer lateral stays shorter than the centrals", () => {
    const anchors = generalRowAnchors(reading(regular((fdi, t) => (fdi === 11 ? { edge: { x: t.edge.x, y: EDGE + 9 } } : fdi === 22 ? { edge: { x: t.edge.x, y: EDGE + 6 } } : {}))))!;
    expect(anchors.get(11)![1].y).toBeGreaterThan(EDGE + 8);
    expect(anchors.get(21)![1].y).toBeGreaterThan(EDGE + 8);
    // The person's 22 ends nearly level with the centrals: the new one keeps its own step above their edge.
    const length = anchors.get(11)![1].y - anchors.get(11)![0].y, central = anchors.get(21)![1].y;
    for (const fdi of [12, 22]) expect(central - anchors.get(fdi)![1].y, `${fdi}`).toBeGreaterThan((LATERAL_EDGE_STEP - 0.01) * length);
    // Its twin is as long (the two differ only by the tilt the chipped central gives the row).
    expect(Math.abs(anchors.get(12)![1].y - anchors.get(22)![1].y)).toBeLessThan(1.5);
  });

  it("lengthens a pair of laterals that the smile's arc puts high to cover a longer own lateral, no lower than its step above the centrals", () => {
    // Canine tips read high lift the laterals' edges on the arc well above the centrals'.
    const high = (fdi: number, t: { edge: Point }) => (fdi % 10 === 3 ? { edge: { x: t.edge.x, y: EDGE - 40 } } : null);
    const short = (fdi: number, t: { edge: Point }) => (fdi % 10 === 2 ? { edge: { x: t.edge.x, y: EDGE - 30 } } : null);
    const ideal = generalRowAnchors(reading(regular((fdi, t) => high(fdi, t) ?? short(fdi, t) ?? {})))!;
    const long = generalRowAnchors(reading(regular((fdi, t) => high(fdi, t) ?? (fdi === 22 ? { edge: { x: t.edge.x, y: EDGE - 2 } } : short(fdi, t) ?? {}))))!;
    const length = ideal.get(11)![1].y - ideal.get(11)![0].y, central = ideal.get(11)![1].y;
    expect(central - ideal.get(22)![1].y).toBeGreaterThan(0.12 * length);
    for (const fdi of [12, 22]) expect(long.get(fdi)![1].y, `${fdi}`).toBeGreaterThan(ideal.get(fdi)![1].y + 0.04 * length);
    // The long 22 tilts the row a little (the pairs of edges give its direction): the two sides together, its tilt cancelled.
    const mean = (a: number, b: number) => (long.get(a)![1].y + long.get(b)![1].y) / 2;
    expect((mean(11, 21) - mean(12, 22)) / length).toBeGreaterThan(LATERAL_EDGE_STEP - 0.01);
    expect((mean(11, 21) - mean(12, 22)) / length).toBeLessThan(LATERAL_EDGE_STEP + 0.015);
  });

  it("covers a wider or longer canine of the person's with its own crown: the distal side out to its contact, the tip down to its cusp, a measure at most", () => {
    // The person's 13 reaches far distally (photo left) and its cusp hangs low: the new canine covers it (an old tooth
    // showing round a new one reads as a double image), within a measure.
    const own = regular((fdi, t) => {
      const w = t.r.x - t.l.x;
      if (fdi === 13) return { l: { x: t.l.x - 0.3 * w, y: t.l.y }, edge: { x: t.edge.x, y: t.edge.y + 12 } };
      if (fdi === 14) return { r: { x: t.r.x - 0.3 * w, y: t.r.y } };
      return {};
    });
    const a = generalRowAnchors(reading(own))!;
    // Out past the person's contact (a tenth of its width beyond), never short of it.
    expect(a.get(13)![2].x).toBeLessThanOrEqual(own.get(13)!.l.x + 1e-6);
    expect(a.get(13)![1].y).toBeGreaterThanOrEqual(own.get(13)!.edge!.y - 1);
    // The premolar behind stands beyond the canine, not under it; the other side keeps the row's proportion.
    expect(a.get(14)![3].x).toBeLessThanOrEqual(a.get(13)![2].x + 0.05);
    expect(widthOf(a.get(23)!) / widthOf(a.get(21)!)).toBeCloseTo(RATIO[2]!, 2);
    // A contact read far beyond a canine's width is a misreading: no more than CANINE_FULLER (its own width) wider.
    const far = generalRowAnchors(reading(regular((fdi, t) => (fdi === 13 ? { l: { x: t.l.x - 2 * (t.r.x - t.l.x), y: t.l.y } } : {}))))!;
    expect(widthOf(far.get(13)!)).toBeLessThanOrEqual(2.01 * RATIO[2]! * widthOf(far.get(11)!));
    // Tips read high do not make the canines squat: each is at least nearly as long as a central.
    const high = generalRowAnchors(reading(regular((fdi, t) => (fdi % 10 === 3 ? { edge: { x: t.edge.x, y: t.edge.y - 40 } } : {}))))!;
    const length = (x: readonly Point[]) => x[1]!.y - x[0]!.y;
    for (const fdi of [13, 23]) expect(length(high.get(fdi)!) / length(high.get(11)!)).toBeGreaterThan(0.87);
  });

  it("leaves the canines' tips where they were read when worn centrals are given back their length", () => {
    // The gum read low over the centrals: they are worn, and the row gives them length back at the edge.
    const worn = generalRowAnchors({ ...reading(regular()), gumZenith: (x0, x1) => (x1 < MID - 1.2 * UNIT || x0 > MID + 1.2 * UNIT ? NECK : NECK + 40) })!;
    const whole = generalRowAnchors(reading(regular()))!;
    expect(worn.get(11)![1].y).toBeGreaterThan(EDGE + 3);
    // The canines stand at the level their tips were read at, as on the unworn row.
    expect(worn.get(13)![1].y).toBeCloseTo(whole.get(13)![1].y, 0);
    expect(worn.get(23)![1].y).toBeCloseTo(whole.get(23)![1].y, 0);
  });

  it("keeps a central's proportions when the gum is read far off, and its ideal ones when it is not read", () => {
    const tall = generalRowAnchors(reading(regular(), NECK - 80))!.get(11)!;
    expect(widthOf(tall) / (tall[1].y - tall[0].y)).toBeGreaterThan(0.59);
    const squat = generalRowAnchors(reading(regular(), NECK + 60))!.get(11)!;
    expect(widthOf(squat) / (squat[1].y - squat[0].y)).toBeLessThan(1.01);
    const unread = generalRowAnchors({ teeth: regular((_fdi, _t) => ({ neck: undefined })), seam: { x: MID, y: EDGE } })!.get(11)!;
    expect(widthOf(unread) / (unread[1].y - unread[0].y)).toBeCloseTo(0.8, 2);
  });

  it("takes the size of a side from the middle of what its seams say, and holds the two sides together", () => {
    // The 13 of this photograph is read a third of a tooth too far out: one seam of four.
    const one = rowPlacesFromReading(reading(regular((fdi, t) => (fdi === 13 ? { l: { x: t.l.x - 30, y: t.l.y } } : {}))))!;
    // (The side reaches towards a canine read further out, to cover it, by a tenth at most.)
    expect(MID - one.presses.right.x).toBeLessThan((one.presses.left.x - MID) * 1.13);
    // A whole side read wide (a turned head, or a misreading): the sides differ, but not by more than an eighth.
    const side = rowPlacesFromReading(reading(regular((fdi, t) => (fdi > 20 ? { l: { x: MID + (t.l.x - MID) * 1.4, y: t.l.y }, r: { x: MID + (t.r.x - MID) * 1.4, y: t.r.y }, edge: { x: MID + (t.edge.x - MID) * 1.4, y: t.edge.y } } : {}))))!;
    const ratio = (side.presses.left.x - MID) / (MID - side.presses.right.x);
    expect(ratio).toBeGreaterThan(1.05);
    expect(ratio).toBeLessThan(1.14);
  });

  it("follows the photograph's own tilt, as the pairs of the two sides give it", () => {
    const turn = (p: Point): Point => { const a = 0.07, dx = p.x - MID, dy = p.y - EDGE; return { x: MID + dx * Math.cos(a) - dy * Math.sin(a), y: EDGE + dx * Math.sin(a) + dy * Math.cos(a) }; };
    const places = rowPlacesFromReading({ teeth: regular((_fdi, t) => ({ l: turn(t.l), r: turn(t.r), neck: turn(t.neck), edge: turn(t.edge) })), seam: turn({ x: MID, y: EDGE }) })!;
    expect(Math.atan2(places.across.y, places.across.x)).toBeCloseTo(0.07, 2);
  });

  it("reads no row without the centrals' edge, a midline or a size", () => {
    expect(generalRowAnchors({ teeth: new Map() })).toBeNull();
    expect(generalRowAnchors(reading(regular((fdi) => (fdi % 10 <= 2 ? null : {}))))).toBeNull();
    expect(generalRowAnchors(reading(regular((fdi, t) => (fdi % 10 <= 2 ? { edge: undefined, l: t.l } : {}))))).toBeNull();
  });

  it("stands a standard row where the reading gives none: never nothing, on any photograph", () => {
    const photo = { width: 1000, height: 700 };
    // Nothing read at all: in the photograph's middle, a little below it, in the size such a photograph frames.
    const blank = generalRowAnchors({ teeth: new Map() }, photo)!;
    expect(blank).not.toBeNull();
    for (let pos = 1; pos <= 3; pos++) expect(blank.has(10 + pos) && blank.has(20 + pos)).toBe(true);
    expect(blank.get(11)![3].x).toBeCloseTo(500, 3);
    expect(blank.get(11)![1].y).toBeGreaterThan(350);
    expect(widthOf(blank.get(11)!)).toBeGreaterThan(0.08 * photo.width);
    expect(widthOf(blank.get(11)!)).toBeLessThan(0.14 * photo.width);
    // Only the canines and the laterals read, no edge of a central nor a seam: the row stands where they say, in their size.
    const sides = regular((fdi) => (fdi % 10 === 1 || fdi % 10 === 2 ? null : {}));
    const row = generalRowAnchors({ teeth: sides }, photo)!;
    expect(row.get(11)![3].x).toBeCloseTo(MID, -1);
    expect(widthOf(row.get(11)!)).toBeCloseTo(UNIT, -1);
    expect(Math.abs(row.get(13)![1].y - sides.get(13)!.edge!.y)).toBeLessThan(0.1 * UNIT);
  });

  it("takes the level from the laterals where the centrals' edge is hidden", () => {
    const anchors = generalRowAnchors(reading(regular((fdi, t) => (fdi % 10 === 1 ? { edge: undefined, l: t.l } : {}))))!;
    // The laterals' edges stand 5 px above the centrals' in this row; the norm gives back about that.
    expect(Math.abs(anchors.get(11)![1].y - EDGE)).toBeLessThan(4);
  });
});
