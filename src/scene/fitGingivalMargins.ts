import type { Point, ToothDesign, ViewPlan } from "../core/view";
import { inTreatmentScope } from "../core/view";
import { solveLinear } from "../alignment/math";
import { sourceDentalPoints, type PhotoSource } from "../face/photoAesthetics";
import { LAYOUT } from "./crownShape";
import { add, curveThrough, dot, mul, norm, sampleCurve, sub } from "./geometry";
import { applyGingivalArchitecture, type GingivalPattern } from "./gingivalLine";
import { commitPairedCrowns, projectPairedDesign, toRetracted, type PairedPhoto } from "./pairedDesign";
import { toothFrame } from "./teeth2d";
import { gumOver, gumPhotoSupport, gumPlanned, seatNecksOnGum, withGumPlanned, withLocalGumPlanned } from "./seatNecks";

export type GingivalMode = "plasty" | "existing";
export type GingivalBackup = ReadonlyMap<number, {
  readonly outline: readonly Point[];
  readonly origin: "proposed" | "hand";
  readonly planned?: boolean;
  readonly support?: ReturnType<typeof gumPhotoSupport>;
}>;
export type GingivalDeltaSummary = {
  readonly maxDeltaPx: number;
  readonly maxDeltaMm: number | null;
  readonly maxFdi: number | null;
  readonly teethCount: number;
};

export const GINGIVAL_EXISTING_MARK_ID = "gingival-mode-existing";

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const smoothstep = (value: number) => {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
};

export function gingivalModeOf(plan: ViewPlan): GingivalMode {
  return plan.landmarks?.some((m) => m.id === GINGIVAL_EXISTING_MARK_ID) ? "existing" : "plasty";
}

export function hasObservedGingivalMargins(pair: PairedPhoto | undefined): boolean {
  if (!pair || (!pair.upper && !pair.lower)) return false;
  return pair.observations.some((m) => /^observed-retracted-fdi-\d+-gingival-margin-\d+$/.test(m.id));
}

/** Locate changed zeniths past the frame of the photograph used for the upper row. */
export function gingivalClippingMarks(before: ViewPlan, after: ViewPlan, pair: PairedPhoto | undefined) {
  const toPhoto = pair ? toRetracted(pair, "upper") : null;
  const photo = toPhoto ? pair?.photo : after.photo;
  if (!photo) return [];
  const { widthPx, heightPx } = photo;
  const previous = new Map(before.teeth.map((tooth) => [tooth.fdi, tooth.outline[0]]));
  const marks: { point: Point; label: string }[] = [];
  for (const tooth of after.teeth) {
    const zenith = tooth.outline[0];
    const prior = previous.get(tooth.fdi);
    if (tooth.fdi >= 30 || !zenith || !prior || Math.hypot(zenith.x - prior.x, zenith.y - prior.y) < 0.05) continue;
    const point = toPhoto ? toPhoto(zenith) : zenith;
    if (point.x >= 0 && point.x <= widthPx && point.y >= 0 && point.y <= heightPx) continue;
    marks.push({ point: { x: clamp(point.x, 0, widthPx), y: clamp(point.y, 0, heightPx) }, label: String(tooth.fdi) });
  }
  return marks;
}

function photographedMargins(plan: ViewPlan, source: PhotoSource) {
  const marks = sourceDentalPoints(plan, source);
  const margins = new Map<number, Point[]>();
  for (const [id, mark] of marks) {
    const match = /^fdi-(\d+)-gingival-margin-\d+$/.exec(id);
    if (!match) continue;
    const fdi = Number(match[1]);
    const trace = margins.get(fdi) ?? [];
    trace.push(mark.point);
    margins.set(fdi, trace);
  }
  for (const trace of margins.values()) trace.sort((a, b) => a.x - b.x);
  return margins;
}

/** Source observations in this photo's own pixels. A cropped or unread span stays empty. */
export function photographedGingivalCurves(plan: ViewPlan, source: PhotoSource): readonly (readonly Point[])[] {
  const upper = source === "retracted" && plan.gumLine && plan.gumLine.length >= 2 ? plan.gumLine : null;
  const curves = [...photographedMargins(plan, source)]
    .filter(([fdi, trace]) => (!upper || fdi >= 30) && trace.length >= 2)
    .map(([, trace]) => trace);
  return upper ? [upper, ...curves] : curves;
}

/** A generated tooth's contacts, or the shoulders of a saved legacy outline. */
function cervicalShoulders(tooth: ToothDesign): readonly [number, number] | null {
  const { outline } = tooth;
  if (outline.length === LAYOUT.count) return [LAYOUT.mesialContact, LAYOUT.distalContact];
  if (outline.length < 4) return null;
  const frame = toothFrame(outline);
  const below = (p: Point) => dot(sub(p, frame.zenith), frame.u) >= frame.length * 0.35;
  const mesial = outline.findIndex(below);
  let distal = outline.length - 1;
  while (distal > mesial && !below(outline[distal]!)) distal--;
  return mesial > 0 && distal > mesial ? [mesial, distal] : null;
}

/** Move the cervical cap between its fixed shoulders. The contact body and incisal edge keep their exact points. */
function setZenith(tooth: ToothDesign, target: Point, shoulders: readonly [number, number]): ToothDesign {
  const { outline } = tooth;
  const [m, d] = shoulders;
  const mesial = outline[m]!, distal = outline[d]!;
  const across = norm(sub(distal, mesial)), normal = { x: -across.y, y: across.x };
  const depth = dot(sub(outline[0]!, mesial), normal), nextDepth = dot(sub(target, mesial), normal);
  const delta = sub(target, outline[0]!);
  if (depth * nextDepth <= 0 || Math.abs(nextDepth) < 2 || Math.hypot(delta.x, delta.y) < 0.05) return tooth;
  return { ...tooth, origin: "hand", outline: outline.map((point, index) => {
    if (index >= m && index <= d) return point;
    const along = index < m ? index / m : (outline.length - index) / (outline.length - d);
    return add(point, mul(delta, 1 - smoothstep(along)));
  }) };
}

function editGingivalTooth(plan: ViewPlan, fdi: number, edit: (value: ToothDesign) => ToothDesign): ViewPlan {
  const tooth = plan.teeth.find((value) => value.fdi === fdi);
  if (!tooth || tooth.locked || tooth.state === "kept" || tooth.pose3d || !inTreatmentScope(plan, fdi)) return plan;
  const next = edit(tooth);
  if (next === tooth) return plan;
  const top = next.outline[0], photo = plan.photo;
  if (photo && top && (top.x < 0 || top.x > photo.widthPx || top.y < 0 || top.y > photo.heightPx)) return plan;
  return { ...plan, teeth: plan.teeth.map((value) => value === tooth ? withLocalGumPlanned(plan, next) : value) };
}

function seenGingivalTooth(plan: ViewPlan, tooth: ToothDesign): ToothDesign {
  return plan.gumLine
    ? seatNecksOnGum(plan.teeth, plan.gumLine).find((other) => other.fdi === tooth.fdi) ?? tooth
    : tooth;
}

/**
 * The Gingiva handle moves the zenith where the hand takes it: along the displayed crown's long axis (the margin up
 * or down) and sideways along its contact axis, within the middle half of the crown (a zenith stands over the
 * crown's body, never on a contact).
 */
export function dragGingivalZenith(plan: ViewPlan, fdi: number, delta: Point): ViewPlan {
  return editGingivalTooth(plan, fdi, (tooth) => {
    const shoulders = cervicalShoulders(tooth);
    if (!shoulders) return tooth;
    const frame = toothFrame(seenGingivalTooth(plan, tooth).outline);
    const shift = dot(delta, frame.u);
    const mesial = tooth.outline[shoulders[0]]!, distal = tooth.outline[shoulders[1]]!;
    const along = sub(distal, mesial), span = Math.hypot(along.x, along.y);
    let side = { x: 0, y: 0 };
    if (span >= 4) {
      const axis = mul(along, 1 / span);
      const at = dot(sub(frame.zenith, mesial), axis);
      const lo = Math.min(at, span * ZENITH_SPAN[0]), hi = Math.max(at, span * ZENITH_SPAN[1]);
      side = mul(axis, Math.max(lo, Math.min(hi, at + dot(delta, axis))) - at);
    }
    if (Math.abs(shift) < 0.05 && Math.hypot(side.x, side.y) < 0.05) return tooth;
    return setZenith(tooth, add(add(frame.zenith, mul(frame.u, shift)), side), shoulders);
  });
}

/** Where along a crown's contact axis its zenith may stand, as shares of it from the mesial shoulder. */
const ZENITH_SPAN = [0.24, 0.76] as const;

/** Restore one zenith against the measured photo, with the other crowns and the row settings left as they were. */
export function restorePhotoZenith(plan: ViewPlan, fdi: number, source: PhotoSource): ViewPlan {
  return editGingivalTooth(plan, fdi, (tooth) => {
    const shoulders = cervicalShoulders(tooth);
    if (!shoulders) return tooth;
    const a = tooth.outline[shoulders[0]]!.x, b = tooth.outline[shoulders[1]]!.x;
    const continuous = source === "retracted" && fdi < 30 ? gumOver(plan.gumLine, a, b) : null;
    if (continuous) return setZenith(tooth, { x: continuous.at, y: continuous.zenith }, shoulders);
    const trace = photographedMargins(plan, source).get(fdi);
    if (!trace || trace.length < 6) return tooth;
    const lo = Math.max(Math.min(a, b), trace[0]!.x), hi = Math.min(Math.max(a, b), trace.at(-1)!.x);
    const dir = fdi < 30 ? 1 : -1;
    const observed = sourceDentalPoints(plan, source).get("fdi-" + fdi + "-cervical")?.point;
    if (hi - lo <= 4) return tooth;
    if (observed && observed.x >= lo && observed.x <= hi) return setZenith(tooth, observed, shoulders);
    const fit = gumOver(dir === 1 ? trace : trace.map((point) => ({ x: point.x, y: -point.y })), lo, hi);
    return fit ? setZenith(tooth, { x: fit.at, y: fit.zenith * dir }, shoulders) : tooth;
  });
}

export function captureGingivalBackup(plan: ViewPlan): GingivalBackup {
  const map = new Map<number, { outline: readonly Point[]; origin: ToothDesign["origin"]; planned: boolean; support: ReturnType<typeof gumPhotoSupport> }>();
  for (const tooth of plan.teeth) {
    if (tooth.locked || tooth.state === "kept" || tooth.pose3d || !inTreatmentScope(plan, tooth.fdi)) continue;
    map.set(tooth.fdi, { outline: tooth.outline.map((p) => ({ ...p })), origin: tooth.origin, planned: gumPlanned(tooth), support: gumPhotoSupport(tooth) });
  }
  return map;
}

/**
 * Reversible clinical switch between:
 *  - `"existing"`: adapts cervical margins to the patient's observed gingiva (no gingivectomy)
 *  - `"plasty"`: restores symmetric aesthetic gingival contours (or applies an aesthetic pattern)
 * Preserves tooth shade, crown library form, and locked/kept teeth across toggles.
 */
export function setGingivalMode(
  plan: ViewPlan,
  pair: PairedPhoto | undefined,
  mode: GingivalMode,
  options?: { readonly backup?: GingivalBackup | null; readonly pattern?: GingivalPattern },
): ViewPlan {
  if (mode === "existing") {
    if (!pair) return plan;
    const fitted = fitGingivalMargins(plan, pair);
    if (fitted === plan && gingivalModeOf(plan) === "existing") return plan;
    const others = (fitted.landmarks ?? []).filter((m) => m.id !== GINGIVAL_EXISTING_MARK_ID);
    // Photo line: every crown stands on the photograph's gum again (`seatNecks`).
    return {
      ...fitted,
      teeth: fitted.teeth.map((tooth) => withGumPlanned(tooth, false)),
      landmarks: [...others, { id: GINGIVAL_EXISTING_MARK_ID, point: { x: 0, y: 0 }, origin: "hand" as const }],
    };
  }

  const hadExisting = gingivalModeOf(plan) === "existing";
  const cleanedLandmarks = plan.landmarks?.filter((m) => m.id !== GINGIVAL_EXISTING_MARK_ID);
  let next: ViewPlan = hadExisting ? { ...plan, landmarks: cleanedLandmarks } : plan;

  const backup = options?.backup;
  let restoredAny = false;
  if (backup && backup.size > 0) {
    const teeth = next.teeth.map((tooth) => {
      if (tooth.locked || tooth.state === "kept" || tooth.pose3d || !inTreatmentScope(next, tooth.fdi)) return tooth;
      const saved = backup.get(tooth.fdi);
      if (!saved) return tooth;
      restoredAny = true;
      return withGumPlanned({ ...tooth, outline: saved.outline.map((p) => ({ ...p })), origin: saved.origin }, !!saved.planned, saved.support);
    });
    if (restoredAny) next = { ...next, teeth };
  }

  if (options?.pattern) {
    return applyGingivalArchitecture(next, { pattern: options.pattern });
  }
  if (!restoredAny && hadExisting) {
    return applyGingivalArchitecture(next, { pattern: "calamita" });
  }
  return next;
}

/** Measure maximum zenith difference between the current design and observed retracted gingiva. */
export function measureGingivalDelta(plan: ViewPlan, pair: PairedPhoto | undefined): GingivalDeltaSummary | null {
  if (!pair || !hasObservedGingivalMargins(pair)) return null;
  const projected = projectPairedDesign(plan, pair);
  const marks = sourceDentalPoints(projected, "retracted");
  const upperMatrix = pair.upper;
  const portraitPerRetractedPx = upperMatrix ? Math.hypot(upperMatrix[0], upperMatrix[3]) : 1;
  let maxDeltaPx = 0;
  let maxFdi: number | null = null;
  let teethCount = 0;

  for (const tooth of projected.teeth) {
    if (tooth.fdi >= 30 || tooth.locked || tooth.state === "kept" || !inTreatmentScope(plan, tooth.fdi)) continue;
    const prefix = `fdi-${tooth.fdi}-`;
    const trace = [...marks]
      .filter(([key]) => key.startsWith(prefix + "gingival-margin-"))
      .map(([, mark]) => mark.point)
      .sort((a, b) => a.x - b.x);
    if (trace.length < 4) continue;
    const zenith = toothFrame(tooth.outline).zenith;
    let nearest = trace[0]!;
    let bestDx = Math.abs(nearest.x - zenith.x);
    for (const pt of trace) {
      const dx = Math.abs(pt.x - zenith.x);
      if (dx < bestDx) {
        bestDx = dx;
        nearest = pt;
      }
    }
    const deltaPortraitPx = Math.abs(nearest.y - zenith.y) * portraitPerRetractedPx;
    teethCount++;
    if (deltaPortraitPx > maxDeltaPx) {
      maxDeltaPx = deltaPortraitPx;
      maxFdi = tooth.fdi;
    }
  }
  if (teethCount === 0) return null;
  const maxDeltaMm = plan.mmPerPx && plan.mmPerPx > 0 ? maxDeltaPx * plan.mmPerPx : null;
  return { maxDeltaPx, maxDeltaMm, maxFdi, teethCount };
}

/** Refit the cervical collar in the coordinate frame in which it was observed. */
export function fitGingivalMargins(plan: ViewPlan, pair: PairedPhoto): ViewPlan {
  const projected = projectPairedDesign(plan, pair);
  const marks = sourceDentalPoints(projected, "retracted");
  const teeth = projected.teeth.map((tooth) => {
    // The lower teeth are left on the necks they have: their row already stands on the lower gum as read
    // (`lowerRow.ts`), and the lower gum is not adapted to a design.
    if (tooth.fdi > 30 || tooth.locked || tooth.state === "kept" || tooth.pose3d || !inTreatmentScope(plan, tooth.fdi)) return tooth;
    const prefix = `fdi-${tooth.fdi}-`;
    const trace = [...marks].filter(([key]) => key.startsWith(prefix + "gingival-margin-"))
      .map(([, mark]) => mark.point).sort((a, b) => a.x - b.x);
    const neck = marks.get(prefix + "cervical");
    return fitCervicalOutline(tooth, trace, neck);
  });
  return commitPairedCrowns(plan, projected, { ...projected, teeth }, pair);
}

function fitCervicalOutline(
  tooth: ToothDesign, trace: readonly Point[],
  neck?: { readonly point: Point; readonly origin: "detected" | "hand" },
): ToothDesign {
  if (trace.length < 6 || tooth.outline.length < 4) return tooth;
  const direction = tooth.fdi < 30 ? 1 : -1;
  const edges = tooth.form ? tooth.outline : sampleCurve(curveThrough(tooth.outline, true), 6);
  const ys = edges.map((p) => p.y * direction);
  const cervicalY = Math.min(...ys);
  const crownHeight = Math.max(...ys) - cervicalY;
  const xs = edges.map((p) => p.x);
  const crownWidth = Math.max(...xs) - Math.min(...xs);
  if (crownHeight < 12) return tooth;
  const first = trace[0]!.x;
  const last = trace.at(-1)!.x;
  const marginWidth = last - first;
  if (marginWidth <= 0) return tooth;
  const taper = Math.max(2, marginWidth * 0.22);
  const maxShift = crownHeight * 0.20;
  const centre = (first + last) * 0.5;
  const halfWidth = marginWidth * 0.5;
  // Regularize the shape into a smooth scallop. Wet reflections can make the
  // measured boundary jump between two nearby edges within the same crown.
  const fit = (weights: readonly number[]) => {
    const matrix = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    const rhs = [0, 0, 0];
    trace.forEach((point, i) => {
      const x = (point.x - centre) / halfWidth;
      const basis = [1, x, x * x];
      for (let row = 0; row < 3; row++) {
        const weight = weights[i]! * basis[row]!;
        rhs[row]! += weight * point.y * direction;
        for (let col = 0; col < 3; col++) matrix[row]![col]! += weight * basis[col]!;
      }
    });
    return solveLinear(matrix, rhs);
  };
  const initial = fit(trace.map(() => 1));
  if (!initial) return tooth;
  const coeff = fit(trace.map((point) => {
    const x = (point.x - centre) / halfWidth;
    const error = Math.abs(point.y * direction - (initial[0]! + initial[1]! * x + initial[2]! * x * x));
    return Math.min(1, Math.max(2, crownHeight * 0.036) / Math.max(error, 0.1));
  }));
  if (!coeff || coeff[2]! < -crownHeight * 0.045) return tooth;
  const maxTilt = crownHeight * 0.045;
  const offset = coeff[0]!;
  const tilt = clamp(coeff[1]!, -maxTilt, maxTilt);
  const curvature = Math.max(crownHeight * 0.032, coeff[2]!);
  const marginAt = (x: number) => {
    const local = (x - centre) / halfWidth;
    const t = clamp(local, -1, 1);
    return direction * (offset + tilt * t + curvature * t * t + (tilt + 2 * curvature * t) * (local - t));
  };
  // Shift the zenith peak toward the photographed zenith while keeping the
  // mesial and distal cervical shoulders full and symmetric so a crooked
  // original tooth never shears the crown collar into a diagonal notch.
  const priorZenith = tooth.outline[0]!;
  const observed = neck && neck.point.x >= first && neck.point.x <= last ? neck.point : undefined;
  const shift = observed ? clamp(observed.x - priorZenith.x, -crownWidth * 0.17, crownWidth * 0.17) : 0;
  const correction = observed && neck?.origin === "hand" ? observed.y - marginAt(observed.x) : 0;
  const targetZenith = observed?.y ?? marginAt(priorZenith.x);
  const heightShift = clamp(direction * (targetZenith - priorZenith.y), -maxShift, maxShift);

  function edgeAt(x: number) {
    let value = Infinity;
    for (let i = 0; i < edges.length; i++) {
      const a = edges[i]!, b = edges[(i + 1) % edges.length]!;
      if (x < Math.min(a.x, b.x) || x > Math.max(a.x, b.x)) continue;
      const y = a.x === b.x
        ? Math.min(a.y * direction, b.y * direction)
        : direction * (a.y + ((x - a.x) / (b.x - a.x)) * (b.y - a.y));
      value = Math.min(value, y);
    }
    return value;
  }

  let changed = false;
  const outline = tooth.outline.map((point) => {
    const sideWeight = smoothstep(1 - Math.max(first - point.x, point.x - last, 0) / taper);
    const cervicalWeight = 1 - smoothstep((direction * point.y - cervicalY) / (crownHeight * 0.43));
    if (cervicalWeight === 0) return point;
    const current = edgeAt(point.x);
    if (!Number.isFinite(current)) return point;
    // Restrict the edit to the cervical third and keep the contact body and
    // incisal edge fixed. Fade out toward both unobserved proximal ends.
    const depth = direction * point.y - current;
    const influence = smoothstep(1 - depth / (crownHeight * 0.19)) * sideWeight * cervicalWeight;
    const zenithProximity = Math.exp(-(((point.x - priorZenith.x) / Math.max(1, crownWidth * 0.34)) ** 2));
    const dx = shift * cervicalWeight * zenithProximity;
    // Guide the existing rounded collar with the measured zenith. Use the
    // profile to refine its shoulders gently without carving downward notches.
    const shoulder = smoothstep(Math.abs(point.x - priorZenith.x) / Math.max(1, crownWidth * 0.22));
    const lifted = heightShift * cervicalWeight;
    const shapeDelta = direction * (marginAt(point.x + dx) + correction) - current - lifted;
    const delta = lifted + 0.32 * shoulder * influence * clamp(shapeDelta, -crownHeight * 0.08, crownHeight * 0.024);
    if (Math.abs(delta) < 0.35 && Math.abs(dx) < 0.35) return point;
    changed = true;
    return { x: point.x + dx, y: point.y + direction * delta };
  });
  if (changed && tooth.form) smoothCervicalShoulders(outline, tooth.outline, direction, cervicalY + crownHeight * 0.43);
  return changed ? { ...tooth, outline, origin: "hand" } : tooth;
}

/** Reconcile local reversals and flattenings along the fitted cervical cap so
 * the gingival arc stays smoothly curved with zero flat shelves or sharp corners. */
function smoothCervicalShoulders(outline: Point[], original: readonly Point[], direction: number, limit: number) {
  const count = outline.length;
  const sides: number[][] = [];
  const anchors: number[] = [];
  for (const side of [-1, 1]) {
    const selected = [0];
    let i = (count + side) % count;
    while (i !== 0 && original[i]!.y * direction < limit) {
      selected.push(i);
      i = (i + side + count) % count;
    }
    if (i === 0 || selected.length < 3) {
      sides.push([]);
      anchors.push(-1);
      continue;
    }
    sides.push(selected);
    anchors.push(i);
    const first = direction * outline[0]!.y, last = direction * outline[i]!.y;
    if (last <= first) continue;
    const depths = selected.slice(1).map((index) => clamp(direction * outline[index]!.y, first, last));
    if (depths.some((depth, index) => index > 0 && depth < depths[index - 1]!)) {
      const levels: { sum: number; count: number }[] = [];
      for (const depth of depths) {
        levels.push({ sum: depth, count: 1 });
        while (levels.length >= 2) {
          const a = levels[levels.length - 2]!, b = levels.at(-1)!;
          if (a.sum / a.count <= b.sum / b.count) break;
          levels.splice(-2, 2, { sum: a.sum + b.sum, count: a.count + b.count });
        }
      }
      const sorted = [first, ...levels.flatMap(({ sum, count }) => Array<number>(count).fill(sum / count)), last];
      for (let j = 1; j < selected.length; j++) {
        const index = selected[j]!;
        const y = 0.20 * sorted[j - 1]! + 0.60 * sorted[j]! + 0.20 * sorted[j + 1]!;
        outline[index] = { x: outline[index]!.x, y: direction * y };
      }
    }
  }
  // Smooth continuously across the entire cervical arc (left anchor -> zenith -> right anchor)
  // so isotonic pooling never leaves a flat horizontal shelf or angular shoulder corners.
  const leftSide = sides[0]!;
  const rightSide = sides[1]!;
  const leftAnchor = anchors[0]!;
  const rightAnchor = anchors[1]!;
  if (leftSide.length >= 3 && rightSide.length >= 3 && leftAnchor >= 0 && rightAnchor >= 0) {
    const chain = [leftAnchor, ...leftSide.slice(1).reverse(), 0, ...rightSide.slice(1), rightAnchor];
    const zenithPos = leftSide.length;
    const zenithOrigin = outline[0]!;
    for (let pass = 0; pass < 3; pass++) {
      const next = chain.map((idx) => ({ ...outline[idx]! }));
      for (let k = 1; k < chain.length - 1; k++) {
        const prev = outline[chain[k - 1]!]!;
        const cur = outline[chain[k]!]!;
        const after = outline[chain[k + 1]!]!;
        let nx = 0.22 * prev.x + 0.56 * cur.x + 0.22 * after.x;
        let ny = 0.25 * prev.y + 0.50 * cur.y + 0.25 * after.y;
        if (k === zenithPos) {
          nx = 0.75 * zenithOrigin.x + 0.25 * nx;
          ny = 0.70 * zenithOrigin.y + 0.30 * ny;
        }
        next[k] = { x: nx, y: ny };
      }
      for (let k = 1; k < chain.length - 1; k++) outline[chain[k]!] = next[k]!;
    }
  }
}
