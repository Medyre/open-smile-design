import type { CrownOutlinePoint, CrownTriangle, CrownVertex } from "./geometry";
import type { CrownParameters } from "./parameters";

type Cusp = readonly [mesial: number, lingual: number, prominence: number];
const MAXILLARY: readonly Cusp[] = [
  [0.23, -0.25, 0.88],
  [-0.23, -0.23, 0.81],
  [0.17, 0.2, 1],
  [-0.25, 0.21, 0.7],
];
const MANDIBULAR: readonly Cusp[] = [
  [0.28, -0.22, 0.87],
  [-0.03, -0.27, 0.83],
  [-0.34, -0.12, 0.65],
  [0.23, 0.24, 1],
  [-0.22, 0.23, 0.94],
];
const MANDIBULAR_SECOND: readonly Cusp[] = [
  [0.23, -0.23, 0.88],
  [-0.23, -0.23, 0.85],
  [0.23, 0.23, 1],
  [-0.23, 0.23, 0.95],
];
const SEGMENTS = 64;

/** Build the occlusal table in mesiodistal/buccolingual coordinates. The axial
 * walls, cervical cap, cusp ridges and central fossa share one closed mesh. */
export function buildMolar(second: boolean, lower: boolean, reflected: boolean, p: CrownParameters) {
  const vertices: CrownVertex[] = [],
    triangles: CrownTriangle[] = [];
  const cusps = lower ? (second ? MANDIBULAR_SECOND : MANDIBULAR) : MAXILLARY;
  const power = 0.55 + 0.22 * p.incisalRoundness;
  const plan = (angle: number, radius: number) => {
    const c = Math.cos(angle),
      s = Math.sin(angle);
    const x = 0.5 * radius * Math.sign(c) * Math.abs(c) ** power;
    let z = 0.5 * radius * Math.sign(s) * Math.abs(s) ** power;
    // Reduced distolingual corner on maxillary second molars; broader mesial half.
    if (!lower && z > 0 && x < 0) z *= 1 + x * (second ? 0.72 : 0.3);
    if (lower && !second) z *= 1 + Math.min(0, x) * 0.22;
    return [x, z] as const;
  };
  const chewingHeight = (x: number, z: number) => {
    let relief = 0;
    for (const [cx, cz, height] of cusps) {
      const spread = 0.145 + 0.058 * p.incisalRoundness;
      const shortened = !lower && second && cx < 0 && cz > 0 ? height * 0.52 : height;
      relief += shortened * Math.exp(-(((x - cx) / spread) ** 2 + ((z - cz) / spread) ** 2));
    }
    const ridge = lower ? 0 : 0.035 * Math.exp(-(((x - z) / 0.12) ** 2)) * Math.exp(-(((x + z) / 0.53) ** 2));
    return 0.72 + 0.235 * relief + ridge - 0.035 * p.distalEmbrasure * Math.max(0, -2 * x);
  };
  function vertex(x: number, y: number, z: number) {
    return vertices.push([x * p.widthMm * (reflected ? -1 : 1), y * p.lengthMm, z * p.depthMm]) - 1;
  }
  function face(a: number, b: number, c: number) {
    triangles.push(reflected ? [a, c, b] : [a, b, c]);
  }
  let last = [vertex(0, 0.035, 0)];
  const ring = (radius: number, yAt: (x: number, z: number) => number) => {
    const next = Array.from({ length: SEGMENTS }, (_, index) => {
      const [x, z] = plan((index * 2 * Math.PI) / SEGMENTS, radius);
      return vertex(x, yAt(x, z), z);
    });
    for (let i = 0; i < SEGMENTS; i++) {
      const j = (i + 1) % SEGMENTS;
      if (last.length === 1) face(last[0]!, next[i]!, next[j]!);
      else {
        face(last[i]!, next[i]!, last[j]!);
        face(last[j]!, next[i]!, next[j]!);
      }
    }
    last = next;
  };
  ring(0.62 + 0.16 * p.cervicalFullness, (x, z) => 0.09 * Math.abs(x) + 0.025 * (z + 0.5));
  ring(0.89 + 0.07 * p.labialConvexity, () => 0.28);
  ring(1, () => 0.48 + 0.04 * p.lineAngleFullness);
  ring(0.94, (x, z) => chewingHeight(x, z) - 0.07);
  for (let n = 18; n > 0; n--) ring((0.92 * n) / 18, chewingHeight);
  const centre = vertex(0, chewingHeight(0, 0), 0);
  for (let i = 0; i < SEGMENTS; i++) face(last[i]!, centre, last[(i + 1) % SEGMENTS]!);

  let minY = Infinity,
    maxY = -Infinity;
  for (const [, y] of vertices) {
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  for (let i = 0; i < vertices.length; i++) {
    const [x, y, z] = vertices[i]!;
    vertices[i] = [x, ((y - minY) * p.lengthMm) / (maxY - minY), z];
  }
  // Frontal envelope at each mesiodistal station, interpolated on the actual triangles.
  const cervical: CrownOutlinePoint[] = [],
    occlusal: CrownOutlinePoint[] = [];
  for (let n = 0; n <= 40; n++) {
    const x = (n / 40 - 0.5) * p.widthMm;
    let lo = Infinity,
      hi = -Infinity;
    for (const tri of triangles) {
      for (let e = 0; e < 3; e++) {
        const [ax, ay] = vertices[tri[e]!]!,
          [bx, by] = vertices[tri[(e + 1) % 3]!]!;
        if (x < Math.min(ax, bx) - 1e-9 || x > Math.max(ax, bx) + 1e-9) continue;
        const y = Math.abs(bx - ax) < 1e-10 ? ay : ay + ((by - ay) * (x - ax)) / (bx - ax);
        lo = Math.min(lo, y);
        hi = Math.max(hi, y);
      }
    }
    cervical.push({ x, y: lo });
    occlusal.push({ x, y: hi });
  }
  const contour = [...cervical.slice(20), ...occlusal.slice(1, -1).reverse(), ...cervical.slice(0, 20)];
  const outline = reflected ? [contour[0]!, ...contour.slice(1).reverse()] : contour;
  return { vertices, triangles, outline };
}
