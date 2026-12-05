import type { Point2 } from "../core/frames";
import type { PointPair } from "../project/recordAlignment";
import { applySimilarity, type Similarity } from "./pairPoints";
import { measureRetractedDentition } from "./retractedObservations";

/**
 * The places on the front teeth that a person finds in any frontal photograph
 * without thinking: where two neighbouring teeth meet, at the cutting edge.
 * They stay in view when a lip covers the tips of the canines, and each is a
 * notch, not a slope. A place is named by the tooth behind the contact:
 * `right-canine` is where the right lateral incisor meets the canine. Right
 * and left are the person's own, so right is on the left of the picture. The
 * order is the order of marking: the middle first, then the two outer ones,
 * which fix size and turn, then what lies between.
 */
export const MATCH_FEATURES = ["midline", "right-canine", "left-canine", "right-lateral", "left-lateral"] as const;
export type MatchFeature = (typeof MATCH_FEATURES)[number];
export type Anchor = { readonly feature: MatchFeature; readonly point: Point2 };

/**
 * The lower end of the dark line between two crowns: followed towards the
 * cutting edge for as long as it stays a narrow shadow between two pale
 * flanks. Where the teeth part the shadow widens and the flanks go dark.
 */
function contactEnd(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  from: Point2,
  pitch: number,
  limitY: number,
): Point2 {
  const at = (x: number, y: number) =>
    4 * (Math.max(0, Math.min(height - 1, Math.round(y))) * width + Math.max(0, Math.min(width - 1, Math.round(x))));
  const luma = (x: number, y: number) => {
    const i = at(x, y);
    return 0.3 * rgba[i]! + 0.6 * rgba[i + 1]! + 0.1 * rgba[i + 2]!;
  };
  const pale = (x: number, y: number) => {
    const i = at(x, y),
      g = rgba[i + 1]!;
    return g > 50 && rgba[i]! - g < Math.max(30, g * 0.4);
  };
  const flank = Math.max(2, Math.round(pitch * 0.07)),
    wander = Math.max(1, Math.round(pitch * 0.04));
  const start = Math.round(from.x);
  const widths: number[] = [];
  let x = start,
    end = { x, y: from.y },
    missed = 0;
  for (let y = Math.round(from.y) + 1; y <= Math.min(height - 2, limitY); y++) {
    let best = x,
      depth = -Infinity,
      level = 0;
    for (let c = Math.max(start - wander, x - 1); c <= Math.min(start + wander, x + 1); c++) {
      if (!pale(c - flank, y) || !pale(c + flank, y)) continue;
      const side = Math.min(luma(c - flank, y), luma(c + flank, y)),
        d = side - luma(c, y);
      if (d > depth && d >= Math.max(5, side * 0.045)) {
        depth = d;
        best = c;
        level = side - d / 2;
      }
    }
    if (depth === -Infinity) {
      if (++missed > 1) break;
      continue;
    }
    // The shadow between two crowns is a line; past their corners it opens into a triangle.
    let shadow = 1;
    for (const sign of [-1, 1]) for (let c = best + sign; Math.abs(c - best) < flank && luma(c, y) < level; c += sign) shadow++;
    const usual = widths.length >= 4 ? [...widths].sort((p, q) => p - q)[widths.length >> 1]! : null;
    if (usual !== null && shadow > Math.max(usual + 2, usual * 1.6)) break;
    widths.push(shadow);
    missed = 0;
    x = best;
    end = { x, y };
  }
  return end;
}

/** The nameable places of the upper front teeth in a retracted frontal photograph, as far as they are seen. */
export function upperAnchors(rgba: Uint8ClampedArray, width: number, height: number): Anchor[] {
  let marks: ReturnType<typeof measureRetractedDentition>;
  try {
    marks = measureRetractedDentition(rgba, width, height);
  } catch {
    return [];
  }
  const at = (id: string) => marks.find((m) => m.id === "observed-retracted-" + id)?.point;
  const seam = at("upper-seam");
  const right = at("fdi-11-left"),
    left = at("fdi-21-right");
  if (!seam || !right || !left) return [];
  const pitch = (left.x - right.x) / 2;
  if (!(pitch > 8)) return [];
  // A central incisor's cutting edge is the one edge the eye and the measurement agree on. The contact of the two
  // centrals ends at the shorter of them; a central and a lateral part a little above the central's edge.
  const edge = (fdi: number) => at(`fdi-${fdi}-incisal`)?.y ?? Infinity;
  const anchors: Anchor[] = [];
  const contact = (feature: MatchFeature, point: Point2, limit: number) =>
    anchors.push({
      feature,
      point: contactEnd(rgba, width, height, point, pitch, Math.min(limit, point.y + 0.75 * pitch)),
    });
  contact("midline", at("upper-seam-bottom") ?? seam, Math.min(edge(11), edge(21)));
  // A lateral incisor is shorter than a central, so its contact with the canine ends higher still.
  const outerRight = at("fdi-12-left"),
    outerLeft = at("fdi-22-right");
  if (outerRight) contact("right-canine", outerRight, edge(11) - 0.2 * pitch);
  if (outerLeft) contact("left-canine", outerLeft, edge(21) - 0.2 * pitch);
  contact("right-lateral", right, edge(11) - 0.15 * pitch);
  contact("left-lateral", left, edge(21) - 0.15 * pitch);
  return anchors;
}

export type NamedPair = PointPair<Point2> & { readonly feature?: MatchFeature };

/**
 * The named places of the moving photograph, each with the place the fit of
 * the two photographs gives it in the reference one. Together they say what
 * the fit says, on points a person can check and take hold of.
 */
export function anchorPairs(anchors: readonly Anchor[], referenceFromMoving: Similarity): NamedPair[] {
  return anchors.map(({ feature, point }) => ({
    feature,
    moving: point,
    reference: applySimilarity(referenceFromMoving, point),
  }));
}
