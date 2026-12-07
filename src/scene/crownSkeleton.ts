/**
 * The skeleton of each designed tooth, worked out before its crown
 * (`crownShape.ts`): the gingival zenith, the contacts with both neighbours,
 * the incisal corners and the incisal edge or cusp tip, in the tooth's box
 * (its frame: zenith level, long axis, width between the contacts, length to
 * the edge). A row of teeth gets its contacts from one line through the row,
 * so neighbours share the level at which they touch.
 *
 * Sources of the numbers (fractions of a tooth's own box unless said):
 * - Contact heights of the front teeth: the apparent connector between the
 *   centrals is 50 % of the central's length, central–lateral 40 %,
 *   lateral–canine 30 % (Morley J, Eubank JK, J Am Dent Assoc
 *   2001;132:39–45), measured from the tip of the papilla, which stands at
 *   about 40 % of the crown length from the zenith (Chu SJ, Tarnow DP, Tan JH,
 *   Stappert CF, Int J Periodontics Restorative Dent 2009;29:385–393). The
 *   contact point drawn is where the two outlines touch, a little cervical of
 *   the connector's incisal end; with this module's apparent lengths and
 *   zenith levels (`teeth2d.ts`, `fitPairedCrowns.ts`) that puts it at 0.82 /
 *   0.72 of the central, 0.76 / 0.64 of the lateral, 0.67 of the canine.
 * - Contacts behind the canine: the canine's distal contact in the middle of
 *   its middle third, the premolars' near the junction of the occlusal and
 *   middle thirds (Nelson SJ, Wheeler's Dental Anatomy, Physiology and
 *   Occlusion, 10th ed., 2015, chapters 6–10).
 * - Zenith offset distal of the long axis: 0.90 mm central, 0.29 mm lateral,
 *   0.06 mm canine (Choi BR et al., J Korean Acad Prosthodont 2011; also Chu
 *   SJ et al., J Esthet Restor Dent 2009;21:113–120), premolars about 0.3 mm
 *   (Pankhem et al., J Dent Assoc Thai / JDMS 2021); as fractions of the
 *   crowns' widths (Wheeler, as in `teeth/classes.ts`).
 * - Incisal corners: the mesioincisal angle of a central nearly square, the
 *   distoincisal one rounder; laterals rounder on both; incisal embrasures
 *   that open from the centrals to the canines (Wheeler; Morley & Eubank
 *   2001; Chiche GJ, Pinault A, Esthetics of Anterior Fixed Prosthodontics,
 *   Quintessence 1994). The values below are this module's reading of those
 *   descriptions; the chosen crown's own corners are blended in half and half,
 *   so a square form keeps squarer corners than a tapered one. A lateral's
 *   mesial angle starts to round about 5 % of the length from the edge, its
 *   distal one about 15 % (readings of drawings of model teeth).
 */
import type { CrownFamily, ToothDesign } from "../core/view";
import {
  crownFace,
  drawnAsBody,
  baseTurnDeg,
  faceSkeleton,
  fromBoxNormal,
  generateCrownOutline,
  generatesCrown,
  handPoseOf,
  LAYOUT,
  readLayoutSkeleton,
  resolveCrownSource,
  toBoxNormal,
  toothBox,
  type Skeleton,
  type ToothBox,
} from "./crownShape";
import { CROWN_MM } from "../teeth/classes";
import { morphDefaults } from "../teeth/morphology";
import { isEditLocked } from "./editScope";
import { toothClassOf, type ToothClass } from "./teeth2d";

type Norm = {
  /** Contact heights, fraction of the box length from its top. */
  readonly mesialContact: number;
  readonly distalContact: number;
  /** Zenith offset towards distal, fraction of the box width. */
  readonly zenithDistal: number;
  /** Corners (w from the box middle, mesial positive; u from the top). */
  readonly mesialCorner: readonly [number, number];
  readonly distalCorner: readonly [number, number];
  /** Where the tip stands across the tooth (incisors: the middle of the edge between the corners). */
  readonly tipW: number | null;
};

export const SKELETON_NORMS: Readonly<Record<ToothClass, Norm>> = {
  central: { mesialContact: 0.82, distalContact: 0.72, zenithDistal: 0.106, mesialCorner: [0.45, 0.975], distalCorner: [-0.4, 0.93], tipW: null },
  lateral: { mesialContact: 0.76, distalContact: 0.64, zenithDistal: 0.045, mesialCorner: [0.43, 0.985], distalCorner: [-0.38, 0.93], tipW: null },
  canine: { mesialContact: 0.67, distalContact: 0.56, zenithDistal: 0.008, mesialCorner: [0.36, 0.83], distalCorner: [-0.37, 0.75], tipW: 0.02 },
  premolar1: { mesialContact: 0.64, distalContact: 0.6, zenithDistal: 0.04, mesialCorner: [0.36, 0.84], distalCorner: [-0.36, 0.82], tipW: 0.04 },
  premolar2: { mesialContact: 0.62, distalContact: 0.6, zenithDistal: 0.04, mesialCorner: [0.36, 0.85], distalCorner: [-0.36, 0.84], tipW: 0.03 },
  molar1: { mesialContact: 0.62, distalContact: 0.56, zenithDistal: 0.03, mesialCorner: [0.4, 0.88], distalCorner: [-0.4, 0.86], tipW: 0.12 },
  molar2: { mesialContact: 0.6, distalContact: 0.55, zenithDistal: 0.03, mesialCorner: [0.4, 0.87], distalCorner: [-0.4, 0.85], tipW: 0.1 },
};

/**
 * The lower front teeth's own: a lower incisor is nearly symmetric, its zenith in the middle, its two contacts high
 * and almost level near the edge, its corners square (the distal one of a lateral a little rounder); a lower
 * canine's contacts stand higher than an upper one's. Behind the canine the upper classes' norms serve.
 */
const LOWER_NORMS: Partial<Record<ToothClass, Norm>> = {
  central: { mesialContact: 0.86, distalContact: 0.84, zenithDistal: 0, mesialCorner: [0.45, 0.98], distalCorner: [-0.44, 0.97], tipW: null },
  lateral: { mesialContact: 0.85, distalContact: 0.8, zenithDistal: 0.02, mesialCorner: [0.45, 0.98], distalCorner: [-0.42, 0.95], tipW: null },
  canine: { mesialContact: 0.76, distalContact: 0.66, zenithDistal: 0, mesialCorner: [0.36, 0.86], distalCorner: [-0.37, 0.78], tipW: 0.03 },
};
/** The norm of a tooth's skeleton: its class's, of its arch. */
export function skeletonNorm(fdi: number): Norm {
  const cls = toothClassOf(fdi);
  return (fdi > 30 ? LOWER_NORMS[cls] : undefined) ?? SKELETON_NORMS[cls];
}

/** How far each contact moves (box lengths) for a unit of M/D asymmetry beyond the class's. */
const ASYMMETRY_SPREAD = 0.05;

/** Share of the chosen crown's own corner and tip in the skeleton. */
const FORM_SHARE = 0.5;

/**
 * A lateral's corners take less of their height from the crown: the scanned laterals' are those of an egg (the
 * mesial one some 12 % of the length over the edge, higher than the distal one), and half of that left the edge a
 * V under the tip, a drop. How round a lateral's angles are its radii say (`crownShape.ts`, `lateralEdge`).
 */
const LATERAL_CORNER_SHARE = 0.2;

/** However narrow a side tooth is seen, its corners keep at least this share of their drop from the tip: flatter, its edge is a ruler's. */
const LEAST_CUSP = 0.75;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export type SkeletonOptions = {
  readonly fallbackFamily?: CrownFamily;
  /** The same tooth before its outline was mapped anew: the skeleton its outline carried, in box fractions. */
  readonly carriedFrom?: ToothDesign;
  /** Keep the corners the outline carries instead of taking them from the form and the norms again. */
  readonly keepCorners?: boolean;
  /** Take the contact heights from the norm and the form, not from the outline. */
  readonly freshContacts?: boolean;
  /** Contact heights from the row (fractions of the box length). */
  readonly contacts?: { readonly mesial?: number; readonly distal?: number };
};

/** The skeleton of a tooth in its current box. */
export function toothSkeleton(tooth: ToothDesign, options: SkeletonOptions = {}): Skeleton | null {
  if (!generatesCrown(tooth.fdi)) return null;
  const cls = toothClassOf(tooth.fdi);
  const norm = skeletonNorm(tooth.fdi);
  const carried = readLayoutSkeleton(tooth) ?? (options.carriedFrom ? readLayoutSkeleton(options.carriedFrom) : null);
  const src = resolveCrownSource(tooth, options.fallbackFamily);
  if (!src) return null;
  const box = toothBox(tooth);
  if (!(box.width > 1 && box.length > 1)) return null;
  const hand = handPoseOf(tooth);
  const face = crownFace(src, tooth.fdi, baseTurnDeg(src, tooth, box) + hand.turnDeg, hand.torqueDeg);
  if (!face) return null;
  const own = faceSkeleton(face);
  const blend = (a: number, b: number) => a * (1 - FORM_SHARE) + b * FORM_SHARE;
  // A cusp's slopes are angles of the tooth, not shares of its box: a canine or a premolar seen narrow (turned
  // with the arch, its mesial part behind its neighbour) keeps the angle of its cusp, so its corners stand
  // nearer the tip's level than on the crown seen whole. Without this a side tooth in half its width had a
  // cusp of ninety degrees and read as a pointed leaf. The norm's corners are those of the class's whole
  // crown (`CROWN_MM`), the form's those of its own face.
  const aspect = box.width / box.length;
  const narrowed = (reference: number) => (norm.tipW === null ? 1 : Math.max(LEAST_CUSP, Math.min(1, aspect / reference)));
  const classAspect = CROWN_MM[cls].width / CROWN_MM[cls].length;
  let fMinW = Infinity, fMaxW = -Infinity, fMinU = Infinity, fMaxU = -Infinity;
  for (const q of face.polygon) { fMinW = Math.min(fMinW, q.x); fMaxW = Math.max(fMaxW, q.x); fMinU = Math.min(fMinU, q.y); fMaxU = Math.max(fMaxU, q.y); }
  const faceAspect = (fMaxW - fMinW) / Math.max(1e-6, fMaxU - fMinU);
  const share = cls === "lateral" ? LATERAL_CORNER_SHARE : FORM_SHARE;
  const cornerU = (normU: number, ownU: number) => 1 - ((1 - normU) * narrowed(classAspect) * (1 - share) + (1 - ownU) * narrowed(faceAspect) * share);
  let mesialCorner = { x: blend(norm.mesialCorner[0], own.mesialCorner.x), y: cornerU(norm.mesialCorner[1], own.mesialCorner.y) };
  let distalCorner = { x: blend(norm.distalCorner[0], own.distalCorner.x), y: cornerU(norm.distalCorner[1], own.distalCorner.y) };
  // A canine or a premolar stands upright in a frontal photograph: its cusp in the middle of what is seen of
  // it and its zenith over the cusp (`SKELETON_NORMS`). A scanned crown turned with the arch shows its tip
  // and the corner of its cut neck wherever its own bulge puts them, and a skeleton that took them from it
  // leaned every side tooth by some five degrees. The form's own tip and zenith are followed only as far as
  // a hand has turned or inclined the crown from where the arch put it.
  const side = norm.tipW !== null;
  const handless = side && (hand.turnDeg !== 0 || hand.torqueDeg !== 0) ? crownFace(src, tooth.fdi, baseTurnDeg(src, tooth, box), 0) : null;
  const rest = handless ? faceSkeleton(handless) : own;
  let tipW = norm.tipW === null ? (mesialCorner.x + distalCorner.x) / 2 : norm.tipW + FORM_SHARE * (own.tip.x - rest.tip.x);
  if (options.keepCorners && carried) {
    mesialCorner = carried.mesialCorner;
    distalCorner = carried.distalCorner;
    tipW = carried.tip.x;
  }
  // A contact on a nearly straight side is a poorly defined point on any crown;
  // its height is shared between the norm and the form like the corners.
  // The form may name its contacts (a share of the length from the edge, taken whole) or how much lower its
  // distal side falls than the class's (`mdAsymmetry`: the two contacts part or close about their middle).
  const params = tooth.form?.params;
  const asym = typeof params?.mdAsymmetry === "number" ? params.mdAsymmetry - morphDefaults(tooth.fdi).mdAsymmetry : 0;
  const setContact = (top: number | undefined, normU: number, ownU: number) =>
    typeof top === "number" ? 1 - top : blend(normU, ownU);
  let mesialContact = options.contacts?.mesial ?? (options.freshContacts ? undefined : carried?.mesialContact.y)
    ?? setContact(params?.mesialContactTop, norm.mesialContact + ASYMMETRY_SPREAD * asym, own.mesialContact.y);
  let distalContact = options.contacts?.distal ?? (options.freshContacts ? undefined : carried?.distalContact.y)
    ?? setContact(params?.distalContactTop, norm.distalContact - ASYMMETRY_SPREAD * asym, own.distalContact.y);
  mesialContact = clamp(mesialContact, 0.3, 0.93);
  distalContact = clamp(distalContact, 0.3, 0.93);
  // A corner stands incisal of its contact and inside the width.
  mesialCorner = { x: clamp(mesialCorner.x, 0.05, 0.49), y: clamp(mesialCorner.y, mesialContact + 0.04, 0.995) };
  distalCorner = { x: clamp(distalCorner.x, -0.49, -0.05), y: clamp(distalCorner.y, distalContact + 0.04, 0.995) };
  tipW = clamp(tipW, distalCorner.x + 0.05, mesialCorner.x - 0.05);
  return {
    // The zenith's offset is shared with the form too: the whole offset of the norm, laid on a
    // crown whose own zenith is centred, leans its whole neck distally.
    zenith: { x: side ? -norm.zenithDistal + FORM_SHARE * clamp(own.zenith.x - rest.zenith.x, -0.2, 0.2) : blend(-norm.zenithDistal, clamp(own.zenith.x, -0.2, 0.2)), y: 0 },
    mesialContact: { x: 0.5, y: mesialContact },
    mesialCorner,
    tip: { x: tipW, y: 1 },
    distalCorner,
    distalContact: { x: -0.5, y: distalContact },
  };
}

/** Whether this tooth's outline is generated (built-in, imported or parametric crown, upper arch, editable). */
function regenerable(tooth: ToothDesign): boolean {
  return editableInRow(tooth) && !!tooth.form;
}

/** A tooth whose box the row may join to its neighbours'. */
function editableInRow(tooth: ToothDesign): boolean {
  return generatesCrown(tooth.fdi) && tooth.state !== "kept" && !isEditLocked(tooth) && !tooth.pose3d;
}

/** The tooth with its outline generated again under its skeleton. */
export function regenerateTooth(tooth: ToothDesign, options: SkeletonOptions = {}): ToothDesign {
  if (!regenerable(tooth)) return tooth;
  const skeleton = toothSkeleton(tooth, options);
  if (!skeleton) return tooth;
  const outline = generateCrownOutline(tooth, skeleton, { fallbackFamily: options.fallbackFamily });
  return outline ? { ...tooth, outline } : tooth;
}

/** The points of a crown's form a hand can take on the photograph. */
export type ShapePoint = "mesialContact" | "mesialCorner" | "tip" | "distalCorner" | "distalContact";
export const SHAPE_POINTS: readonly ShapePoint[] = ["mesialContact", "mesialCorner", "tip", "distalCorner", "distalContact"];

/** Where the shape points of a generated crown stand, photo px; null for a crown that is not generated. */
export function shapePointsOf(tooth: ToothDesign): Record<ShapePoint, { x: number; y: number }> | null {
  // A side tooth drawn as a body has no points to bend: it is turned, scaled and moved (`drawnAsBody`).
  if (!regenerable(tooth) || drawnAsBody(tooth) || tooth.outline.length !== LAYOUT.count || !readLayoutSkeleton(tooth)) return null;
  return Object.fromEntries(SHAPE_POINTS.map((k) => [k, tooth.outline[LAYOUT[k]]!])) as Record<ShapePoint, { x: number; y: number }>;
}

/** A tooth's mesial neighbour in its row: the next tooth of its side, or the other central across the midline. */
function mesialNeighbour(fdi: number): number | null {
  const q = Math.floor(fdi / 10), i = fdi % 10;
  if (i === 1) return q === 1 ? 21 : q === 2 ? 11 : q === 3 ? 41 : q === 4 ? 31 : null;
  return q * 10 + i - 1;
}

/**
 * Generates the crowns of a row under skeletons whose contacts come from one
 * line through the row: two neighbours touch at one level, the mean of the
 * levels their norms give, so the row is coherent by construction.
 */
export function regenerateRow(
  teeth: readonly ToothDesign[],
  options: Omit<SkeletonOptions, "contacts" | "carriedFrom"> & {
    readonly only?: ReadonlySet<number>;
    /**
     * Move the box edges of neighbours meant to touch to one contact point.
     * For a row being laid out (a proposal, a fit to the photographs); a change
     * of library keeps every width as it is (ACCEPTANCE E3).
     */
    readonly join?: boolean;
  } = {},
): ToothDesign[] {
  const byFdi = new Map(teeth.map((t) => [t.fdi, t]));
  // Every editable generated neighbour gives its contact level; only `only` is generated again.
  const boxes = new Map(teeth.filter(editableInRow).map((t) => [t.fdi, toothBox(t)]));
  // Each tooth's own contact heights (norm and form), before the row joins them.
  const defaults = new Map<number, Skeleton>();
  for (const t of teeth) {
    if (!boxes.has(t.fdi)) continue;
    const own = toothSkeleton(t, { ...options, freshContacts: true });
    if (own) defaults.set(t.fdi, own);
  }
  const contacts = new Map<number, { mesial?: number; distal?: number }>();
  const set = (fdi: number, side: "mesial" | "distal", u: number) => contacts.set(fdi, { ...contacts.get(fdi), [side]: u });
  const edges = new Map<number, { vMin: number; vMax: number }>();
  const shift = (fdi: number, box: ToothBox, side: "mesial" | "distal", dv: number) => {
    const e = edges.get(fdi) ?? { vMin: 0, vMax: 0 };
    // The mesial edge is vMax where mesial is towards v.
    const key = (side === "mesial") === (box.ms > 0) ? "vMax" : "vMin";
    edges.set(fdi, { ...e, [key]: e[key] + dv });
  };
  for (const [fdi, box] of boxes) {
    const m = mesialNeighbour(fdi);
    const mb = m !== null ? boxes.get(m) : undefined;
    // The central pair is one contact, taken once.
    if (m === null || !mb || !byFdi.get(m) || fdi === 21 || fdi === 31) continue;
    // This tooth's mesial contact meets the neighbour's (distal, or mesial at the midline).
    const neighbourSide: "mesial" | "distal" = fdi % 10 === 1 ? "mesial" : "distal";
    const own = defaults.get(fdi)?.mesialContact.y;
    const theirs = defaults.get(m)?.[neighbourSide === "mesial" ? "mesialContact" : "distalContact"].y;
    if (own === undefined || theirs === undefined) continue;
    const a = fromBoxNormal(box, { x: 0.5, y: own });
    const b = fromBoxNormal(mb, { x: neighbourSide === "mesial" ? 0.5 : -0.5, y: theirs });
    const down = { x: box.u.x + mb.u.x, y: box.u.y + mb.u.y };
    const dl = Math.hypot(down.x, down.y) || 1;
    const level = ((a.x + b.x) * down.x + (a.y + b.y) * down.y) / (2 * dl);
    const uAt = (bx: typeof box, side: number) => {
      const top = fromBoxNormal(bx, { x: side, y: 0 });
      const along = (bx.u.x * down.x + bx.u.y * down.y) / dl;
      return (level - (top.x * down.x + top.y * down.y) / dl) / (bx.length * Math.max(0.5, along));
    };
    const ua = uAt(box, 0.5), ub = uAt(mb, neighbourSide === "mesial" ? 0.5 : -0.5);
    set(fdi, "mesial", ua);
    set(m, neighbourSide, ub);
    // Teeth meant to touch meet at one point: each box edge goes half way to the other at the contact level.
    const pa = fromBoxNormal(box, { x: 0.5, y: ua }), pb = fromBoxNormal(mb, { x: neighbourSide === "mesial" ? 0.5 : -0.5, y: ub });
    const gap = Math.hypot(pa.x - pb.x, pa.y - pb.y);
    // Only a gap is closed; an overlap is the distal tooth standing behind its neighbour.
    const mesialDir = { x: box.ms * box.v.x, y: box.ms * box.v.y };
    const apart = (pb.x - pa.x) * mesialDir.x + (pb.y - pa.y) * mesialDir.y > 0;
    const formed = !!byFdi.get(fdi)?.form && !!byFdi.get(m)?.form;
    if (options.join && formed && apart && gap > 1e-6 && gap < JOIN_GAP * Math.min(box.width, mb.width)) {
      // A neighbour that is not generated again stays; the other comes all the way.
      const regen = (f: number) => !options.only || options.only.has(f);
      const t = regen(fdi) && regen(m) ? 0.5 : regen(fdi) ? 1 : 0;
      const mid = { x: pa.x + (pb.x - pa.x) * t, y: pa.y + (pb.y - pa.y) * t };
      shift(fdi, box, "mesial", (mid.x - pa.x) * box.v.x + (mid.y - pa.y) * box.v.y);
      shift(m, mb, neighbourSide, (mid.x - pb.x) * mb.v.x + (mid.y - pb.y) * mb.v.y);
    }
  }
  return teeth.map((t) => {
    if (!boxes.has(t.fdi) || (options.only && !options.only.has(t.fdi))) return t;
    return regenerateTooth(withEdges(t, boxes.get(t.fdi)!, edges.get(t.fdi)), { ...options, contacts: contacts.get(t.fdi) });
  });
}

/** Neighbours further apart than this share of the narrower width at their contact were set apart on purpose. */
const JOIN_GAP = 0.2;

/** The outline with its box edges moved along v (photo px, + towards v). */
function withEdges(tooth: ToothDesign, box: ToothBox, moves: { vMin: number; vMax: number } | undefined): ToothDesign {
  if (!moves || (Math.abs(moves.vMin) < 1e-6 && Math.abs(moves.vMax) < 1e-6)) return tooth;
  const vMin = box.vMin + moves.vMin, vMax = box.vMax + moves.vMax;
  if (!(vMax - vMin > 1)) return tooth;
  const k = (vMax - vMin) / box.width;
  const outline = tooth.outline.map((p) => {
    const dx = p.x - box.zenith.x, dy = p.y - box.zenith.y;
    const v = dx * box.v.x + dy * box.v.y, u = dx * box.u.x + dy * box.u.y;
    const nv = vMin + (v - box.vMin) * k;
    return { x: box.zenith.x + box.v.x * nv + box.u.x * u, y: box.zenith.y + box.v.y * nv + box.u.y * u };
  });
  return { ...tooth, outline };
}

export { toBoxNormal };
