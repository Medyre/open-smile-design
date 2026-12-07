import { describe, expect, it } from "vitest";
import type { LowerRowReading } from "../face/lowerRow";
import { CONTACT_LAP, LOWER_WIDTH_RATIO, lowerRowAnchors } from "./lowerRow";

const photo = { width: 1000, height: 700 };
const LOWER = [31, 32, 33, 34, 35, 36, 37, 41, 42, 43, 44, 45, 46, 47];

/** A reading of an even lower row: centrals `unit` wide about `mid`, necks at `neck`, an open mouth with edges at `edge`. */
function reading(mid: number, unit: number, neck: number, edge: number | null, cover: number | null = null): LowerRowReading {
  const contacts = [0];
  for (const r of LOWER_WIDTH_RATIO.slice(0, 4)) contacts.push(contacts.at(-1)! + r * unit);
  const seams = [...contacts.slice(1).map((d) => mid - d).reverse(), ...contacts.map((d) => mid + d)].map((x) => ({ x, s: 0.8 }));
  const x0 = Math.round(seams[0]!.x), x1 = Math.round(seams.at(-1)!.x);
  const margin = [], edges = [];
  for (let x = x0; x <= x1; x++) {
    margin.push({ x, y: neck });
    edges.push({ x, y: edge ?? neck - 60, free: edge !== null });
  }
  return { margin, edge: edges, seams, cover: cover === null ? [] : Array.from({ length: photo.width }, (_, x) => ({ x, y: cover })) };
}

const box = (a: readonly { x: number; y: number }[]) => ({ neck: a[0]!.y, edge: a[1]!.y, left: a[2]!.x, right: a[3]!.x });

describe("the first row of the lower teeth", () => {
  it("stands on what was read: the midline at the contact, a central as wide as the contacts say, necks on the gum, edges at the free edge", () => {
    const row = lowerRowAnchors(reading(520, 60, 480, 380), { upper: { x: 505, unit: 95, edgeY: 370 }, photo });
    expect([...row.keys()].sort()).toEqual(LOWER);
    const c41 = box(row.get(41)!), c31 = box(row.get(31)!), c42 = box(row.get(42)!), c33 = box(row.get(33)!);
    // Quadrant 4 is the photograph's left; the two centrals meet at the contact read nearest the upper midline.
    // Each crown reaches a little over its place, so neighbours lap into a contact (`CONTACT_LAP`).
    const lap = CONTACT_LAP * 60;
    expect(c41.right).toBeCloseTo(520 + lap, 0);
    expect(c31.left).toBeCloseTo(520 - lap, 0);
    expect(c41.right - c41.left).toBeCloseTo(60 + 2 * lap, 0);
    expect(c42.right - c41.left).toBeCloseTo(2 * lap, 1);
    expect(c42.right - c42.left).toBeCloseTo(60 * LOWER_WIDTH_RATIO[1] + 2 * lap, 0);
    expect(c33.left - c31.left).toBeCloseTo(60 * (LOWER_WIDTH_RATIO[0] + LOWER_WIDTH_RATIO[1]), 0);
    // The neck is the lower end of a lower crown, on the gum; the edge is the person's own free edge.
    expect(c41.neck).toBeCloseTo(480, 0);
    expect(c41.edge).toBeCloseTo(380, 0);
    expect(c41.edge).toBeLessThan(c41.neck);
  });

  it("goes behind the upper teeth of a closed mouth: its edge above theirs, by a part of the crown", () => {
    const row = lowerRowAnchors(reading(500, 60, 480, null, 400), { upper: { x: 500, unit: 95, edgeY: 400 }, photo });
    const c41 = box(row.get(41)!);
    expect(c41.neck).toBeCloseTo(480, 0);
    expect(c41.edge).toBeLessThan(400);
    expect(c41.edge).toBeGreaterThan(400 - 0.5 * (c41.neck - c41.edge));
  });

  it("keeps a central within what a lower central is beside the upper one", () => {
    // Contacts read twice as far apart as a lower incisor is wide (every second one missed).
    const row = lowerRowAnchors(reading(500, 130, 480, 380), { upper: { x: 500, unit: 100 }, photo });
    const c41 = box(row.get(41)!);
    expect(c41.right - c41.left).toBeLessThanOrEqual(86 + 1e-6);
  });

  it("answers with a whole row where nothing of the lower row was read", () => {
    // Under the upper row when there is one.
    const under = lowerRowAnchors(null, { upper: { x: 480, unit: 100, edgeY: 300 }, photo });
    expect([...under.keys()].sort()).toEqual(LOWER);
    const u41 = box(under.get(41)!), u31 = box(under.get(31)!);
    expect((u41.right + u31.left) / 2).toBeCloseTo(480, 6);
    expect(u41.right - u31.left).toBeCloseTo(2 * CONTACT_LAP * 63, 0);
    expect(u41.right - u41.left).toBeCloseTo(63 * (1 + 2 * CONTACT_LAP), 0);
    expect(u41.edge).toBeLessThan(300);
    expect(u41.neck).toBeGreaterThan(300);
    // And in the photograph's lower middle when there is none.
    const alone = lowerRowAnchors(undefined, { photo });
    const a41 = box(alone.get(41)!), a31 = box(alone.get(31)!);
    expect((a41.right + a31.left) / 2).toBeCloseTo(500, 6);
    expect(a41.neck).toBeGreaterThan(0.62 * photo.height);
    expect(a41.neck).toBeLessThan(photo.height);
    for (const fdi of LOWER) { const b = box(alone.get(fdi)!); expect(b.right - b.left, String(fdi)).toBeGreaterThan(10); expect(b.neck - b.edge, String(fdi)).toBeGreaterThan(10); }
  });

  it("stands the two centrals on the lower of the two gums read under them, and ends at the old edge of a tooth longer than a crown can be", () => {
    // The gum under 41 (the photograph's left of the contact at 500) stands 12 px lower: a recession.
    const receded = reading(500, 60, 480, 380);
    const withStep = { ...receded, margin: receded.margin.map((p) => (p.x > 440 && p.x < 500 ? { x: p.x, y: 492 } : p)) };
    const row = lowerRowAnchors(withStep, { upper: { x: 500, unit: 95 }, photo });
    expect(box(row.get(41)!).neck).toBeCloseTo(492, 0);
    expect(box(row.get(31)!).neck).toBeCloseTo(492, 0);
    // An edge read far above the necks: the crown is as long as a lower central may be, and ends at that edge.
    const long = lowerRowAnchors(reading(500, 60, 480, 300), { upper: { x: 500, unit: 95 }, photo });
    const c = box(long.get(41)!);
    expect(c.edge).toBeCloseTo(300, 0);
    expect(c.neck).toBeLessThan(470);
    expect(c.neck - c.edge).toBeGreaterThan(1.5 * 60);
  });

  it("is the same row mirrored for a mirrored reading", () => {
    const a = lowerRowAnchors(reading(500, 60, 480, 380), { upper: { x: 500, unit: 95 }, photo });
    for (const k of [1, 2, 3, 4]) {
      const r = box(a.get(40 + k)!), l = box(a.get(30 + k)!);
      expect(500 - r.left).toBeCloseTo(l.right - 500, 6);
      expect(r.neck).toBeCloseTo(l.neck, 6);
      expect(r.edge).toBeCloseTo(l.edge, 6);
    }
  });
});
