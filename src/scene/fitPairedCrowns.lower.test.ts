import { beforeAll, describe, expect, it } from "vitest";
import { setTreatmentScope } from "../app/treatmentScope";
import type { Point, ViewPlan } from "../core/view";
import type { LowerRowReading } from "../face/lowerRow";
import { loadNaturalLibraryFromBuffers, resetNaturalLibraryCache, setActiveNaturalSet, type NaturalLibraryMetadata } from "../library";
import { generatesCrown, LAYOUT } from "./crownShape";
import { shapePointsOf } from "./crownSkeleton";
import { toothTiltDeg } from "./edit";
import { fitPairedCrowns } from "./fitPairedCrowns";
import { LOWER_WIDTH_RATIO } from "./lowerRow";
import { crownsForRetractedPhoto, projectPairedDesign, type PairedPhoto } from "./pairedDesign";
import { proposeDemoPlan } from "./propose";
import { mesialSign, toothFrame } from "./teeth2d";

type ReadFile = (url: URL, encoding?: "utf8") => string & Uint8Array;

beforeAll(async () => {
  // The module's own scanned crowns, read from its public folder (Node's reader, without Node's types in this browser project).
  const fsModule = "node:fs";
  const readFileSync = ((await import(/* @vite-ignore */ fsModule)) as { readFileSync: ReadFile }).readFileSync;
  resetNaturalLibraryCache();
  const dir = new URL("../../public/libraries/natural/", import.meta.url);
  const meta = JSON.parse(readFileSync(new URL("library.json", dir), "utf8")) as NaturalLibraryMetadata;
  const stls: Record<number, ArrayBuffer> = {};
  for (const fdi of [21, 22, 23, 31, 32, 33, 34, 35]) {
    const bytes = readFileSync(new URL(meta.teeth[String(fdi)]!.file, dir)) as Uint8Array;
    stls[fdi] = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  }
  loadNaturalLibraryFromBuffers(meta, stls);
  setActiveNaturalSet("natural");
});

const photo = { url: "", name: "synthetic", widthPx: 1600, heightPx: 900 };
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const;

/** A lower row as the photograph's reading gives it: centrals 70 px wide about x 810, necks at y 640, an open mouth with edges at 520. */
function lowerReading(open = true): LowerRowReading {
  const unit = 70, mid = 810, contacts = [0];
  for (const r of LOWER_WIDTH_RATIO.slice(0, 4)) contacts.push(contacts.at(-1)! + r * unit);
  const seams = [...contacts.slice(1).map((d) => mid - d).reverse(), ...contacts.map((d) => mid + d)].map((x) => ({ x, s: 0.8 }));
  const margin: Point[] = [], edge: (Point & { free: boolean })[] = [];
  for (let x = Math.round(seams[0]!.x); x <= seams.at(-1)!.x; x++) { margin.push({ x, y: 640 }); edge.push({ x, y: 520, free: open }); }
  return { margin, edge, seams, cover: open ? [] : Array.from({ length: photo.widthPx }, (_, x) => ({ x, y: 545 })) };
}

/** A retracted photograph alone: the upper centrals read (their contact at x 800, 110 px wide, edges at y 500), and the lower row. */
function pair(lowerRow: LowerRowReading | undefined): PairedPhoto {
  const observations = [
    ["fdi-11-left", 690, 420], ["fdi-11-right", 800, 420], ["fdi-11-incisal", 745, 500], ["fdi-11-cervical", 745, 330],
    ["fdi-21-left", 800, 420], ["fdi-21-right", 910, 420], ["fdi-21-incisal", 855, 500], ["fdi-21-cervical", 855, 330],
    ["upper-seam", 800, 420],
  ].map(([id, x, y]) => ({ id: `observed-retracted-${id}`, point: { x: x as number, y: y as number }, origin: "detected" as const }));
  return { assetId: "synthetic", photo, upper: IDENTITY, lower: IDENTITY, observations, manual: [], alone: true, ...(lowerRow ? { lowerRow } : {}) } as unknown as PairedPhoto;
}

const design = (fdis: readonly number[], p: PairedPhoto): ViewPlan =>
  fitPairedCrowns(setTreatmentScope({ ...proposeDemoPlan(p.photo), mouthOpening: [] }, fdis, true), p);
const box = (plan: ViewPlan, fdi: number) => {
  const o = plan.teeth.find((t) => t.fdi === fdi)!.outline, xs = o.map((q) => q.x), ys = o.map((q) => q.y);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
};
const FRONT = [43, 42, 41, 31, 32, 33];

describe("the lower teeth of a first design on a retracted photograph alone", () => {
  it("are designed as the upper ones are: every lower tooth is a generated crown", () => {
    expect([31, 32, 33, 34, 35, 36, 37, 41, 42, 43, 44, 45, 46, 47].every(generatesCrown)).toBe(true);
  });

  it("stand at once, with no place pressed, on the row the photograph shows", () => {
    const plan = design(FRONT, pair(lowerReading()));
    const drawn = crownsForRetractedPhoto(projectPairedDesign(plan, pair(lowerReading())));
    expect(drawn.map((t) => t.fdi).sort()).toEqual([...FRONT].sort());
    for (const fdi of FRONT) {
      const tooth = plan.teeth.find((t) => t.fdi === fdi)!;
      // A generated crown: its outline in the generated layout, with a form of the library and its shape points.
      expect(tooth.outline.length, String(fdi)).toBe(LAYOUT.count);
      expect(tooth.form, String(fdi)).toBeDefined();
      if (fdi % 10 <= 2) expect(shapePointsOf(tooth), String(fdi)).not.toBeNull();
      // It stands on its neck: the zenith is its lowest point, the edge above it, the tooth upright.
      const f = toothFrame(tooth.outline), b = box(plan, fdi);
      expect(f.u.y, String(fdi)).toBeLessThan(-0.95);
      expect(Math.abs(f.zenith.y - b.bottom), String(fdi)).toBeLessThan(0.03 * (b.bottom - b.top));
      expect(Math.abs(toothTiltDeg(f, { x: 0, y: 1 })), String(fdi)).toBeLessThan(6);
    }
    // The centrals meet at the contact read nearest the upper midline, and are as wide as the contacts say.
    expect(box(plan, 41).right).toBeCloseTo(810, -1);
    expect(box(plan, 31).left).toBeCloseTo(810, -1);
    expect(box(plan, 41).right - box(plan, 41).left).toBeGreaterThan(62);
    expect(box(plan, 41).right - box(plan, 41).left).toBeLessThan(78);
    // Quadrant 4 on the photograph's left, in order outward; necks on the gum, edges at the free edge.
    expect(box(plan, 43).left).toBeLessThan(box(plan, 42).left);
    expect(box(plan, 42).left).toBeLessThan(box(plan, 41).left);
    expect(box(plan, 33).right).toBeGreaterThan(box(plan, 32).right);
    for (const fdi of [41, 31]) {
      expect(Math.abs(box(plan, fdi).bottom - 640), String(fdi)).toBeLessThan(8);
      expect(Math.abs(box(plan, fdi).top - 520), String(fdi)).toBeLessThan(8);
    }
    // The two sides are mirror images about the lower midline.
    for (const k of [1, 2, 3]) {
      expect(810 - box(plan, 40 + k).left).toBeCloseTo(box(plan, 30 + k).right - 810, 0);
      expect(box(plan, 40 + k).top).toBeCloseTo(box(plan, 30 + k).top, 0);
    }
    // The mesial side of each is towards the midline (the frame's own sense, `mesialSign`).
    for (const fdi of FRONT) {
      const f = toothFrame(plan.teeth.find((t) => t.fdi === fdi)!.outline);
      expect(Math.sign(mesialSign(fdi) * f.v.x), String(fdi)).toBe(fdi > 40 ? 1 : -1);
    }
  });

  it("allows room for a rounded upper edge only above an observed opening, and by at most a quarter of the room", () => {
    const open = lowerReading();
    const two = [11, 21] as const;
    const original = design(two, pair(undefined));
    const withSpace = design(two, pair(open));
    const closed = design(two, pair(lowerReading(false)));
    const oneSide = design(two, pair({ ...open, edge: open.edge.map(p => ({ ...p, free: p.x < 800 })) }));
    const touching = design(two, pair({ ...open, edge: open.edge.map(p => ({ ...p, y: 500 })) }));
    for (const fdi of two) {
      const base = box(original, fdi), extended = box(withSpace, fdi);
      expect(extended.bottom - base.bottom).toBeGreaterThan(1);
      expect(extended.bottom - base.bottom).toBeLessThanOrEqual(5.1);
      expect(extended.top).toBeCloseTo(base.top, 0);
      for (const other of [closed, oneSide, touching]) {
        expect(box(other, fdi)).toEqual(base);
      }
    }
  });

  it("stand with the upper row in one design, the upper row as it is without them", () => {
    const upper = [13, 12, 11, 21, 22, 23];
    const both = design([...upper, ...FRONT], pair(lowerReading(false)));
    const alone = design(upper, pair(lowerReading(false)));
    for (const fdi of upper) expect(both.teeth.find((t) => t.fdi === fdi)!.outline, String(fdi)).toEqual(alone.teeth.find((t) => t.fdi === fdi)!.outline);
    for (const fdi of FRONT) expect(both.teeth.find((t) => t.fdi === fdi)?.outline.length, String(fdi)).toBe(LAYOUT.count);
    // A closed mouth: the lower edge goes behind the upper teeth's edge (read at y 545), not above the upper necks.
    expect(box(both, 41).top).toBeLessThan(545);
    expect(box(both, 41).top).toBeGreaterThan(420);
  });

  it("stand under the upper row where the photograph showed nothing of the lower one", () => {
    const plan = design(FRONT, pair(undefined));
    for (const fdi of FRONT) expect(plan.teeth.find((t) => t.fdi === fdi)?.outline.length, String(fdi)).toBe(LAYOUT.count);
    // Under the upper centrals' contact, a lower central a share of the upper one's width.
    expect(box(plan, 41).right).toBeCloseTo(800, -1);
    const width = box(plan, 41).right - box(plan, 41).left;
    expect(width).toBeGreaterThan(0.5 * 110);
    expect(width).toBeLessThan(0.8 * 110);
    expect(box(plan, 41).bottom).toBeGreaterThan(500);
  });

  it("go behind the canines too when asked: the lower premolars stand in the row", () => {
    const fdis = [45, 44, ...FRONT, 34, 35];
    const plan = design(fdis, pair(lowerReading()));
    for (const fdi of fdis) expect(plan.teeth.find((t) => t.fdi === fdi)?.outline.length, String(fdi)).toBe(LAYOUT.count);
    expect(box(plan, 44).right).toBeLessThanOrEqual(box(plan, 43).right);
    expect(box(plan, 45).left).toBeLessThan(box(plan, 44).left);
    expect(box(plan, 35).right).toBeGreaterThan(box(plan, 34).right);
  });
});
