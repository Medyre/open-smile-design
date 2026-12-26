import { inTreatmentScope, type Point, type ToothDesign, type ViewPlan } from "../core/view";
import { placeByArch, type ArchPlacement, type MeasuredTooth } from "../arch/placeRow";
import { withArchTurn } from "./crownShape";
import { occlusalLevelAt } from "../face/sideOcclusal";
import { archCrownWidths } from "./archRow";
import { sourceDentalPoints } from "../face/photoAesthetics";
import { naturalCrownForm, naturalSetOfFormId, toNaturalCrownFormRecord } from "../library";
import { resolveFacialHorizon } from "../proportions";
import { ARCH_TIP_DEG, createCollectionCrownForm, createCrownForm, isCrownFdi, toCrownFormRecord } from "../teeth";
import { crownCollectionOf, naturalSetOfPlan } from "./designCrowns";
import { mapCrownOutline, outlineAnchors, type CrownAnchors } from "./crownLandmarkFit";
import { add, dot, mul, sub } from "./geometry";
import { regenerateRow } from "./crownSkeleton";
import { transformPoint2 } from "../core/frames";
import { bendToPortrait } from "./pairBend";
import { forTooth, toPortrait, toRetracted, type PairedPhoto } from "./pairedDesign";
import { generalRowAnchors } from "./generalRow";
import { lowerRowAnchors, type LowerRowGuide } from "./lowerRow";
import { withinProportion } from "./ownCanine";
import { EXPECTED_WIDTH_RATIO } from "./rowProportions";
import { gumOver, holdZenithLine, PROPOSAL_REACH, settleNecksOnGum } from "./seatNecks";
import { APPARENT_LENGTH, toothClassOf, toothFrame } from "./teeth2d";

type Mark = NonNullable<ViewPlan["landmarks"]>[number];
const prefix = (fdi: number) => `paired-placement-${fdi}-`;
const protectedTooth = (t: ToothDesign) => t.origin === "hand" || !!t.locked || !!t.pose3d;
function anchorsAt(marks: Map<string, Point>, key: string): CrownAnchors | null {
  const a = marks.get(key + "0"), b = marks.get(key + "1"), c = marks.get(key + "2"), d = marks.get(key + "3");
  return a && b && c && d ? [a, b, c, d] : null;
}

export { EXPECTED_WIDTH_RATIO };

/**
 * The crowns behind the lateral are not widened to a "hidden width" any more:
 * a canine or premolar stands in the width the photograph shows, and its
 * crown is generated at the turn along the arch that gives it its own
 * proportion in that width (`crownShape.ts`), behind its mesial neighbour by
 * depth.
 */

/**
 * The person's upper row as the second photograph measured it, in the plan's picture: both contacts,
 * the neck and the edge where it gave them (what the arch of the person's own is fitted to).
 */
export function measuredUpperRow(plan: ViewPlan, pair: PairedPhoto): Map<number, MeasuredTooth> {
  const measured = sourceDentalPoints({ ...plan, landmarks: [...pair.observations, ...pair.manual] }, "retracted");
  const out = new Map<number, MeasuredTooth>();
  for (let q = 1; q <= 2; q++) for (let pos = 1; pos <= 7; pos++) {
    const fdi = q * 10 + pos;
    const matrix = forTooth(pair, fdi);
    if (!matrix) continue;
    const at = (key: string) => { const m = measured.get(`fdi-${fdi}-${key}`); return m ? transformPoint2(matrix, m.point) : undefined; };
    const l = at("left"), r = at("right"), neck = at("cervical"), edge = at("cusp") ?? at("incisal");
    if (l && r) out.set(fdi, { l, r, ...(neck ? { neck } : {}), ...(edge ? { edge } : {}) });
  }
  return out;
}

/** The upper teeth from the canine back placed by the arch; empty when the photograph gave no sane arch. */
function archPlaces(raw: ReadonlyMap<number, RawObservation>, designed: ReadonlyMap<number, CrownAnchors>, eligible: ReadonlySet<number>, context: ViewPlan, canine: "arch" | "designed" = "arch"): ReadonlyMap<number, ArchPlacement> {
  const measured = new Map<number, MeasuredTooth>();
  for (const [fdi, o] of raw) if (fdi < 30) measured.set(fdi, { l: o.l, r: o.r, ...(o.neck ? { neck: o.neck } : {}), ...(o.edge ? { edge: o.edge } : {}) });
  const front = new Map([...designed].filter(([fdi]) => fdi < 30));
  const targets = [...eligible].filter((fdi) => fdi < 30 && fdi % 10 >= 3);
  if (!targets.length) return new Map();
  const widthsMm = archCrownWidths(pairedSeedSet(context));
  return placeByArch(measured, front, targets, { ...(widthsMm ? { widthsMm } : {}), canine })?.places ?? new Map();
}

/**
 * What the lower row is told of the upper one on the retracted photograph (its own pixels): the midline's column, a
 * central's width and the level of the centrals' edge, as read; where the centrals were not read, as designed.
 */
function upperRowGuide(measured: ReadonlyMap<string, { readonly point: Point }>, designed: (fdi: number) => CrownAnchors | undefined): Pick<LowerRowGuide, "upper"> {
  const at = (key: string) => measured.get(key)?.point;
  const l11 = at("fdi-11-left"), r11 = at("fdi-11-right"), l21 = at("fdi-21-left"), r21 = at("fdi-21-right");
  const widths = [l11 && r11 ? r11.x - l11.x : 0, l21 && r21 ? r21.x - l21.x : 0].filter((w) => w > 2);
  const seam = at("upper-seam")?.x ?? (r11 && l21 ? (r11.x + l21.x) / 2 : r11?.x ?? l21?.x);
  if (widths.length && seam !== undefined) {
    const edges = ["fdi-11-incisal", "fdi-21-incisal"].flatMap((key) => { const p = at(key); return p ? [p.y] : []; });
    return { upper: { x: seam, unit: widths.reduce((s, w) => s + w, 0) / widths.length, ...(edges.length ? { edgeY: Math.max(...edges) } : {}) } };
  }
  const a = designed(11), b = designed(21), one = a ?? b;
  if (!one) return {};
  const unit = [a, b].flatMap((c) => (c ? [Math.abs(c[3].x - c[2].x)] : []));
  return { upper: { x: a ? a[3].x : b![2].x, unit: unit.reduce((s, w) => s + w, 0) / unit.length, edgeY: Math.max(...[a, b].flatMap((c) => (c ? [c[1].y] : []))) } };
}

export function clearPairedCrownFit(plan: ViewPlan): ViewPlan {
  const refs = (plan.landmarks ?? []).filter(p => p.id.startsWith("paired-placement-"));
  if (!refs.length) return plan;
  const marks = new Map(refs.map(m => [m.id, m.point]));
  return { ...plan, landmarks: plan.landmarks?.filter(m => !m.id.startsWith("paired-placement-")),
    teeth: plan.teeth.filter(t => !marks.has(prefix(t.fdi)+"seed") || protectedTooth(t) || !!plan.aestheticTargets).map(t => {
      if (protectedTooth(t) || plan.aestheticTargets) return t;
      const key = prefix(t.fdi);
      const from = anchorsAt(marks,key+"to-"), to = anchorsAt(marks,key+"from-");
      if (!from || !to) return t;
      const outline = mapCrownOutline(t.outline, from, to);
      return outline ? { ...t, outline } : t;
    }) };
}

export function pairedSeedSet(context: ViewPlan) {
  const active = naturalSetOfPlan(context);
  if (active || context.teeth.some(t => t.state !== "kept" && t.form)) return active;
  for (const t of context.teeth) {
    const set = t.form && naturalSetOfFormId(t.form.id);
    if (set) return set;
  }
  return null;
}
export function makeSeed(plan: ViewPlan, fdi: number): ToothDesign | null {
  if (!isCrownFdi(fdi)) return null;
  const set = pairedSeedSet(plan);
  // A set without this tooth gives it the standard crown of its kind: no tooth of the design is left out.
  const natural = set ? naturalCrownForm(fdi, undefined, set) : null;
  const collection = crownCollectionOf(plan);
  const standard = natural ? null : collection ? createCollectionCrownForm(fdi, collection) : createCrownForm(fdi, { family: plan.crownFamily });
  const model = natural ?? standard!;
  const sign = fdi < 30 ? 1 : -1;
  return { fdi, origin: "proposed",
    outline: model.outline.map(({ x,y }) => ({x:x*sign,y:y*sign})),
    form: natural ? toNaturalCrownFormRecord(natural) : toCrownFormRecord(standard!, collection ? {collection} : undefined) };
}

/** The standard crown of a tooth's kind (the plan's family), for a tooth no set or collection gives. */
function standardSeed(plan: ViewPlan, fdi: number): ToothDesign | null {
  if (!isCrownFdi(fdi)) return null;
  const model = createCrownForm(fdi, { family: plan.crownFamily });
  const sign = fdi < 30 ? 1 : -1;
  return { fdi, origin: "proposed", outline: model.outline.map(({ x, y }) => ({ x: x * sign, y: y * sign })), form: toCrownFormRecord(model) };
}

/**
 * An outline laid into a place by its box alone, where the landmark map cannot lay it: scaled across from contact to
 * contact and along from neck to edge, its middle on the place's.
 */
function boxMap(outline: readonly Point[], from: CrownAnchors, to: CrownAnchors): Point[] {
  const w = (a: CrownAnchors) => Math.max(1e-6, Math.abs(a[3].x - a[2].x)), h = (a: CrownAnchors) => Math.max(1e-6, Math.abs(a[1].y - a[0].y));
  const mid = (a: CrownAnchors) => ({ x: (a[2].x + a[3].x) / 2, y: (a[0].y + a[1].y) / 2 });
  const sx = w(to) / w(from), sy = h(to) / h(from), m0 = mid(from), m1 = mid(to);
  return outline.map((p) => ({ x: m1.x + (p.x - m0.x) * sx, y: m1.y + (p.y - m0.y) * sy }));
}

/** The edges of the patient's own upper teeth as the portrait shows them (`toothBand.ts`), left to right; null when not read. */
function observedOcclusalLine(plan: ViewPlan): Point[] | null {
  const marks = (plan.landmarks ?? []).filter((m) => /^observed-upper-incisal-\d+$/.test(m.id)).map((m) => m.point);
  return marks.length >= 3 ? [...marks].sort((a, b) => a.x - b.x) : null;
}

/** How far a canine is widened, lengthened or raised to cover the person's own one, at most, in its own width / length. */
const COVER_OWN_MOST = { width: 0.8, length: 0.3, neck: 0.3 } as const;
/** Beyond the person's canine's distal side and cusp, in the new canine's width: what it covers needs a margin. */
const COVER_OWN_MARGIN = 0.05;

/**
 * The new canine covers the person's own where one stands (an old tooth showing round a new
 * one reads as a double image): its distal side out past the own canine's, its cusp down to the own cusp, its neck
 * up to the own neck, each within `COVER_OWN_MOST`; the teeth behind it move out with its distal side. Only the
 * extent of the own canine is taken (`OWN_CANINE_EXTENT`), nothing of its outline or picture. Anchors: [neck, edge,
 * photo-left contact, photo-right contact], the plan's pixels (a retracted photograph alone: the photograph's).
 */
export function coverOwnCanine(anchors: Map<number, CrownAnchors>, own: readonly { readonly fdi: number; readonly outline: readonly Point[] }[], raw: ReadonlyMap<number, { readonly manual: boolean }>): void {
  // A canine whose own was not read takes its twin's cover (a row is symmetric; a reading misses one side often).
  const read = own.filter((o) => o.outline.length >= 8);
  const twins = read.length === 1 ? [read[0]!, mirrorOwn(read[0]!, anchors)].filter((o): o is { fdi: number; outline: Point[] } => !!o) : read;
  for (const o of twins) {
    const fdi = o.fdi, a = anchors.get(fdi);
    if (!a || raw.get(fdi)?.manual || o.outline.length < 8) continue;
    const q = Math.floor(fdi / 10), xs = o.outline.map((p) => p.x), ys = o.outline.map((p) => p.y);
    const width = Math.abs(a[3].x - a[2].x), length = Math.abs(a[1].y - a[0].y);
    if (!(width > 1 && length > 1)) continue;
    // Distal: photo-left for the person's right (13), photo-right for 23.
    const distalOwn = q === 1 ? Math.min(...xs) - COVER_OWN_MARGIN * width : Math.max(...xs) + COVER_OWN_MARGIN * width;
    const distalNew = q === 1 ? a[2].x : a[3].x;
    const out = Math.min(Math.max(0, q === 1 ? distalNew - distalOwn : distalOwn - distalNew), COVER_OWN_MOST.width * width);
    const down = Math.min(Math.max(0, Math.max(...ys) - a[1].y), COVER_OWN_MOST.length * length);
    const up = Math.min(Math.max(0, a[0].y - Math.min(...ys)), COVER_OWN_MOST.neck * length);
    const dx = q === 1 ? -out : out;
    const moved: CrownAnchors = [
      { x: a[0].x + dx / 2, y: a[0].y - up }, { x: a[1].x + dx / 2, y: a[1].y + down },
      q === 1 ? { x: a[2].x + dx, y: a[2].y + (down - up) / 2 } : { x: a[2].x, y: a[2].y + (down - up) / 2 },
      q === 1 ? { x: a[3].x, y: a[3].y + (down - up) / 2 } : { x: a[3].x + dx, y: a[3].y + (down - up) / 2 },
    ];
    anchors.set(fdi, moved);
    if (!(Math.abs(dx) > 0.01)) continue;
    for (let pos = 4; pos <= 7; pos++) {
      const b = anchors.get(q * 10 + pos);
      if (b) anchors.set(q * 10 + pos, b.map((p) => ({ x: p.x + dx, y: p.y })) as unknown as CrownAnchors);
    }
  }
}

/** The own canine of one side carried to the other about the row's midline, in the two canines' places. */
function mirrorOwn(o: { readonly fdi: number; readonly outline: readonly Point[] }, anchors: ReadonlyMap<number, CrownAnchors>): { fdi: number; outline: Point[] } | null {
  const twin = o.fdi === 13 ? 23 : 13, a = anchors.get(o.fdi), b = anchors.get(twin);
  if (!a || !b) return null;
  // Each point by its place in its canine's box: across from the distal side, down from the neck.
  const box = (c: CrownAnchors, fdi: number) => ({ distal: fdi < 20 ? c[2].x : c[3].x, sign: fdi < 20 ? 1 : -1, w: Math.abs(c[3].x - c[2].x), top: c[0].y, h: Math.abs(c[1].y - c[0].y) });
  const A = box(a, o.fdi), B = box(b, twin);
  if (!(A.w > 1 && A.h > 1)) return null;
  return { fdi: twin, outline: o.outline.map((p) => ({ x: B.distal + B.sign * ((p.x - A.distal) * A.sign / A.w) * B.w, y: B.top + ((p.y - A.top) / A.h) * B.h })) };
}

/** Whether an ideal row's premolars end on the person's own cusps (off: they stand as a standard arch). */
const SIDE_TEETH_TO_OWN_CUSP = false as boolean;
/**
 * How far above the canine's tip the cusps behind it end at the lowest, positions 4–7, in central lengths: the
 * incisal rises of a level row from the canine on (`placeRow.ts`, 0.11 at the canine, 0.16, 0.19, 0.22, 0.22).
 */
const STANDARD_SIDE_RISE = [0.05, 0.08, 0.11, 0.11] as const;

/** Below this share of its length the line is taken for one read wrong, and the premolar is left as carried. */
const LEAST_PREMOLAR_SHARE = 0.6;

/**
 * A premolar carried from the retracted photograph may come out longer than the portrait shows the
 * patient's own: its cusp then lies below the line of the upper edges, past the lower lip, and the
 * mouth's outline cuts it where the lip is. It ends at that line
 * instead: the cusp is brought up along the crown's axis, the neck stays, and the contacts keep to the
 * middle of the shorter crown. Anchors are [neck, edge, left contact, right contact], photo pixels.
 */
export function endAtOcclusalLine(anchors: CrownAnchors, line: readonly Point[]): CrownAnchors {
  const [neck, edge, l, r] = anchors;
  let at: number | undefined;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!, b = line[i]!;
    if (edge.x >= a.x && edge.x <= b.x) { at = b.x - a.x < 1e-9 ? a.y : a.y + ((edge.x - a.x) / (b.x - a.x)) * (b.y - a.y); break; }
  }
  if (at === undefined || !(edge.y > at) || !(edge.y - neck.y > 1e-6)) return anchors;
  const share = (at - neck.y) / (edge.y - neck.y);
  if (share >= 1 || share < LEAST_PREMOLAR_SHARE) return anchors;
  const axis = sub(edge, neck), lift = mul(axis, -(1 - share) / 2);
  return [neck, add(neck, mul(axis, share)), add(l, lift), add(r, lift)];
}

type RawObservation = {
  /** The neck and the edge are absent when the photograph did not show them. */
  readonly neck?: Point;
  readonly edge?: Point;
  readonly l: Point;
  readonly r: Point;
  readonly manual: boolean;
};

/**
 * On a retracted photograph the measured edge lies at the middle of
 * each tooth. A curved corner that ends exactly at this level can leave
 * a second, bright rim at its sides. Give the two like crowns the same
 * small allowance when the photograph shows an open space beneath both.
 *
 * Use the photograph's pixels (a retracted photograph alone). The
 * allowance is no more than a quarter of the clear space or 2.5% of the
 * crown's length, whichever is less. The lateral and canine never gain
 * more than the centrals, preserving the steps of the front row. The
 * necks do not move. No painting outside a crown is needed.
 */
function coverFreeEdges(
  anchors: Map<number, CrownAnchors>, raw: ReadonlyMap<number, RawObservation>,
  lower: NonNullable<PairedPhoto["lowerRow"]>,
): void {
  if (lower.cover.length) return;
  const allowance = (fdi: number) => {
    const a = anchors.get(fdi), own = raw.get(fdi);
    if (!a || !own?.edge || own.manual) return 0;
    const length = a[1].y - a[0].y, width = Math.abs(a[3].x - a[2].x);
    const difference = own.edge.y - a[1].y;
    // An edge far from the proposed arc is not a narrow exposed rim.
    if (!(length > 6 && width > 4) || Math.abs(difference) > 0.05 * length) return 0;
    const below = lower.edge.filter(p => Math.abs(p.x - a[1].x) < width * 0.3);
    const free = below.filter(p => p.free);
    if (free.length < 5 || free.length < 0.85 * below.length) return 0;
    const clearance = Math.min(...below.map(p => p.y)) - a[1].y;
    return Math.max(0, Math.min(0.025 * length, 0.25 * clearance));
  };
  const front = Math.min(allowance(11), allowance(21));
  if (front < 0.5) return;
  for (const [right, left] of [[11, 21], [12, 22], [13, 23]] as const) {
    const extra = right === 11 ? front : Math.min(front, allowance(right), allowance(left));
    if (extra < 0.5) continue;
    for (const fdi of [right, left]) {
      const [neck, edge, l, r] = anchors.get(fdi)!;
      const at = (p: Point, share: number): Point => ({ x: p.x, y: p.y + share * extra });
      anchors.set(fdi, [neck, at(edge, 1), at(l, 0.5), at(r, 0.5)]);
    }
  }
}

function chooseConsistent(a: number, b: number, expected?: number): number {
  const lo = Math.min(a, b), hi = Math.max(a, b);
  if (lo >= 0.8 * hi) return (a + b) / 2;
  if (expected !== undefined && expected > 0) {
    return Math.abs(a - expected) <= Math.abs(b - expected) ? a : b;
  }
  return hi;
}

/** Fit only observed, registered, editable positions. Registration alone is insufficient for a crown margin.
 * Automatic observations from a retracted record inform contralateral pairs symmetrically about the
 * midline so a narrow, short or mis-segmented tooth on one side never shrinks that side of the proposal. */
export function fitPairedCrowns(plan: ViewPlan, pair: PairedPhoto, context: ViewPlan = plan): ViewPlan {
  if (!plan.photo || plan.aestheticTargets) return plan;
  const measured = sourceDentalPoints({ ...plan, landmarks: [...pair.observations, ...pair.manual] }, "retracted");
  const generated = new Map<number, ToothDesign>();
  const marks: Mark[] = [];
  const fitted = new Set((plan.landmarks ?? []).filter(m => m.id.endsWith("-to-0")).map(m => m.id));
  const scopeFdis = [...new Set(plan.treatmentFdis ?? plan.teeth.map(t => t.fdi))];
  const toothByFdi = new Map(plan.teeth.map(t => [t.fdi, t]));
  const eligible = new Set<number>();
  const raw = new Map<number, RawObservation>();

  for (const fdi of scopeFdis) {
    // The row is measured and laid out as the retracted photograph has it: carried over by the
    // similarity alone, which keeps it straight. The rise of the portrait's row towards its ends
    // (`pairBend.ts`) is given to the finished places at the end, premolars that were not measured
    // included; laid out in the bent row, the levels held to the centrals would flatten it again.
    const matrix = forTooth(pair, fdi);
    const transform = matrix && ((point: Point) => transformPoint2(matrix, point));
    if (!transform || !inTreatmentScope(plan, fdi) || fitted.has(prefix(fdi) + "to-0")) continue;
    const tooth = toothByFdi.get(fdi);
    if (tooth && (tooth.state === "kept" || protectedTooth(tooth))) continue;
    eligible.add(fdi);
    const getMark = (key: string) => measured.get(`fdi-${fdi}-${key}`);
    const neckM = getMark("cervical"), edgeM = getMark("cusp") ?? getMark("incisal"), lM = getMark("left"), rM = getMark("right");
    // The contacts on both sides are what places a tooth in the row. A neck or an edge the
    // photograph did not give (pale gingiva, an edge hidden behind the lower teeth) is filled
    // below from the twin tooth and the neighbours, so one unmeasured tooth never leaves the
    // row half measured and half proposed.
    if (!lM || !rM) continue;
    // The lower row is not laid tooth by tooth on marks read by colour: it stands on the row's own reading
    // (`lowerRow.ts`, below). Only a hand's marks place a lower tooth here.
    if (fdi > 30 && ![neckM, edgeM, lM, rM].some((m) => m?.origin === "hand")) continue;
    raw.set(fdi, {
      neck: neckM && transform(neckM.point),
      edge: edgeM && transform(edgeM.point),
      l: transform(lM.point),
      r: transform(rM.point),
      manual: neckM?.origin === "hand" || edgeM?.origin === "hand" || lM.origin === "hand" || rM.origin === "hand",
    });
  }

  // The teeth already fitted (a first proposal, then teeth added in the chart) are not fitted again, but what the
  // photograph read of them still says where the row stands, and their crowns where the teeth behind them go:
  // without them a premolar added after the front six was laid by its own reading alone (on a real photo, on
  // the lower incisors).
  const readAll = new Map(raw);
  const standing = new Map<number, CrownAnchors>();
  for (const fdi of scopeFdis) {
    if (fdi > 30 || raw.has(fdi) || !fitted.has(prefix(fdi) + "to-0")) continue;
    const matrix = forTooth(pair, fdi), transform = matrix && ((point: Point) => transformPoint2(matrix, point));
    const getMark = (key: string) => measured.get(`fdi-${fdi}-${key}`);
    const neckM = getMark("cervical"), edgeM = getMark("cusp") ?? getMark("incisal"), lM = getMark("left"), rM = getMark("right");
    if (transform && lM && rM) readAll.set(fdi, { neck: neckM && transform(neckM.point), edge: edgeM && transform(edgeM.point), l: transform(lM.point), r: transform(rM.point), manual: false });
    const tooth = toothByFdi.get(fdi);
    if (tooth && tooth.state !== "kept" && tooth.outline.length >= 3) standing.set(fdi, outlineAnchors(tooth));
  }
  const targetAnchors = new Map<number, CrownAnchors>();

  // On a retracted photograph alone the upper row is an ideal one, standing on a few places of the
  // reading (`generalRow.ts`): a design is what the teeth should be, not a tracing of each as it is.
  // A tooth marked by hand keeps the hand's places. With a portrait the row is fitted tooth by tooth.
  let general = false;
  if (pair.alone && pair.upper) {
    const upperOf = pair.upper, seam = measured.get("upper-seam")?.point, edgeLevel = measured.get("upper-edge-level")?.point;
    const read = new Map<number, MeasuredTooth>();
    for (const [fdi, o] of readAll) if (fdi < 30 && !o.manual) read.set(fdi, { l: o.l, r: o.r, ...(o.neck ? { neck: o.neck } : {}), ...(o.edge ? { edge: o.edge } : {}) });
    // The gum is read in the photograph's own pixels, which are the plan's here. Where the reading gives no
    // row, a standard one stands at the best estimate (`standardRowPlaces`): no photograph is answered with nothing.
    const row = generalRowAnchors({
      teeth: read, ...(seam ? { seam: transformPoint2(upperOf, seam) } : {}),
      ...(edgeLevel ? { edgeLevel: transformPoint2(upperOf, edgeLevel) } : {}),
      gumZenith: (x0, x1) => gumOver(pair.gumLine, x0, x1)?.zenith ?? null,
    }, plan.photo ? { width: plan.photo.widthPx, height: plan.photo.heightPx } : undefined);
    if (row) {
      general = true;
      for (const fdi of eligible) if (fdi < 30 && !raw.get(fdi)?.manual && row.has(fdi)) targetAnchors.set(fdi, row.get(fdi)!);
    }
  }

  // The lower teeth: an even row on what the photograph shows of the lower arch (`lowerRow.ts`), with or without a
  // portrait. A tooth marked by hand keeps the hand's places. Where the photograph shows no lower row, the row stands
  // at the best estimate on a retracted photograph alone; with a portrait the lower teeth stay where the portrait's
  // proposal has them.
  const lowerOf = pair.lower;
  if (lowerOf && (pair.alone || pair.lowerRow) && [...eligible].some((fdi) => fdi > 30 && !raw.get(fdi)?.manual)) {
    const row = lowerRowAnchors(pair.lowerRow, {
      ...upperRowGuide(measured, pair.alone ? (fdi) => targetAnchors.get(fdi) ?? standing.get(fdi) : () => undefined),
      photo: { width: pair.photo.widthPx, height: pair.photo.heightPx },
    });
    for (const fdi of eligible) {
      const place = fdi > 30 && !raw.get(fdi)?.manual ? row.get(fdi) : undefined;
      if (place) targetAnchors.set(fdi, place.map((point) => transformPoint2(lowerOf, point)) as unknown as CrownAnchors);
    }
  }

  // Resolve automatic contralateral pairs symmetrically per jaw, laid out contiguously from the midline.
  for (const jaw of ["upper", "lower"] as const) {
    if (general && jaw === "upper") continue;
    const qL = jaw === "upper" ? 1 : 4;
    const qR = jaw === "upper" ? 2 : 3;
    const jawMatrix = jaw === "upper" ? pair.upper : pair.lower;
    const jawTransform = jawMatrix && ((point: Point) => transformPoint2(jawMatrix, point));
    if (!jawTransform) continue;

    const autoPairs: number[] = [];
    for (let pos = 1; pos <= 7; pos++) {
      const fL = qL * 10 + pos, fR = qR * 10 + pos;
      if (!eligible.has(fL) || !eligible.has(fR)) continue;
      const rL = raw.get(fL), rR = raw.get(fR);
      if ((rL && rL.manual) || (rR && rR.manual)) continue;
      if (rL || rR) autoPairs.push(pos);
    }
    if (!autoPairs.length) continue;

    // Jaw-local orthonormal axes: use the portrait's facial horizon (interpupillary,
    // falling back to commissural) via the shared resolver so the designed occlusal
    // plane follows the face rather than copying a cant from one crooked tooth.
    let ax = 0, ay = 0, dx = 0, dy = 0;
    const hasFacialGuide = plan.lines.some(
      (l) => (l.key === "interpupillary" || l.key === "commissural") && l.points.length >= 2,
    );
    if (hasFacialGuide) {
      const h = resolveFacialHorizon(plan.lines, "interpupillary", 0);
      ax = h.x;
      ay = h.y;
    }
    for (let pos = 1; pos <= 7; pos++) {
      const oL = raw.get(qL * 10 + pos);
      const oR = raw.get(qR * 10 + pos);
      if (ax === 0 && ay === 0 && oL && oR) {
        // Fallback when no facial line is present: global contralateral chord
        // (far more stable than averaging noisy per-tooth left-to-right slopes).
        const midL = mul(add(oL.l, oL.r), 0.5);
        const midR = mul(add(oR.l, oR.r), 0.5);
        const chord = sub(midR, midL);
        const cl = Math.hypot(chord.x, chord.y);
        if (cl > 1e-3) { ax += chord.x; ay += chord.y; }
      }
      for (const obs of [oL, oR]) {
        if (!obs?.edge || !obs.neck) continue;
        const hv = sub(obs.edge, obs.neck);
        const hl = Math.hypot(hv.x, hv.y);
        if (hl > 1e-3) { dx += hv.x / hl; dy += hv.y / hl; }
      }
    }
    const aLen = Math.hypot(ax, ay);
    let across: Point = aLen > 1e-3 ? { x: ax / aLen, y: ay / aLen } : { x: 1, y: 0 };
    if (across.x < 0) across = { x: -across.x, y: -across.y };
    let down: Point = { x: -across.y, y: across.x };
    if (dx * down.x + dy * down.y < 0) down = { x: -down.x, y: -down.y };

    // Anchor midline on the detected jaw seam, or central contact, or existing plan central contact.
    const seamMark = measured.get(`${jaw}-seam`)?.point;
    const cL = raw.get(qL * 10 + 1), cR = raw.get(qR * 10 + 1);
    const existingCL = toothByFdi.get(qL * 10 + 1), existingCR = toothByFdi.get(qR * 10 + 1);
    let seam: Point | null = seamMark ? jawTransform(seamMark) : null;
    if (!seam && cL && cR) seam = mul(add(cL.r, cR.l), 0.5);
    if (!seam && cL) seam = cL.r;
    if (!seam && cR) seam = cR.l;
    if (!seam && existingCL && existingCR) {
      const fL = toothFrame(existingCL.outline), fR = toothFrame(existingCR.outline);
      seam = mul(add(fL.centre, fR.centre), 0.5);
    }
    if (!seam) continue;

    const toLocal = (p: Point): Point => {
      const d = sub(p, seam!);
      return { x: dot(d, across), y: dot(d, down) };
    };
    const fromLocal = (x: number, y: number): Point => add(seam!, add(mul(across, x), mul(down, y)));

    type LocalMeasure = { readonly w: number; readonly cY: number; readonly eY: number; readonly h: number };
    const measure = (obs: RawObservation | undefined): LocalMeasure | null => {
      if (!obs || obs.manual || !obs.neck || !obs.edge) return null;
      const w = Math.abs(toLocal(obs.r).x - toLocal(obs.l).x);
      const cY = toLocal(obs.neck).y;
      const eY = toLocal(obs.edge).y;
      const h = eY - cY;
      return w > 1 && h > 2 ? { w, cY, eY, h } : null;
    };
    /** What a pair gave when neither tooth was measured whole: its width, and a neck or an edge level if either tooth has one. */
    type PartialMeasure = { readonly w: number; readonly cY?: number; readonly eY?: number };
    const mean = (values: number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : undefined;
    const middle = (values: number[]) => {
      const sorted = [...values].sort((a, b) => a - b), n = sorted.length;
      return n ? (n % 2 ? sorted[(n - 1) / 2]! : (sorted[n / 2 - 1]! + sorted[n / 2]!) / 2) : undefined;
    };
    const partial = (pos: number): PartialMeasure | null => {
      const sides = [raw.get(qL * 10 + pos), raw.get(qR * 10 + pos)].filter((o): o is RawObservation => !!o && !o.manual);
      const w = mean(sides.map(o => Math.abs(toLocal(o.r).x - toLocal(o.l).x)).filter(v => v > 1));
      if (w === undefined) return null;
      return {
        w,
        cY: mean(sides.flatMap(o => o.neck ? [toLocal(o.neck).y] : [])),
        eY: mean(sides.flatMap(o => o.edge ? [toLocal(o.edge).y] : [])),
      };
    };

    let centralW: number | undefined;
    let centralH: number | undefined;
    let centralCY: number | undefined;
    let centralEY: number | undefined;
    const existingCentral = existingCL ?? existingCR;
    if (existingCentral) {
      const ef = toothFrame(existingCentral.outline);
      if (ef.width > 1 && ef.length > 2) { centralW = ef.width; centralH = ef.length; }
    }

    // Clinical gingival-zenith and incisal smile-arc offsets (fraction of central height)
    // keep paired teeth harmonious with the patient's centrals instead of letting a single
    // noisy retracted landmark push a lateral up or drop a canine below the occlusal plane.
    const zenithDropFrac = jaw === "upper"
      ? [0, 0.08, -0.01, 0.12, 0.18, 0.22, 0.24] as const
      : [0, 0.02, 0.00, 0.04, 0.07, 0.10, 0.12] as const;
    const incisalRiseFrac = jaw === "upper"
      ? [0, 0.045, 0.01, 0.11, 0.16, 0.19, 0.22] as const
      : [0, 0.01, -0.02, 0.02, 0.05, 0.08, 0.10] as const;
    const clampVal = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

    // Lower-lip vertical bound in jaw-local coordinates so aesthetic incisal
    // lengthening stays comfortably inside the portrait mouth opening (only when
    // mouthOpening actually overlaps the jaw vertically).
    let lowerLipLimitY = Infinity;
    if (jaw === "upper" && plan.mouthOpening.length >= 3) {
      let maxLipY = -Infinity;
      for (const p of plan.mouthOpening) {
        const lp = toLocal(p);
        if (Math.abs(lp.x) < (centralW ?? 40) * 1.6 && lp.y > maxLipY) maxLipY = lp.y;
      }
      if (Number.isFinite(maxLipY) && maxLipY > 0) lowerLipLimitY = maxLipY - 1.5;
    }

    const resolved = new Map<number, { readonly w: number; readonly cY: number; readonly eY: number }>();

    // The centrals carry the row: every other tooth is held to their width and levels. When the
    // photograph did not give them whole, they are completed from what it did give, in the
    // photograph's own scale: the width from their own contacts, or from the measured widths of
    // the other teeth by the expected ratios; the edge and the neck from the levels of the other
    // teeth through the same offsets that are otherwise applied the other way, and from the
    // central's own proportion (width / height 0.80). The middle of the estimates is taken.
    const parts = new Map<number, PartialMeasure>();
    for (const pos of autoPairs) { const part = partial(pos); if (part) parts.set(pos, part); }
    /** Where the centrals' neck should be by the other teeth of the row and by the central's own proportion. */
    const centralNeckFromRow = (w: number, eY: number | undefined) => {
      const h0 = w / 0.80;
      const necks = [...parts].flatMap(([pos, part]) => pos > 1 && part.cY !== undefined ? [part.cY - zenithDropFrac[pos - 1]! * h0] : []);
      if (eY !== undefined) necks.push(eY - h0);
      return middle(necks);
    };
    const centralWhole = measure(raw.get(qL * 10 + 1)) ?? measure(raw.get(qR * 10 + 1));
    if (!centralWhole) {
      const own = parts.get(1);
      const w = own?.w ?? middle([...parts].filter(([pos]) => pos > 1).map(([pos, part]) => part.w / EXPECTED_WIDTH_RATIO[jaw][pos - 1]!));
      if (w !== undefined && w > 1) {
        const h0 = w / 0.80;
        const eY = own?.eY ?? middle([...parts].flatMap(([pos, part]) => pos > 1 && part.eY !== undefined ? [part.eY + incisalRiseFrac[pos - 1]! * h0] : []));
        const cY = own?.cY ?? centralNeckFromRow(w, eY);
        if (eY !== undefined && cY !== undefined && eY - cY > 2) {
          resolved.set(1, { w, cY, eY });
          centralW = w; centralCY = cY; centralEY = eY; centralH = eY - cY;
        }
      }
    }

    for (const pos of autoPairs) {
      if (resolved.has(pos)) continue;
      const fL = qL * 10 + pos, fR = qR * 10 + pos;
      const mL = measure(raw.get(fL)), mR = measure(raw.get(fR));
      if (!mL && !mR) {
        // Contacts without a whole measurement: the measured width, and each level from the
        // tooth itself where it was seen, otherwise from the centrals.
        const part = partial(pos);
        if (!part || pos === 1 || centralW === undefined || centralCY === undefined || centralEY === undefined || centralH === undefined || centralH <= 2) continue;
        const expW = centralW * EXPECTED_WIDTH_RATIO[jaw][pos - 1]!;
        const idealCY = centralCY + zenithDropFrac[pos - 1]! * centralH;
        const idealEY = centralEY - incisalRiseFrac[pos - 1]! * centralH;
        const w = Math.max(expW * 0.72, Math.min(expW * 1.28, part.w));
        const cY = part.cY === undefined ? idealCY : clampVal(part.cY, idealCY - 0.06 * centralH, idealCY + 0.07 * centralH);
        const eY = part.eY === undefined ? idealEY : clampVal(part.eY, idealEY - 0.045 * centralH, idealEY + 0.04 * centralH);
        if (eY - cY > 2) resolved.set(pos, { w, cY, eY });
        continue;
      }
      const expW = centralW !== undefined ? centralW * EXPECTED_WIDTH_RATIO[jaw][pos - 1]! : undefined;
      const expH = centralH !== undefined ? centralH * APPARENT_LENGTH[toothClassOf(fL)] : undefined;

      let w: number;
      if (mL && mR) {
        w = chooseConsistent(mL.w, mR.w, pos === 1 ? undefined : expW);
      } else {
        const single = (mL ?? mR)!;
        w = pos > 1 && expW !== undefined
          ? Math.max(expW * 0.72, Math.min(expW * 1.28, single.w))
          : single.w;
      }

      // An upper canine is the row's, in proportion to the centrals, not the width read.
      // An upper canine is the row's, in proportion to the centrals, and covers the person's own canine where it is
      // wider (an old tooth showing round a new one reads as a double image).
      if (jaw === "upper" && pos === 3 && expW !== undefined) w = Math.max(expW, Math.min(w, 1.6 * expW));

      // Harmonize unusually narrow upper laterals slightly toward aesthetic central-to-lateral
      // fullness (~0.66x central width, capped at +14%) so 11-12-13 reads as one cohesive row.
      if (jaw === "upper" && pos === 2 && centralW !== undefined && w < centralW * 0.65) {
        w = Math.min(w * 1.14, centralW * 0.66);
      }

      let cY: number, eY: number;
      // Two central necks that disagree by more than a twelfth of the crown are rarely both
      // right: a wet highlight on the gum reads as enamel and lifts one of them. The one the
      // rest of the row supports is taken for both.
      const rowNeck = pos === 1 && mL && mR && Math.abs(mL.cY - mR.cY) > 0.08 * Math.max(mL.h, mR.h)
        ? centralNeckFromRow((mL.w + mR.w) / 2, (mL.eY + mR.eY) / 2) : undefined;
      if (mL && mR && rowNeck !== undefined) {
        cY = Math.abs(mL.cY - rowNeck) <= Math.abs(mR.cY - rowNeck) ? mL.cY : mR.cY;
        const meanE = (mL.eY + mR.eY) / 2;
        eY = Math.min(Math.max(mL.eY, mR.eY), meanE + ((mL.h + mR.h) / 2) * 0.045);
      } else if (mL && mR) {
        const loH = Math.min(mL.h, mR.h), hiH = Math.max(mL.h, mR.h);
        if (loH >= 0.8 * hiH) {
          cY = (mL.cY + mR.cY) / 2;
          if (pos === 1) {
            // Cover the slightly more incisal central edge (within a small tolerance)
            // so the patient's natural central edge never peeks out beneath the crown.
            const meanE = (mL.eY + mR.eY) / 2;
            const meanH = (mL.h + mR.h) / 2;
            eY = Math.min(Math.max(mL.eY, mR.eY), meanE + meanH * 0.045);
          } else {
            eY = (mL.eY + mR.eY) / 2;
          }
        } else {
          const pickLeft = pos > 1 && expH !== undefined
            ? Math.abs(mL.h - expH) <= Math.abs(mR.h - expH)
            : mL.h >= mR.h;
          const chosen = pickLeft ? mL : mR;
          cY = chosen.cY;
          eY = chosen.eY;
        }
      } else {
        const single = (mL ?? mR)!;
        cY = single.cY;
        eY = single.eY;
      }

      if (pos === 1) {
        // When observed upper centrals are short/worn (W/H > 0.83), gently restore
        // aesthetic central proportion (toward W/H ≈ 0.80, capped at +13% length
        // and bounded by the lower lip) instead of reproducing stubby squares.
        const curH = eY - cY;
        if (jaw === "upper" && curH > 2 && w / curH > 0.83) {
          const targetH = Math.min(curH * 1.13, w / 0.80);
          const extra = Math.max(0, targetH - curH);
          const maxIncisalExtra = Math.max(0, lowerLipLimitY - eY);
          const addIncisal = Math.min(extra * 0.85, maxIncisalExtra);
          const addCervical = extra * 0.15;
          eY += addIncisal;
          cY -= addCervical;
        }
        centralW = w;
        centralCY = cY;
        centralEY = eY;
        centralH = eY - cY;
      } else if (centralCY !== undefined && centralEY !== undefined && centralH !== undefined && centralH > 2) {
        const idealCY = centralCY + zenithDropFrac[pos - 1]! * centralH;
        const idealEY = centralEY - incisalRiseFrac[pos - 1]! * centralH;
        cY = clampVal(cY, idealCY - 0.06 * centralH, idealCY + 0.07 * centralH);
        eY = clampVal(eY, idealEY - 0.045 * centralH, idealEY + 0.04 * centralH);
      }
      resolved.set(pos, { w, cY, eY });
    }

    // Synthesize any eligible distal pairs in scope (e.g. premolars 14/24, 15/25 in a 5-5 design)
    // that were outside the retracted observation span, laid out contiguously along the same arch.
    if (centralW !== undefined && centralCY !== undefined && centralEY !== undefined && centralH !== undefined && centralH > 2) {
      for (let pos = 2; pos <= 7; pos++) {
        if (resolved.has(pos)) continue;
        const fL = qL * 10 + pos, fR = qR * 10 + pos;
        if (!eligible.has(fL) || !eligible.has(fR)) continue;
        if (raw.get(fL)?.manual || raw.get(fR)?.manual) continue;
        const w = centralW * EXPECTED_WIDTH_RATIO[jaw][pos - 1]!;
        const cY = centralCY + zenithDropFrac[pos - 1]! * centralH;
        const eY = centralEY - incisalRiseFrac[pos - 1]! * centralH;
        if (w > 1 && eY - cY > 2) resolved.set(pos, { w, cY, eY });
      }
    }

    let offset = 0;
    for (let pos = 1; pos <= 7; pos++) {
      const fL = qL * 10 + pos, fR = qR * 10 + pos;
      const r = resolved.get(pos);
      if (r) {
        // The exposed width `r.w` along the frontal arch, contiguous from the midline.
        const end = offset + r.w;
        const start = offset;
        const placedW = end - start;
        // Apply natural Andrews Key 2 mesiodistal crown angulation (gingival zenith
        // tilts slightly distally while incisal edge / cusp tip converges mesially)
        // so anterior teeth and canines read with organic axial inclination instead
        // of stiff 0° vertical posts.
        const tipDeg = jaw === "upper" ? ARCH_TIP_DEG[toothClassOf(fR)] : 0;
        const h = r.eY - r.cY;
        const dxTip = Math.min(placedW * 0.16, 0.5 * h * Math.sin((tipDeg * Math.PI) / 180));
        const midY = (r.cY + r.eY) / 2;
        const xMidL = -start - placedW / 2;
        const xMidR = start + placedW / 2;
        targetAnchors.set(fL, [
          fromLocal(xMidL - dxTip, r.cY),
          fromLocal(xMidL + dxTip, r.eY),
          fromLocal(-end, midY),
          fromLocal(-start, midY),
        ]);
        targetAnchors.set(fR, [
          fromLocal(xMidR + dxTip, r.cY),
          fromLocal(xMidR - dxTip, r.eY),
          fromLocal(start, midY),
          fromLocal(end, midY),
        ]);
        offset = end;
      } else {
        const tL = toothByFdi.get(fL), tR = toothByFdi.get(fR);
        const wL = tL ? toothFrame(tL.outline).width : 0;
        const wR = tR ? toothFrame(tR.outline).width : 0;
        const step = wL > 0 && wR > 0 ? (wL + wR) / 2 : Math.max(wL, wR);
        if (step > 0) offset += step;
      }
    }
  }

  // From the canine back the row is an arch seen by the camera the measured front teeth give
  // (`src/arch`): each tooth's place, size, turn and overlap, instead of fixed shares of the central.
  const archTurns = new Map<number, { turn: number; depth: number; scale: { pxPerMm: number; boxPx: number } } | null>();
  // The ideal row's canines keep the width the row gave them; the arch turns them and places the teeth behind.
  // The front teeth as the arch sees them: as designed now, or as they stand where they were fitted before.
  const front = new Map([...standing, ...targetAnchors]);
  const arched = archPlaces(readAll, front, eligible, context, general || standing.size ? "designed" : "arch");
  for (const fdi of eligible) if (fdi < 30 && fdi % 10 >= 3 && !raw.get(fdi)?.manual) archTurns.set(fdi, null);
  // A side where the arch puts a premolar far from where the row's own levels and shares would (a
  // crowded or misread front, a camera the fit got wrong) keeps today's way on that side: one tooth
  // dropped out of the row is worse than a fixed share.
  const disagrees = new Set<number>();
  for (const q of [1, 2]) {
    const c = targetAnchors.get(q * 10 + 1), Hc = c ? Math.hypot(c[1].x - c[0].x, c[1].y - c[0].y) : 0;
    for (const pos of [4, 5]) {
      const a = arched.get(q * 10 + pos)?.anchors, t = targetAnchors.get(q * 10 + pos);
      if (!a || !t || !(Hc > 0)) continue;
      const wa = Math.hypot(a[3].x - a[2].x, a[3].y - a[2].y), wt = Math.hypot(t[3].x - t[2].x, t[3].y - t[2].y);
      if (Math.abs(a[1].y - t[1].y) > 0.25 * Hc || Math.abs(a[0].y - t[0].y) > 0.3 * Hc || !(wa > 0.5 * wt && wa < 2 * wt)) disagrees.add(q);
    }
  }
  for (const [fdi, place] of arched) {
    if (raw.get(fdi)?.manual || disagrees.has(Math.floor(fdi / 10))) continue;
    targetAnchors.set(fdi, place.anchors);
    archTurns.set(fdi, { turn: place.turnDeg, depth: place.depthMm, scale: { pxPerMm: place.pxPerMm, boxPx: Math.abs(place.anchors[3].x - place.anchors[2].x) } });
  }

  // An ideal row's premolars end where the person's own do: the arch hangs a first premolar about a tenth
  // of its length below the cusp the photograph shows (measured on fifty of them, 2 December 2026), and a
  // tooth longer than its neighbours behind the canine reads as a fin; one that ends above the person's own
  // leaves the old cusp bare under it. Where the cusp was read (it is read on a third of the sides, within a
  // twentieth of a canine's length of the eye's), the tip goes to it, up or down; the second premolar,
  // rarely read, moves with the first.
  //
  // Switched off: premolars and molars stand as a standard arch, not fitted to what is
  // read of the person's own side teeth. What stays of it is the arch's own rule: behind the canine the cusps rise
  // along the smile's arc, so no side tooth ends below the canine's tip (`STANDARD_SIDE_RISE`), never a fin.
  if (general && SIDE_TEETH_TO_OWN_CUSP) {
    for (const q of [1, 2]) {
      let lift = 0;
      for (const pos of [4, 5]) {
        const fdi = q * 10 + pos, a = targetAnchors.get(fdi), own = raw.get(fdi);
        if (!a) continue;
        const length = Math.hypot(a[1].x - a[0].x, a[1].y - a[0].y);
        // The person's own cusp where it was read; else where this side's teeth end against the mouth
        // (`face/sideOcclusal.ts`), read along the side behind the canine.
        const line = occlusalLevelAt(pair.sideOcclusal?.find((l) => l.quadrant === q), a[1].x);
        if (own?.edge && !own.manual) lift = a[1].y - own.edge.y;
        else if (line !== null) lift = a[1].y - line;
        const up = Math.max(-0.2 * length, Math.min(lift, 0.3 * length));
        if (!(Math.abs(up) > 0.01 * length)) continue;
        const raise = (p: Point, share: number): Point => ({ x: p.x, y: p.y - up * share });
        targetAnchors.set(fdi, [a[0], raise(a[1], 1), raise(a[2], 0.5), raise(a[3], 0.5)]);
      }
    }
  }
  if (general) {
    const at = (fdi: number) => targetAnchors.get(fdi) ?? standing.get(fdi);
    const c = at(11) ?? at(21);
    const centralLength = c ? Math.hypot(c[1].x - c[0].x, c[1].y - c[0].y) : 0;
    for (const q of [1, 2]) {
      const canine = at(q * 10 + 3);
      if (!canine || !(centralLength > 0)) continue;
      for (let pos = 4; pos <= 7; pos++) {
        const fdi = q * 10 + pos, a = targetAnchors.get(fdi);
        if (!a || raw.get(fdi)?.manual) continue;
        const most = canine[1].y - STANDARD_SIDE_RISE[pos - 4]! * centralLength;
        const up = a[1].y - most;
        if (!(up > 0.01 * centralLength)) continue;
        const raise = (p: Point, share: number): Point => ({ x: p.x, y: p.y - up * share });
        targetAnchors.set(fdi, [a[0], raise(a[1], 1), raise(a[2], 0.5), raise(a[3], 0.5)]);
      }
    }
  }

  // A side tooth covers the person's own where its cusp was read lower (no old cusp
  // showing under a new premolar): its cusp goes down to the old one, a third of its length at most.
  if (general) {
    for (const q of [1, 2]) for (let pos = 4; pos <= 7; pos++) {
      const fdi = q * 10 + pos, a = targetAnchors.get(fdi), own = raw.get(fdi);
      if (!a || own?.manual) continue;
      // The own cusp where read, else where this side's teeth end against the mouth (`face/sideOcclusal.ts`).
      const level = own?.edge?.y ?? occlusalLevelAt(pair.sideOcclusal?.find((l) => l.quadrant === q), a[1].x);
      if (level === null || level === undefined) continue;
      const length = Math.hypot(a[1].x - a[0].x, a[1].y - a[0].y);
      const down = Math.min(level - a[1].y, length / 3);
      if (!(down > 0.01 * length)) continue;
      targetAnchors.set(fdi, [a[0], { x: a[1].x, y: a[1].y + down }, { x: a[2].x, y: a[2].y + down / 2 }, { x: a[3].x, y: a[3].y + down / 2 }]);
    }
  }
  if (general && pair.ownCanines?.length) coverOwnCanine(targetAnchors, pair.ownCanines, raw);

  // The same exposure, with too little of the next tooth to read both
  // contacts. If the visible canine is nearly as wide as the proposal,
  // let its outside edge clear the old enamel. The inner contact, height,
  // measured teeth and the other side stay put.
  const portraitFromDetail = pair.portraitFromDetail;
  if (portraitFromDetail && !pair.alone) for (const own of pair.ownCanines ?? []) {
    const fdi = own.fdi, a = targetAnchors.get(fdi);
    if ((fdi !== 13 && fdi !== 23) || !a || !own.verdict.usable || raw.has(fdi) || own.outline.length < 8) continue;
    const width = Math.abs(a[3].x - a[2].x);
    const xs = own.outline.map(p => transformPoint2(portraitFromDetail, p).x);
    const observed = Math.max(...xs) - Math.min(...xs);
    if (observed < 0.75 * width || observed > 1.25 * width) continue;
    const distance = fdi === 13 ? a[2].x - Math.min(...xs) : Math.max(...xs) - a[3].x;
    if (!(distance > 0 && distance < 0.25 * width)) continue;
    const dx = (fdi === 13 ? -1 : 1) * Math.min(distance + 0.03 * width, 0.18 * width);
    const shift = (point: Point, amount: number) => ({ ...point, x: point.x + amount });
    targetAnchors.set(fdi, [shift(a[0], dx / 2), shift(a[1], dx / 2),
      fdi === 13 ? shift(a[2], dx) : a[2], fdi === 23 ? shift(a[3], dx) : a[3]]);
  }
  if (general && pair.lowerRow) coverFreeEdges(targetAnchors, raw, pair.lowerRow);
  const occlusal = observedOcclusalLine(plan);
  for (const fdi of scopeFdis) {
    if (!eligible.has(fdi)) continue;
    const rawObs = raw.get(fdi);
    const straight = targetAnchors.get(fdi) ?? (rawObs?.neck && rawObs.edge ? [rawObs.neck, rawObs.edge, rawObs.l, rawObs.r] as const : undefined);
    if (!straight) continue;
    const bend = fdi < 30 ? pair.bend : null;
    const bent = straight.map((point) => bendToPortrait(point, bend)) as unknown as CrownAnchors;
    const to = fdi < 30 && fdi % 10 >= 4 && occlusal ? endAtOcclusalLine(bent, occlusal) : bent;
    const tooth = toothByFdi.get(fdi);
    // A tooth is never left out without a word: with no seed of its own it takes the
    // standard crown of its kind, and an outline the landmark map cannot lay is laid by its box.
    const base = tooth ?? makeSeed(context, fdi) ?? standardSeed(context, fdi);
    if (!base) continue;
    const from = outlineAnchors(base);
    const outline = mapCrownOutline(base.outline, from, to) ?? boxMap(base.outline, from, to);
    const arch = archTurns.get(fdi);
    const turned = archTurns.has(fdi) ? withArchTurn({ ...base, outline }, arch?.turn ?? null, arch?.depth ?? null, arch?.scale ?? null) : { ...base, outline };
    generated.set(fdi, turned);
    if (!tooth) marks.push({ id: prefix(fdi) + "seed", point: to[0], origin: "detected" });
    // A newly constructed tooth has no previous patient placement to restore.
    // Its initial source frame below is its derived patient-space placement.
    for (const [side, anchors] of [["from", tooth ? from : to], ["to", to]] as const) {
      anchors.forEach((p, i) => marks.push({ id: prefix(fdi) + side + "-" + i, point: p, origin: "detected" }));
    }
  }
  if (!generated.size) return plan;
  let teeth = plan.teeth.map(t => generated.get(t.fdi) ?? t);
  const existing = new Set(plan.teeth.map(t => t.fdi));
  for (const [fdi, tooth] of generated) if (!existing.has(fdi)) teeth.push(tooth);
  // The crowns are generated under skeletons whose contacts the row shares.
  teeth = regenerateRow(teeth, { only: new Set(generated.keys()), join: true });
  // Where the row leaves the margin about where it is, the necks stand on the gum of the retracted
  // photograph itself: that is what is shown there (`seatNecks.ts`), and the plan says the same.
  const there = toRetracted(pair, "upper"), back = toPortrait(pair, "upper");
  if (pair.gumLine && there && back) {
    const upper = teeth.filter((t) => t.fdi < 30 && generated.has(t.fdi));
    // An ideal row was laid by proportions: every neck goes to the gum it stands over, from however far.
    const settled = settleNecksOnGum(upper.map((t) => ({ ...t, outline: t.outline.map(there) })), pair.gumLine, undefined, general ? PROPOSAL_REACH : undefined);
    const moved = new Map<number, ToothDesign>();
    settled.forEach((t, i) => { if (t.outline.some((p, j) => Math.abs(p.y - there(upper[i]!.outline[j]!).y) > 1e-6)) moved.set(t.fdi, { ...upper[i]!, outline: t.outline.map(back) }); });
    if (moved.size) teeth = teeth.map((t) => moved.get(t.fdi) ?? t);
  }
  // A canine's first proposal is the row's canine, held to a canine's proportion.
  if (there && back) {
    const at = new Map(teeth.map((t) => [t.fdi, t]));
    const taken = new Map<number, ToothDesign>();
    for (const fdi of [13, 23]) {
      const tooth = at.get(fdi);
      if (!tooth || !generated.has(fdi) || raw.get(fdi)?.manual || tooth.locked || tooth.origin === "hand") continue;
      // No long point below the row. Where it covers the person's own canine it may be longer than the longest real
      // canine: covering comes first.
      const covers = general && !!pair.ownCanines?.some((o) => o.outline.length >= 8);
      if (!covers) { const held = withinProportion(tooth.outline.map(there)); taken.set(fdi, { ...tooth, outline: held.map(back) }); continue; }
      // Its neck no lower than the person's own canine's (read, else its twin's level): the necks went onto the gum
      // read, which may run below the old canine's neck, and the old neck showed as a second line above the new one.
      const mine = pair.ownCanines!.find((o) => o.fdi === fdi && o.outline.length >= 8) ?? pair.ownCanines!.find((o) => o.outline.length >= 8);
      if (!mine) continue;
      const o = tooth.outline.map(there), tip = Math.max(...o.map((p) => p.y)), top = Math.min(...o.map((p) => p.y));
      const ownTop = Math.min(...mine.outline.map((p) => p.y));
      const length = tip - top;
      if (!(ownTop < top - 0.01 * length) || !(length > 1)) continue;
      const k = Math.min(1 + COVER_OWN_MOST.neck, (tip - ownTop) / length);
      taken.set(fdi, { ...tooth, outline: o.map((p) => ({ x: p.x, y: tip - (tip - p.y) * k })).map(back) });
    }
    if (taken.size) teeth = teeth.map((t) => taken.get(t.fdi) ?? t);
  }
  // The zeniths of the proposed row on one line, the gum's recession not followed above it (`holdZenithLine`).
  if (there && back) {
    const proposed = new Set([...generated.keys()].filter((fdi) => fdi < 30 && !raw.get(fdi)?.manual));
    const upper = teeth.filter((t) => t.fdi < 30);
    const held = holdZenithLine(upper.map((t) => ({ ...t, outline: t.outline.map(there) })), proposed);
    const moved = new Map<number, ToothDesign>();
    held.forEach((t, i) => { if (t.outline !== upper[i]!.outline && t.outline.some((p, j) => Math.abs(p.y - there(upper[i]!.outline[j]!).y) > 1e-6)) moved.set(t.fdi, { ...upper[i]!, outline: t.outline.map(back) }); });
    if (moved.size) teeth = teeth.map((t) => moved.get(t.fdi) ?? t);
  }
  return { ...plan, teeth, landmarks: [...(plan.landmarks ?? []), ...marks] };
}
