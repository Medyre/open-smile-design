/**
 * The necks of the designed crowns on a photograph that shows the gum.
 *
 * A crown keeps the form of a tooth. What the photograph measures (the gum's
 * level over a crown, where its zenith stands, how square its scallop is)
 * says where the neck is and how full it is; it never draws the neck. A
 * margin read from a photograph steps and saws where the gum is wet, and an
 * outline cut on it is a polygon, not a tooth (* "the crowns are not teeth in shape"). So the neck of every generated crown
 * shown on such a photograph is one smooth arch of a tooth's own kind:
 *
 * - it leaves each contact along the crown's side and rounds over to the
 *   zenith: a quarter of a superellipse on each side of the zenith, convex
 *   everywhere, with no corner and no straight run;
 * - where the design leaves the margin about where it is, the top of the arch
 *   stands on the gum's zenith (the arch that fits the line read, `scallop.ts`,
 *   not the line), and where that arch fits the line well the zenith's place
 *   across the crown and the fullness of the two shoulders are the gum's too;
 * - where the line is too rough to say more than a level, the arch has the
 *   level and a tooth's own fullness: a hair of gum or of the old tooth may
 *   show beside it, a dent may not;
 * - a tooth whose planned zenith stands away from the gum (a gingival
 *   correction, by the chosen architecture or by hand) has the same arch up to
 *   its planned zenith, so beside a seated neighbour both leave their shared
 *   contact the same way and no wedge opens between them.
 *
 * This is how a crown is shown on that photograph; the plan keeps the crown
 * as designed.
 */
import type { Point, ToothDesign, ViewPlan } from "../core/view";
import { LAYOUT, readLayoutSkeleton } from "./crownShape";
import { ZENITH_DROP_SHARE } from "../arch/seeArch";
import { applyToothEdit } from "./edit";
import { fitScallop } from "./scallop";
import { toothClassOf, toothFrame } from "./teeth2d";
import { baseOutline, hasPull } from "./toothPull";

/**
 * A planned zenith further than this share of the crown's length from the gum
 * is a gingival correction and keeps its planned level. About a millimetre on a
 * central incisor, the least a correction is made for; nearer, the difference
 * is how exactly a neck was read and proposed, not an intent. `apical`: the
 * plan takes gum away (a longer crown); `coronal`: the plan would leave the
 * old tooth bare under the gum, which no plan intends, so the gum is followed
 * from further off.
 */
export const SEAT_TOLERANCE = { apical: 0.1, coronal: 0.16 } as const;
/**
 * The teeth and the gum are separate layers ("the photo with its references in one
 * layer, the teeth in another, the gum's adaptation in another"). A crown is shown as the hand put it; only the gum
 * layer changes how its neck is seen. A crown whose gum was not planned in the Gingiva stage and whose neck reaches
 * above the photograph's gum goes under the gum: its neck is shown on the gum line. Moved down from the gum it keeps
 * its neck, and the gum layer brings the gum down to it (`designedGum`); it is never stretched up to the gum, which
 * lengthened some crowns of a row moved down by hand and left the others apart from them. `apical`: how far up (crown lengths) a neck is still taken under the gum; `coronal`: the hair
 * below the gum within which a neck still counts as standing on it. Without the gum layer (no gum line) nothing is
 * seated.
 */
export const FOLLOW_GUM = { apical: 0.6, coronal: 0.03 } as const;
/** The key in a crown's form record that says its gum was planned by hand in the Gingiva stage. */
export const GUM_PLANNED = "gum.planned";
const GUM_PHOTO_SUPPORT = "gum.photoSupport";
type GumPhotoSupport = 0 | 1 | 2;
/** How a locally edited crown used to support the neighbouring photo-seated necks. */
export function gumPhotoSupport(tooth: ToothDesign): GumPhotoSupport {
  const value = tooth.form?.params?.[GUM_PHOTO_SUPPORT];
  return value === 1 || value === 2 ? value : 0;
}
/** The gum over this crown was planned in the Gingiva stage (a pattern, the zeniths moved, a zenith dragged). */
export const gumPlanned = (tooth: ToothDesign): boolean => tooth.form?.params?.[GUM_PLANNED] === 1;
/** The crown with its gum marked as planned by hand, or as following the photograph's gum. */
export function withGumPlanned(tooth: ToothDesign, planned: boolean, support: GumPhotoSupport = 0): ToothDesign {
  if (!tooth.form || (gumPlanned(tooth) === planned && gumPhotoSupport(tooth) === support)) return tooth;
  const params: Record<string, number> = { ...tooth.form.params };
  if (planned) params[GUM_PLANNED] = 1;
  else delete params[GUM_PLANNED];
  if (planned && support) params[GUM_PHOTO_SUPPORT] = support;
  else delete params[GUM_PHOTO_SUPPORT];
  return { ...tooth, form: { ...tooth.form, params } };
}
/**
 * A row that is being proposed is brought to the gum from as far as a crown can still be one: nothing
 * was planned yet, and a design follows the gum it finds unless a correction is asked for.
 */
export const PROPOSAL_REACH = { apical: 0.6, coronal: 0.45 } as const;
/**
 * Where the line read over a crown is not one clean arch (the crown does not stand where the person's
 * tooth does and a papilla hangs in its span; the gum is wet or pale and the line wanders), its level
 * is a hint and no more: a proposed neck goes towards it by at most this share of the crown's length,
 * and a neck shown is not moved to it.
 */
const ROUGH_REACH = 0.1;
/**
 * The two central incisors of a design are a pair: their zeniths stand at one level. Where the gum over the
 * two differs by no more than this share of their length, both necks stand on the higher of the two (the
 * shorter tooth is shown lengthened into its gum, which is what levelling two centrals means; on the lower
 * gum the longer tooth's own neck would be left bare above its crown). Further apart, one of the two was
 * read wrong or the teeth are not a pair any more, and each keeps its own gum.
 */
export const CENTRALS_LEVEL = 0.3;
/** How far under the gum's edge a seated neck stands, photo pixels. */
const UNDER_GUM = 1.2;
/** The fullness of a neck's shoulders (the superellipse's exponent): a tooth's own, and what a gum may ask for. */
const FULLNESS = { own: 2.6, least: 2.2, most: 2.9 } as const;
/**
 * A premolar keeps its own neck, seated: its crown narrows from its contacts, low on it, to about two thirds of its
 * width at the junction (`crownShape.ts`, `premolarFace`), which no quarter of a superellipse from the contacts draws
 * (as an incisor's it stood as wide as its crown, a column under a dome: a capsule). Its own neck is stretched or
 * pressed between its contacts' level and the gum's (`ownNeckAt`).
 */
const premolar = (fdi: number) => fdi < 30 && (toothClassOf(fdi) === "premolar1" || toothClassOf(fdi) === "premolar2");

/** A premolar's own neck (distal contact → mesial contact, box-local) with its top at `top`, each side from its contact's level. */
function ownNeckAt(tooth: ToothDesign, local: (p: Point) => Point, mesialU: number, distalU: number, top: number): Point[] {
  const own = [...tooth.outline.slice(LAYOUT.distalContact), ...tooth.outline.slice(0, LAYOUT.mesialContact + 1)].map(local);
  const highest = Math.min(...own.map((p) => p.y));
  let zi = 0;
  for (let i = 1; i < own.length; i++) if (own[i]!.y < own[zi]!.y) zi = i;
  return own.map((p, i) => {
    const c = i <= zi ? distalU : mesialU;
    return c - highest > 1e-6 ? { x: p.x, y: c - ((c - p.y) * (c - top)) / (c - highest) } : p;
  });
}
/** The line read fits its arch "well" when it stands off it by less than this share of the crown's width, typically. */
const CLEAN_MISFIT = 0.012;
/** The zenith stands at most this share of the width from the middle of the crown. */
const ZENITH_REACH = 0.1;
/** Points of a neck's quarter. */
const QUARTER = 20;

function levelAt(line: readonly Point[], x: number): number | null {
  if (line.length < 2) return null;
  // A contact a few pixels past the end of the line takes the line's last level.
  const slack = 3;
  if (x < line[0]!.x) return x >= line[0]!.x - slack ? line[0]!.y : null;
  if (x > line[line.length - 1]!.x) return x <= line[line.length - 1]!.x + slack ? line[line.length - 1]!.y : null;
  let a = 0, b = line.length - 1;
  while (b - a > 1) { const m = (a + b) >> 1; if (line[m]!.x <= x) a = m; else b = m; }
  const p = line[a]!, q = line[b]!;
  return p.y + (q.y - p.y) * ((x - p.x) / Math.max(1e-9, q.x - p.x));
}

function resample(pts: readonly Point[], count: number, withEnd: boolean): Point[] {
  const s = [0];
  for (let i = 1; i < pts.length; i++) s.push(s[i - 1]! + Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y));
  const total = s[s.length - 1]!;
  const out: Point[] = [];
  let j = 0;
  const steps = withEnd ? count - 1 : count;
  for (let k = 0; k < count; k++) {
    const t = total * (steps > 0 ? k / steps : 0);
    while (j < pts.length - 2 && s[j + 1]! < t) j++;
    const a = pts[j]!, b = pts[j + 1] ?? a;
    const f = (t - s[j]!) / Math.max(1e-12, s[j + 1]! - s[j]!);
    out.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });
  }
  return out;
}

/** What the gum says over a span of columns. */
export type GumOver = {
  /** The level of the gum's zenith there. */
  readonly zenith: number;
  /** The column the zenith stands at. */
  readonly at: number;
  /** The arch that fits the line (`fitScallop`), from the smaller x to the larger; absent where the line gave only a level. */
  readonly arch?: readonly Point[];
  /** Whether the line fits its arch well enough to shape a neck by. */
  readonly clean: boolean;
};

const read = new WeakMap<readonly Point[], Map<string, GumOver | null>>();

/**
 * The gum between two columns (the contacts of a crown): the zenith of the
 * arch that fits the line read there. Where the line has no single arch (a
 * papilla hangs inside the span because the crown does not stand where the
 * person's tooth does, or the line leaps), the level most of the line's top
 * agrees on. Null where the line was not read across the span.
 */
export function gumOver(line: readonly Point[] | undefined, x0: number, x1: number): GumOver | null {
  if (!line || line.length < 8) return null;
  const lo = Math.min(x0, x1), hi = Math.max(x0, x1), width = hi - lo;
  if (!(width > 4)) return null;
  const key = lo.toFixed(2) + " " + hi.toFixed(2);
  let known = read.get(line);
  if (!known) { known = new Map(); read.set(line, known); }
  if (known.has(key)) return known.get(key)!;
  if (known.size > 400) known.clear();
  const result = ((): GumOver | null => {
    const a = levelAt(line, lo), b = levelAt(line, hi);
    if (a === null || b === null) return null;
    const inner: number[] = [];
    for (let i = 0; i <= 24; i++) { const y = levelAt(line, lo + width * (0.18 + (0.64 * i) / 24)); if (y !== null) inner.push(y); }
    if (inner.length < 12) return null;
    inner.sort((p, q) => p - q);
    // The level the top of the line agrees on: two fifths of the way down its levels, so that a piece
    // lifted into the gum by a highlight (a third of the columns at most) does not set it.
    const top = inner[Math.floor(inner.length * 0.4)]!;
    // An end of the span is a papilla or the gum beside it: never above the zenith.
    const fit = fitScallop((x) => levelAt(line, x), { x: lo, y: Math.max(a, top) }, { x: hi, y: Math.max(b, top) });
    if (!fit) return { zenith: top, at: (lo + hi) / 2, clean: false };
    const middle = fit.points.filter((p) => p.x >= lo + 0.18 * width && p.x <= hi - 0.18 * width);
    const zenith = Math.min(...middle.map((p) => p.y));
    // The zenith's place: the middle of the arch's flat top.
    const flat = middle.filter((p) => p.y <= zenith + Math.max(0.5, 0.01 * width));
    const at = (flat[0]!.x + flat[flat.length - 1]!.x) / 2;
    // An arch far from the level most of the line agrees on has followed something that is not a margin.
    const sane = Math.abs(zenith - top) < 0.2 * width;
    const clean = sane && fit.misfit < CLEAN_MISFIT * width;
    return sane ? { zenith, at, arch: fit.points, clean } : { zenith: top, at: (lo + hi) / 2, clean: false };
  })();
  known.set(key, result);
  return result;
}

const contactsOf = (tooth: ToothDesign) => ({ mesial: tooth.outline[LAYOUT.mesialContact]!, distal: tooth.outline[LAYOUT.distalContact]! });

function gumOverTooth(tooth: ToothDesign, line: readonly Point[] | undefined): GumOver | null {
  const { mesial, distal } = contactsOf(tooth);
  return gumOver(line, mesial.x, distal.x);
}

/** An upper generated crown, upright enough to be read against a line that has one level per column. */
function shaped(tooth: ToothDesign): boolean {
  if (tooth.fdi >= 30 || tooth.state === "kept" || tooth.pose3d || tooth.outline.length !== LAYOUT.count) return false;
  if (!readLayoutSkeleton(tooth)) return false;
  const frame = toothFrame(tooth.outline);
  return frame.width > 4 && frame.length > 4 && frame.u.y > 0.5;
}

/** How far the planned zenith stands from the gum's, in crown lengths (+ = incisal of it); null where the gum was not read. */
function offGum(tooth: ToothDesign, gum: GumOver | null): number | null {
  if (!gum) return null;
  const frame = toothFrame(tooth.outline);
  // y grows towards the edge: a planned zenith above the gum's is apical of it.
  return (tooth.outline[0]!.y - gum.zenith) / frame.length;
}

function seatedOnPhoto(tooth: ToothDesign, gumLine: readonly Point[] | undefined): boolean {
  if (!shaped(tooth) || gumPlanned(tooth)) return false;
  const off = offGum(tooth, gumOverTooth(tooth, gumLine));
  return off !== null && off >= -FOLLOW_GUM.apical && off <= FOLLOW_GUM.coronal;
}

const withoutPull = (tooth: ToothDesign): ToothDesign => hasPull(tooth) ? { ...tooth, outline: baseOutline(tooth) } : tooth;

/**
 * For a row that has just been proposed: the zenith of every crown whose neck
 * is to follow the gum is put on the gum's own zenith (the incisal edge stays,
 * the crown is made longer or shorter at the neck). The proposal then says
 * what is shown, and a small later change of a crown cannot carry its zenith
 * across the tolerance by chance. Outlines and line in one photograph's pixels.
 */
export function settleNecksOnGum(
  teeth: readonly ToothDesign[], gumLine: readonly Point[] | undefined, only?: ReadonlySet<number>,
  reach: { readonly apical: number; readonly coronal: number } = SEAT_TOLERANCE,
): ToothDesign[] {
  if (!gumLine || gumLine.length < 8) return [...teeth];
  const paired = centralsLevel(teeth, gumLine);
  const settled = teeth.map((tooth) => {
    if ((only && !only.has(tooth.fdi)) || tooth.locked || !shaped(tooth)) return tooth;
    const gum = gumOverTooth(tooth, gumLine), off = offGum(tooth, gum);
    if (!gum || off === null || off < -reach.apical || off > reach.coronal) return tooth;
    const frame = toothFrame(tooth.outline);
    const level = paired !== null && (tooth.fdi === 11 || tooth.fdi === 21) && (!only || (only.has(11) && only.has(21))) ? paired : gum.zenith;
    const whole = (tooth.outline[0]!.y - level) / frame.u.y;
    // A row laid by proportions already stands near the gum; a level read roughly moves it a little, a clean one all the way.
    const most = gum.clean || reach === SEAT_TOLERANCE || level !== gum.zenith ? Infinity : ROUGH_REACH * frame.length;
    const grow = Math.max(-most, Math.min(most, whole));
    if (Math.abs(grow) < 0.25) return tooth;
    const outline = applyToothEdit(tooth.outline, { kind: "length", k: (frame.length + grow) / frame.length, anchor: "incisal" }, frame);
    return { ...tooth, outline };
  });
  return besideReadGum(settled, gumLine, only, reach);
}

/**
 * A premolar over which no gum was read (the line ends at the cheek's retractor or in the shadow of the corridor)
 * keeps its neck where the row put it, and on real photographs that was often well below the gum: the old tooth
 * showed above the new crown. Its neck goes up towards the gum read over its mesial neighbour, a premolar's
 * zenith a little below a canine's (`SIDE_ZENITH_DROP`), as far as a proposal moves a neck to the gum and no
 * further; never down.
 */
const SIDE_ZENITH_DROP = 0.06;
function besideReadGum(
  teeth: ToothDesign[], gumLine: readonly Point[], only: ReadonlySet<number> | undefined,
  reach: { readonly apical: number; readonly coronal: number },
): ToothDesign[] {
  const out = [...teeth];
  // From the canine back, so that a second premolar follows the first one's neck as just set.
  for (const order of [4, 5]) out.forEach((tooth, index) => {
    if (tooth.fdi % 10 !== order || tooth.fdi >= 30 || (only && !only.has(tooth.fdi)) || tooth.locked || !shaped(tooth)) return;
    if (gumOverTooth(tooth, gumLine)) return;
    const mesial = out.find((t) => t.fdi === tooth.fdi - 1);
    if (!mesial || !shaped(mesial) || (order === 4 && !gumOverTooth(mesial, gumLine))) return;
    const frame = toothFrame(tooth.outline);
    const level = mesial.outline[0]!.y + SIDE_ZENITH_DROP * frame.length;
    const whole = (tooth.outline[0]!.y - level) / frame.u.y;
    if (!(whole > 0.25) || whole > reach.coronal * frame.length) return;
    out[index] = { ...tooth, outline: applyToothEdit(tooth.outline, { kind: "length", k: (frame.length + whole) / frame.length, anchor: "incisal" }, frame) };
  });
  return out;
}

/**
 * The line of zeniths of a proposed row ("the zeniths of the centrals and the canines on one line, the lateral's a
 * little lower; a lateral higher than the centrals is a disharmony"), in the centrals' length below their zeniths'
 * level. A proposal brings the necks to the gum the photograph shows (`settleNecksOnGum`), and where that gum has
 * receded the neck went up with it: a premolar stood out above its canine as a long tooth, a lateral as high as the
 * centrals, a canine a quarter of a central's length above them. So a proposed zenith is never higher than this line;
 * below it the gum is followed as it was.
 *
 * - `lateral`: the least a lateral's zenith stands below the centrals', about 0.6 mm;
 * - `canine`: the most a canine's stands above the centrals', about 0.25 mm (on one line with them);
 * - `side`: a tooth behind the canine (positions 4–7) stands at least this far below the canine's zenith, the
 *   canine taken no higher than the centrals' level: the drop of a standard row from the canine
 *   (`ZENITH_DROP_SHARE`) less about 0.6 mm, so a gum about where a person's own stands is followed as it is.
 */
export const ZENITH_LINE = { lateral: 0.06, canine: 0.025, sideSlack: 0.06 } as const;
/** A proposed crown is shortened at its neck to the line by at most this share of its length: further, the gum or the crown was read wrong. */
const ZENITH_LINE_MOST = 0.35;
/** Points each side of a canine's zenith point that may stand above its neck's arch (the tip). */
const ZENITH_TIP = 3;
/** The top of a crown's neck arch beside its zenith point: the highest of the points a little way off it on each side. */
function archTop(outline: readonly Point[]): number {
  let top = Infinity;
  for (let k = ZENITH_TIP + 1; k <= 3 * ZENITH_TIP; k++) {
    top = Math.min(top, outline[k % outline.length]!.y, outline[(outline.length - k) % outline.length]!.y);
  }
  return top;
}

/**
 * The proposed upper crowns (`only`: those just proposed) with no zenith above the row's line (`ZENITH_LINE`): a
 * lateral, a canine or a tooth behind the canine standing higher is made shorter at its neck, its edge staying, the
 * gum layer bringing the gum down to it. The centrals set the line and are not moved; a locked crown, or one whose gum
 * was planned by hand, is left as it is. Outlines in one photograph's pixels.
 */
export function holdZenithLine(teeth: readonly ToothDesign[], only?: ReadonlySet<number>): ToothDesign[] {
  const at = (fdi: number) => teeth.find((t) => t.fdi === fdi && shaped(t));
  const centrals = [at(11), at(21)].filter((t): t is ToothDesign => !!t);
  if (!centrals.length) return [...teeth];
  const level = centrals.reduce((s, t) => s + t.outline[0]!.y, 0) / centrals.length;
  const length = centrals.reduce((s, t) => s + toothFrame(t.outline).length, 0) / centrals.length;
  const toLine = (tooth: ToothDesign, line: number | undefined): ToothDesign => {
    if (line === undefined || (only && !only.has(tooth.fdi)) || tooth.locked || gumPlanned(tooth) || !shaped(tooth)) return tooth;
    const frame = toothFrame(tooth.outline), canine = tooth.fdi % 10 === 3;
    // A canine's neck is read at its arch: its zenith point stands a hair above it as a tip, which, once the neck shows
    // below the gum, would stand on the crown as a spike.
    const top = canine ? archTop(tooth.outline) : tooth.outline[0]!.y;
    const lower = Math.min((line - top) / frame.u.y, ZENITH_LINE_MOST * frame.length);
    if (!(lower > 0.25)) return tooth;
    // Scaled from the edge, the arch (not the tip) comes down by `lower`.
    const span = frame.length - (top - tooth.outline[0]!.y) / frame.u.y;
    const outline = applyToothEdit(tooth.outline, { kind: "length", k: (span - lower) / span, anchor: "incisal" }, frame);
    if (canine) {
      const level = archTop(outline);
      for (let k = -ZENITH_TIP; k <= ZENITH_TIP; k++) {
        const j = (k + outline.length) % outline.length;
        if (outline[j]!.y < level) outline[j] = { x: outline[j]!.x, y: level };
      }
    }
    return { ...tooth, outline };
  };
  // The laterals and the canines first: the teeth behind a canine are held below it as it stands on the line.
  const front = new Map<number, number>();
  for (const q of [1, 2]) {
    front.set(q * 10 + 2, level + ZENITH_LINE.lateral * length);
    front.set(q * 10 + 3, level - ZENITH_LINE.canine * length);
  }
  const held = teeth.map((tooth) => tooth.fdi < 30 ? toLine(tooth, front.get(tooth.fdi)) : tooth);
  const side = new Map<number, number>();
  for (const q of [1, 2]) {
    const canine = held.find((t) => t.fdi === q * 10 + 3 && shaped(t));
    const ref = Math.max(canine ? canine.outline[0]!.y : -Infinity, level + ZENITH_DROP_SHARE[2]! * length);
    for (let pos = 4; pos <= 7; pos++) side.set(q * 10 + pos, ref + (ZENITH_DROP_SHARE[pos - 1]! - ZENITH_DROP_SHARE[2]! - ZENITH_LINE.sideSlack) * length);
  }
  return held.map((tooth) => tooth.fdi < 30 ? toLine(tooth, side.get(tooth.fdi)) : tooth);
}

/**
 * The level both centrals' zeniths stand at (`CENTRALS_LEVEL`): the higher of the two gums over them. Null
 * where the two are not both there, upright and read, or where their gums stand too far apart.
 */
function centralsLevel(teeth: readonly ToothDesign[], gumLine: readonly Point[] | undefined, retained = false): number | null {
  const a = teeth.find((t) => t.fdi === 11), b = teeth.find((t) => t.fdi === 21);
  if (!a || !b || a.locked || b.locked || !shaped(a) || !shaped(b)) return null;
  const ga = gumOverTooth(a, gumLine), gb = gumOverTooth(b, gumLine);
  if (!ga || !gb) return null;
  const length = (toothFrame(a.outline).length + toothFrame(b.outline).length) / 2;
  return retained || Math.abs(ga.zenith - gb.zenith) <= CENTRALS_LEVEL * length ? Math.min(ga.zenith, gb.zenith) : null;
}

function photoPairLevel(teeth: readonly ToothDesign[], gumLine: readonly Point[] | undefined, seated: ReadonlySet<number>): number | null {
  const c11 = teeth.find((tooth) => tooth.fdi === 11), c21 = teeth.find((tooth) => tooth.fdi === 21);
  if (!c11 || !c21) return null;
  if ((seated.has(11) && gumPhotoSupport(c21) === 2) || (seated.has(21) && gumPhotoSupport(c11) === 2)) {
    return centralsLevel(teeth, gumLine, true);
  }
  const level = seated.has(11) && seated.has(21)
    && Math.abs(c11.outline[0]!.y - c21.outline[0]!.y) < 0.02 * toothFrame(c11.outline).length;
  return level ? centralsLevel(teeth, gumLine) : null;
}

/** A change to one neck keeps the companion photo-seated necks where they stood. */
export function withLocalGumPlanned(before: ViewPlan, edited: ToothDesign): ToothDesign {
  const { gumLine } = before;
  if (!gumLine) return withGumPlanned(edited, true);
  const teeth = before.teeth.map(withoutPull);
  const original = teeth.find((tooth) => tooth.fdi === edited.fdi);
  if (!original) return withGumPlanned(edited, true);
  const previous = gumPhotoSupport(original);
  if (previous) return withGumPlanned(edited, true, previous);
  const seated = new Set(teeth.filter((tooth) => seatedOnPhoto(tooth, gumLine)).map((tooth) => tooth.fdi));
  if (!seated.has(edited.fdi)) return withGumPlanned(edited, true);
  const pairLevel = (edited.fdi === 11 || edited.fdi === 21) && photoPairLevel(teeth, gumLine, seated) !== null;
  return withGumPlanned(edited, true, pairLevel ? 2 : 1);
}

export type SeatedTeeth = {
  /** The crowns as they are seen: necks as arches, on the gum where the design follows it. For the outline and for the edge of what is painted. */
  readonly shown: ToothDesign[];
  /**
   * The crowns as bodies: the same crowns with the neck's arch a little higher, so the surface that is
   * painted does not end at the margin (a crown comes out from under the gum).
   */
  readonly body: ToothDesign[];
};

/** A quarter of a superellipse from a contact (v, u) = (side, contactU) to the zenith (zenithV, topU), the contact first, the zenith left out. */
function quarter(side: number, contactU: number, zenithV: number, topU: number, fullness: number): Point[] {
  const a = side - zenithV, b = contactU - topU;
  const out: Point[] = [];
  for (let i = 0; i < QUARTER; i++) {
    const t = ((Math.PI / 2) * i) / QUARTER;
    out.push({ x: zenithV + a * Math.pow(Math.cos(t), 2 / fullness), y: contactU - b * Math.pow(Math.sin(t), 2 / fullness) });
  }
  return out;
}

/** The fullness whose quarter lies nearest to the gum's arch on one side of the zenith (box coordinates v, u). */
function fullnessOf(arch: readonly Point[], side: number, contactU: number, zenithV: number, topU: number): number {
  const a = side - zenithV, b = contactU - topU;
  // Between the zenith and the shoulder; nearer the contact the line is the papilla, which is the neighbour's too.
  const pts = arch.filter((p) => { const t = (p.x - zenithV) / a; return t > 0.15 && t < 0.86; });
  if (pts.length < 4 || !(b > 1)) return FULLNESS.own;
  let best: number = FULLNESS.own, least = Infinity;
  for (let n = FULLNESS.least; n <= FULLNESS.most + 1e-9; n += 0.1) {
    let sum = 0;
    for (const p of pts) {
      const t = Math.min(1, Math.abs((p.x - zenithV) / a));
      const u = contactU - b * Math.pow(1 - Math.pow(t, n), 1 / n);
      // A neck that leaves old enamel bare under the gum (the arch inside the gum's) shows as a yellow rim
      // beside the crown; one that stands a hair into the gum does not show: the first counts six times.
      sum += (u > p.y ? 6 : 1) * (u - p.y) * (u - p.y);
    }
    if (sum < least) { least = sum; best = n; }
  }
  return best;
}

/**
 * The teeth on a photograph whose gingival margin is known (`gumLine`, in the
 * same pixels as the outlines): necks as arches, everything else as given. The
 * outlines keep their layout (`LAYOUT`).
 */
export function seatNecks(given: readonly ToothDesign[], gumLine: readonly Point[] | undefined): SeatedTeeth {
  // The overlay, the targets and the painter ask for the same row many times a frame while a tooth is dragged, with
  // the same tooth objects for every tooth the drag leaves: those answers are kept.
  const kept = SEATED.find((c) => c.gumLine === gumLine && c.given.length === given.length && c.given.every((t, i) => t === given[i]));
  if (kept) return { shown: [...kept.seated.shown], body: [...kept.seated.body] };
  const seated = seatNecksAnew(given, gumLine);
  SEATED.unshift({ given: [...given], gumLine, seated });
  if (SEATED.length > 8) SEATED.pop();
  return { shown: [...seated.shown], body: [...seated.body] };
}
const SEATED: { given: readonly ToothDesign[]; gumLine: readonly Point[] | undefined; seated: SeatedTeeth }[] = [];

/**
 * On the unseated side of a photograph a generated canine's box marker
 * may be left standing over the cervical arch as a thin pin. Only the
 * displayed outline changes. The proposed anchors and hand edits stay.
 */
function roundExposedTip(tooth: ToothDesign, arch: number, length: number): ToothDesign {
  const o = tooth.outline, n = o.length, span = ZENITH_TIP + 1;
  if (tooth.origin !== "proposed" || hasPull(tooth) || arch - o[0]!.y <= 0.025 * length) return tooth;
  const a = o[n - span]!, b = o[span]!, dx = b.x - a.x, dy = b.y - a.y;
  // A spike is taller than half its base. Leave a normal dome alone.
  const width = Math.hypot(dx, dy);
  if (arch - o[0]!.y <= 0.5 * width) return tooth;
  const outline = [...o];
  for (let k = -span + 1; k < span; k++) {
    const t = (k + span) / (2 * span);
    outline[(n + k) % n] = { x: a.x + t * dx, y: a.y + t * dy - 0.20 * t * (1 - t) * width };
  }
  return { ...tooth, outline };
}

function seatNecksAnew(given: readonly ToothDesign[], gumLine: readonly Point[] | undefined): SeatedTeeth {
  const shown = [...given], body = [...given];
  // A tooth the hand has pulled is seated as the tooth it was before the pull, and the pull is laid on again after
  // (`withPullOf`): its neck stands on the gum as every crown's, and its shape stays as the hand left it (a narrowing
  // above the contacts too, as a canine narrowed in its upper third).
  const teeth = given.map(withoutPull);
  const withPullOf = (index: number, outline: Point[]): Point[] => {
    const hand = given[index]!.outline, plain = teeth[index]!.outline;
    return hand === plain ? outline : outline.map((p, i) => ({ x: p.x + hand[i]!.x - plain[i]!.x, y: p.y + hand[i]!.y - plain[i]!.y }));
  };
  if (!gumLine || gumLine.length < 8) return { shown, body };
  // Seated on the gum unless the gum over it was planned by hand (`FOLLOW_GUM`): a planned gum keeps the planned neck.
  const seatedFdis = new Set(teeth.filter((tooth) => seatedOnPhoto(tooth, gumLine)).map((tooth) => tooth.fdi));
  // Two centrals that the design has level with each other are shown level: on the higher of their two gums.
  const pairLevel = photoPairLevel(teeth, gumLine, seatedFdis);
  const photoSupport = new Set(teeth.filter((tooth) => gumPhotoSupport(tooth)).map((tooth) => tooth.fdi));
  const beside = (fdi: number): number[] => {
    const q = Math.floor(fdi / 10), i = fdi % 10;
    return [i === 1 ? (q === 1 ? 21 : 11) : q * 10 + i - 1, q * 10 + i + 1];
  };
  teeth.forEach((tooth, index) => {
    if (!shaped(tooth)) return;
    const seated = seatedFdis.has(tooth.fdi);
    // A planned neck is redrawn only beside a seated neighbour (so the two leave their contact the same
    // way); a row that stands nowhere near the gum is drawn exactly as planned.
    if (!seated && !beside(tooth.fdi).some((fdi) => seatedFdis.has(fdi) || photoSupport.has(fdi))) {
      // At the end of a partly seated row the last unseated canine can
      // expose the box's tip. Preserve the plan and every hand-made neck.
      if (seatedFdis.size && (tooth.fdi === 13 || tooth.fdi === 23) && !tooth.locked && !gumPlanned(tooth)) {
        const corrected = roundExposedTip(given[index]!, archTop(tooth.outline), toothFrame(tooth.outline).length);
        shown[index] = body[index] = corrected;
      }
      return;
    }
    const frame = toothFrame(tooth.outline);
    const gum = gumOverTooth(tooth, gumLine);
    // The crown's box: v across (photo's right), u down the long axis, from the planned zenith.
    const local = (p: Point): Point => ({ x: (p.x - frame.zenith.x) * frame.v.x + (p.y - frame.zenith.y) * frame.v.y, y: (p.x - frame.zenith.x) * frame.u.x + (p.y - frame.zenith.y) * frame.u.y });
    const photo = (q: Point): Point => ({ x: frame.zenith.x + frame.v.x * q.x + frame.u.x * q.y, y: frame.zenith.y + frame.v.y * q.x + frame.u.y * q.y });
    const { mesial, distal } = contactsOf(tooth);
    const m = local(mesial), d = local(distal);
    if (!(Math.abs(m.x - d.x) > 4 && m.y > 2 && d.y > 2)) return;
    const middle = (m.x + d.x) / 2, width = Math.abs(m.x - d.x);
    // The planned neck's own highest point: where the form puts the zenith across the crown.
    let own = 0;
    for (let i = 1; i <= LAYOUT.mesialContact; i++) if (local(tooth.outline[i]!).y < local(tooth.outline[own]!).y - 1e-6) own = i;
    for (let i = LAYOUT.distalContact; i < LAYOUT.count; i++) if (local(tooth.outline[i]!).y < local(tooth.outline[own]!).y - 1e-6) own = i;
    let zenithV = local(tooth.outline[own]!).x, topU = 0;
    let fullM: number = FULLNESS.own, fullD: number = FULLNESS.own;
    if (seated && gum) {
      // The line is where gum turns into enamel; a crown comes out from under the gum: the neck stands a hair inside it.
      const lifted = pairLevel !== null && (tooth.fdi === 11 || tooth.fdi === 21) && pairLevel < gum.zenith - 0.5;
      topU = local({ x: gum.at, y: lifted ? pairLevel! : gum.zenith }).y - UNDER_GUM;
      // A neck lifted over its own gum to its twin's level keeps a tooth's own fullness: the gum's arch is not where it ends.
      if (gum.clean && gum.arch && !lifted) {
        const arch = gum.arch.map(local);
        zenithV = local({ x: gum.at, y: gum.zenith }).x;
        zenithV = Math.max(middle - ZENITH_REACH * width, Math.min(middle + ZENITH_REACH * width, zenithV));
        fullM = fullnessOf(arch, m.x, m.y, zenithV, topU + UNDER_GUM);
        fullD = fullnessOf(arch, d.x, d.y, zenithV, topU + UNDER_GUM);
      }
    }
    zenithV = Math.max(middle - ZENITH_REACH * width, Math.min(middle + ZENITH_REACH * width, zenithV));
    if (!(m.y - topU > 2 && d.y - topU > 2)) return;
    const neckAt = (top: number) => (premolar(tooth.fdi) ? ownNeckAt(tooth, local, m.y, d.y, top) : [
      ...quarter(d.x, d.y, zenithV, top, fullD), { x: zenithV, y: top }, ...quarter(m.x, m.y, zenithV, top, fullM).reverse(),
    ]).map(photo);
    shown[index] = { ...given[index]!, outline: withPullOf(index, withNeck(tooth.outline, neckAt(topU), frame, false)) };
    // A seated crown runs on under the gum; a planned neck is the crown's own end.
    const under = seated ? Math.max(1.5, 0.03 * frame.length) : 0;
    body[index] = under > 0 ? { ...given[index]!, outline: withPullOf(index, withNeck(tooth.outline, neckAt(topU - under), frame, true)) } : shown[index]!;
  });
  return { shown, body };
}

/**
 * The outline with its neck (distal contact → mesial contact, both included)
 * replaced. The first point of an outline is the top of its box (`toothFrame`)
 * on the long axis. `boxed`: it stands at the level of the neck's highest
 * point, as a generated outline's does, because a crown is drawn inside its
 * box; otherwise it is the neck's own point on the axis.
 */
function withNeck(outline: readonly Point[], neck: readonly Point[], frame: ReturnType<typeof toothFrame>, boxed: boolean): Point[] {
  const off = (p: Point) => Math.abs((p.x - frame.centre.x) * frame.u.y - (p.y - frame.centre.y) * frame.u.x);
  let axis = 1;
  for (let i = 1; i < neck.length - 1; i++) if (off(neck[i]!) < off(neck[axis]!)) axis = i;
  const along = (p: Point) => (p.x - frame.centre.x) * frame.u.x + (p.y - frame.centre.y) * frame.u.y;
  const lift = boxed ? along(neck[axis]!) - Math.min(...neck.map(along)) : 0;
  const head = { x: neck[axis]!.x - frame.u.x * lift, y: neck[axis]!.y - frame.u.y * lift };
  const distalRun = [...neck.slice(0, axis), head];
  const mesialRun = [head, ...neck.slice(axis + 1)];
  const out = [...outline];
  const first = resample(mesialRun, LAYOUT.mesialContact + 1, true);
  for (let i = 0; i <= LAYOUT.mesialContact; i++) out[i] = first[i]!;
  const rest = resample(distalRun, LAYOUT.count - LAYOUT.distalContact, false);
  for (let i = 0; i < rest.length; i++) out[LAYOUT.distalContact + i] = rest[i]!;
  return out;
}

/** The teeth as they are seen on the photograph (`seatNecks`). */
export function seatNecksOnGum(teeth: readonly ToothDesign[], gumLine: readonly Point[] | undefined): ToothDesign[] {
  return seatNecks(teeth, gumLine).shown;
}
