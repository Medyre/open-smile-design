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
import type { CrownFdi } from "../teeth";
import type { ToothDesign } from "../core/view";
import { ARCH_SCALE_KEYS, bodyLightTurnDeg, bodyScaleOf, bodyTurnDeg, CANINE_SEEN_TURN, bodyView, drawnAsBody, generatedCrownMesh, HAND_POSE_KEYS, LAYOUT, resolveCrownSource, toothBox } from "./crownShape";
import { regenerateTooth, shapePointsOf } from "./crownSkeleton";
import { toothFrame, toothOutline } from "./teeth2d";
import { applyToothEdit } from "./edit";

const SETS: readonly NaturalSetId[] = ["natural", "natural-2", "natural-3"];
type ReadFile = (url: URL, encoding?: "utf8") => string & Uint8Array;
let readFileSync: ReadFile;

beforeAll(async () => {
  const fsModule = "node:fs";
  readFileSync = ((await import(/* @vite-ignore */ fsModule)) as { readFileSync: ReadFile }).readFileSync;
  resetNaturalLibraryCache();
  for (const set of SETS) {
    const dir = new URL(`../../public/libraries/${set}/`, import.meta.url);
    const meta = JSON.parse(readFileSync(new URL("library.json", dir), "utf8")) as NaturalLibraryMetadata;
    const stls: Record<number, ArrayBuffer> = {};
    for (const fdi of [21, 22, 23, 24, 25, 26]) {
      const bytes = readFileSync(new URL(meta.teeth[String(fdi)]!.file, dir)) as Uint8Array;
      stls[fdi] = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    }
    loadNaturalLibraryFromBuffers(meta, stls);
  }
  setActiveNaturalSet("natural");
});

/** A side tooth of a set placed in a box of the photograph (px) and generated there. */
function placed(set: NaturalSetId, fdi: CrownFdi, width: number, length: number, extra: Record<string, number> = {}): ToothDesign {
  const form = toNaturalCrownFormRecord(naturalCrownForm(fdi, undefined, set)!);
  const tooth: ToothDesign = { fdi, origin: "proposed", outline: toothOutline(fdi, { zenith: { x: 400, y: 100 }, width, length, tilt: 0 }), form: { ...form, params: { ...form.params, archTurnDeg: 40, ...extra } } };
  // Placed by the arch at the scale at which the whole crown fills the place's width.
  const view = bodyView(resolveCrownSource(tooth)!, fdi, bodyTurnDeg(tooth), 0)!;
  const params = { ...tooth.form!.params, [ARCH_SCALE_KEYS.pxPerMm]: width / (view.wMax - view.wMin), [ARCH_SCALE_KEYS.boxPx]: width, ...extra };
  return regenerateTooth({ ...tooth, form: { ...tooth.form!, params } });
}

describe("a side tooth drawn as a body", () => {
  it("is the canine and every tooth behind it, of either arch, never an incisor", () => {
    // A lower tooth is designed as an upper one is (7 December 2026): its canine and the teeth behind it are bodies too.
    expect([11, 12, 21, 22, 31, 32, 41, 42].map(drawnAsBody)).toEqual([false, false, false, false, false, false, false, false]);
    expect([13, 14, 15, 16, 23, 24, 25, 26, 33, 34, 35, 36, 43, 44, 45, 46].every(drawnAsBody)).toBe(true);
  });

  it("is rigid: below its neck every distance of a canine's buccal half is the crown's own at one scale", () => {
    // (A premolar is laid into a premolar's own outline: "a premolar's outline", below.)
    for (const set of SETS) for (const fdi of [13, 23] as CrownFdi[]) {
      // A place a little shorter than the crown at the place's width: the neck goes under the gum unstretched.
      const probe = placed(set, fdi, 60, 100);
      const own = bodyView(resolveCrownSource(probe)!, fdi, bodyTurnDeg(probe), 0)!;
      const tooth = placed(set, fdi, 60, (0.85 * 60 * (own.uMax - own.uMin)) / (own.wMax - own.wMin));
      const mesh = generatedCrownMesh(tooth)!;
      expect(mesh, `${set} ${fdi}`).not.toBeNull();
      const src = resolveCrownSource(tooth)!;
      const body = bodyView(src, fdi, bodyTurnDeg(tooth), 0)!;
      const b = toothBox(tooth);
      const n = src.vertices.length;
      // Metric positions of the drawn mesh (px), and the crown's own (mm), of the vertices well below the neck.
      const lowest = Math.max(...Array.from({ length: n }, (_, i) => mesh.view[i * 3 + 1]!));
      // (The buccal half: the palatal half is laid onto the outline where it stands out beside the buccal face.)
      const zs = src.vertices.map((v) => v[2]), zCut = Math.min(...zs) + 0.4 * (Math.max(...zs) - Math.min(...zs));
      const idx = Array.from({ length: n }, (_, i) => i).filter((i) => mesh.view[i * 3 + 1]! > 0.55 * lowest && src.vertices[i]![2] < zCut);
      const drawn = (i: number) => [mesh.view[i * 3]! * b.width, mesh.view[i * 3 + 1]! * b.length];
      const ownAt = (i: number) => [body.w[i]!, body.u[i]!];
      const ratios: number[] = [];
      const half = idx.length >> 1, every = Math.max(1, Math.floor(half / 60));
      for (let a = 0; a < half; a += every) {
        const p = drawn(idx[a]!), q = drawn(idx[a + half]!), r = ownAt(idx[a]!), s = ownAt(idx[a + half]!);
        const d = Math.hypot(r[0]! - s[0]!, r[1]! - s[1]!);
        if (d > 1) ratios.push(Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!) / d);
      }
      expect(ratios.length).toBeGreaterThan(10);
      const mid = ratios.slice().sort((x, y) => x - y)[ratios.length >> 1]!;
      for (const k of ratios) expect(Math.abs(k / mid - 1), `${set} ${fdi}`).toBeLessThan(0.02);
    }
  });

  it("fills its outline across and down, and nothing of it stands above the neck", () => {
    for (const fdi of [13, 14, 15, 23, 24, 25] as CrownFdi[]) {
      const tooth = placed("natural", fdi, 60, 100);
      expect(tooth.outline.length).toBe(LAYOUT.count);
      const mesh = generatedCrownMesh(tooth)!;
      // (Its buccal half: the palatal half stands behind it and the neighbour.)
      const src = resolveCrownSource(tooth)!, zs = src.vertices.map((v) => v[2]), zCut = Math.min(...zs) + 0.55 * (Math.max(...zs) - Math.min(...zs));
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (let i = 0; i < mesh.view.length; i += 3) {
        if (src.vertices[i / 3]![2] > zCut) continue;
        x0 = Math.min(x0, mesh.view[i]!); x1 = Math.max(x1, mesh.view[i]!);
        y0 = Math.min(y0, mesh.view[i + 1]!); y1 = Math.max(y1, mesh.view[i + 1]!);
      }
      // From its distal side across the whole place; what is wider goes on mesially behind the neighbour
      // (the photo's right for the patient's right side, x across the box).
      const [distal, mesial] = fdi < 20 ? [x0, x1] : [1 - x1, 1 - x0];
      expect(distal, `${fdi}`).toBeGreaterThan(-0.02);
      expect(mesial, `${fdi}`).toBeGreaterThan(0.9);
      expect(y0, `${fdi}`).toBeGreaterThan(-0.02);
      expect(Math.abs(y1 - 1), `${fdi}`).toBeLessThan(0.03);
    }
  });

  it("really turns with the hand's rotation: a premolar turned further shows less of its width", () => {
    const width = (t: ToothDesign) => {
      const src = resolveCrownSource(t)!, v = bodyView(src, t.fdi, bodyTurnDeg(t), 0)!;
      return (v.wMax - v.wMin) / (v.uMax - v.uMin);
    };
    const still = placed("natural", 14, 60, 100), turned = placed("natural", 14, 60, 100, { [HAND_POSE_KEYS.turnDeg]: 16 });
    expect(bodyTurnDeg(turned) - bodyTurnDeg(still)).toBe(16);
    expect(width(turned)).not.toBeCloseTo(width(still), 2);
    expect(generatedCrownMesh(turned)!.key).not.toBe(generatedCrownMesh(still)!.key);
  });

  it("a canine's outline stands near frontal, but its faces take the light at the arch's whole turn: its distal slope turned away", () => {
    // The same outline at an arch turn of 20° and of 44° (the outline's turn stops at CANINE_SEEN_TURN); the light's.
    for (const fdi of [13, 23] as CrownFdi[]) {
      const at = (turn: number) => generatedCrownMesh(placed("natural", fdi, 60, 100, { archTurnDeg: turn }))!;
      const near = at(CANINE_SEEN_TURN), far = at(CANINE_SEEN_TURN + 24);
      expect(Array.from(far.view)).toEqual(Array.from(near.view));
      // The mean of the normals across the box toward the distal side (the photo's left for 13), each turned to face
      // the camera as the shader takes it (z toward the camera negative here).
      const distalward = (m: ReturnType<typeof at>) => {
        let sum = 0, n = 0;
        for (let i = 0; i < m.normals.length / 3; i++) {
          const nz = m.normals[i * 3 + 2]!;
          if (Math.abs(nz) < 0.3) continue;
          sum += (fdi < 20 ? -1 : 1) * -Math.sign(nz) * m.normals[i * 3]!; n++;
        }
        return sum / n;
      };
      expect(distalward(far) - distalward(near), `${fdi}`).toBeGreaterThan(0.03);
      expect(bodyLightTurnDeg(placed("natural", fdi, 60, 100, { archTurnDeg: 44 }))).toBe(44);
    }
  });

  it("is shaded across its own width, not across what is seen of it: the same direction as the box, the whole crown -0.5..0.5", () => {
    for (const fdi of [13, 14, 15, 23, 24] as CrownFdi[]) {
      const m = generatedCrownMesh(placed("natural", fdi, 60, 100))!;
      const across = m.across!;
      expect(Math.min(...across), `${fdi}`).toBeCloseTo(-0.5, 5);
      expect(Math.max(...across), `${fdi}`).toBeCloseTo(0.5, 5);
      // Across the crown and across the box run the same way (a correlation, the turn and the depth aside).
      const n = across.length, x = Array.from({ length: n }, (_, i) => m.view[i * 3]!);
      const mx = x.reduce((a, b) => a + b, 0) / n, ma = across.reduce((a, b) => a + b, 0) / n;
      let sxa = 0, sxx = 0, saa = 0;
      for (let i = 0; i < n; i++) { sxa += (x[i]! - mx) * (across[i]! - ma); sxx += (x[i]! - mx) ** 2; saa += (across[i]! - ma) ** 2; }
      expect(sxa / Math.sqrt(sxx * saa), `${fdi}`).toBeGreaterThan(0.5);
    }
  });

  it("offers no points of its form to bend", () => {
    expect(shapePointsOf(placed("natural", 14, 60, 100))).toBeNull();
  });

  it("takes the hand's width, length and tilt as a body: scaled, brought out of the gum, tilted, its form its own", () => {
    const tooth = placed("natural", 14, 60, 100);
    const own = (t: ToothDesign) => {
      const m = generatedCrownMesh(t)!, b = toothBox(t);
      let x0 = Infinity, x1 = -Infinity;
      for (let i = 0; i < m.view.length; i += 3) { x0 = Math.min(x0, m.view[i]!); x1 = Math.max(x1, m.view[i]!); }
      return { width: (x1 - x0) * b.width, frame: toothFrame(t.outline) };
    };
    const base = own(tooth);
    // Width: the body is wider by as much, and its mesh still spans its outline.
    // Width: the place is wider and more of the crown is seen (scaled where the crown would no longer fill it).
    const wide = regenerateTooth({ ...tooth, outline: applyToothEdit(tooth.outline, { kind: "width", k: 1.2 }) });
    expect(toothFrame(wide.outline).width / toothFrame(tooth.outline).width).toBeCloseTo(1.2, 1);
    expect(own(wide).width / base.width).toBeGreaterThan(0.99);
    // Length from the neck: the cusp comes down, the box is longer, the mesh reaches its new edge.
    const longer = regenerateTooth({ ...tooth, outline: applyToothEdit(tooth.outline, { kind: "length", k: 1.15, anchor: "cervical" }) });
    expect(own(longer).frame.length / base.frame.length).toBeGreaterThan(1.1);
    expect(generatedCrownMesh(longer)).not.toBeNull();
    // Tilt: the box turns and the body with it (its outline is regenerated in the turned box).
    const tilted = regenerateTooth({ ...tooth, outline: applyToothEdit(tooth.outline, { kind: "tilt", a: (8 * Math.PI) / 180 }) });
    const lean = (f: ReturnType<typeof toothFrame>) => (Math.atan2(f.u.x, f.u.y) * 180) / Math.PI;
    expect(Math.abs(lean(own(tilted).frame) - lean(base.frame))).toBeGreaterThan(5);
    expect(tilted.outline.length).toBe(LAYOUT.count);
  });

  it("is drawn at the camera's scale the arch placed it at, and a hand's width scales it", () => {
    const tooth = placed("natural", 14, 60, 100);
    const view = bodyView(resolveCrownSource(tooth)!, 14, bodyTurnDeg(tooth), 0)!;
    const px = tooth.form!.params[ARCH_SCALE_KEYS.pxPerMm] as number;
    expect(bodyScaleOf(tooth, view, 60).sx).toBeCloseTo(px, 6);
    expect(bodyScaleOf(tooth, view, 72).sx).toBeCloseTo(px * 1.2, 6);
    // A canine is never wider than its place: it meets the lateral at its own mesial side.
    const canine = placed("natural", 13, 60, 100, { [ARCH_SCALE_KEYS.pxPerMm]: 50, [ARCH_SCALE_KEYS.boxPx]: 60 });
    const cv = bodyView(resolveCrownSource(canine)!, 13, bodyTurnDeg(canine), 0)!;
    expect(bodyScaleOf(canine, cv, 60).sx).toBeCloseTo(60 / (cv.wMax - cv.wMin), 6);
    // A premolar keeps its own proportion lengthwise (stretched it read as a narrow pill; its neck goes on up to the
    // gum instead); a canine may be up to a quarter longer where the gum stands higher than its own length.
    const { sx, sy } = bodyScaleOf(tooth, view, 60, 1000);
    expect(sy / sx).toBeCloseTo(1, 6);
    const c = bodyScaleOf(canine, cv, 60, 1000);
    expect(c.sy / c.sx).toBeCloseTo(1.25, 6);
  });

  it("reaches the gum: a little longer than its own proportion, then its neck goes on up narrowing as a premolar's neck does, neither a column nor a tapering root; its edge and width stay", () => {
    const probe = placed("natural", 14, 60, 100);
    const own = bodyView(resolveCrownSource(probe)!, 14, bodyTurnDeg(probe), 0)!;
    const crown = (60 / (own.wMax - own.wMin)) * (own.uMax - own.uMin);
    const tooth = placed("natural", 14, 60, 1.8 * crown);
    const f = toothFrame(tooth.outline);
    expect(f.length / (1.8 * crown)).toBeGreaterThan(0.95);
    // Toward the gum the neck narrows to about two thirds of the crown's width (a premolar's neck is 0.62–0.68 of
    // it): not a column as wide as the crown, not a root tapering to a point.
    const at = (share: number) => {
      const y = Math.min(...tooth.outline.map((p) => p.y)) + share * f.length;
      const xs: number[] = [];
      tooth.outline.forEach((p, i) => { const q = tooth.outline[(i + 1) % tooth.outline.length]!; if ((p.y - y) * (q.y - y) <= 0 && p.y !== q.y) xs.push(p.x + ((y - p.y) / (q.y - p.y)) * (q.x - p.x)); });
      return Math.max(...xs) - Math.min(...xs);
    };
    const widest = Math.max(...[0.4, 0.5, 0.6, 0.7].map(at));
    expect(at(0.15) / widest).toBeGreaterThan(0.55);
    expect(at(0.15) / widest).toBeLessThan(0.75);
    expect(generatedCrownMesh(tooth)).not.toBeNull();
  });

});

describe("a premolar's outline", () => {
  /** Across the outline at a height (px), its extent. */
  const across = (outline: readonly { x: number; y: number }[], y: number): [number, number] => {
    const xs: number[] = [];
    outline.forEach((p, i) => { const q = outline[(i + 1) % outline.length]!; if ((p.y - y) * (q.y - y) <= 0 && p.y !== q.y) xs.push(p.x + ((y - p.y) / (q.y - p.y)) * (q.x - p.x)); });
    return [Math.min(...xs), Math.max(...xs)];
  };
  const measure = (tooth: ToothDesign) => {
    const o = tooth.outline, f = toothFrame(o);
    const top = Math.min(...o.map((p) => p.y)), tipY = Math.max(...o.map((p) => p.y));
    const tip = o.find((p) => p.y === tipY)!;
    const rows = Array.from({ length: 60 }, (_, i) => top + ((i + 1) / 61) * f.length).map((y) => ({ y, x: across(o, y) }));
    const widest = rows.reduce((a, b) => (b.x[1] - b.x[0] > a.x[1] - a.x[0] ? b : a));
    const w = widest.x[1] - widest.x[0];
    // The cusp's slopes, between 4 and 10 px over the tip: their angle at the tip.
    const lo = across(o, tipY - 4), hi = across(o, tipY - 10);
    const slope = (dx: number) => (Math.atan2(6, Math.abs(dx)) * 180) / Math.PI;
    const angle = 180 - slope(hi[0] - lo[0]) - slope(hi[1] - lo[1]);
    // Mesial is the photo's right for the first quadrant.
    const fromMesial = tooth.fdi < 20 ? (widest.x[1] - tip.x) / w : (tip.x - widest.x[0]) / w;
    const neck = across(o, top + 0.1 * f.length);
    return { angle, fromMesial, neck: (neck[1] - neck[0]) / w, contact: (tipY - widest.y) / f.length, length: f.length };
  };

  it("has a cusp with two straight slopes: a first premolar's a roof of about 115°, a second's flatter, about 130°; the tip a little distal of the middle on the first", () => {
    for (const [fdi, angle, tip] of [[14, 115, 0.55], [24, 115, 0.55], [15, 130, 0.5], [25, 130, 0.5]] as const) {
      const m = measure(placed("natural", fdi, 60, 100));
      expect(Math.abs(m.angle - angle), `${fdi}: ${m.angle.toFixed(0)}°`).toBeLessThan(10);
      expect(Math.abs(m.fromMesial - tip), `${fdi}`).toBeLessThan(0.06);
    }
    // The hand's cusp angle and tip shift are the outline's.
    const flat = measure(placed("natural", 14, 60, 100, { cuspAngleDeg: 140 })), shifted = measure(placed("natural", 14, 60, 100, { cuspTipShift: 0.1 }));
    expect(flat.angle).toBeGreaterThan(measure(placed("natural", 14, 60, 100)).angle + 15);
    expect(shifted.fromMesial).toBeLessThan(0.5);
  });

  it("is widest at its contacts, some two fifths of its crown over the tip, and narrows from them to its neck, never a column", () => {
    for (const fdi of [14, 15, 24, 25] as CrownFdi[]) for (const length of [100, 130, 180]) {
      const m = measure(placed("natural", fdi, 60, length));
      // A neck about two thirds of the greatest width or less, rounded over by the gum's arch.
      expect(m.neck, `${fdi} in ${length}`).toBeLessThan(0.72);
      expect(m.neck, `${fdi} in ${length}`).toBeGreaterThan(0.35);
      expect(m.contact, `${fdi} in ${length}`).toBeGreaterThan(0.1);
      expect(m.contact, `${fdi} in ${length}`).toBeLessThan(0.55);
    }
  });

  it("takes its crown's type and wear: a tapered one narrower at the neck than a square one, an ovoid one's cusp flatter, a worn cusp a facet", () => {
    for (const fdi of [14, 25] as CrownFdi[]) {
      const of = (extra: Record<string, number>) => measure(placed("natural", fdi, 60, 110, extra));
      const square = of({ shapeRect: 1 }), tapered = of({ shapeTri: 1 }), ovoid = of({ shapeOval: 1 });
      expect(tapered.neck, `${fdi}`).toBeLessThan(square.neck - 0.05);
      expect(ovoid.angle, `${fdi}`).toBeGreaterThan(tapered.angle + 6);
      const across1 = (t: ToothDesign) => { const o = t.outline, tipY = Math.max(...o.map((p) => p.y)), r = across(o, tipY - 1.5); return r[1] - r[0]; };
      expect(across1(placed("natural", fdi, 60, 110, { wear: 1 })), `${fdi}`).toBeGreaterThan(across1(placed("natural", fdi, 60, 110)) + 3);
    }
  });

  it("is laid with its own crown, drawn into its outline across and down", () => {
    for (const fdi of [14, 25] as CrownFdi[]) for (const length of [100, 180]) {
      const tooth = placed("natural", fdi, 60, length);
      const mesh = generatedCrownMesh(tooth)!;
      expect(mesh, `${fdi}`).not.toBeNull();
      const src = resolveCrownSource(tooth)!, zs = src.vertices.map((v) => v[2]), zCut = Math.min(...zs) + 0.55 * (Math.max(...zs) - Math.min(...zs));
      let y0 = Infinity, y1 = -Infinity;
      for (let i = 0; i < mesh.view.length; i += 3) {
        if (src.vertices[i / 3]![2] > zCut) continue;
        y0 = Math.min(y0, mesh.view[i + 1]!); y1 = Math.max(y1, mesh.view[i + 1]!);
      }
      // From its neck to its tip: not a crown ending half way under a long place.
      expect(y0, `${fdi} in ${length}`).toBeLessThan(0.08);
      expect(Math.abs(y1 - 1), `${fdi} in ${length}`).toBeLessThan(0.03);
    }
  });
});
