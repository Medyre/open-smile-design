/**
 * Synthetic frontal rows: the upper teeth from 15 to 25 hanging from a scalloped gum, a thin
 * shadow at every contact, and under the edges the black of a contraster, the dark of the mouth
 * or the lower teeth. Widths are the apparent widths of a frontal photograph (central 1, lateral
 * 0.72, canine 0.58, premolars 0.47 and 0.42).
 */
export const W = 768, H = 420;
export type Rgb = readonly [number, number, number];
export type Scene = {
  gum: Rgb; enamel: Rgb; below: Rgb | "lower";
  mid?: number; central?: number; diastema?: number; light?: number;
};
const RATIOS = [0.42, 0.47, 0.58, 0.72, 1];

export function layout(s: Scene) {
  const c = s.central ?? 104, mid = s.mid ?? 384, gap = s.diastema ?? 0;
  // Contacts from the midline outward, each side.
  const right = [mid - gap / 2], left = [mid + gap / 2];
  for (const r of [...RATIOS].reverse()) { right.push(right.at(-1)! - r * c); left.push(left.at(-1)! + r * c); }
  return { c, mid, gap, right, left };
}

export function photograph(s: Scene): Uint8ClampedArray {
  const { c, right, left } = layout(s);
  const rgba = new Uint8ClampedArray(W * H * 4);
  // Each tooth: [x0, x1, zenith y, edge y].
  const teeth: [number, number, number, number][] = [];
  for (let k = 0; k < 5; k++) {
    const drop = [0, 10, 4, 18, 26][k]!;
    teeth.push([right[k + 1]!, right[k]!, 120 + drop, 250 - drop * 1.4]);
    teeth.push([left[k]!, left[k + 1]!, 120 + drop, 250 - drop * 1.4]);
  }
  const light = s.light ?? 1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let col: Rgb = s.gum;
      const tooth = teeth.find(([a, b]) => x >= a && x < b);
      if (tooth) {
        const [a, b, zen, edge] = tooth;
        const t = (x - a) / (b - a);
        // A scallop: highest over the middle, down to the papilla at the contacts.
        const margin = zen + 0.42 * c * Math.pow(Math.abs(2 * t - 1), 1.7);
        // A canine's or premolar's edge is pointed; an incisor's is straight.
        const pointed = b - a < 0.65 * c;
        const end = edge - (pointed ? 0.25 * c * Math.abs(2 * t - 1) : 0);
        if (y >= margin && y < end) {
          // Rounded crown, darker towards its sides; a thin shadow at the contacts.
          const shade = 1 - 0.18 * Math.pow(Math.abs(2 * t - 1), 2);
          const contact = Math.min(x - a, b - x) < 1.5 ? 0.62 : 1;
          col = s.enamel.map((v) => v * shade * contact) as unknown as Rgb;
        } else if (y >= end) col = belowColour(s, x, y, end);
      } else if (y > 140) col = belowColour(s, x, y, 140);
      const noise = ((x * 7 + y * 13) % 7) - 3;
      const i = 4 * (y * W + x);
      for (let k = 0; k < 3; k++) rgba[i + k] = Math.max(0, Math.min(255, col[k]! * light + noise));
      rgba[i + 3] = 255;
    }
  }
  return rgba;
}

function belowColour(s: Scene, x: number, y: number, edge: number): Rgb {
  if (s.below !== "lower") return y > 250 && x > 0 ? s.below : s.below;
  // Lower incisors behind the upper edges: enamel a little darker, a shadow under the overlap, gum lower down.
  if (y > 330) return s.gum;
  const shadow = y - edge < 3 ? 0.55 : 0.88;
  return s.enamel.map((v) => v * shadow) as unknown as Rgb;
}
