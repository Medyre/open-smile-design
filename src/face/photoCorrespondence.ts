import type { Point2 } from "../core/frames";
import { fitPhotoSimilarity, type PointPair } from "../project/recordAlignment";

export type SampleImage = { width: number; height: number; rgba: Uint8ClampedArray };
export type DentalWindow = { opening: readonly Point2[]; incisal: readonly Point2[] };
export type MatchRequest = {
  /** Both sample images have their own origin at the EXIF-upright top left. */
  moving: SampleImage;
  reference: SampleImage;
  referenceWindow: DentalWindow;
  movingWindow?: DentalWindow;
};

type Gray = { w: number; h: number; lum: Float32Array; enamel: Uint8Array; scale: number };
type Feature = Point2 & { merit: number };
type Match = { a: Feature; b: Feature; corr: number }; // a = reference, b = moving
type Transform = { c: number; s: number; x: number; y: number };

function resample(image: SampleImage, scale: number): Gray {
  const w = Math.floor(image.width * scale),
    h = Math.floor(image.height * scale);
  const lum = new Float32Array(w * h),
    enamel = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y / scale),
      y1 = Math.min(image.height, Math.max(y0 + 1, Math.floor((y + 1) / scale)));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x / scale),
        x1 = Math.min(image.width, Math.max(x0 + 1, Math.floor((x + 1) / scale)));
      let r = 0,
        g = 0,
        b = 0;
      for (let j = y0; j < y1; j++)
        for (let i = x0; i < x1; i++) {
          const k = 4 * (j * image.width + i);
          r += image.rgba[k]!;
          g += image.rgba[k + 1]!;
          b += image.rgba[k + 2]!;
        }
      const n = (x1 - x0) * (y1 - y0);
      lum[y * w + x] = (0.18 * r + 0.68 * g + 0.14 * b) / n;
      enamel[y * w + x] = Number(g / n > 55 && r < g * 1.48 && g < b * 2.15 && g / n < 253);
    }
  }
  return { w, h, lum, enamel, scale };
}

function interp(image: Gray, x: number, y: number) {
  const i = Math.floor(x),
    j = Math.floor(y),
    tx = x - i,
    ty = y - j,
    k = j * image.w + i;
  const a = image.lum[k]! * (1 - tx) + image.lum[k + 1]! * tx;
  const b = image.lum[k + image.w]! * (1 - tx) + image.lum[k + image.w + 1]! * tx;
  return a * (1 - ty) + b * ty;
}

function limits(points: readonly Point2[]) {
  return {
    left: Math.min(...points.map((p) => p.x)),
    right: Math.max(...points.map((p) => p.x)),
    top: Math.min(...points.map((p) => p.y)),
    bottom: Math.max(...points.map((p) => p.y)),
  };
}
function atX(points: readonly Point2[], x: number) {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!,
      b = points[i]!;
    if (x < Math.min(a.x, b.x) || x > Math.max(a.x, b.x) || a.x === b.x) continue;
    return a.y + ((x - a.x) * (b.y - a.y)) / (b.x - a.x);
  }
  return null;
}
function corners(gray: Gray, roi: DentalWindow | undefined, reference: boolean) {
  const { w, h, scale, lum, enamel } = gray;
  const box = roi ? limits(roi.opening) : { left: 0, right: w / scale, top: 0, bottom: h / scale };
  const width = box.right - box.left,
    height = box.bottom - box.top;
  const x0 = Math.max(10, Math.floor(scale * (box.left + width * (reference ? 0.1 : 0.05))));
  const x1 = Math.min(w - 10, Math.ceil(scale * (box.right - width * (reference ? 0.1 : 0.05))));
  const y0 = Math.max(10, Math.floor(scale * (box.top + (roi ? 0 : height * 0.06))));
  const y1 = Math.min(h - 10, Math.ceil(scale * (box.bottom - (roi ? 0 : height * 0.22))));
  const pool: Feature[] = [];
  for (let x = x0; x < x1; x++) {
    const upper = roi ? atX(roi.opening.slice(0, 11), x / scale) : null;
    const edge = roi ? atX(roi.incisal, x / scale) : null;
    for (let y = y0; y < y1; y++) {
      if (upper !== null && y < upper * scale + (reference ? 3 : 1)) continue;
      if (edge !== null && y > edge * scale + 2) continue;
      let xx = 0,
        xy = 0,
        yy = 0,
        en = 0;
      for (let j = -2; j <= 2; j++)
        for (let i = -2; i <= 2; i++) {
          const k = (y + j) * w + x + i,
            dx = (lum[k + 1]! - lum[k - 1]!) / 2,
            dy = (lum[k + w]! - lum[k - w]!) / 2;
          xx += dx * dx;
          xy += dx * dy;
          yy += dy * dy;
          en += enamel[k]!;
        }
      const merit = (xx + yy - Math.hypot(xx - yy, 2 * xy)) / 50;
      if (en >= 10 && merit > 3) pool.push({ x, y, merit });
    }
  }
  const accepted: Feature[] = [];
  for (const corner of pool.sort((a, b) => b.merit - a.merit)) {
    if (accepted.every((p) => (p.x - corner.x) ** 2 + (p.y - corner.y) ** 2 > 16)) accepted.push(corner);
    if (accepted.length >= (reference ? 68 : 240)) break;
  }
  return accepted;
}

function descriptor(gray: Gray, at: Point2, angle: number): Float32Array | null {
  const v = new Float32Array(49),
    c = Math.cos(angle),
    s = Math.sin(angle);
  let sum = 0,
    k = 0;
  for (let y = -6; y <= 6; y += 2)
    for (let x = -6; x <= 6; x += 2) {
      v[k] = interp(gray, at.x + x * c - y * s, at.y + x * s + y * c);
      sum += v[k++]!;
    }
  const avg = sum / v.length;
  let mag = 0;
  for (let i = 0; i < v.length; i++) {
    v[i] = v[i]! - avg;
    mag += v[i]! ** 2;
  }
  if (mag < v.length * 12) return null;
  mag = Math.sqrt(mag);
  for (let i = 0; i < v.length; i++) v[i] = v[i]! / mag;
  return v;
}
function similarity(a: Float32Array, b: Float32Array) {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i]! * b[i]!;
  return dot;
}

function pose(p: Match, q: Match): Transform | null {
  const dx = q.a.x - p.a.x,
    dy = q.a.y - p.a.y,
    u = q.b.x - p.b.x,
    v = q.b.y - p.b.y;
  const len = dx * dx + dy * dy;
  if (len < 22 ** 2) return null;
  const c = (dx * u + dy * v) / len,
    s = (dx * v - dy * u) / len;
  if (c < 0.82 || c > 1.22 || Math.abs(s) > 0.25) return null;
  return { c, s, x: p.b.x - c * p.a.x + s * p.a.y, y: p.b.y - s * p.a.x - c * p.a.y };
}
function movingAt(t: Transform, p: Point2) {
  return { x: t.c * p.x - t.s * p.y + t.x, y: t.s * p.x + t.c * p.y + t.y };
}

type Candidate = { pairs: PointPair<Point2>[]; score: number };

function vote(
  ref: Gray,
  moving: Gray,
  features: Feature[],
  desc: readonly (Float32Array | null)[],
  movingFeatures: Feature[],
  width: number,
): Candidate[] {
  const groups: Match[][] = features.map(() => []);
  for (const b of movingFeatures) {
    const ds = [-0.14, 0, 0.14].map((angle) => descriptor(moving, b, angle)).filter((d) => d !== null);
    for (let i = 0; i < features.length; i++) {
      const d = desc[i];
      if (!d) continue;
      let corr = -1;
      for (const e of ds) corr = Math.max(corr, similarity(d, e));
      if (corr > 0.57) groups[i]!.push({ a: features[i]!, b, corr });
    }
  }
  for (const group of groups) {
    group.sort((a, b) => b.corr - a.corr);
    group.splice(8);
  }
  const matches = groups.flat(),
    seeds: { t: Transform; consensus: Match[]; score: number }[] = [];
  for (let i = 0; i < matches.length; i++)
    for (let j = i + 1; j < matches.length; j++) {
      const t = pose(matches[i]!, matches[j]!);
      if (!t) continue;
      const inliers: Match[] = [];
      for (const group of groups) {
        if (!group.length) continue;
        const p = movingAt(t, group[0]!.a);
        const best = group.find((m) => (m.b.x - p.x) ** 2 + (m.b.y - p.y) ** 2 <= 2.8 ** 2);
        if (best) inliers.push(best);
      }
      if (inliers.length < 5) continue;
      // One detected corner per surface feature; only count well separated support.
      const unique: Match[] = [];
      for (const m of inliers.sort((a, b) => b.corr - a.corr)) {
        if (unique.every((q) => (q.b.x - m.b.x) ** 2 + (q.b.y - m.b.y) ** 2 > 25)) unique.push(m);
      }
      if (unique.length < 5) continue;
      const span = limits(unique.map((m) => m.a));
      if (span.right - span.left < width * 0.36 || span.bottom - span.top < 3.5) continue;
      const score =
        unique.reduce((sum, m) => sum + (m.corr - 0.48), 0) *
        Math.min(1, (span.right - span.left) / (width * 0.67));
      if (seeds.length >= 4 && score <= seeds[3]!.score) continue;
      const existing = seeds.findIndex((old) => {
        const p = features[0]!,
          a = movingAt(t, p),
          b = movingAt(old.t, p);
        return (
          Math.hypot(a.x - b.x, a.y - b.y) < 3 &&
          Math.abs(t.c - old.t.c) < 0.05 &&
          Math.abs(t.s - old.t.s) < 0.05
        );
      });
      if (existing !== -1) {
        if (seeds[existing]!.score >= score) continue;
        seeds.splice(existing, 1);
      }
      seeds.push({ t, consensus: unique, score });
      seeds.sort((a, b) => b.score - a.score);
      seeds.splice(4);
    }
  return seeds.map((seed) => ({
    score: seed.score,
    pairs: seed.consensus.slice(0, 12).map((m) => ({
      moving: { x: (m.b.x + 0.5) / moving.scale, y: (m.b.y + 0.5) / moving.scale },
      reference: { x: (m.a.x + 0.5) / ref.scale, y: (m.a.y + 0.5) / ref.scale },
    })),
  }));
}

/** Test contact and incisal gradients throughout the dental area, independently of the sparse matched corners.
 * Contacts of unrelated teeth can look deceptively similar in a small patch. */
function enamelComparison(req: MatchRequest, ref: Gray, moving: Gray) {
  const box = limits(req.referenceWindow.opening),
    span = box.right - box.left;
  const clamp = (v: number) => Math.max(-24, Math.min(24, v));
  const samples: { x: number; y: number; gx: number; gy: number; tile: number }[] = [];
  for (
    let x = Math.ceil((box.left + 0.1 * span) * ref.scale);
    x < (box.right - 0.1 * span) * ref.scale;
    x++
  ) {
    const nativeX = (x + 0.5) / ref.scale;
    const top = atX(req.referenceWindow.opening.slice(0, 11), nativeX);
    const bottom = atX(req.referenceWindow.incisal, nativeX);
    if (top === null || bottom === null) continue;
    const tile = Math.max(0, Math.min(7, Math.floor((8 * ((nativeX - box.left) / span - 0.1)) / 0.8)));
    for (let y = Math.ceil(top * ref.scale + 2); y < bottom * ref.scale; y++) {
      if (x < 3 || y < 3 || x >= ref.w - 3 || y >= ref.h - 3) continue;
      const i = y * ref.w + x;
      const gx = clamp((ref.lum[i + 2]! - ref.lum[i - 2]!) / 2),
        gy = clamp((ref.lum[i + 2 * ref.w]! - ref.lum[i - 2 * ref.w]!) / 2);
      samples.push({ x, y, gx, gy, tile });
    }
  }
  return (matrix: readonly number[]) => {
    const mag = Math.hypot(matrix[0]!, matrix[3]!),
      cos = matrix[0]! / mag,
      sin = -matrix[3]! / mag;
    const ratio = moving.scale / (ref.scale * mag),
      c = ratio * cos,
      s = ratio * sin;
    const originX = (0.5 - matrix[2]! * ref.scale) * c - (0.5 - matrix[5]! * ref.scale) * s - 0.5;
    const originY = (0.5 - matrix[2]! * ref.scale) * s + (0.5 - matrix[5]! * ref.scale) * c - 0.5;
    let xx = 0,
      yy = 0,
      bx = 0,
      by = 0,
      dotX = 0,
      dotY = 0;
    const tiles = Array.from({ length: 8 }, () => new Float64Array(6));
    for (const { x, y, gx, gy, tile } of samples) {
      const u = originX + x * c - y * s,
        v = originY + x * s + y * c;
      if (u < 4 || v < 4 || u >= moving.w - 4 || v >= moving.h - 4) continue;
      const hx = clamp((interp(moving, u + 2 * c, v + 2 * s) - interp(moving, u - 2 * c, v - 2 * s)) / 2);
      const hy = clamp((interp(moving, u - 2 * s, v + 2 * c) - interp(moving, u + 2 * s, v - 2 * c)) / 2);
      xx += gx * gx;
      yy += gy * gy;
      bx += hx * hx;
      by += hy * hy;
      dotX += gx * hx;
      dotY += gy * hy;
      const t = tiles[tile]!;
      t[0]! += gx * hx;
      t[1]! += gx * gx;
      t[2]! += hx * hx;
      t[3]! += gy * hy;
      t[4]! += gy * gy;
      t[5]! += hy * hy;
    }
    const h = dotX / Math.max(1, Math.sqrt(xx * bx)),
      v = dotY / Math.max(1, Math.sqrt(yy * by));
    const support = tiles.filter(
      (t) => t[0]! > 0.4 * Math.sqrt(t[1]! * t[2]!) && t[3]! > 0.26 * Math.sqrt(t[4]! * t[5]!),
    ).length;
    return { score: 0.52 * h + 0.48 * v, reliable: h >= 0.59 && v >= 0.4 && support >= 4 };
  };
}

function refineDense(
  initial: readonly number[],
  center: Point2,
  unit: number,
  evaluate: (m: readonly number[]) => { score: number; reliable: boolean },
) {
  let matrix = initial,
    score = evaluate(matrix).score;
  for (const step of [1, 0.5]) {
    for (let pass = 0; pass < 3; pass++) {
      let improved = false;
      for (const [dx, dy, angle, scale] of [
        [-1, 0, 0, 1],
        [1, 0, 0, 1],
        [0, -1, 0, 1],
        [0, 1, 0, 1],
        [0, 0, -0.018, 1],
        [0, 0, 0.018, 1],
        [0, 0, 0, 0.985],
        [0, 0, 0, 1.015],
      ] as const) {
        const c = matrix[0]!,
          s = matrix[3]!;
        const a = angle * step,
          k = 1 + (scale - 1) * step,
          nc = k * (c * Math.cos(a) - s * Math.sin(a)),
          ns = k * (s * Math.cos(a) + c * Math.sin(a));
        const trial = [
          nc,
          -ns,
          matrix[2]! + (c - nc) * center.x - (s - ns) * center.y + dx * step * unit,
          ns,
          nc,
          matrix[5]! + (s - ns) * center.x + (c - nc) * center.y + dy * step * unit,
          0,
          0,
          1,
        ];
        const merit = evaluate(trial).score;
        if (merit > score + 0.0008) {
          matrix = trial;
          score = merit;
          improved = true;
        }
      }
      if (!improved) break;
    }
  }
  return matrix;
}

type Verified = { pairs: PointPair<Point2>[]; score: number; matrix: readonly number[] };
function distanceBetweenFits(a: readonly number[], b: readonly number[], width: number, height: number) {
  return Math.max(
    ...[0.25, 0.5, 0.75].map((t) =>
      Math.hypot(
        (a[0]! - b[0]!) * width * t + (a[1]! - b[1]!) * height * 0.5 + a[2]! - b[2]!,
        (a[3]! - b[3]!) * width * t + (a[4]! - b[4]!) * height * 0.5 + a[5]! - b[5]!,
      ),
    ),
  );
}

// Re-identify corners around each global hypothesis using the calibrated scale and roll. A low registration
// residual alone is insufficient: regularly spaced contact shadows can fit the wrong adjacent pair.
function verify(
  seed: readonly number[],
  req: MatchRequest,
  ref: Gray,
  features: Feature[],
  refWidth: number,
  radius = 3,
): Verified | null {
  const magnification = Math.hypot(seed[0]!, seed[3]!);
  const mov = resample(req.moving, magnification * ref.scale);
  const theta = -Math.atan2(seed[3]!, seed[0]!),
    cos = Math.cos(theta),
    sin = Math.sin(theta);
  const pairs: { pair: PointPair<Point2>; corr: number }[] = [];
  for (const a of features) {
    const d = descriptor(ref, a, 0);
    if (!d) continue;
    const x = a.x + 0.5 - seed[2]! * ref.scale,
      y = a.y + 0.5 - seed[5]! * ref.scale;
    const predicted = { x: x * cos - y * sin - 0.5, y: x * sin + y * cos - 0.5 };
    if (predicted.x < 14 || predicted.y < 14 || predicted.x > mov.w - 14 || predicted.y > mov.h - 14)
      continue;
    let best: Point2 | null = null,
      bestScore = 0.72;
    for (let dy = -radius; dy <= radius; dy++)
      for (let dx = -radius; dx <= radius; dx++) {
        const at = { x: predicted.x + dx, y: predicted.y + dy },
          e = descriptor(mov, at, theta);
        if (!e) continue;
        const corr = similarity(d, e) - 0.002 * (dx * dx + dy * dy);
        if (corr > bestScore) {
          best = at;
          bestScore = corr;
        }
      }
    if (best)
      pairs.push({
        corr: bestScore,
        pair: {
          reference: { x: (a.x + 0.5) / ref.scale, y: (a.y + 0.5) / ref.scale },
          moving: { x: (best.x + 0.5) / mov.scale, y: (best.y + 0.5) / mov.scale },
        },
      });
  }
  if (pairs.length < 6) return null;
  // Reject texture coincidences that require mutually incompatible local displacements.
  const estimated = fitPhotoSimilarity(pairs.map((v) => v.pair)).uprightReferenceFromMoving;
  const inliers = pairs
    .filter(
      ({ pair: { moving: p, reference: q } }) =>
        Math.hypot(
          estimated[0] * p.x + estimated[1] * p.y + estimated[2] - q.x,
          estimated[3] * p.x + estimated[4] * p.y + estimated[5] - q.y,
        ) *
          ref.scale <
        2.35,
    )
    .sort((a, b) => b.corr - a.corr);
  const chosen: typeof inliers = [];
  for (const v of inliers) {
    if (
      chosen.every(
        (q) =>
          Math.hypot(v.pair.reference.x - q.pair.reference.x, v.pair.reference.y - q.pair.reference.y) *
            ref.scale >
          7,
      )
    )
      chosen.push(v);
  }
  if (chosen.length < 5) return null;
  const bbox = limits(chosen.map((v) => v.pair.reference));
  const range = (bbox.right - bbox.left) / refWidth;
  if (range < 0.36 || (bbox.bottom - bbox.top) * ref.scale < 4) return null;
  const final = chosen.slice(0, 10);
  const matrix = fitPhotoSimilarity(final.map((m) => m.pair)).uprightReferenceFromMoving;
  const score = chosen.reduce((sum, v) => sum + (v.corr - 0.65), 0) * Math.min(1, range / 0.65);
  return { pairs: final.map((v) => v.pair), matrix, score };
}

/** Match observed corner patches inside the upper dental aperture. Image dimensions alone never yield pairs. */
export function matchUpperDentalImages(req: MatchRequest): PointPair<Point2>[] | null {
  const { referenceWindow, movingWindow } = req;
  if (referenceWindow.opening.length < 6 || referenceWindow.incisal.length < 3) return null;
  const bounds = limits(referenceWindow.opening),
    refWidth = bounds.right - bounds.left;
  if (refWidth < 38) return null;
  const ref = resample(req.reference, Math.min(1, 155 / refWidth));
  const features = corners(ref, referenceWindow, true),
    ds = features.map((p) => descriptor(ref, p, 0));
  if (features.length < 5) return null;
  const movingBox = movingWindow && limits(movingWindow.opening);
  const apparentWidth = movingBox ? movingBox.right - movingBox.left : req.moving.width * 0.9;
  const nominal = (refWidth * ref.scale) / apparentWidth,
    candidates: Candidate[] = [];
  const scales = movingBox ? [0.74, 0.9, 1.06, 1.23, 1.42] : [0.65, 0.78, 0.9, 1.04, 1.18, 1.34, 1.54, 1.82];
  for (const factor of scales) {
    const scale = nominal * factor;
    if (scale > 1.55 || req.moving.height * scale < 20 || req.moving.width * scale < 32) continue;
    const mov = resample(req.moving, scale);
    candidates.push(...vote(ref, mov, features, ds, corners(mov, movingWindow, false), refWidth * ref.scale));
  }
  const verified: Verified[] = [],
    tried: number[][] = [];
  for (const candidate of candidates.sort((a, b) => b.score - a.score)) {
    if (candidate.score < 1.65 || tried.length >= 10) break;
    try {
      const seed = fitPhotoSimilarity(candidate.pairs);
      if (seed.rmsPx > refWidth * 0.018) continue;
      if (
        tried.some(
          (old) =>
            distanceBetweenFits(old, seed.uprightReferenceFromMoving, req.moving.width, req.moving.height) <
            refWidth * 0.016,
        )
      )
        continue;
      tried.push([...seed.uprightReferenceFromMoving]);
      const v = verify(seed.uprightReferenceFromMoving, req, ref, features, refWidth);
      if (v) verified.push(v);
    } catch {
      /* Unusable or collinear image features do not yield an independent fit. */
    }
  }
  if (!verified.length) return null;
  const check = enamelComparison(req, ref, resample(req.moving, nominal));
  const pool = verified
    .filter((v) => v.score >= 1.35)
    .map((v) => ({ v, quality: check(v.matrix) }))
    .sort((a, b) => b.quality.score - a.quality.score);
  const ranked: { v: Verified; quality: number }[] = [];
  const center = { x: req.moving.width * 0.5, y: req.moving.height * 0.5 };
  for (const { v, quality } of pool.slice(0, 3)) {
    if (quality.score < 0.39) continue;
    const refined = refineDense(v.matrix, center, 1 / ref.scale, check);
    try {
      const fit = verify(refined, req, ref, features, refWidth, 1);
      if (!fit) continue;
      const checked = check(fit.matrix);
      if (checked.reliable) ranked.push({ v: fit, quality: checked.score });
    } catch {
      /* A dense optimum must still have verifiable, spatially distributed correspondences. */
    }
  }
  ranked.sort((a, b) => b.quality - a.quality);
  const best = ranked[0];
  if (!best) return null;
  if (
    ranked.some(
      (other) =>
        other !== best &&
        other.quality > best.quality - 0.04 &&
        distanceBetweenFits(other.v.matrix, best.v.matrix, req.moving.width, req.moving.height) >
          refWidth * 0.03,
    )
  )
    return null;
  return best.v.pairs;
}
