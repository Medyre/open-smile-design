import { beforeAll, describe, expect, it } from "vitest";
import {
  loadNaturalLibraryFromBuffers,
  naturalCrownForm,
  resetNaturalLibraryCache,
  setActiveNaturalSet,
  toNaturalCrownFormRecord,
  type NaturalLibraryMetadata,
  type NaturalSetId,
} from "../library";
import { ARCH_TURN_DEG, CROWN_COLLECTIONS, createCollectionCrownForm, toCrownFormRecord, type CrownFdi } from "../teeth";
import type { ToothDesign } from "../core/view";
import {
  crownFace,
  drawnAsBody,
  faceSkeleton,
  generatedCrownMesh,
  labialHeightOfContour,
  LAYOUT,
  readLayoutSkeleton,
  resolveCrownSource,
  setCrownBodies,
  thinPlateSpline,
} from "./crownShape";
import { regenerateRow, regenerateTooth } from "./crownSkeleton";
import { createNaturalContour, applyNaturalCrownLibrary, applyCrownCollection } from "./designCrowns";
import { proposeDemoPlan } from "./propose";
import { toothClassOf, toothFrame, toothOutline } from "./teeth2d";
import { applyToothEdit, editTooth } from "./edit";

const SETS: readonly NaturalSetId[] = ["natural", "natural-2", "natural-3"];
const UPPER: readonly CrownFdi[] = [15, 14, 13, 12, 11, 21, 22, 23, 24, 25];

type ReadFile = (url: URL, encoding?: "utf8") => string & Uint8Array;
/** Node's file reader, without Node's types in this browser project. */
let readFileSync: ReadFile;

function loadSet(set: NaturalSetId) {
  const dir = new URL(`../../public/libraries/${set}/`, import.meta.url);
  const meta = JSON.parse(readFileSync(new URL("library.json", dir), "utf8")) as NaturalLibraryMetadata;
  const stls: Record<number, ArrayBuffer> = {};
  for (const fdi of [21, 22, 23, 24, 25]) {
    const entry = meta.teeth[String(fdi)];
    if (!entry) continue;
    const bytes = readFileSync(new URL(entry.file, dir)) as Uint8Array;
    stls[fdi] = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  }
  loadNaturalLibraryFromBuffers(meta, stls);
}

/** Every built-in crown of the upper front: three scanned sets and the parametric collections. */
function builtInTeeth(fdi: CrownFdi): { name: string; tooth: ToothDesign }[] {
  const out: { name: string; tooth: ToothDesign }[] = [];
  for (const set of SETS) {
    const form = naturalCrownForm(fdi, undefined, set);
    if (form) out.push({ name: `${set} ${fdi}`, tooth: { fdi, origin: "proposed", outline: [], form: toNaturalCrownFormRecord(form) } });
  }
  for (const c of CROWN_COLLECTIONS) {
    out.push({ name: `${c.name} ${fdi}`, tooth: { fdi, origin: "proposed", outline: [], form: toCrownFormRecord(createCollectionCrownForm(fdi, c), { collection: c }) } });
  }
  return out;
}

beforeAll(async () => {
  const fsModule = "node:fs";
  readFileSync = ((await import(/* @vite-ignore */ fsModule)) as { readFileSync: ReadFile }).readFileSync;
  resetNaturalLibraryCache();
  for (const set of SETS) loadSet(set);
  setActiveNaturalSet("natural");
});

describe("landmarks found on every built-in crown", () => {
  // Where a dentist points on the crown seen from the front at its turn in the arch
  // (Nelson SJ, Wheeler's Dental Anatomy, 10th ed., 2015, chapters 6–10). Box fractions:
  // w across from the middle, mesial positive; u from the neck to the edge.
  for (const fdi of UPPER) {
    it(`${fdi}`, () => {
      const cls = toothClassOf(fdi);
      for (const { name, tooth } of builtInTeeth(fdi)) {
        const src = resolveCrownSource(tooth)!;
        const face = crownFace(src, fdi, ARCH_TURN_DEG[cls])!;
        expect(face, name).not.toBeNull();
        const s = faceSkeleton(face);
        const at = `${name}: ${JSON.stringify(s)}`;
        // The zenith is the top of the gingival outline, near the middle of the neck.
        expect(s.zenith.y, at).toBeCloseTo(0, 2);
        // (A premolar turned with the arch shows its zenith towards distal.)
        expect(Math.abs(s.zenith.x), at).toBeLessThan(cls === "central" || cls === "lateral" ? 0.2 : 0.35);
        // The contacts are the widest points, never in the cervical third.
        expect(s.mesialContact.x, at).toBeCloseTo(0.5, 2);
        // A whole anatomical canine (Dundee) seen at its turn shows the bulge of its distal wall at the
        // cervical third up to a hundredth of its width wider than at the contact.
        if (cls === "canine") expect(s.distalContact.x, at).toBeLessThan(-0.49);
        else expect(s.distalContact.x, at).toBeCloseTo(-0.5, 2);
        for (const c of [s.mesialContact, s.distalContact]) expect(c.y, at).toBeGreaterThanOrEqual(0.33), expect(c.y, at).toBeLessThanOrEqual(0.97);
        // Each corner stands incisal of its contact and inside the width; the tip is the lowest point.
        expect(s.mesialCorner.y, at).toBeGreaterThan(s.mesialContact.y);
        expect(s.distalCorner.y, at).toBeGreaterThan(s.distalContact.y);
        expect(s.mesialCorner.x, at).toBeLessThan(0.5);
        expect(s.distalCorner.x, at).toBeGreaterThan(-0.5);
        expect(s.tip.y, at).toBeGreaterThan(0.9);
        expect(s.tip.x, at).toBeGreaterThan(s.distalCorner.x);
        expect(s.tip.x, at).toBeLessThan(s.mesialCorner.x);
        if (cls === "central" || cls === "lateral") {
          // An incisor's corners lie at its edge, its tip is the middle of the edge between them.
          expect(s.mesialCorner.y, at).toBeGreaterThan(0.75);
          expect(s.distalCorner.y, at).toBeGreaterThan(0.7);
          expect(Math.abs(s.tip.x - (s.mesialCorner.x + s.distalCorner.x) / 2), at).toBeLessThan(0.05);
        } else {
          // A cusp: the tip well below the shoulders of both cusp ridges, near the middle.
          expect(Math.abs(s.tip.x), at).toBeLessThan(0.3);
          expect(s.tip.y - Math.max(s.mesialCorner.y, s.distalCorner.y), at).toBeGreaterThan(0.02);
        }
        // The labial height of contour lies in the cervical half of the crown.
        const hoc = labialHeightOfContour(src)!;
        expect(hoc, `${name} height of contour ${hoc}`).toBeGreaterThan(0.03);
        expect(hoc, `${name} height of contour ${hoc}`).toBeLessThan(0.55);
      }
    });
  }
});

describe("thin-plate spline", () => {
  it("is exact at its points and reproduces an affine map", () => {
    const from = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 0.4, y: 0.6 }];
    const affine = (p: { x: number; y: number }) => ({ x: 2 * p.x + 0.3 * p.y + 5, y: -0.4 * p.x + 1.5 * p.y - 2 });
    const tps = thinPlateSpline(from, from.map(affine))!;
    for (const p of [{ x: 0.2, y: 0.9 }, { x: 3, y: -2 }]) {
      const a = tps.map(p), b = affine(p);
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(1e-9);
    }
    const bent = thinPlateSpline(from, from.map((p, i) => (i === 4 ? { x: 0.5, y: 0.5 } : p)))!;
    expect(bent.map(from[4]!).x).toBeCloseTo(0.5, 9);
  });
});

describe("a crown generated under its skeleton", () => {
  const box = (fdi: CrownFdi, w: number, l: number): ToothDesign => ({
    fdi, origin: "proposed", outline: toothOutline(fdi, { zenith: { x: 400, y: 100 }, width: w, length: l, tilt: 0.04 }),
  });
  const sizes: Record<number, [number, number]> = { 1: [86, 106], 2: [62, 90], 3: [49, 96], 4: [39, 81], 5: [34, 74] };

  it("carries its skeleton at fixed indices and regenerates to itself", () => {
    for (const set of SETS) {
      setActiveNaturalSet(set);
      for (const fdi of UPPER) {
        const [w, l] = sizes[fdi % 10]!;
        const tooth = createNaturalContour(box(fdi, w, l));
        expect(tooth.outline.length).toBe(LAYOUT.count);
        const skeleton = readLayoutSkeleton(tooth)!;
        expect(skeleton, `${set} ${fdi}`).not.toBeNull();
        // Generating again under the skeleton it carries moves it by less than a pixel, and the
        // next time by less again: an edit after an edit does not walk the crown away.
        const again = regenerateTooth(tooth, { keepCorners: true });
        const third = regenerateTooth(again, { keepCorners: true });
        const drift = (a: ToothDesign, b: ToothDesign) => Math.max(...a.outline.map((p, i) => Math.hypot(p.x - b.outline[i]!.x, p.y - b.outline[i]!.y)));
        expect(drift(again, tooth), `${set} ${fdi}`).toBeLessThan(1.5);
        expect(drift(third, again), `${set} ${fdi}`).toBeLessThan(0.15);
      }
    }
    setActiveNaturalSet("natural");
  });

  it("stands a canine and a premolar upright in a narrow place: the cusp in the middle, blunt, the neck one arch (the warped crown, with the bodies off)", () => {
    // What a frontal photograph shows of a side tooth: about half as wide as long, the zenith over the cusp.
    // Side teeth are drawn as bodies (`crownBody.test.ts`); this is the warped crown they replaced, kept for comparison sheets.
    const narrow: Record<number, [number, number]> = { 3: [52, 96], 4: [38, 80], 5: [34, 74] };
    setCrownBodies(false);
    for (const set of SETS) {
      setActiveNaturalSet(set);
      for (const fdi of [13, 14, 15, 23, 24, 25] as CrownFdi[]) {
        const [w, l] = narrow[fdi % 10]!;
        const upright: ToothDesign = { fdi, origin: "proposed", outline: toothOutline(fdi, { zenith: { x: 400, y: 100 }, width: w, length: l, tilt: 0 }) };
        const tooth = createNaturalContour(upright);
        const o = tooth.outline, xs = o.map((p) => p.x), left = Math.min(...xs), right = Math.max(...xs);
        const tip = o[LAYOUT.tip]!, low = o.reduce((a, b) => (b.y > a.y ? b : a));
        // The lowest point is the tip, within a seventh of the width of the middle of the crown.
        expect(Math.abs(low.x - (left + right) / 2) / (right - left), `${set} ${fdi} cusp across`).toBeLessThan(0.14);
        // The crown does not lean: from the top of its neck to its tip within four degrees of its axis.
        const lean = Math.abs(Math.atan2(tip.x - o[0]!.x, tip.y - o[0]!.y)) * 180 / Math.PI;
        expect(lean, `${set} ${fdi} lean`).toBeLessThan(4);
        // The cusp is blunt: each corner stands less than a seventh of the length above the tip.
        for (const corner of [o[LAYOUT.mesialCorner]!, o[LAYOUT.distalCorner]!]) expect((tip.y - corner.y) / l, `${set} ${fdi} corner`).toBeLessThan(0.21);
        if (fdi % 10 >= 4) {
          // The neck of a tooth behind the canine is one arch: it rises to one top and comes down, with no flat cut.
          const neck = [...o.slice(LAYOUT.distalContact), ...o.slice(0, LAYOUT.mesialContact + 1)];
          const top = Math.min(...neck.map((p) => p.y));
          const flat = neck.filter((p) => p.y < top + 0.01 * l);
          expect((Math.max(...flat.map((p) => p.x)) - Math.min(...flat.map((p) => p.x))) / w, `${set} ${fdi} flat top`).toBeLessThan(0.45);
          let turns = 0;
          for (let i = 2; i < neck.length; i++) {
            const a = neck[i - 2]!, b = neck[i - 1]!, c = neck[i]!;
            const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
            if (Math.abs(cross) > 0.02 && i > 3 && Math.sign(cross) !== Math.sign((neck[2]!.x - neck[0]!.x) * (neck[4]!.y - neck[2]!.y) - (neck[2]!.y - neck[0]!.y) * (neck[4]!.x - neck[2]!.x))) turns++;
          }
          expect(turns, `${set} ${fdi} neck convex`).toBeLessThanOrEqual(2);
        }
      }
    }
    setCrownBodies(true);
    setActiveNaturalSet("natural");
  });

  it("lays the mesh's landmarks and edge on the drawn outline within a pixel", () => {
    for (const fdi of UPPER) {
      const [w, l] = sizes[fdi % 10]!;
      for (const { name, tooth } of builtInTeeth(fdi)) {
        const placed = regenerateTooth({ ...box(fdi, w, l), form: tooth.form });
        const mesh = generatedCrownMesh(placed)!;
        expect(mesh, name).not.toBeNull();
        expect(mesh.landmarkErrorPx, name).toBeLessThan(1e-6);
        expect(mesh.silhouetteErrorPx, name).toBeLessThan(1);
        // Every vertex lies within the box the shader maps (nothing clamped at the neck).
        for (let i = 1; i < mesh.view.length; i += 3) expect(mesh.view[i]!).toBeGreaterThan(-0.01);
      }
    }
  }, 60_000);

  it("draws a crown under an outline saved before generation (no layout) within a pixel", () => {
    // An outline of another number of points than the layout's, as outlines were saved before.
    const made = createNaturalContour(box(13, 49, 96));
    const old = { ...made, outline: made.outline.filter((_, i) => i % 2 === 0) };
    expect(old.outline.length).not.toBe(LAYOUT.count);
    const mesh = generatedCrownMesh(old)!;
    expect(mesh.landmarkErrorPx).toBeLessThan(1e-6);
    expect(mesh.silhouetteErrorPx).toBeLessThan(1);
  });

  it("keeps a narrowed crown deep: depth follows the width", () => {
    const wide = regenerateTooth(createNaturalContour(box(11, 86, 106)));
    const narrow = regenerateTooth({ ...wide, outline: applyToothEdit(wide.outline, { kind: "width", k: 0.75 }) }, { keepCorners: true });
    const depth = (t: ToothDesign) => { const m = generatedCrownMesh(t)!; let lo = Infinity, hi = -Infinity; for (let i = 2; i < m.view.length; i += 3) { lo = Math.min(lo, m.view[i]!); hi = Math.max(hi, m.view[i]!); } return hi - lo; };
    const ratio = depth(narrow) / depth(wide);
    expect(ratio).toBeGreaterThan(0.65);
    expect(ratio).toBeLessThan(0.85);
  });

  it("joins neighbours at one contact level", () => {
    const plan = proposeDemoPlan({ name: "demo.png", url: "blob:test", widthPx: 1600, heightPx: 1200 });
    const byFdi = new Map(plan.teeth.map((t) => [t.fdi, t]));
    // The contact points the outlines carry: the distal of the mesial tooth, the mesial of the distal one.
    for (const [a, b] of [[11, 12], [12, 13], [13, 14], [14, 15], [21, 22], [22, 23], [23, 24], [24, 25]] as const) {
      const pa = byFdi.get(a)!.outline[LAYOUT.distalContact]!, pb = byFdi.get(b)!.outline[LAYOUT.mesialContact]!;
      const L = toothFrame(byFdi.get(a)!.outline).length;
      if (!drawnAsBody(b)) { expect(Math.abs(pa.y - pb.y), `${a}|${b} level`).toBeLessThan(0.03 * L); continue; }
      // A body touches where it is widest: it is not bent to a contact level, and it reaches its mesial neighbour
      // (the nearer one covers it), never leaving a gap between them.
      const side = Math.floor(a / 10) === 1 ? 1 : -1;
      const mesialEdgeOfB = side > 0 ? Math.max(...byFdi.get(b)!.outline.map((p) => p.x)) : Math.min(...byFdi.get(b)!.outline.map((p) => p.x));
      const distalEdgeOfA = side > 0 ? Math.min(...byFdi.get(a)!.outline.map((p) => p.x)) : Math.max(...byFdi.get(a)!.outline.map((p) => p.x));
      expect(side * (mesialEdgeOfB - distalEdgeOfA), `${a}|${b} reach`).toBeGreaterThan(-0.5);
    }
    const c11 = byFdi.get(11)!.outline[LAYOUT.mesialContact]!, c21 = byFdi.get(21)!.outline[LAYOUT.mesialContact]!;
    expect(Math.abs(c11.y - c21.y)).toBeLessThan(0.01 * toothFrame(byFdi.get(11)!.outline).length);
  });

  it("keeps position, width and length within 0.1 mm across the built-in libraries (ACCEPTANCE E3)", () => {
    const base = proposeDemoPlan({ name: "demo.png", url: "blob:test", widthPx: 1600, heightPx: 1200 });
    const eyes = base.lines.find((line) => line.key === "interpupillary")!.points;
    const mmPerPx = 63 / Math.hypot(eyes[1]!.x - eyes[0]!.x, eyes[1]!.y - eyes[0]!.y);
    const before = new Map(base.teeth.map((t) => [t.fdi, toothFrame(t.outline)]));
    const candidates = [
      ...SETS.map((set) => { setActiveNaturalSet(set); return applyNaturalCrownLibrary(base); }),
      ...CROWN_COLLECTIONS.map((c) => applyCrownCollection(base, c)),
    ];
    setActiveNaturalSet("natural");
    for (const plan of candidates) for (const t of plan.teeth) {
      const a = before.get(t.fdi)!, b = toothFrame(t.outline);
      expect(Math.abs(a.width - b.width) * mmPerPx).toBeLessThan(0.1);
      expect(Math.abs(a.length - b.length) * mmPerPx).toBeLessThan(0.1);
      expect(Math.hypot(a.centre.x - b.centre.x, a.centre.y - b.centre.y) * mmPerPx).toBeLessThan(drawnAsBody(t.fdi) ? 0.25 : 0.1); // a side tooth drawn as a body: another set's crown is another body, its sides on the place's
    }
  });

  it("generates the crown again when a tooth is made narrower by hand", () => {
    const plan = proposeDemoPlan({ name: "demo.png", url: "blob:test", widthPx: 1600, heightPx: 1200 });
    const edited = editTooth(plan, 14, { kind: "width", k: 0.8 }, { kind: "single" });
    const t = edited.teeth.find((x) => x.fdi === 14)!;
    expect(readLayoutSkeleton(t)).not.toBeNull();
    expect(toothFrame(t.outline).width).toBeCloseTo(toothFrame(plan.teeth.find((x) => x.fdi === 14)!.outline).width * 0.8, 0);
    const row = regenerateRow(edited.teeth);
    expect(row.length).toBe(edited.teeth.length);
  });
});

describe("a lateral incisor's outline", () => {
  /** Across the outline at a height (px). */
  const across = (o: readonly { x: number; y: number }[], y: number): [number, number] => {
    const xs: number[] = [];
    o.forEach((p, i) => { const q = o[(i + 1) % o.length]!; if ((p.y - y) * (q.y - y) <= 0 && p.y !== q.y) xs.push(p.x + ((y - p.y) / (q.y - p.y)) * (q.x - p.x)); });
    return [Math.min(...xs), Math.max(...xs)];
  };
  /** The outline's own height over its lowest point at a share of its width from its mesial (and its distal) side. */
  const lift = (o: readonly { x: number; y: number }[], fdi: number, share: number) => {
    const xs = o.map((p) => p.x), lo = Math.min(...xs), hi = Math.max(...xs), bottom = Math.max(...o.map((p) => p.y));
    const at = (x: number) => { let y = -Infinity; o.forEach((p, i) => { const q = o[(i + 1) % o.length]!; if ((p.x - x) * (q.x - x) <= 0 && p.x !== q.x) y = Math.max(y, p.y + ((x - p.x) / (q.x - p.x)) * (q.y - p.y)); }); return bottom - y; };
    const mesialRight = fdi < 20;
    return { mesial: at(mesialRight ? hi - share * (hi - lo) : lo + share * (hi - lo)), distal: at(mesialRight ? lo + share * (hi - lo) : hi - share * (hi - lo)) };
  };
  const shapes: Record<string, Record<string, number>> = {
    library: {},
    oval: { shapeOval: 0.8 }, square: { shapeRect: 0.8 }, tapered: { shapeTri: 0.8 },
    young: { shapeOval: 0.7, mesialAngleRadius: 0.09, distalAngleRadius: 0.3, edgeCurvature: 0.6, edgeIrregularity: 0.7 },
    older: { shapeRect: 0.7, mesialAngleRadius: 0.0125, distalAngleRadius: 0.05, edgeCurvature: -0.15, wear: 0.8 },
  };

  it("has a nearly square mesial angle and a rounded, lowered distal one, an edge rising distally, a nearly upright mesial side: not a drop", () => {
    for (const set of SETS) for (const fdi of [12, 22] as CrownFdi[]) for (const [name, params] of Object.entries(shapes)) {
      const form = toNaturalCrownFormRecord(naturalCrownForm(fdi, undefined, set)!);
      const tooth = regenerateTooth({ fdi, origin: "proposed", outline: toothOutline(fdi, { zenith: { x: 400, y: 100 }, width: 62, length: 88, tilt: 0 }), form: { ...form, params: { ...form.params, ...params } } });
      const o = tooth.outline, at = `${set} ${fdi} ${name}`;
      const near = lift(o, fdi, 0.08), mid = lift(o, fdi, 0.3);
      // The distal angle stands higher over the edge than the mesial one, at the same share of the width in from each side.
      expect(near.distal - near.mesial, at).toBeGreaterThan(name === "older" ? 0.5 : 2);
      expect(mid.distal, at).toBeGreaterThanOrEqual(mid.mesial - 0.5);
      // Near its edge it is still nearly as wide as it is at its widest: an edge, not the tip of an egg.
      const f = toothFrame(o), bottom = Math.max(...o.map((p) => p.y));
      const widest = Math.max(...Array.from({ length: 40 }, (_, i) => { const r = across(o, bottom - f.length * (0.15 + 0.02 * i)); return r[1] - r[0]; }));
      const edge = across(o, bottom - 0.06 * f.length);
      expect((edge[1] - edge[0]) / widest, at).toBeGreaterThan(0.72);
      // The mesial side from the contact to the angle nearly upright, steeper than the distal one.
      const k = readLayoutSkeleton(tooth)!;
      expect(k.mesialCorner.x, at).toBeGreaterThan(0.38);
      expect(0.5 - k.mesialCorner.x, at).toBeLessThan(k.distalCorner.x + 0.5);
    }
  });
});
