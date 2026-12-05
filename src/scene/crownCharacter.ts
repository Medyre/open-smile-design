/**
 * The characterisations of a crown in the crown shader (`crownShader.ts`): the mamelons' own colour, white spots
 * (intensives) and cracks, as GLSL. They lie under the enamel and change the body's colour, before the light; a crack
 * also breaks the light's image on the surface (`crackSheen`).
 *
 * Nothing here is a figure drawn on the crown: every form comes out of noise (value noise, its sums over octaves and
 * the domain bent by more of it), in the crown's own frame (across its width, mesial positive, and from neck to edge),
 * seeded by the tooth and the hand's "vary" (`uCharacterSeed`), so a tooth keeps its pattern from one drawing to the
 * next and two teeth do not share one. Where the cracks run is laid out here, on the CPU (`crackLayout`), and only
 * their course and grain in the shader. Values as `optics.ts` keeps them; none is drawn where none is set, and a crown
 * without them costs the shader nothing more.
 */

/** The most cracks a crown is drawn with (`OPTICS_RANGES.cracks`). */
export const MAX_CRACKS = 5;

/** The seed of a tooth's characterisations: its own (`toothSeed`, from its place in the row) and the hand's "vary". */
export const characterSeedOf = (toothSeed: number, vary: number): number => toothSeed + 7.31 * vary;

/** A number 0..1 that depends on nothing but its three arguments. */
function hash01(seed: number, i: number, k: number): number {
  let h = Math.imul(Math.round(seed * 1009) | 0, 0x27d4eb2d) ^ Math.imul(i + 1, 0x165667b1) ^ Math.imul(k + 7, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** One crack in the crown's frame: across it (mesial positive, −0.5…0.5) and from neck (0) to edge (1). */
export type Crack = {
  /** Where it stands across the crown at the edge, and how far it leans per unit of height. */
  readonly x: number;
  readonly lean: number;
  /** Its upper end and its lower; most begin at the edge (bottom past 1), a few in the middle. */
  readonly top: number;
  readonly bottom: number;
  /** Its width at its start, share of the crown's width, and how strongly it is seen (0..1). */
  readonly width: number;
  readonly strength: number;
  /** The side of its light fringe: +1 mesial, −1 distal. */
  readonly side: 1 | -1;
  /** Where a branch leaves it (0: none), and how far the branch turns away per unit of height (signed). */
  readonly branchAt: number;
  readonly branchSpread: number;
};

/**
 * Where a tooth's cracks run. The first `count` of one endless sequence, so adding a crack leaves the others where
 * they were. Spread across the face by the golden ratio from a start of the tooth's own: never two together, never
 * in step, and two teeth of a pair are not mirror images. Most run from the incisal edge up into the middle of the
 * crown, a few start in the middle; stained (amber) ones, an older tooth's, run further.
 */
export function crackLayout(seed: number, count: number, amber: number): Crack[] {
  const n = Math.max(0, Math.min(MAX_CRACKS, Math.round(count)));
  const start = hash01(seed, 99, 0);
  const out: Crack[] = [];
  for (let i = 0; i < n; i++) {
    const h = (k: number) => hash01(seed, i, k);
    const slot = (((start + i * 0.618034 + 0.06 * (h(0) - 0.5)) % 1) + 1) % 1;
    const len = (0.28 + 0.45 * h(1)) * (1 + 0.3 * Math.max(0, Math.min(1, amber)));
    const bottom = h(2) > 0.2 ? 1.02 : 0.6 + 0.25 * h(3);
    const top = Math.max(bottom - len, 0.12 + 0.1 * h(4));
    const length = bottom - top;
    out.push({
      x: -0.37 + 0.74 * slot,
      lean: (h(4) - 0.5) * 0.08,
      top,
      bottom,
      width: 0.003 + 0.003 * h(5),
      strength: 0.35 + 0.65 * h(6),
      side: h(7) > 0.5 ? 1 : -1,
      branchAt: h(3) > 0.6 ? bottom - 0.2 * length - (0.45 * length) * h(8) : 0,
      branchSpread: (h(9) > 0.5 ? 1 : -1) * (0.15 + 0.25 * h(10)),
    });
  }
  return out;
}

/** The cracks as the shader takes them (`uCrackA`, `uCrackB`): two vec4 each, MAX_CRACKS of them. */
export function crackUniforms(cracks: readonly Crack[]): { readonly a: Float32Array; readonly b: Float32Array } {
  const a = new Float32Array(4 * MAX_CRACKS), b = new Float32Array(4 * MAX_CRACKS);
  cracks.slice(0, MAX_CRACKS).forEach((c, i) => {
    a.set([c.x, c.top, c.bottom, c.lean], 4 * i);
    b.set([c.width, c.side * c.strength, c.branchAt, c.branchSpread], 4 * i);
  });
  return { a, b };
}

/** GLSL: uniforms and functions; `characterise(...)` is called from the shader's main(). Uses linToLab / labToLin. */
export const CROWN_CHARACTER_GLSL = `
uniform float uCharacterSeed;  // the hand's "vary": another pattern of the same characterisations (0: the tooth's own)
uniform vec4 uCrackA[${MAX_CRACKS}];       // each crack (crackLayout): where it stands across the crown, its top and bottom, its lean
uniform vec4 uCrackB[${MAX_CRACKS}];       // its width, strength (its sign: the side of its light fringe), where it branches (0 none), how the branch leaves it

// Height of the crown against its width: the noise is laid in a square frame, so its forms are not stretched.
const float CH_ASPECT = 1.25;

float chHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float chNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(chHash(i), chHash(i + vec2(1.0, 0.0)), w.x), mix(chHash(i + vec2(0.0, 1.0)), chHash(i + vec2(1.0, 1.0)), w.x), w.y);
}

// Four octaves, each turned against the last so no grid shows; about 0.5 on average, 0.15–0.85 mostly.
float chFbm(vec2 p) {
  const mat2 turn = mat2(0.8, -0.6, 0.6, 0.8);
  float sum = 0.0, amp = 0.5;
  for (int i = 0; i < 4; i++) {
    sum += amp * chNoise(p);
    p = turn * p * 2.03 + 17.1;
    amp *= 0.5;
  }
  return sum / 0.9375;
}

// Three octaves, where the finest would not show (the bending of the domain).
float chFbm3(vec2 p) {
  const mat2 turn = mat2(0.8, -0.6, 0.6, 0.8);
  float n = 0.5 * chNoise(p);
  p = turn * p * 2.03 + 17.1;
  n += 0.25 * chNoise(p);
  p = turn * p * 2.03 + 17.1;
  return (n + 0.125 * chNoise(p)) / 0.875;
}

// One crack's share of a point: its core and the light fringe beside it, where the crack's plane turns the light back.
// x: the crack's course at this height; w its width; seen the share of it seen here (gaps, its ends, its contrast).
vec2 chCrackLine(float um, float x, float w, float seen, float side, float px) {
  // Thinner than a pixel, a crack is drawn a pixel wide, no crawling, and fainter, but not by its whole share of the
  // pixel: a craze line is seen on a photograph of the row well under a pixel wide, by its contrast (as much fainter,
  // three cracks changed 0.9 % of a row by more than 3 ΔE and no window of a tooth by 2 ΔE on average).
  float wEff = max(w, 0.75 * px);
  float ink = seen * mix(w / wEff, 1.0, 0.6);
  float d = um - x;
  float core = exp(-(d * d) / (wEff * wEff)) * ink;
  float f = d - side * 2.2 * wEff;
  float fringe = exp(-(f * f) / (1.7 * wEff * wEff)) * ink;
  return vec2(core, fringe);
}

// Cracks (craze lines), as crackLayout() lays them: fine lines along the crown's long axis, a little wandering, here
// and there broken, of changing width and strength, now and then branching. Returns core and fringe.
vec2 chCracks(float um, float v, float count, vec2 so, float px) {
  vec2 acc = vec2(0.0);
  for (int i = 0; i < ${MAX_CRACKS}; i++) {
    float fi = float(i);
    if (fi + 0.5 > count) break;
    vec4 a = uCrackA[i], b = uCrackB[i];
    float top = a.y, bottom = a.z, len = bottom - top;
    if (v < top - 0.02 || v > bottom + 0.02) continue;
    float straight = a.x + a.w * (1.0 - v);
    bool nearBranch = b.z > 0.0 && v < b.z && abs(um - straight - (b.z - v) * b.w) < 0.06;
    if (abs(um - straight) > 0.06 && !nearBranch) continue;
    // Along the long axis, leaning a little, wandering slowly with a finer tremor on it.
    float x = straight
      + 0.022 * (chNoise(vec2(v * 4.5, fi * 7.1) + so) - 0.5)
      + 0.006 * (chNoise(vec2(v * 26.0, fi * 3.3 + 40.0) + so) - 0.5);
    float along = (bottom - v) / len; // 0 where it begins, 1 where it ends
    float w = b.x * mix(1.15, 0.45, along) * mix(0.7, 1.25, chNoise(vec2(v * 9.0, fi * 5.0 + 20.0) + so));
    float gaps = smoothstep(0.12, 0.4, chNoise(vec2(v * 15.0 + fi * 5.0, fi * 2.0 + 60.0) + so));
    float ends = smoothstep(top, top + 0.1 * len + 0.02, v) * (1.0 - smoothstep(0.985, 1.0, v));
    float seen = gaps * ends * abs(b.y);
    float side = sign(b.y);
    if (abs(um - x) < 0.04) acc = max(acc, chCrackLine(um, x, w, seen, side, px));
    // A branch: from a point on the crack, up and away from it, finer and shorter.
    if (nearBranch) {
      float blen = 0.35 * len;
      if (v < b.z && v > b.z - blen - 0.02) {
        float bx = x + (b.z - v) * b.w + 0.008 * (chNoise(vec2(v * 20.0, fi * 9.0 + 80.0) + so) - 0.5);
        float bseen = seen * smoothstep(b.z - blen - 0.02, b.z - blen + 0.04, v) * 0.8;
        if (abs(um - bx) < 0.04) acc = max(acc, chCrackLine(um, bx, w * 0.7, bseen, side, px));
      }
    }
  }
  return acc;
}

// White spots under the enamel: their density at a point, 0..1. A spot: compact, the densest, at the distal incisal
// angle (a smaller one at the mesial now and then), its outline torn by noise, its inside uneven, at its strongest
// porous. A cloud (the most common): a diffuse mottled patch over the incisal third, larger with the size. Bands:
// short wavy streaks across the face along the perikymata, unevenly spaced, soft at their edges. None gathers between
// the mamelons.
float chSpots(float um, float v, float shape, float size, float strength, float gap, vec2 so, float seed, float px) {
  // None lies over the cervical third (the cheapest test first: the noise below is the costliest part of the shader).
  if (v < 0.22) return 0.0;
  vec2 p = vec2(um, v * CH_ASPECT);
  vec2 warp = vec2(chFbm3(p * 3.1 + so), chFbm3(p * 3.1 + so + vec2(31.7, 9.2))) - 0.5;
  float d = 0.0;
  if (shape < 0.5) {
    // Distance to the spot's middle in its radii, less noise of two scales: the outline torn, islands beside it.
    float r = mix(0.06, 0.2, size);
    vec2 q = p + warp * r * 1.2;
    vec2 c = vec2(-0.27 + 0.07 * (chHash(vec2(seed, 1.0)) - 0.5) + 0.3 * r, (0.86 - 0.2 * size + 0.05 * (chHash(vec2(seed, 2.0)) - 0.5)) * CH_ASPECT);
    float rough = 0.75 * (chFbm(p * (2.2 / r) + so) - 0.5) + 0.3 * (chFbm(p * 26.0 + so + 5.0) - 0.5);
    float field = 1.0 - length((q - c) / vec2(1.25, 0.8)) / r + rough;
    // At the corner opposite, now and then, a smaller one.
    if (chHash(vec2(seed, 3.0)) > 0.4) {
      float r2 = r * mix(0.4, 0.6, chHash(vec2(seed, 4.0)));
      vec2 c2 = vec2(0.25 - 0.3 * r2, (0.85 + 0.04 * chHash(vec2(seed, 5.0)) - 0.12 * size) * CH_ASPECT);
      field = max(field, 0.85 * (1.0 - length((q - c2) / vec2(1.25, 0.8)) / r2) + rough - 0.1);
    }
    // Weak, a pearly haze whose edge one cannot place; strong, a milky patch with a firmer, still ragged, edge.
    float core = smoothstep(0.0, mix(0.55, 0.22, strength), field);
    float milk = 0.28 * smoothstep(-0.45, 0.05, field);
    d = max(core * mix(0.65, 1.0, chFbm(p * 18.0 + so + 9.0)), milk);
    // A strong one is porous: small pits where the enamel is sound. Only where a pixel can hold them.
    float pits = smoothstep(0.66, 0.8, chNoise(p * 60.0 + so)) * smoothstep(0.55, 0.9, strength) * (1.0 - smoothstep(0.004, 0.008, px));
    d *= 1.0 - 0.45 * pits * core;
  } else if (shape < 1.5) {
    // Patches gathered over the incisal third (larger, down into the middle), their density changing within.
    vec2 q = p + warp * 0.18;
    vec2 c = vec2(0.06 * (chHash(vec2(seed, 6.0)) - 0.5), mix(0.84, 0.68, size) * CH_ASPECT);
    vec2 R = vec2(mix(0.2, 0.44, size), mix(0.1, 0.3, size) * CH_ASPECT);
    float field = 1.0 - length((q - c) / R) + 0.9 * (chFbm(q * 4.5 + so + 7.0) - 0.5);
    float patches = smoothstep(-0.1, 0.45, field);
    d = patches * mix(0.3, 1.0, smoothstep(0.3, 0.7, chFbm(q * 10.0 + so + 3.0)));
  } else {
    // Short streaks across the face along the perikymata: they bow a little towards the neck, wander up and down,
    // stand at uneven spacing, each its own thickness and strength, broken along their length.
    float yb = v + 0.08 * um * um + 0.04 * (chFbm(vec2(um * 2.2, v * 1.5) + so) - 0.5) + 0.008 * (chNoise(vec2(um * 14.0, v * 3.0) + so) - 0.5);
    float phase = yb * 62.0 + 8.0 * (chFbm(vec2(yb * 5.0, 1.7) + so) - 0.5);
    float which = floor(phase / 6.2831853 + 0.5);
    float each = chHash(vec2(which, seed));
    float line = smoothstep(mix(0.55, -0.1, each), 1.0, cos(phase));
    line *= line;
    float dash = smoothstep(0.3, 0.8, chFbm(vec2(um * 5.0 + which * 3.7, which * 1.3) + so + 23.0));
    float lo = mix(0.68, 0.3, size) + 0.08 * (chNoise(vec2(um * 4.0, 5.0) + so) - 0.5);
    float zone = smoothstep(lo, lo + 0.16, v) * (1.0 - smoothstep(0.86, 0.96, v)) * (1.0 - smoothstep(0.28, 0.47, abs(um)));
    // Drawn finer than a pixel they would flicker: there they are an even milkiness.
    float fine = smoothstep(0.012, 0.02, px);
    d = zone * (mix(line * dash * mix(0.45, 1.0, each), 0.25 * dash, fine) + 0.12 * chFbm(p * 4.0 + so));
  }
  return d * (1.0 - 0.7 * gap * smoothstep(0.82, 0.95, v));
}

// Where the halo begins above the incisal edge, against its even course: its width changes along the edge, as a real
// halo's does, never a ruled band.
float haloWobble(float um) {
  float seed = uToothSeed + 7.31 * uCharacterSeed; // characterSeedOf
  vec2 so = vec2(fract(seed * 0.1234) * 97.0, fract(seed * 0.3717) * 61.0);
  return 0.027 * (chNoise(vec2(um * 4.0, 0.5) + so + 70.0) - 0.5) + 0.013 * (chNoise(vec2(um * 9.0, 2.5) + so + 70.0) - 0.5);
}

// The characterisations over the body's colour (linear reflectance). um across the crown, mesial positive; v from neck
// to edge; gap the enamel between the mamelons (1) or a lobe's tip (0); incisor 1 on an incisor, side the share of a
// side tooth (premolar or molar), where they are fainter. crackSheen: how the light's image is broken by the cracks
// (negative over their cores, positive on the light fringe beside them), for the highlight.
vec3 characterise(vec3 refl, float um, float v, float gap, float opalType, float incisor, float side, out float crackSheen) {
  crackSheen = 0.0;
  // A pixel in the crown's frame (taken here, before any branch: derivatives need every neighbour).
  float px = max(fwidth(um), 1e-4);
  float seed = uToothSeed + 7.31 * uCharacterSeed; // characterSeedOf
  vec2 so = vec2(fract(seed * 0.1234) * 97.0, fract(seed * 0.3717) * 61.0);
  bool any = uOpal.z != 0.0 || uCharacter.x > 0.0 || uCharacter.w > 0.5;
  if (!any) return refl;
  vec3 lab = linToLab(refl);
  // The mamelons' own colour: white tips on a young incisor, amber on an adult's; soft fingers, each its own length
  // and strength, fading into the dentin above.
  if (uOpal.z != 0.0) {
    float tipEnd = 0.6 + 0.08 * (chNoise(vec2(um * 6.0, 1.0) + so) - 0.5);
    float finger = pow(1.0 - gap, 1.6) * smoothstep(tipEnd, tipEnd + 0.2, v) * (1.0 - smoothstep(0.86, 0.97, v));
    if (finger > 0.0) finger *= mix(0.55, 1.0, chFbm(vec2(um * 5.0, v * 3.0) + so + 11.0));
    float mt = uOpal.z * finger * incisor * step(opalType, 3.5);
    lab = mt > 0.0 ? vec3(lab.x + 5.0 * mt, lab.yz * (1.0 - 0.45 * mt)) : vec3(lab.x + 1.5 * mt, lab.yz + vec2(-1.5, -6.0) * mt);
  }
  float sideLess = mix(0.6, 1.0, incisor);
  if (uCharacter.x > 0.0) {
    // (Seen at the size of the row from the first step: at 0.8 and 13 L* a spot of the strength a shape is chosen at,
    // 40 %, changed two cells of a crown by more than 3 ΔE.)
    float s = pow(clamp(uCharacter.x, 0.0, 1.0), 0.6);
    float spots = chSpots(um, v, uCharacter.y, clamp(uCharacter.z, 0.0, 1.0), s, gap, so, seed, px) * s * sideLess;
    // Milky white under the enamel: lighter (a faint one pearly, a strong one milky) and paler, never pure white. On
    // a crown already light there is little room above it: there a spot is seen as much by its paleness.
    lab = vec3(lab.x + 16.0 * spots * (1.0 - 0.6 * smoothstep(78.0, 95.0, lab.x)), lab.yz * (1.0 - 0.8 * spots));
  }
  if (uCharacter.w > 0.5) {
    float ct = clamp(uCrackTint, -1.0, 1.0);
    vec2 cr = chCracks(um, v, min(uCharacter.w, ${MAX_CRACKS}.0), so, px) * mix(0.5, 1.0, 1.0 - side);
    // White: an opaque white line. Amber: stained, darker and orange-brown. Between: the crack itself, a faint grey line.
    float white = max(ct, 0.0), amber = max(-ct, 0.0), clear = 1.0 - abs(ct);
    lab.x += cr.x * (11.0 * white - 8.0 * amber - 6.0 * clear) + 3.0 * cr.y;
    lab.yz = lab.yz * (1.0 - 0.35 * white * cr.x) + cr.x * (amber * vec2(3.5, 14.0) + clear * vec2(0.0, -1.5));
    crackSheen = clamp(0.6 * cr.y - 0.6 * cr.x, -0.7, 0.6);
  }
  return labToLin(lab);
}
`;
