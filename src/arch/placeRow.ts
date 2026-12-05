/**
 * The teeth from the canine back placed by the arch.
 *
 * Two arches: the person's own, fitted to the teeth the photograph measured (it gives the camera),
 * and the designed one, fitted to the designed front teeth seen by that camera (its pose kept; it is
 * smooth and symmetric by construction). The designed back teeth stand on the designed arch, seen by
 * the camera: their place, their size shrunk by their distance, their turn to the lens and the part
 * of each its mesial neighbour hides. The canine keeps its mesial contact, its neck and its tip where
 * the row put them; its distal half and its overlap with the first premolar come from the arch. Each
 * side is attached to the designed row at its canine, so a small mismatch of the arch with the
 * designed front never opens a gap or moves a lateral.
 *
 * Anchors are the ones the row is laid with (`crownLandmarkFit.ts`): [neck, edge, photo-left contact,
 * photo-right contact], photo pixels of the plan's picture.
 */
import type { Point } from "../core/view";
import { ARCH_TURN_DEG, toothClassOf } from "../teeth/classes";
import { fitArch, type ArchFit, type ArchMarks } from "./fitArch";
import type { SeenTooth } from "./seeArch";

export type RowAnchors = readonly [Point, Point, Point, Point];

/** A tooth as the photograph measured it: both contacts, the neck and the edge where it gave them. */
export type MeasuredTooth = { readonly neck?: Point; readonly edge?: Point; readonly l: Point; readonly r: Point };

const asMeasured = (a: RowAnchors): MeasuredTooth => ({ neck: a[0], edge: a[1], l: a[2], r: a[3] });

export type ArchPlacement = {
  readonly anchors: RowAnchors;
  /** The crown's turn to the lens, degrees, within its class's range. */
  readonly turnDeg: number;
  /** Share of its face behind its mesial neighbour. */
  readonly hidden: number;
  /** Behind the incisal contact along the line of sight, mm. */
  readonly depthMm: number;
  /** Photo px per millimetre of the tooth, at its depth (the camera's scale; the tooth drawn as a body takes it). */
  readonly pxPerMm: number;
};

export type ArchRow = {
  readonly own: ArchFit;
  readonly designed: ArchFit;
  readonly places: ReadonlyMap<number, ArchPlacement>;
};

/** How far a tooth behind the canine leans in a frontal photograph at most, degrees (as the canine: `scene/placeRow.ts`). */
const SEEN_LEAN_DEG = 1;

/** The largest share of a crown's box that stands behind its mesial neighbour. */
const MAX_BEHIND = 0.12;

const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** Per quadrant: which anchor is the mesial contact (q1's mesial is the photo's right). */
const mesialOf = (fdi: number, a: RowAnchors) => (Math.floor(fdi / 10) === 1 ? a[3] : a[2]);
const distalOf = (fdi: number, a: RowAnchors) => (Math.floor(fdi / 10) === 1 ? a[2] : a[3]);
const mesialM = (fdi: number, t: MeasuredTooth) => (Math.floor(fdi / 10) === 1 ? t.r : t.l);
const distalM = (fdi: number, t: MeasuredTooth) => (Math.floor(fdi / 10) === 1 ? t.l : t.r);

/** The marks of a row (the measured teeth or the designed ones). */
export function marksOfAnchors(anchors: ReadonlyMap<number, MeasuredTooth>): ArchMarks {
  const seams: { mesial: number; distal: number; x: number; y: number }[] = [];
  const a11 = anchors.get(11), a21 = anchors.get(21);
  if (a11 && a21) { const p = mid(mesialM(11, a11), mesialM(21, a21)); seams.push({ mesial: 11, distal: 21, ...p }); }
  for (const q of [1, 2]) for (let pos = 1; pos < 7; pos++) {
    const a = anchors.get(q * 10 + pos), b = anchors.get(q * 10 + pos + 1);
    if (!a || !b) continue;
    const p = mid(distalM(q * 10 + pos, a), mesialM(q * 10 + pos + 1, b));
    seams.push({ mesial: q * 10 + pos, distal: q * 10 + pos + 1, ...p });
  }
  // The last measured tooth of a side: its distal contact is its silhouette against the next one.
  for (const q of [1, 2]) {
    let last = 0;
    for (let pos = 1; pos <= 7; pos++) if (anchors.has(q * 10 + pos)) last = pos; else break;
    const a = last >= 3 ? anchors.get(q * 10 + last) : undefined;
    if (a && last < 7) seams.push({ mesial: q * 10 + last, distal: q * 10 + last + 1, ...distalM(q * 10 + last, a) });
  }
  const tips = [...anchors].flatMap(([fdi, a]) => (a.edge ? [{ fdi, point: a.edge }] : []));
  const zeniths = [...anchors].flatMap(([fdi, a]) => (a.neck ? [{ fdi, point: a.neck }] : []));
  return { seams, tips, zeniths };
}

/** The class turn ± the range a crown's face can be read at (`crownShape.ts`), in steps of 2°. */
export function archTurnFor(fdi: number, turnDeg: number): number {
  const base = ARCH_TURN_DEG[toothClassOf(fdi)];
  const t = Math.max(base - 14, Math.min(base + 16, turnDeg));
  return Math.round(t / 2) * 2;
}

/**
 * Places `targets` (canines and teeth behind them) by the arch. `measured` are the person's teeth as
 * the photograph shows them, `designed` the designed front row (12–22 at least, the canines when
 * designed). Null when the photograph did not give a sane arch: the caller keeps its own way.
 */
export function placeByArch(
  measured: ReadonlyMap<number, MeasuredTooth>,
  designed: ReadonlyMap<number, RowAnchors>,
  targets: readonly number[],
  options: {
    readonly kind?: "retracted" | "portrait";
    readonly widthsMm?: ReadonlyMap<number, number>;
    /**
     * "designed": the canine keeps the whole width the design gave it (a chosen proportion of the
     * front six on a portrait), the arch gives it only its turn and the teeth behind it start at its
     * distal edge. "arch" (default): its distal half is the arch's.
     */
    readonly canine?: "arch" | "designed";
  } = {},
): ArchRow | null {
  const ownMarks = marksOfAnchors(measured);
  const teeth = options.widthsMm ? { widthsMm: options.widthsMm } : {};
  const own = fitArch(ownMarks, { kind: options.kind ?? "retracted", teeth });
  if (!own?.ok) return null;
  const front = new Map([...designed].filter(([fdi]) => fdi % 10 <= 3).map(([fdi, a]) => [fdi, asMeasured(a)] as const));
  const fitted = fitArch(marksOfAnchors(front), { camera: own.camera, teeth }) ?? own;
  // The designed arch is held by the camera: its shape may go where the design asks, as long as it fits the design.
  const designedFit = fitted.rms < 0.1 && Number.isFinite(fitted.rms) ? fitted : own;
  const seen = designedFit.seen;
  const places = new Map<number, ArchPlacement>();
  for (const q of [1, 2] as const) {
    const side = q === 1 ? -1 : 1;
    const lateral = designed.get(q * 10 + 2), canine = designed.get(q * 10 + 3);
    const sLat = seen.get(q * 10 + 2), sCan = seen.get(q * 10 + 3);
    if (!lateral || !sLat || !sCan) continue;
    // Where the designed row meets the arch: its lateral's distal contact is the arch's 12|13 seam.
    const keepCanine = options.canine === "designed" && !!canine;
    const sFirst = seen.get(q * 10 + 4);
    const join = canine ? mid(distalOf(q * 10 + 2, lateral), mesialOf(q * 10 + 3, canine)) : distalOf(q * 10 + 2, lateral);
    const dx = keepCanine && sFirst ? distalOf(q * 10 + 3, canine!).x - sFirst.seam.x : join.x - sCan.seam.x;
    const dy = canine ? canine[1].y - sCan.tip.y : 0;
    const shift = (p: Point): Point => ({ x: p.x + dx, y: p.y + dy });
    for (const fdi of targets) {
      if (Math.floor(fdi / 10) !== q || fdi % 10 < 3) continue;
      const s: SeenTooth | undefined = seen.get(fdi);
      if (!s) continue;
      const cam = designedFit.camera;
      const base = { turnDeg: archTurnFor(fdi, s.turnDeg), hidden: s.hidden, depthMm: s.depthMm, pxPerMm: (cam.pxPerMm * cam.distanceMm) / Math.max(1, cam.distanceMm + s.depthMm) };
      if (fdi % 10 === 3) {
        if (!canine) continue;
        if (keepCanine) { places.set(fdi, { ...base, anchors: canine }); continue; }
        // The canine: its own neck, tip and mesial contact; the distal contact where the arch puts its silhouette.
        const distal = { x: s.distalEdge.x + dx, y: distalOf(fdi, canine).y };
        const anchors: RowAnchors = q === 1 ? [canine[0], canine[1], distal, canine[3]] : [canine[0], canine[1], canine[2], distal];
        if (side * (distal.x - mesialOf(fdi, canine).x) > 1) places.set(fdi, { ...base, anchors });
        continue;
      }
      // A crown's box has its long axis over its middle (the generator stands the zenith over the
      // face's centroid): the axis keeps its tilt and moves to the middle of the face the camera sees.
      const z0 = shift(s.zenith), t0 = shift(s.tip);
      const far = { x: s.distalEdge.x + dx, y: 0 };
      // Behind its neighbour the crown reaches only a little: enough that the contact is an overlap,
      // not so far that the neighbour's soft edge shows a second outline through it.
      const seamX = s.seam.x + dx, visible = Math.abs(far.x - seamX);
      const behind = Math.min(Math.max(0, side * (seamX - (s.mesialX + dx))), (MAX_BEHIND / (1 - MAX_BEHIND)) * visible);
      const near = { x: seamX - side * behind, y: 0 };
      // The axis stands in the middle of the face the camera sees and leans no more than a side tooth does
      // in a frontal photograph (`SEEN_LEAN_DEG`): the arch's inclination to the palate, seen from the front
      // on a tooth at the arch's turn, would lean it some seven degrees, and the person's own stand upright.
      const middle = (near.x + far.x) / 2, most = Math.tan((SEEN_LEAN_DEG * Math.PI) / 180) * Math.abs(t0.y - z0.y) / 2;
      const half = Math.max(-most, Math.min(most, (t0.x - z0.x) / 2));
      const neck = { x: middle - half, y: z0.y }, edge = { x: middle + half, y: t0.y };
      const midY = (neck.y + edge.y) / 2;
      near.y = midY; far.y = midY;
      const anchors: RowAnchors = q === 1 ? [neck, edge, far, near] : [neck, edge, near, far];
      places.set(fdi, { ...base, anchors });
    }
  }
  return { own, designed: designedFit, places };
}
