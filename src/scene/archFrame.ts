import type { Point, ToothDesign, ViewPlan } from "../core/view";
import { naturalCrownForm, toNaturalCrownFormRecord } from "../library";
import {
  CROWN_FDIS,
  createCrownForm,
  createCollectionCrownForm,
  getDefaultCrownParameters,
  isCrownFdi,
  toCrownFormRecord,
  type CrownFdi,
} from "../teeth";
import { crownCollectionOf, isNaturalLibraryPlan } from "./designCrowns";
import { add, dot, len, mul, norm, perp, sub } from "./geometry";

export type ArchReference = {
  /** Photo points in patient order, at the terminal buccal cusps and central incisal midpoint. */
  readonly right: Point;
  readonly left: Point;
  readonly incisalMidpoint: Point;
};

// Relative *apparent* mesiodistal widths on a frontal photograph. Each half
// is fitted independently to the marked cusps, preserving observed asymmetry.
const WIDTH_WEIGHTS = {
  upper: [1, 0.72, 0.56, 0.44, 0.35, 0.31, 0.23],
  lower: [1, 0.93, 0.79, 0.61, 0.5, 0.42, 0.29],
} as const;

export function proposeReferencedArch(
  plan: ViewPlan,
  jaw: "upper" | "lower",
  extent: 3 | 4 | 5 | 6 | 7,
  reference: ArchReference,
  fdis: readonly number[] = plan.treatmentFdis ?? CROWN_FDIS.filter((fdi) => fdi % 10 <= extent),
): ViewPlan {
  const { photo } = plan;
  if (!photo) throw new RangeError("Open a photo before marking an arch.");
  const { right, left, incisalMidpoint: mid } = reference;
  if (
    [right, left, mid].some(
      (p) =>
        !Number.isFinite(p.x) ||
        !Number.isFinite(p.y) ||
        p.x < 0 ||
        p.y < 0 ||
        p.x > photo.widthPx ||
        p.y > photo.heightPx,
    )
  ) {
    throw new RangeError("Place all three arch references inside the photo.");
  }
  const baseline = sub(left, right),
    across = norm(baseline),
    down = perp(across);
  const fromRight = dot(sub(mid, right), across),
    fromLeft = dot(sub(left, mid), across);
  if (
    across.x <= 0 ||
    Math.min(fromRight, fromLeft) < 4 ||
    Math.abs(dot(sub(mid, right), down)) > len(baseline) / 2
  ) {
    throw new RangeError(
      "Mark the person's right and left terminal cusps, with the central incisal midpoint between them.",
    );
  }
  const members = fdis.filter((fdi) => (fdi < 30 ? "upper" : "lower") === jaw);
  if (members.some((fdi) => !isCrownFdi(fdi) || fdi % 10 > extent)) {
    throw new RangeError("Choose teeth inside the marked arch span.");
  }
  const existing = new Set(plan.teeth.map((tooth) => tooth.fdi));
  const teeth: ToothDesign[] = [];
  const incisal = mul(down, jaw === "upper" ? 1 : -1);
  const transverse = jaw === "upper" ? across : mul(across, -1);
  const weights = WIDTH_WEIGHTS[jaw].slice(0, extent);
  const halfSpan = weights.reduce<number>((sum, v) => sum + v, 0) - weights[extent - 1]! / 2;
  const collection = crownCollectionOf(plan);
  const useNatural = isNaturalLibraryPlan(plan) || (!collection && !plan.crownFamily);
  for (const side of ["right", "left"] as const) {
    const endpoint = reference[side],
      vector = sub(endpoint, mid);
    const scale = Math.abs(dot(vector, across)) / halfSpan;
    const quadrant = jaw === "upper" ? (side === "right" ? 1 : 2) : side === "right" ? 4 : 3;
    const central = getDefaultCrownParameters((quadrant * 10 + 1) as CrownFdi);
    const pxPerMm = scale / central.widthMm;
    let cumulative = 0;
    for (let i = 0; i < extent; i++) {
      const w = weights[i]!,
        t = (cumulative + w / 2) / halfSpan;
      cumulative += w;
      const fdi = (quadrant * 10 + i + 1) as CrownFdi;
      if (existing.has(fdi) || !members.includes(fdi)) continue;
      const natural = useNatural ? naturalCrownForm(fdi) : null;
      let form, record;
      if (natural) {
        form = natural;
        record = toNaturalCrownFormRecord(natural);
      } else {
        form = collection
          ? createCollectionCrownForm(fdi, collection)
          : createCrownForm(fdi, { family: plan.crownFamily });
        record = toCrownFormRecord(form, collection ? { collection } : undefined);
      }
      // Level falls/rises toward each terminal cusp while central incisors meet tangent to the chord.
      const edge = add(mid, add(mul(across, t * dot(vector, across)), mul(down, t * t * dot(vector, down))));
      const height = form.parameters.lengthMm * pxPerMm;
      const zenith = sub(edge, mul(incisal, height));
      const outline = form.outline.map(({ x, y }) =>
        add(
          zenith,
          add(mul(transverse, (x * scale * w) / form.parameters.widthMm), mul(incisal, y * pxPerMm)),
        ),
      );
      teeth.push({ fdi, outline, origin: "proposed", form: record });
    }
  }
  const prefix = `arch-${jaw}-${extent}-`;
  const landmarks = [
    ...(plan.landmarks ?? []).filter((mark) => !mark.id.startsWith(prefix)),
    ...(["right", "left", "incisalMidpoint"] as const).map((key) => ({
      id: prefix + key,
      point: reference[key],
      origin: "hand" as const,
    })),
  ];
  return { ...plan, landmarks, teeth: [...plan.teeth, ...teeth] };
}
