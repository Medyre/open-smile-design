import type { ToothClass } from "./classes";
import type { CrownParameters } from "./parameters";

export type CrownOutlinePoint = Readonly<{ x: number; y: number }>;
export type CrownVertex = readonly [x: number, y: number, z: number];
export type CrownTriangle = readonly [a: number, b: number, c: number];

type CrownProfile = {
  readonly mesialContact: number;
  readonly distalContact: number;
  readonly tipX: number;
  readonly cuspSlope: number;
  readonly edgeTaper: number;
  readonly labialDepthShare: number;
  /** Radius of the cusp tip as a share of the crown width (0: not rounded further). */
  readonly tipRadius: number;
};

type ProfiledClass = Exclude<ToothClass, "molar1" | "molar2">;
/*
 * Cusp tips. Seen from the labial, the canine's cusp tip lies mesial of the
 * middle, so its mesial cusp ridge is shorter than the distal one (Nelson SJ,
 * Wheeler's Dental Anatomy, Physiology and Occlusion, 10th ed., 2015, the
 * permanent maxillary and mandibular canines), and the tip is rounded, not a
 * point. Measured on the module's own scanned crowns (`public/libraries/natural*`,
 * real adult canines): the outline turns through 126–137° within 10 % of the
 * crown length of the tip and the tip's radius is 0.5–1.0 of the crown width.
 * The forms here used to meet in a corner (tip radius 0.08–0.20 of the width,
 * 104–129°), which read as a fang once the canine is narrowed to its frontal
 * width in a photo; `tipRadius` rounds the tip (`roundCuspTip`).
 */
const PROFILES = {
  central: { mesialContact: 0.77, distalContact: 0.75, tipX: 0, cuspSlope: 0, edgeTaper: 0, labialDepthShare: 0.55, tipRadius: 0 },
  lateral: { mesialContact: 0.71, distalContact: 0.69, tipX: 0.025, cuspSlope: 0.12, edgeTaper: 0.14, labialDepthShare: 0.52, tipRadius: 0 },
  canine: { mesialContact: 0.66, distalContact: 0.63, tipX: 0.083, cuspSlope: 0.84, edgeTaper: 0.60, labialDepthShare: 0.48, tipRadius: 0.38 },
  premolar1: { mesialContact: 0.62, distalContact: 0.63, tipX: -0.074, cuspSlope: 0.64, edgeTaper: 0.38, labialDepthShare: 0.35, tipRadius: 0.34 },
  premolar2: { mesialContact: 0.62, distalContact: 0.61, tipX: 0.018, cuspSlope: 0.37, edgeTaper: 0.30, labialDepthShare: 0.39, tipRadius: 0.34 },
} as const satisfies Record<ProfiledClass, CrownProfile>;

const LOWER_PROFILES = {
  central: { mesialContact:.81, distalContact:.80, tipX:0, cuspSlope:0, edgeTaper:.04, labialDepthShare:.48, tipRadius:0 },
  lateral: { mesialContact:.79, distalContact:.72, tipX:.045, cuspSlope:.10, edgeTaper:.15, labialDepthShare:.48, tipRadius:0 },
  canine: { mesialContact:.70, distalContact:.61, tipX:.105, cuspSlope:.70, edgeTaper:.55, labialDepthShare:.50, tipRadius:.34 },
  premolar1: { mesialContact:.60, distalContact:.58, tipX:.055, cuspSlope:.82, edgeTaper:.54, labialDepthShare:.42, tipRadius:.3 },
  premolar2: { mesialContact:.62, distalContact:.59, tipX:.03, cuspSlope:.46, edgeTaper:.32, labialDepthShare:.43, tipRadius:.3 },
} as const satisfies Record<ProfiledClass, CrownProfile>;
const SAMPLES_PER_ARC = 16;
const CAP_STEPS = 8;
const CENTER_Y = 0.52;

// Extra slices near the premolar occlusal groove preserve its shape in depth.
const RELIEF_LEVELS = [0.98, 0.94, 0.87, 0.78, 0.67, 0.56, 0.47, 0.39, 0.31, 0.24, 0.18, 0.12, 0.07, 0.03, 0.01];

function cubic(
  [a, b, c, d]: readonly [CrownOutlinePoint, CrownOutlinePoint, CrownOutlinePoint, CrownOutlinePoint],
  t: number,
): CrownOutlinePoint {
  const u = 1 - t;
  const first = u ** 3;
  const second = 3 * u ** 2 * t;
  const third = 3 * u * t ** 2;
  const fourth = t ** 3;
  return {
    x: first * a.x + second * b.x + third * c.x + fourth * d.x,
    y: first * a.y + second * b.y + third * c.y + fourth * d.y,
  };
}

function unitOutline(toothClass: ProfiledClass, parameters: CrownParameters, lower: boolean): CrownOutlinePoint[] {
  const { cervicalFullness, incisalRoundness, distalEmbrasure } = parameters;
  const profile = (lower ? LOWER_PROFILES : PROFILES)[toothClass];
  const zenith = { x: 0, y: 0 };
  const tip = { x: profile.tipX, y: 1 };
  const mesialContact = { x: 0.5, y: profile.mesialContact };
  const distalContact = { x: -0.5, y: profile.distalContact - 0.14 * distalEmbrasure };
  const neckWidth = 0.22 + 0.18 * cervicalFullness;
  const neckHeight = 0.45 - 0.23 * cervicalFullness;
  const cornerHeight = 0.88 - 0.36 * incisalRoundness - 0.22 * profile.cuspSlope;
  const edgeWidth = 0.43 - 0.16 * incisalRoundness;
  const distalRounding = 0.08 + 0.12 * distalEmbrasure;
  const mesialBend = (1 - mesialContact.y) * (1 - cornerHeight);
  const distalBend = (1 - distalContact.y) * (1 - cornerHeight + distalRounding);
  const mesialHandle = 2 * (1 - profile.edgeTaper) * edgeWidth;
  const distalHandle = 2 * (1 - profile.edgeTaper) * (edgeWidth - distalRounding / 2);
  const arcs = [
    [zenith, { x: neckWidth, y: 0 }, { x: 0.5, y: mesialContact.y * neckHeight }, mesialContact],
    [
      mesialContact,
      { x: 0.5, y: mesialContact.y + (1 - mesialContact.y) * cornerHeight },
      {
        x: tip.x + (0.5 - tip.x) * mesialHandle,
        y: 1 - mesialBend * mesialHandle * profile.cuspSlope,
      },
      tip,
    ],
    [
      tip,
      {
        x: tip.x + (-0.5 - tip.x) * distalHandle,
        y: 1 - distalBend * distalHandle * profile.cuspSlope,
      },
      { x: -0.5, y: distalContact.y + (1 - distalContact.y) * (cornerHeight - distalRounding) },
      distalContact,
    ],
    [distalContact, { x: -0.5, y: distalContact.y * neckHeight }, { x: -neckWidth, y: 0 }, zenith],
  ] as const;

  return arcs.flatMap((arc) =>
    Array.from({ length: SAMPLES_PER_ARC }, (_, i) => cubic(arc, i / SAMPLES_PER_ARC)),
  );
}

/**
 * Rounds the cusp tip: along the incisal edge near the tip (up to where the
 * outline turns up the proximal side) the edge is averaged across the crown
 * over about `radius` (mm), which turns the meeting of the two cusp ridges into
 * a round tip and leaves the ridges themselves. The outline is then stretched
 * back to its length, so the tip stays on the incisal level.
 */
function roundCuspTip(points: CrownOutlinePoint[], radius: number, lengthMm: number): CrownOutlinePoint[] {
  if (!(radius > 0) || points.length < 8) return points;
  const n = points.length;
  const reachMm = 1.6 * radius;
  let tipIndex = 0;
  points.forEach((p, i) => { if (p.y > points[tipIndex]!.y) tipIndex = i; });
  const tip = points[tipIndex]!;
  // The incisal edge on each side of the tip: walk away from it while the outline keeps moving away across the crown.
  const run = [tipIndex];
  for (const step of [1, -1]) {
    let reach = 0;
    for (let k = 1; k < n / 2; k++) {
      const index = (tipIndex + step * k + n) % n;
      const away = Math.abs(points[index]!.x - tip.x);
      const before = points[(index - step + n) % n]!;
      // Only the incisal edge itself: it stops where the outline turns up the proximal side.
      const steep = Math.abs(points[index]!.y - before.y) > Math.abs(points[index]!.x - before.x);
      if (away < reach - 1e-9 || away > reachMm || steep) break;
      reach = away;
      run.push(index);
    }
  }
  if (run.length < 5) return points;
  const sigma = 0.6 * radius;
  const smooth = new Map<number, number>();
  for (const i of run) {
    let sum = 0, weight = 0;
    for (const j of run) {
      const w = Math.exp(-(((points[j]!.x - points[i]!.x) / sigma) ** 2));
      sum += w * points[j]!.y;
      weight += w;
    }
    // The lower of the two: an average of a convex edge lies inside it, so the outline stays convex.
    smooth.set(i, Math.min(points[i]!.y, sum / weight));
  }
  const rounded = points.map((p, i) => (smooth.has(i) ? { x: p.x, y: smooth.get(i)! } : p));
  const bottom = Math.max(...rounded.map((p) => p.y));
  return rounded.map((p) => ({ x: p.x, y: p.y * lengthMm / bottom }));
}

function strictlyConvex(points: readonly CrownOutlinePoint[]): boolean {
  let sign = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!, b = points[(i + 1) % points.length]!, c = points[(i + 2) % points.length]!;
    const turn = Math.sign((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x));
    if (turn === 0 || (sign !== 0 && turn !== sign)) return false;
    sign = turn;
  }
  return true;
}

export function buildOutline(toothClass: ProfiledClass, parameters: CrownParameters, reflected: boolean, lower = false) {
  const { widthMm, lengthMm } = parameters;
  const outline = unitOutline(toothClass, parameters, lower).map(({ x, y }) => ({
    x: x * widthMm * (reflected ? -1 : 1),
    y: y * lengthMm,
  }));
  // A rounder incisal form rounds its cusp a little more, a crisper one a little less.
  const radius = (lower ? LOWER_PROFILES : PROFILES)[toothClass].tipRadius * (0.8 + 0.4 * parameters.incisalRoundness);
  // The caps are built on a strictly convex outline; at extreme parameters the tip is rounded less, as far as it stays so.
  for (const share of [1, 0.75, 0.5, 0.25]) {
    const rounded = roundCuspTip(outline, share * radius * widthMm, lengthMm);
    if (strictlyConvex(rounded)) return rounded;
  }
  return outline;
}

const gaussian = (distance: number) => Math.exp(-(distance ** 2));

function capRadius(
  toothClass: ProfiledClass,
  isLabial: boolean,
  level: number,
  x: number,
  y: number,
  parameters: CrownParameters,
  lower: boolean,
): number {
  const isPremolar = toothClass === "premolar1" || toothClass === "premolar2";
  if (isLabial) {
    const ridge = gaussian((x - PROFILES[toothClass].tipX) / 0.17) * gaussian((y - 0.64) / 0.42);
    const power = 1.45 - 0.75 * parameters.labialConvexity
      + 0.6 * (0.5 - parameters.lineAngleFullness) * 2 * Math.abs(x)
      - (isPremolar || toothClass === "canine" ? 0.31 : 0.08) * ridge;
    return Math.sqrt(1 - level ** (2 / power));
  }
  if (isPremolar) {
    // A transverse groove between the buccal and palatal cusp crests.
    // Its depth and the height of the palatal crest differ by tooth class.
    const alongCrest = Math.max(0, (y - 0.52) / 0.48);
    const nearCusp = gaussian((x - PROFILES[toothClass].tipX) / 0.28);
    const groove = gaussian((level - 0.22) / 0.14);
    const depth = toothClass === "premolar1" ? (lower ? .48 : .32) : .25;
    const power = toothClass === "premolar1" ? 0.69 : 0.50;
    return Math.sqrt(1 - level ** (2 / power)) * (1 - depth * alongCrest * nearCusp * groove - (lower && toothClass === "premolar1" ? .24 * alongCrest * level : 0));
  }
  const cingulum = gaussian(x / 0.27) * gaussian((y - 0.12) / 0.33);
  const ridge = gaussian((Math.abs(x) - 0.32) / 0.16);
  const power = 1.18 - 0.40 * cingulum - 0.18 * ridge;
  return Math.sqrt(1 - level ** (2 / power));
}

/**
 * Subtle anatomical labial surface sculpting for anterior crowns:
 * cervical-third emergence fullness, two gentle developmental lobe depressions,
 * and progressive thinning toward the incisal edge. Strictly bounded to
 * preserve crown depth limits and silhouette integrity.
 */
function labialSculptFactor(
  toothClass: ProfiledClass,
  unitX: number,
  unitY: number,
  level: number,
  parameters: CrownParameters,
): number {
  if (toothClass === "premolar1" || toothClass === "premolar2") return 1;
  const fadeEdge = Math.min(1, Math.max(0, (level - 0.05) / 0.22));
  if (fadeEdge <= 0) return 1;

  // Cervical emergence fullness (peak near y = 0.34) with gentle incisal taper
  const cervicalBulge = 0.045 * gaussian((unitY - 0.34) / 0.26);
  const incisalTaper = -0.08 * Math.max(0, (unitY - 0.72) / 0.28);

  // Two subtle developmental lobe grooves on incisors; central buccal prominence on canine
  let lobeRelief = 0;
  if (toothClass === "central" || toothClass === "lateral") {
    const midBand = gaussian((unitY - 0.56) / 0.30);
    const grooveM = gaussian((unitX - 0.17) / 0.075);
    const grooveD = gaussian((unitX + 0.17) / 0.075);
    const lineRidge = (gaussian((Math.abs(unitX) - 0.33) / 0.08) * parameters.lineAngleFullness) * 0.04;
    lobeRelief = (-(grooveM + grooveD) * 0.045 + lineRidge) * midBand;
  } else if (toothClass === "canine") {
    const ridge = gaussian((unitX - PROFILES.canine.tipX) / 0.16) * gaussian((unitY - 0.50) / 0.34);
    lobeRelief = ridge * 0.055;
  }

  return Math.max(0.84, Math.min(1.0, 1 + (cervicalBulge + incisalTaper + lobeRelief) * fadeEdge));
}

/**
 * Both caps share the profile seam. The starter central incisor keeps its
 * original radial cap. Other caps use constant-depth slices, allowing relief
 * along a crest while keeping the crown within the outline. Every cross
 * section stays inside the same disjoint radial sectors around the axis.
 */
export function buildMesh(
  toothClass: ProfiledClass,
  parameters: CrownParameters,
  reflected: boolean,
  outline: readonly CrownOutlinePoint[],
  lower = false,
) {
  const { widthMm, lengthMm, depthMm, labialConvexity, lineAngleFullness } = parameters;
  const vertices: CrownVertex[] = outline.map(({ x, y }) => [x, y, 0]);
  const triangles: CrownTriangle[] = [];
  const centerY = CENTER_Y * lengthMm;
  const isCentral = toothClass === "central";
  const levels = isCentral
    ? Array.from({ length: CAP_STEPS - 1 }, (_, i) => Math.cos(Math.PI * (i + 1) / (2 * CAP_STEPS)))
    : RELIEF_LEVELS;

  function addCap(peak: number) {
    const center = vertices.push([0, centerY, peak]) - 1;
    const isLabial = peak < 0;
    const reverse = isLabial !== reflected;
    const addTriangle = (a: number, b: number, c: number) => {
      triangles.push(reverse ? [a, c, b] : [a, b, c]);
    };

    let innerRing: number[] | undefined;
    for (let step = 0; step <= levels.length; step++) {
      const outerRing = outline.map(({ x, y }, i) => {
        if (step === levels.length) return i;
        const level = levels[step]!;
        const unitX = x / widthMm * (reflected ? -1 : 1);
        const side = 2 * Math.abs(unitX);
        const radius = isCentral
          ? Math.sin(Math.PI * (step + 1) / (2 * CAP_STEPS))
          : capRadius(toothClass, isLabial, level, unitX, y / lengthMm, parameters, lower);
        const power = !isCentral ? 1 : isLabial
          ? 1.45 - 0.75 * labialConvexity + 0.6 * (0.5 - lineAngleFullness) * side
          : 1.22;
        const px = x * radius;
        const py = centerY + (y - centerY) * radius;
        const sculpt = isLabial
          ? labialSculptFactor(toothClass, px / widthMm * (reflected ? -1 : 1), py / lengthMm, level, parameters)
          : 1;
        return vertices.push([px, py, peak * (level ** power) * sculpt]) - 1;
      });

      for (let i = 0; i < outerRing.length; i++) {
        const next = (i + 1) % outerRing.length;
        if (innerRing) {
          addTriangle(innerRing[i]!, outerRing[i]!, outerRing[next]!);
          addTriangle(innerRing[i]!, outerRing[next]!, innerRing[next]!);
        } else {
          addTriangle(center, outerRing[i]!, outerRing[next]!);
        }
      }
      innerRing = outerRing;
    }
  }

  const share = (lower ? LOWER_PROFILES : PROFILES)[toothClass].labialDepthShare;
  addCap(-share * depthMm);
  addCap((isCentral && !lower ? 0.45 : 1 - share) * depthMm);
  return { vertices, triangles };
}
