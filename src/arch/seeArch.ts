/**
 * The arch seen by the camera: what each crown of the upper row is in the photograph.
 *
 * A crown is a prism along its long axis whose section is its labial profile (`labialProfile`):
 * the face between its two contacts standing out of their chord. Seen from the front, a crown nearer
 * the midline is nearer the lens and hides the mesial part of the crown behind it, so the seam
 * between two crowns in the picture is the distal edge of the mesial one's silhouette, not the
 * projection of their contact: the contact is an overlap, never a gap.
 */
import type { Point } from "../core/view";
import { ARCH_TIP_DEG, ARCH_TORQUE_DEG, CROWN_MM, toothClassOf, type ToothClass } from "../teeth/classes";
import { CROWN_DEPTH_MM, LABIAL_BULGE_SHARE, labialProfile, layArchSide, type ArchShape, type ArchTooth, type ArchToothSpec } from "./archForm";
import { cameraPosition, project, toCamera, type ArchCamera } from "./camera";

/**
 * The levels of the row the proposal uses (`fitPairedCrowns.ts`), as shares of the central's
 * length: how far each class's edge or cusp tip stands above the centrals' edges (the smile's
 * occlusal curve, the laterals a little short) and how far its zenith stands below theirs.
 */
export const EDGE_RISE_SHARE: readonly number[] = [0, 0.045, 0.01, 0.11, 0.16, 0.19, 0.22];
export const ZENITH_DROP_SHARE: readonly number[] = [0, 0.08, -0.01, 0.12, 0.18, 0.22, 0.24];

export type ArchTeethOptions = {
  /** Mesiodistal widths per FDI, mm (the library's real crowns); `CROWN_MM` where absent. */
  readonly widthsMm?: ReadonlyMap<number, number>;
  /** The centrals' visible length, mm. */
  readonly centralLengthMm?: number;
  /** Factors on the widths of the laterals and canines (a person's own proportions). */
  readonly lateralFactor?: number;
  readonly canineFactor?: number;
  /** Scale of the labial bulge of every crown (1: `LABIAL_BULGE_SHARE`). */
  readonly bulgeScale?: number;
  /** How far back the row goes, 3–7. */
  readonly lastPosition?: number;
};

/** The specifications of one side's crowns, from the central to `lastPosition`. */
export function archToothSpecs(quadrant: 1 | 2, options: ArchTeethOptions = {}): ArchToothSpec[] {
  const last = Math.max(3, Math.min(7, options.lastPosition ?? 7));
  const Lc = options.centralLengthMm ?? CROWN_MM.central.length;
  const out: ArchToothSpec[] = [];
  for (let pos = 1; pos <= last; pos++) {
    const fdi = quadrant * 10 + pos;
    const cls: ToothClass = toothClassOf(fdi);
    let width = options.widthsMm?.get(fdi) ?? CROWN_MM[cls].width;
    if (cls === "lateral") width *= options.lateralFactor ?? 1;
    if (cls === "canine") width *= options.canineFactor ?? 1;
    const rise = EDGE_RISE_SHARE[pos - 1]! * Lc, drop = ZENITH_DROP_SHARE[pos - 1]! * Lc;
    out.push({
      fdi, cls, widthMm: width,
      lengthMm: Math.max(2, Lc - rise - drop),
      tipLevelMm: rise,
      tipDeg: ARCH_TIP_DEG[cls],
      torqueDeg: ARCH_TORQUE_DEG[cls],
      bulgeMm: LABIAL_BULGE_SHARE[cls] * CROWN_DEPTH_MM[cls] * (options.bulgeScale ?? 1),
    });
  }
  return out;
}

/** Both sides of the row on the arch: quadrant 1 (x < 0, the photo's left) and 2. */
export function layArch(shape: ArchShape, options: ArchTeethOptions = {}): ArchTooth[] {
  return [...layArchSide(shape, archToothSpecs(1, options), -1), ...layArchSide(shape, archToothSpecs(2, options), 1)];
}

/** One crown in the photograph. */
export type SeenTooth = {
  readonly fdi: number;
  /** Its whole labial face at mid-crown, photo x: from the side towards the midline to the far side. */
  readonly mesialX: number;
  readonly distalX: number;
  /** The seam with its mesial neighbour as the picture shows it (the neighbour's silhouette; the midline contact for a central). */
  readonly seam: Point;
  /** Its own distal silhouette at mid-crown. */
  readonly distalEdge: Point;
  readonly tip: Point;
  readonly zenith: Point;
  /** The crown's face's middle at mid-crown. */
  readonly centre: Point;
  /** How far its labial face turns away from the lens, degrees (0: facing it). */
  readonly turnDeg: number;
  /** Share of its face that its mesial neighbour hides, 0–1. */
  readonly hidden: number;
  /** How far behind the centrals' contact it stands, along the line of sight, mm. */
  readonly depthMm: number;
  /** Its scale against the incisal contact's (1 at the incisors, smaller further back). */
  readonly scale: number;
};

/** Photo x of a profile's extreme towards one side, with its point. */
function extreme(points: readonly Point[], side: 1 | -1): Point {
  let best = points[0]!;
  for (const p of points) if (side * p.x > side * best.x) best = p;
  return best;
}

/**
 * Every crown of `teeth` (laid by `layArch`) as `camera` sees it. The photo's left is quadrant 1 only
 * when the camera is not turned past the midline, which a frontal picture never is.
 */
export function seeArch(teeth: readonly ArchTooth[], camera: ArchCamera): Map<number, SeenTooth> {
  const out = new Map<number, SeenTooth>();
  const eye = cameraPosition(camera);
  const incisalDepth = camera.distanceMm;
  for (const quadrant of [1, 2] as const) {
    const side: 1 | -1 = quadrant === 1 ? -1 : 1;
    const row = teeth.filter((t) => Math.floor(t.fdi / 10) === quadrant).sort((a, b) => (a.fdi % 10) - (b.fdi % 10));
    let previousEdge: Point | null = null;
    let previousExtent: number | null = null;
    for (const tooth of row) {
      const midY = (tooth.tip.y + tooth.zenith.y) / 2;
      const profile = labialProfile(tooth, midY).map((p) => project(camera, p));
      const far = extreme(profile, side as 1 | -1), near = extreme(profile, (-side) as 1 | -1);
      const tip = project(camera, tooth.tip), zenith = project(camera, tooth.zenith);
      const mid = profile[Math.floor(profile.length / 2)]!;
      const midline = tooth.fdi % 10 === 1 ? project(camera, { x: tooth.mesial.x, y: midY, z: tooth.mesial.z }) : null;
      const seam = midline ? { x: midline.x, y: midline.y } : previousEdge!;
      const extent = Math.abs(far.x - near.x);
      const hidden = previousExtent === null || extent < 1e-9 ? 0 : Math.max(0, Math.min(1, (side * (previousExtent - near.x)) / extent));
      // The turn: the face's outward normal against the line of sight to it, in the horizontal plane.
      const cx = (tooth.mesial.x + tooth.distal.x) / 2 + tooth.outward.x * tooth.bulgeMm;
      const cz = (tooth.mesial.z + tooth.distal.z) / 2 + tooth.outward.z * tooth.bulgeMm;
      const lx = eye.x - cx, lz = eye.z - cz, ll = Math.hypot(lx, lz) || 1;
      const cosTurn = (tooth.outward.x * lx + tooth.outward.z * lz) / ll;
      const turnDeg = (Math.acos(Math.max(-1, Math.min(1, cosTurn))) * 180) / Math.PI;
      const depth = toCamera(camera, { x: cx, y: midY, z: cz }).z;
      out.set(tooth.fdi, {
        fdi: tooth.fdi,
        mesialX: near.x, distalX: far.x,
        seam, distalEdge: { x: far.x, y: far.y },
        tip: { x: tip.x, y: tip.y }, zenith: { x: zenith.x, y: zenith.y },
        centre: { x: mid.x, y: mid.y },
        turnDeg, hidden,
        depthMm: depth - incisalDepth,
        scale: incisalDepth / depth,
      });
      // A crown wholly behind its neighbour leaves the seam where the neighbour put it.
      if (previousExtent === null || side * far.x > side * previousExtent) {
        previousEdge = { x: far.x, y: far.y };
        previousExtent = far.x;
      }
    }
  }
  return out;
}
