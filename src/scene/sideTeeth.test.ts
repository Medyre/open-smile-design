import { beforeAll, describe, expect, it } from "vitest";
import { loadNaturalLibraryFromBuffers, resetNaturalLibraryCache, setActiveNaturalSet, type NaturalLibraryMetadata } from "../library";
import { setTreatmentScope } from "../app/treatmentScope";
import { MEAN_ARCH } from "../arch/archForm";
import type { ArchCamera } from "../arch/camera";
import { layArch, seeArch } from "../arch/seeArch";
import type { Point, ViewPlan } from "../core/view";
import { LAYOUT } from "./crownShape";
import { toothJoints } from "./joints";
import { toothFrame } from "./teeth2d";
import { fitPairedCrowns } from "./fitPairedCrowns";
import type { PairedPhoto } from "./pairedDesign";
import { proposeDemoPlan } from "./propose";

/**
 * A row as a frontal retracted photograph gives it, made from the mean arch seen by a camera: every upper
 * tooth 5–5 with its contacts, its neck and its edge or cusp, the contact of the centrals. No real photograph.
 */
const ROW = [15, 14, 13, 12, 11, 21, 22, 23, 24, 25];
const DEG = Math.PI / 180;
const camera: ArchCamera = { pxPerMm: 16, distanceMm: 340, yaw: 0, pitch: 4 * DEG, roll: 0, cx: 800, cy: 450 };

function reading(move: (fdi: number, key: string, p: Point) => Point | null = (_f, _k, p) => p): PairedPhoto {
  const seen = seeArch(layArch(MEAN_ARCH, { lastPosition: 6 }), camera);
  const observations: { id: string; point: Point; origin: "detected" }[] = [];
  const put = (fdi: number, key: string, p: Point) => { const q = move(fdi, key, p); if (q) observations.push({ id: `observed-retracted-fdi-${fdi}-${key}`, point: q, origin: "detected" }); };
  for (const fdi of ROW) {
    const t = seen.get(fdi)!, next = seen.get(fdi + 1)!;
    const midY = (t.tip.y + t.zenith.y) / 2;
    const a = { x: t.seam.x, y: midY }, b = { x: next.seam.x, y: midY };
    put(fdi, "left", a.x < b.x ? a : b);
    put(fdi, "right", a.x < b.x ? b : a);
    put(fdi, "cervical", t.zenith);
    put(fdi, fdi % 10 >= 3 ? "cusp" : "incisal", t.tip);
  }
  observations.push({ id: "observed-retracted-upper-seam", point: seen.get(11)!.seam, origin: "detected" });
  const photo = { url: "", name: "synthetic", widthPx: 1600, heightPx: 900 };
  return { assetId: "synthetic", photo, upper: [1, 0, 0, 0, 1, 0, 0, 0, 1], lower: [1, 0, 0, 0, 1, 0, 0, 0, 1], observations, manual: [], alone: true } as PairedPhoto;
}

function proposal(pair: PairedPhoto): ViewPlan {
  const plan = setTreatmentScope({ ...proposeDemoPlan(pair.photo), mouthOpening: [] }, ROW, true);
  return fitPairedCrowns(plan, pair);
}

type ReadFile = (url: URL, encoding?: "utf8") => string & Uint8Array;

beforeAll(async () => {
  // The module's own scanned crowns, read from its public folder (Node's reader, without Node's types in this browser project).
  const fsModule = "node:fs";
  const readFileSync = ((await import(/* @vite-ignore */ fsModule)) as { readFileSync: ReadFile }).readFileSync;
  resetNaturalLibraryCache();
  const dir = new URL("../../public/libraries/natural/", import.meta.url);
  const meta = JSON.parse(readFileSync(new URL("library.json", dir), "utf8")) as NaturalLibraryMetadata;
  const stls: Record<number, ArrayBuffer> = {};
  for (const fdi of [21, 22, 23, 24, 25]) {
    const entry = meta.teeth[String(fdi)];
    if (!entry) continue;
    const bytes = readFileSync(new URL(entry.file, dir)) as Uint8Array;
    stls[fdi] = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  }
  loadNaturalLibraryFromBuffers(meta, stls);
  setActiveNaturalSet("natural");
});

const outlineOf = (plan: ViewPlan, fdi: number) => plan.teeth.find((t) => t.fdi === fdi)!.outline;
const leanDeg = (o: readonly Point[]) => (Math.atan2(o[LAYOUT.tip]!.x - o[0]!.x, o[LAYOUT.tip]!.y - o[0]!.y) * 180) / Math.PI;

describe("the canines and the teeth behind them in the first row on a retracted photograph alone", () => {
  it("stand upright with the cusp in the middle of what is seen of them", () => {
    const plan = proposal(reading());
    for (const fdi of [13, 14, 15, 23, 24, 25]) {
      const o = outlineOf(plan, fdi);
      expect(o.length, `${fdi}`).toBe(LAYOUT.count);
      // The person's own canines lean a degree in a frontal photograph; the drawn ones leaned thirteen.
      // (A body stands upright by construction: its box's long axis is the photograph's vertical; where it is
      // cut at its place, its tip is not over its box's middle, so the lean is read from the box.)
      const f = toothFrame(o);
      expect(Math.abs((Math.atan2(f.u.x, f.u.y) * 180) / Math.PI), `${fdi} lean`).toBeLessThan(4);
      // What is seen of it: a side tooth drawn as a body reaches behind its mesial neighbour, which covers that part.
      const xs = o.map((p) => p.x), nx = outlineOf(plan, fdi - 1).map((p) => p.x);
      const left = Math.floor(fdi / 10) === 2 ? Math.max(Math.min(...xs), Math.max(...nx)) : Math.min(...xs);
      const right = Math.floor(fdi / 10) === 1 ? Math.min(Math.max(...xs), Math.min(...nx)) : Math.max(...xs);
      const low = o.reduce((a, b) => (b.y > a.y ? b : a));
      expect(Math.abs(low.x - (left + right) / 2) / (right - left), `${fdi} cusp across`).toBeLessThan(0.15);
    }
    // The two sides are mirror images.
    expect(leanDeg(outlineOf(plan, 13))).toBeCloseTo(-leanDeg(outlineOf(plan, 23)), 0);
  });

  it("stand the premolars as a standard arch, none ending below its canine's tip, and cover a person's own cusp read lower", () => {
    const base = proposal(reading());
    const tipOf = (plan: ViewPlan, fdi: number) => Math.max(...outlineOf(plan, fdi).map((p) => p.y));
    const length = (fdi: number) => { const ys = outlineOf(base, fdi).map((p) => p.y); return Math.max(...ys) - Math.min(...ys); };
    const shift = 0.1 * length(14);
    // The person's own first premolars read higher: the designed ones stay where the arch puts them.
    const higher = proposal(reading((fdi, key, p) => (key === "cusp" && (fdi === 14 || fdi === 24) ? { x: p.x, y: p.y - shift } : p)));
    for (const fdi of [14, 24]) expect(Math.abs(tipOf(higher, fdi) - tipOf(base, fdi)), `${fdi} higher`).toBeLessThan(0.02 * length(14));
    // Read lower: the designed ones go down to cover them (no old cusp under a new one).
    const lower = proposal(reading((fdi, key, p) => (key === "cusp" && (fdi === 14 || fdi === 24) ? { x: p.x, y: p.y + 3 * shift } : p)));
    for (const fdi of [14, 24]) expect(tipOf(lower, fdi), `${fdi} lower`).toBeGreaterThan(tipOf(base, fdi) + shift);
    for (const q of [1, 2]) for (const pos of [4, 5]) expect(tipOf(base, q * 10 + pos), `${q * 10 + pos}`).toBeLessThan(tipOf(base, q * 10 + 3));
  });
});

describe("the necks of the first row on a retracted photograph alone, over a gum that has receded", () => {
  /** The gum as such a photograph reads it: over each tooth an arch with its top at the tooth's zenith, `lift` px higher over some. */
  function gumLine(lift: Partial<Record<number, number>> = {}): Point[] {
    const seen = seeArch(layArch(MEAN_ARCH, { lastPosition: 6 }), camera);
    const order = [16, ...ROW, 26];
    const spans = ROW.map((fdi) => {
      const i = order.indexOf(fdi), t = seen.get(fdi)!;
      const a = fdi < 20 ? seen.get(order[i - 1]!)!.seam.x : t.seam.x, b = fdi < 20 ? t.seam.x : seen.get(order[i + 1]!)!.seam.x;
      return { fdi, x0: Math.min(a, b), x1: Math.max(a, b), y: t.zenith.y - (lift[fdi] ?? 0), length: Math.abs(t.tip.y - t.zenith.y) };
    }).sort((p, q) => p.x0 - q.x0);
    const line: Point[] = [];
    for (const s of spans) for (let x = Math.ceil(s.x0); x < s.x1; x++) {
      const t = (x - s.x0) / (s.x1 - s.x0);
      line.push({ x, y: s.y + 0.3 * s.length * Math.pow(Math.abs(2 * t - 1), 2.6) });
    }
    return line;
  }
  const zenithOf = (plan: ViewPlan, fdi: number) => outlineOf(plan, fdi)[0]!.y;

  it("keeps the premolars below their canines and the laterals below the centrals, however high the gum over them", () => {
    const base = proposal({ ...reading(), gumLine: gumLine() });
    const c = (outlineOf(base, 11).map((p) => p.y).reduce((a, b) => Math.max(a, b)) - zenithOf(base, 11));
    // The gum over the premolars went up by a fifth of a central's length, over the laterals to the centrals' level.
    const seen = seeArch(layArch(MEAN_ARCH, { lastPosition: 6 }), camera);
    const toCentral = (fdi: number) => seen.get(fdi)!.zenith.y - seen.get(11)!.zenith.y;
    const receded = proposal({ ...reading(), gumLine: gumLine({ 14: 0.2 * c, 15: 0.2 * c, 24: 0.2 * c, 25: 0.2 * c, 12: toCentral(12), 22: toCentral(22) }) });
    const central = (zenithOf(receded, 11) + zenithOf(receded, 21)) / 2;
    for (const q of [1, 2]) {
      for (const pos of [4, 5]) expect(zenithOf(receded, q * 10 + pos) - zenithOf(receded, q * 10 + 3), `${q * 10 + pos}`).toBeGreaterThan(0.06 * c);
      expect(zenithOf(receded, q * 10 + 2) - central, `${q * 10 + 2}`).toBeGreaterThan(0.05 * c);
      // The edges stay where the row put them.
      for (const pos of [2, 4, 5]) {
        const tip = (plan: ViewPlan) => Math.max(...outlineOf(plan, q * 10 + pos).map((p) => p.y));
        expect(Math.abs(tip(receded) - tip(base)), `${q * 10 + pos} edge`).toBeLessThan(0.02 * c);
      }
    }
  });
});

describe("where the neighbours of the first row meet (for the painting of contacts and embrasures)", () => {
  it("gives each pair its contact, its embrasures' corners and which stands nearer; the canine's contact more apical than the lateral's", () => {
    const plan = proposal(reading());
    const joints = toothJoints(plan.teeth);
    const of = (m: number, d: number) => joints.find((j) => j.mesial === m && j.distal === d)!;
    for (const [m, d] of [[11, 21], [11, 12], [12, 13], [13, 14], [21, 22], [22, 23], [23, 24]] as const) {
      const j = of(m, d);
      expect(j, `${m}|${d}`).toBeDefined();
      expect(j.contact, `${m}|${d} contact`).not.toBeNull();
      expect(j.nearer).toBe(m === 11 && d === 21 ? "level" : m);
      // The incisal corners stand below the contact, the gingival ones above it.
      if (j.incisal) expect(Math.min(j.incisal.mesial.y, j.incisal.distal.y)).toBeGreaterThan(j.contact!.y);
      if (j.gingival) expect(Math.max(j.gingival.mesial.y, j.gingival.distal.y)).toBeLessThan(j.contact!.y);
    }
    // The contact of the lateral and the canine stands more apical (higher in the photograph) than the central and the lateral's.
    for (const q of [1, 2]) expect(of(q * 10 + 2, q * 10 + 3).contact!.y).toBeLessThan(of(q * 10 + 1, q * 10 + 2).contact!.y);
    // The side teeth carry the depth the arch gave them, the further the deeper.
    expect(of(13, 14).depthMm.distal!).toBeGreaterThan(of(13, 14).depthMm.mesial!);
    // The front four on the same arch: a lateral in front of its canine, behind its central.
    expect(of(12, 13).depthMm.mesial!).toBeLessThan(of(12, 13).depthMm.distal!);
    expect(of(11, 12).depthMm.mesial!).toBeLessThan(of(11, 12).depthMm.distal!);
  });
});
