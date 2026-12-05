/**
 * The upper dental arch in space, in millimetres.
 *
 * Frame of the arch (`mm`, the patient's): x to the patient's left (the photo's right in a frontal
 * picture), y up (from the occlusal plane towards the gingiva), z backwards (from the incisors towards
 * the molars). The origin is the contact of the two central incisors at the level of their edges.
 *
 * The curve is the line through the proximal contacts of the row, seen from above, in the beta-function
 * form of Braun S, Hnat WP, Fender DE, Legan HL, "The form of the human dental arch", Angle Orthod
 * 1998;68:29–36 (mean correlation 0.98 with measured arches):
 *
 *     z(x) = D · [1 − (1 − (2x / W)²)^p],   |x| ≤ W / 2,
 *
 * W the width and D the depth of the arch at its distal end (Braun: at the second molars), p = 0.8 in
 * Braun's form; here p is a third parameter, held near 0.8 by its prior, so that the arch's front can
 * be rounder or squarer than the mean without changing its width and depth.
 *
 * Priors (`ARCH_PRIOR`). Published adult means for the maxilla, measured at the cusp tips and the
 * buccal surfaces, put the intercanine width near 34 mm (SD about 2) and the width at the second
 * molars, buccally, near 60 mm; the depth from the incisal point to the second molars near 44 mm
 * (normal-occlusion samples, e.g. Bishara SE et al., Am J Orthod Dentofacial Orthop
 * 1997;111:401–409; Braun 1998). The curve here runs through the contacts, a few millimetres inside the
 * buccal surfaces of the posterior teeth, so its width is taken narrower: W 52 mm. The depth and the
 * exponent were then set on the module's yardstick (`scripts/arch-yardstick.ts`: the premolars of 25
 * retracted photographs predicted from their front six, the photographs halved two ways to check
 * that the choice holds on the half it was not chosen on): D 48 mm and p 0.95, an arch a little
 * rounder at the canines than Braun's mean, which is what the labial faces a camera sees trace. With
 * the mean crown widths (`CROWN_MM`) the canines' middles stand 26 mm across on the curve (about 30 at
 * their cusp tips) and 12 mm deep, and the row ends at the distal of the second molars. The SDs are wider than the populations': the
 * prior keeps a fit sane where the picture does not speak, nothing more.
 */
import type { ToothClass } from "../teeth/classes";

export type ArchShape = {
  /** Width at the arch's distal end, mm. */
  readonly width: number;
  /** Depth from the incisal contact to the line of the distal ends, mm. */
  readonly depth: number;
  /** The beta exponent (0.8 in Braun's form). */
  readonly exponent: number;
};

export const ARCH_PRIOR = {
  width: { mean: 52, sd: 4 },
  depth: { mean: 48, sd: 4.5 },
  exponent: { mean: 0.95, sd: 0.12 },
} as const;

export const MEAN_ARCH: ArchShape = { width: ARCH_PRIOR.width.mean, depth: ARCH_PRIOR.depth.mean, exponent: ARCH_PRIOR.exponent.mean };

/**
 * Buccolingual crown diameters of the maxillary teeth, mm (Nelson SJ, Wheeler's Dental Anatomy,
 * Physiology and Occlusion, 10th ed., 2015, tables of chapter 1).
 */
export const CROWN_DEPTH_MM: Readonly<Record<ToothClass, number>> = {
  central: 7.0, lateral: 6.0, canine: 8.0, premolar1: 9.0, premolar2: 9.0, molar1: 11.0, molar2: 11.0,
};

/**
 * How far the labial or buccal face of a crown stands out of the chord between its two contacts,
 * as a share of its buccolingual diameter: the incisors' contacts are near the labial face, the
 * canine's labial ridge and the premolars' buccal ridges stand well out of their contacts (Wheeler,
 * the incisal and occlusal aspects). This module's reading of those drawings, scaled by 0.8 on the
 * yardstick (see `ARCH_PRIOR`); a shape number.
 */
export const LABIAL_BULGE_SHARE: Readonly<Record<ToothClass, number>> = {
  central: 0.11, lateral: 0.13, canine: 0.21, premolar1: 0.18, premolar2: 0.16, molar1: 0.13, molar2: 0.12,
};

const SAMPLES = 480;

/** z of the curve at x (one side; symmetric). */
export function archZ(shape: ArchShape, x: number): number {
  const h = shape.width / 2;
  const t = Math.min(1, Math.abs(x) / h);
  return shape.depth * (1 - Math.pow(Math.max(0, 1 - t * t), shape.exponent));
}

/** One half of the curve (x ≥ 0) sampled by arc length: s, x, z, from the incisal contact. */
export type ArcTable = { readonly s: Float64Array; readonly x: Float64Array; readonly z: Float64Array; readonly length: number };

const tableCache = new Map<string, ArcTable>();

/**
 * The half arch sampled by arc length. The steep end (the tangent turns parallel to z at x = W/2) is
 * sampled by the angle of the tangent, not by x, so the molars' part is as fine as the incisors'.
 */
export function arcTable(shape: ArchShape): ArcTable {
  const key = `${shape.width.toFixed(4)}|${shape.depth.toFixed(4)}|${shape.exponent.toFixed(5)}`;
  const hit = tableCache.get(key);
  if (hit) return hit;
  const h = shape.width / 2;
  const s = new Float64Array(SAMPLES + 1), x = new Float64Array(SAMPLES + 1), z = new Float64Array(SAMPLES + 1);
  // x = h · sin(πτ/2): dense near the end where the curve turns backwards.
  for (let i = 0; i <= SAMPLES; i++) {
    const tau = i / SAMPLES;
    x[i] = h * Math.sin((Math.PI / 2) * tau);
    z[i] = archZ(shape, x[i]!);
    if (i > 0) s[i] = s[i - 1]! + Math.hypot(x[i]! - x[i - 1]!, z[i]! - z[i - 1]!);
  }
  const table = { s, x, z, length: s[SAMPLES]! };
  if (tableCache.size > 2000) tableCache.clear();
  tableCache.set(key, table);
  return table;
}

/** The point at arc length `arc` from the incisal contact on one half (beyond the end: along the end tangent). */
export function pointAtArc(table: ArcTable, arc: number): { x: number; z: number; tx: number; tz: number } {
  const { s, x, z } = table;
  const n = s.length - 1;
  if (arc <= 0) {
    const tx = x[1]! - x[0]!, tz = z[1]! - z[0]!, l = Math.hypot(tx, tz) || 1;
    return { x: x[0]! + (tx / l) * arc, z: z[0]! + (tz / l) * arc, tx: tx / l, tz: tz / l };
  }
  if (arc >= table.length) {
    const tx = x[n]! - x[n - 1]!, tz = z[n]! - z[n - 1]!, l = Math.hypot(tx, tz) || 1;
    const over = arc - table.length;
    return { x: x[n]! + (tx / l) * over, z: z[n]! + (tz / l) * over, tx: tx / l, tz: tz / l };
  }
  let lo = 0, hi = n;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (s[mid]! <= arc) lo = mid; else hi = mid; }
  const f = (arc - s[lo]!) / Math.max(1e-12, s[hi]! - s[lo]!);
  const tx = x[hi]! - x[lo]!, tz = z[hi]! - z[lo]!, l = Math.hypot(tx, tz) || 1;
  return { x: x[lo]! + tx * f, z: z[lo]! + tz * f, tx: tx / l, tz: tz / l };
}

export type Vec3 = { readonly x: number; readonly y: number; readonly z: number };

/** One crown of the arch: where its contacts stand and how its labial face lies, mm, arch frame. */
export type ArchTooth = {
  readonly fdi: number;
  readonly cls: ToothClass;
  /** Mesiodistal width along the curve, mm. */
  readonly widthMm: number;
  /** Visible crown length (edge or cusp tip to the zenith), mm. */
  readonly lengthMm: number;
  /** The contacts on the curve at the occlusal level (y = 0). */
  readonly mesial: Vec3;
  readonly distal: Vec3;
  /** Unit chord from the mesial to the distal contact, horizontal. */
  readonly chord: Vec3;
  /** Unit outward (labial / buccal) normal of the chord, horizontal. */
  readonly outward: Vec3;
  /** How far the labial face stands out of the chord, mm. */
  readonly bulgeMm: number;
  /** The incisal edge's middle or the cusp tip, on the labial face. */
  readonly tip: Vec3;
  /** The gingival zenith, on the labial face. */
  readonly zenith: Vec3;
};

export type ArchToothSpec = {
  readonly fdi: number;
  readonly cls: ToothClass;
  readonly widthMm: number;
  readonly lengthMm: number;
  /** Height of the tip over the occlusal level of the centrals' edges, mm (negative: shorter, higher up). */
  readonly tipLevelMm: number;
  /** Mesiodistal crown angulation, degrees (+: the zenith distal of the tip). */
  readonly tipDeg: number;
  /** Labiolingual crown inclination, degrees (+: the edge labial of the neck). */
  readonly torqueDeg: number;
  readonly bulgeMm: number;
};

/**
 * The teeth of one side laid along the curve from the midline: each takes the arc its width asks
 * for, its labial face stands out of its chord by its bulge, its tip at its level and its zenith up
 * its long axis (angulation and inclination of its class).
 */
export function layArchSide(shape: ArchShape, specs: readonly ArchToothSpec[], side: 1 | -1): ArchTooth[] {
  const table = arcTable(shape);
  const out: ArchTooth[] = [];
  let arc = 0;
  for (const spec of specs) {
    const a = pointAtArc(table, arc), b = pointAtArc(table, arc + spec.widthMm);
    arc += spec.widthMm;
    const mesial = { x: side * a.x, y: 0, z: a.z }, distal = { x: side * b.x, y: 0, z: b.z };
    let cx = distal.x - mesial.x, cz = distal.z - mesial.z;
    const cl = Math.hypot(cx, cz) || 1;
    cx /= cl; cz /= cl;
    // Outward: the chord turned a right angle away from the arch's inside (towards −z at the front).
    let ox = cz, oz = -cx;
    const midX = (mesial.x + distal.x) / 2, midZ = (mesial.z + distal.z) / 2;
    // A point well inside the arch is behind and towards the middle: the outward normal points away from it.
    const inside = { x: 0, z: shape.depth * 0.6 };
    if ((midX - inside.x) * ox + (midZ - inside.z) * oz < 0) { ox = -ox; oz = -oz; }
    const chord = { x: cx, y: 0, z: cz }, outward = { x: ox, y: 0, z: oz };
    const tip = { x: midX + ox * spec.bulgeMm, y: spec.tipLevelMm, z: midZ + oz * spec.bulgeMm };
    const tipRad = (spec.tipDeg * Math.PI) / 180, torqueRad = (spec.torqueDeg * Math.PI) / 180;
    const L = spec.lengthMm;
    // The long axis from the tip to the zenith: up, distal by the angulation, palatal by a labial inclination.
    const up = Math.cos(tipRad) * Math.cos(torqueRad);
    const zenith = {
      x: tip.x + chord.x * L * Math.sin(tipRad) - ox * L * Math.sin(torqueRad),
      y: tip.y + L * up,
      z: tip.z + chord.z * L * Math.sin(tipRad) - oz * L * Math.sin(torqueRad),
    };
    out.push({ fdi: spec.fdi, cls: spec.cls, widthMm: spec.widthMm, lengthMm: L, mesial, distal, chord, outward, bulgeMm: spec.bulgeMm, tip, zenith });
  }
  return out;
}

/**
 * The labial profile of a crown at height `y` (between its tip and zenith): `count` points from the
 * mesial contact over the face to the distal contact, a superellipse quarter on each side (its
 * proximal surfaces meet the chord at a right angle). The whole profile is carried along the long
 * axis with the height, so a tipped or inclined crown's face leans as the crown does.
 */
export function labialProfile(tooth: ArchTooth, y: number, count = 17): Vec3[] {
  const q = 2.5;
  const L = Math.max(1e-6, tooth.zenith.y - tooth.tip.y);
  const f = Math.max(0, Math.min(1, (y - tooth.tip.y) / L));
  // The shift of the axis at this height (zenith − tip without the bulge's own offset).
  const sx = (tooth.zenith.x - tooth.tip.x) * f, sz = (tooth.zenith.z - tooth.tip.z) * f;
  const midX = (tooth.mesial.x + tooth.distal.x) / 2, midZ = (tooth.mesial.z + tooth.distal.z) / 2;
  const half = Math.hypot(tooth.distal.x - tooth.mesial.x, tooth.distal.z - tooth.mesial.z) / 2;
  const out: Vec3[] = [];
  for (let i = 0; i < count; i++) {
    const u = -1 + (2 * i) / (count - 1);
    const off = tooth.bulgeMm * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u), q)), 1 / q);
    out.push({
      x: midX + tooth.chord.x * half * u + tooth.outward.x * off + sx,
      y,
      z: midZ + tooth.chord.z * half * u + tooth.outward.z * off + sz,
    });
  }
  return out;
}
