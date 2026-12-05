import { multiplyMatrix3, transformPoint2, type Matrix3 } from "../core/frames";
import type { Point, ViewPlan } from "../core/view";

/**
 * The teeth of one mouth do not stand equally tall in two photographs. The matching of a retracted
 * photograph to a portrait is a similarity found from places along the incisal edges, which lie almost on
 * one line: it gives the width of the teeth and says nothing about their height. A retracted photograph
 * taken from a little above or below the occlusal plane, or a head tipped in the portrait, shortens the
 * teeth in one photograph and not in the other, by a fifth of a crown and more. Carried over by the
 * similarity alone, the necks measured on the retracted photograph then land below the upper lip in the
 * portrait, on the enamel of the patient's own teeth, and gingiva is drawn where there is none.
 *
 * The portrait itself says how far up its teeth go: from the body of each incisor upwards the photograph
 * stays enamel until the lip or the gingiva begins. Where that is above the neck carried over, the
 * matching is stretched along the teeth, about the incisal edge, until the neck reaches it.
 */

export type Pixels = { readonly data: Uint8ClampedArray; readonly width: number; readonly height: number };
type Marks = NonNullable<ViewPlan["landmarks"]>;

export type ToothStretch = {
  /** Height in the portrait over the height the similarity gives; above 1. */
  readonly factor: number;
  /** A point of the incisal edge of the centrals, portrait pixels: it stays where it is. */
  readonly anchor: Point;
  /** Unit vector from the edge towards the neck, portrait pixels. */
  readonly up: Point;
};

/** No measurement is trusted beyond this: a larger difference is a wrong neck, not a tilted camera. */
const MOST = 1.4;
/** Below this the two photographs agree. */
const LEAST = 1.05;
/** The neck goes this share of the crown past the last enamel seen: under the lip, not on its border. */
const UNDER_THE_LIP = 0.04;

const median = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b), n = s.length;
  return n % 2 ? s[(n - 1) / 2]! : (s[n / 2 - 1]! + s[n / 2]!) / 2;
};

/**
 * How much taller the upper incisors stand in the portrait than the matching says, or null when they do
 * not (the necks carried over already lie at or above the end of the enamel, as under a lip that covers
 * them) or when nothing was measured.
 */
export function portraitToothStretch(portrait: Pixels, upper: Matrix3, observations: Marks, manual: Marks = []): ToothStretch | null {
  const marks = new Map<string, Point>();
  for (const mark of [...observations, ...manual]) {
    const m = /^(?:observed|manual)-retracted-(fdi-\d+-(?:cervical|incisal|left|right))$/.exec(mark.id);
    if (m) marks.set(m[1]!, mark.point);
  }
  const { data, width, height } = portrait;
  const at = (p: Point) => {
    const x = Math.round(p.x), y = Math.round(p.y);
    if (x < 0 || y < 0 || x >= width || y >= height) return null;
    const i = (y * width + x) * 4;
    return data[i + 3]! < 200 ? null : { r: data[i]!, g: data[i + 1]!, b: data[i + 2]! };
  };
  const factors: number[] = [], edges: Point[] = [], ups: Point[] = [];
  for (const fdi of [11, 21, 12, 22]) {
    const c = marks.get(`fdi-${fdi}-cervical`), i = marks.get(`fdi-${fdi}-incisal`), l = marks.get(`fdi-${fdi}-left`), r = marks.get(`fdi-${fdi}-right`);
    if (!c || !i || !l || !r) continue;
    const neck = transformPoint2(upper, c), edge = transformPoint2(upper, i);
    const left = transformPoint2(upper, l), right = transformPoint2(upper, r);
    const h = Math.hypot(neck.x - edge.x, neck.y - edge.y), w = Math.hypot(right.x - left.x, right.y - left.y);
    if (h < 8 || w < 5) continue;
    const up = { x: (neck.x - edge.x) / h, y: (neck.y - edge.y) / h }, across = { x: -up.y, y: up.x };
    const centre = { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 };
    // The crown's own axis, through the middle between its contacts.
    const foot = (edge.x - centre.x) * across.x + (edge.y - centre.y) * across.y;
    const base = { x: edge.x - foot * across.x, y: edge.y - foot * across.y };
    const point = (along: number, aside: number) => ({ x: base.x + up.x * along + across.x * aside, y: base.y + up.y * along + across.y * aside });
    const reaches: number[] = [];
    for (const aside of [-0.2, -0.1, 0, 0.1, 0.2]) {
      const body: { r: number; g: number; b: number }[] = [];
      for (let s = 0.35 * h; s <= 0.65 * h; s++) { const p = at(point(s, aside * w)); if (p) body.push(p); }
      if (body.length < 3) continue;
      const g0 = median(body.map((p) => p.g)), red0 = median(body.map((p) => p.r - p.g));
      const luma0 = median(body.map((p) => 0.3 * p.r + 0.6 * p.g + 0.1 * p.b));
      const enamel = (p: { r: number; g: number; b: number } | null) =>
        !!p && 0.3 * p.r + 0.6 * p.g + 0.1 * p.b > 0.7 * luma0 && p.r - p.g < red0 + Math.max(12, 0.1 * g0);
      // Up from the body while the photograph stays enamel; one odd pixel does not end the tooth.
      let last = 0.5 * h, miss = 0;
      for (let s = 0.5 * h; s <= h * (MOST + 0.1); s++) {
        if (enamel(at(point(s, aside * w)))) { last = s; miss = 0; } else if (++miss > 1) break;
      }
      reaches.push(last);
    }
    if (reaches.length < 3) continue;
    factors.push(median(reaches) / h);
    edges.push(edge);
    ups.push(up);
  }
  if (!factors.length) return null;
  const seen = median(factors);
  // Enamel found as far up as was looked: the photograph does not show where the teeth end (a pale lip).
  if (seen < LEAST || seen > MOST + 0.05) return null;
  const factor = Math.min(MOST, seen + UNDER_THE_LIP);
  const mean = (points: Point[]) => ({ x: points.reduce((a, p) => a + p.x, 0) / points.length, y: points.reduce((a, p) => a + p.y, 0) / points.length });
  const up = mean(ups), length = Math.hypot(up.x, up.y);
  return { factor, anchor: mean(edges), up: { x: up.x / length, y: up.y / length } };
}

/**
 * The same from the portrait's file: only the part of the photograph around the upper incisors is read.
 * Null where nothing is to be stretched, or the browser cannot read the picture.
 */
export async function measurePortraitToothStretch(file: Blob, upper: Matrix3, observations: Marks, manual: Marks = [], signal?: AbortSignal): Promise<ToothStretch | null> {
  const points = [...observations, ...manual].filter((m) => /-retracted-fdi-(?:1|2)[12]-/.test(m.id)).map((m) => transformPoint2(upper, m.point));
  if (points.length < 4) return null;
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const reach = Math.max(...ys) - Math.min(...ys) + 8;
  const x0 = Math.floor(Math.min(...xs) - 4), y0 = Math.floor(Math.min(...ys) - reach);
  const width = Math.ceil(Math.max(...xs) + 4) - x0, height = Math.ceil(Math.max(...ys) + 4) - y0;
  if (!(width > 8 && height > 8) || width * height > 16e6) return null;
  const image = new Image(), url = URL.createObjectURL(file);
  try {
    image.src = url;
    await image.decode();
    signal?.throwIfAborted();
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(image, -x0, -y0);
    const data = ctx.getImageData(0, 0, width, height).data;
    canvas.width = canvas.height = 0;
    const found = portraitToothStretch({ data, width, height }, multiplyMatrix3([1, 0, -x0, 0, 1, -y0, 0, 0, 1], upper), observations, manual);
    return found && { ...found, anchor: { x: found.anchor.x + x0, y: found.anchor.y + y0 } };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The matching with the teeth stretched along their height about the incisal edge. */
export function stretchedMatch(match: Matrix3, stretch: ToothStretch): Matrix3 {
  const { factor: k, anchor: a, up: u } = stretch, e = k - 1, d = a.x * u.x + a.y * u.y;
  const s: Matrix3 = [1 + e * u.x * u.x, e * u.x * u.y, -e * d * u.x, e * u.x * u.y, 1 + e * u.y * u.y, -e * d * u.y, 0, 0, 1];
  return multiplyMatrix3(s, match);
}
