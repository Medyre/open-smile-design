export type ToothClass = "central" | "lateral" | "canine" | "premolar1" | "premolar2" | "molar1" | "molar2";

export function toothClassOf(fdi: number): ToothClass {
  switch (fdi % 10) {
    case 1:
      return "central";
    case 2:
      return "lateral";
    case 3:
      return "canine";
    case 4:
      return "premolar1";
    case 5: return "premolar2";
    case 6: return "molar1";
    case 7: case 8: return "molar2";
    default: return "premolar2";
  }
}

/**
 * Average maxillary crown dimensions in mm from Nelson SJ, Wheeler's Dental
 * Anatomy, Physiology and Occlusion, 10th ed., 2015, tables of chapter 1.
 */
export const CROWN_MM: Readonly<Record<ToothClass, { readonly length: number; readonly width: number }>> = {
  central: { length: 10.5, width: 8.5 },
  lateral: { length: 9.0, width: 6.5 },
  canine: { length: 10.0, width: 7.5 },
  premolar1: { length: 8.5, width: 7.0 },
  premolar2: { length: 8.5, width: 6.5 },
  // Posterior and lower proposal seeds are rounded dimensions of our bundled
  // Dundee models measured along the arch tangent, vertical, and buccolingual axes.
  molar1: { length: 8.5, width: 10.0 },
  molar2: { length: 7.4, width: 8.2 },
};

export const MANDIBULAR_MM: typeof CROWN_MM = {
  central: { length: 10.2, width: 5.9 }, lateral: { length: 9.4, width: 5.4 },
  canine: { length: 9.8, width: 6.9 }, premolar1: { length: 8.5, width: 7.3 },
  premolar2: { length: 7.4, width: 7.3 }, molar1: { length: 8.3, width: 11.2 },
  molar2: { length: 8.9, width: 10.4 },
};

/**
 * How far each crown's labial face turns away from the camera in a frontal
 * photo, degrees, as the arch curves back (the same turn the crown renderer
 * gives the mesh). A crown's outline on the photo is its vestibular-wall
 * silhouette at this turn.
 */
export const ARCH_TURN_DEG: Readonly<Record<ToothClass, number>> = {
  central: 11, lateral: 22, canine: 34, premolar1: 42, premolar2: 48, molar1: 52, molar2: 56,
};

/**
 * The same turn for a tooth of either arch. A lower incisor is narrow across and deep from lip to tongue, so the same
 * turn shows far more of its side than an upper one's: at an upper lateral's 22° the lower lateral's silhouette is a
 * skewed wedge, its neck pushed to one side, where a frontal photograph shows the four lower incisors as four
 * upright faces. The lower incisors are seen at about half the upper ones' turn (an estimate: chosen so that the
 * built-in sets' lower incisors show an upright face); behind them the lower arch turns as the upper one.
 */
const LOWER_ARCH_TURN_DEG: Readonly<Record<ToothClass, number>> = {
  central: 4, lateral: 10, canine: 30, premolar1: 42, premolar2: 48, molar1: 52, molar2: 56,
};
export function archTurnDeg(fdi: number): number {
  return (fdi < 30 ? ARCH_TURN_DEG : LOWER_ARCH_TURN_DEG)[toothClassOf(fdi)];
}

/**
 * Vestibulo-oral crown inclination (torque around the tooth-local X axis),
 * degrees, grounded in Andrews' Six Keys (Key 3):
 * positive = labial crown inclination (+5° central, +2° lateral relative to scan),
 * negative = lingual/palatal crown inclination (-6° canine, -7° premolars, -8° molars).
 */
export const ARCH_TORQUE_DEG: Readonly<Record<ToothClass, number>> = {
  central: 5, lateral: 2, canine: -6, premolar1: -7, premolar2: -7, molar1: -8, molar2: -8,
};

/**
 * Frontal mesiodistal crown angulation (Andrews Key 2 tip), degrees:
 * positive = gingival zenith tilts distally while the incisal edge / cusp tip
 * converges gently mesially toward the midline.
 */
export const ARCH_TIP_DEG: Readonly<Record<ToothClass, number>> = {
  central: 2.5, lateral: 5.5, canine: 6.5, premolar1: 2.0, premolar2: 2.0, molar1: 3.0, molar2: 2.0,
};

/**
 * Depth fraction from the labial/buccal face (0) toward the palatal/lingual
 * face (1) that belongs to the visible vestibular wall in a frontal view.
 * Combined with local buccal-normal filtering (`nz <= -0.14`), this keeps only
 * the genuine curved vestibular enamel shell — excluding palatal cusps AND flat
 * interproximal mesial/distal walls — so canines and premolars rotate naturally
 * along the dental arch without flat cut cliffs or horizontal compression.
 */
export const VESTIBULAR_WALL_Z_FRAC: Readonly<Record<ToothClass, number>> = {
  central: 1,
  lateral: 1,
  canine: 0.50,
  premolar1: 0.42,
  premolar2: 0.42,
  molar1: 0.42,
  molar2: 0.42,
};

/**
 * Extract only the camera-facing vestibular (labial/buccal) wall triangles of
 * a tooth mesh at its arch turn angle `yawRad`, leaving the full 360° mesh
 * intact for 3D inspection and export.
 */
export function filterVestibularTriangles(
  vertices: readonly (readonly [number, number, number])[],
  triangles: readonly (readonly [number, number, number])[],
  cls: ToothClass,
  yawRad = 0,
): readonly (readonly [number, number, number])[] {
  const frac = VESTIBULAR_WALL_Z_FRAC[cls];
  if (frac >= 0.999 || vertices.length < 3 || triangles.length < 1) return triangles;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < vertices.length; i++) {
    const z = vertices[i]![2];
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const depth = maxZ - minZ;
  if (!(depth > 1e-4)) return triangles;
  const midZ = (minZ + maxZ) * 0.5;
  const zCut = minZ + depth * frac;

  // Compute outward face normals (oriented so labial-side z < midZ points toward -Z)
  const fNormals = new Float32Array(triangles.length * 3);
  let labialNzSum = 0;
  for (let i = 0; i < triangles.length; i++) {
    const [ia, ib, ic] = triangles[i]!;
    const a = vertices[ia]!;
    const b = vertices[ib]!;
    const c = vertices[ic]!;
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz);
    if (nl > 1e-8) {
      nx /= nl; ny /= nl; nz /= nl;
    } else {
      nx = 0; ny = 0; nz = -1;
    }
    fNormals[i * 3] = nx;
    fNormals[i * 3 + 1] = ny;
    fNormals[i * 3 + 2] = nz;
    if ((a[2] + b[2] + c[2]) / 3 < midZ) labialNzSum += nz;
  }
  const flip = labialNzSum > 0 ? -1 : 1;
  const cy = Math.cos(yawRad);
  const sy = Math.sin(yawRad);
  const cullBackfaces = Math.abs(yawRad) > 1e-3;

  const kept: (readonly [number, number, number])[] = [];
  for (let i = 0; i < triangles.length; i++) {
    const tri = triangles[i]!;
    const zMean = (vertices[tri[0]]![2] + vertices[tri[1]]![2] + vertices[tri[2]]![2]) / 3;
    if (zMean > zCut) continue;
    const nx = fNormals[i * 3]! * flip;
    const nz = fNormals[i * 3 + 2]! * flip;
    // Keep only genuine vestibular/buccal enamel (facing -Z in tooth-local space)
    // so flat interproximal walls never appear as straight sliced cliffs when rotated.
    const nzLimit = cls === "canine" ? -0.06 : -0.14;
    if (nz > nzLimit) continue;
    if (cullBackfaces) {
      // Same Y-axis arch turn as crownRender.ts: rotated labial faces toward -Z
      const rnz = nx * sy + nz * cy;
      if (rnz > 0.10) continue;
    }
    kept.push(tri);
  }
  return kept.length >= 12 ? kept : triangles;
}
