// Builds src/app/treatmentChartShapes.ts: the treatment-teeth chart as both arches seen from the
// front in occlusion, one outline per tooth, from the crowns of the default built-in set
// (public/libraries/natural/). Each outline is only what is visible of that tooth from the front:
// the crowns are drawn into a depth buffer and every tooth keeps the pixels where it is nearest.
// Before that, each tooth's own silhouette is smoothed: strongly at its cervical end, where the
// library crowns end in a straight cut, and lightly elsewhere, so that no edge is a pixel step.
//
//   node scripts/build-treatment-chart.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const libDir = resolve(root, "public/libraries/natural");
const out = process.env.CHART_OUT ? resolve(process.env.CHART_OUT) : resolve(root, "src/app/treatmentChartShapes.ts");
const meta = JSON.parse(readFileSync(resolve(libDir, "library.json"), "utf8"));

const ENV = (name, fallback) => (process.env[name] === undefined ? fallback : Number(process.env[name]));
const PX = 50;               // raster pixels per millimetre
const SMOOTH_MM = 0.14;      // smoothing of every silhouette (scan wobble, pixel steps)
const NECK_SMOOTH_MM = ENV("CHART_NECK_SMOOTH_MM", 1.1);  // extra smoothing at the cervical end: rounds the straight cut and its corners
const NECK_SHARE = 0.5;      // the cervical part of the crown's height that gets it, fading out
const NECK_BLEND_MM = 0.8;   // how gradually the neck rounding fades along the outline
const EDGE_SMOOTH_MM = 0.05; // last pass on the visible outlines
const PAD = 8;               // pixels round the drawing
const MIN_PIECE_PX = 450;    // smaller visible slivers of a tooth are dropped
const LABEL_BAND_MM = 2.6;   // room for the numbers above and below
const LABEL_GAP_MM = 0.55;
const LABEL_HALF_WIDTH_MM = 0.9; // half the width of a two-digit number

// Frame of the library: x to the patient's left, y posterior, z up; origin between the upper
// central incisors' edges. The arches are seen as a camera sees them in a frontal photograph:
// from in front of the mouth at the height of the occlusal plane, in perspective. Farther teeth
// come out smaller and nearer the occlusal plane, so the gum line falls from the canine to the
// molars as it does in a mouth; seen from above without perspective the back teeth stood higher
// than the front ones and covered the premolars.
const CAMERA_MM = ENV("CHART_CAMERA_MM", 300); // from the central incisors' labial face to the lens
function readStl(path) {
  const buf = readFileSync(path);
  const n = buf.readUInt32LE(80);
  const tri = new Float64Array(n * 9);
  for (let i = 0; i < n; i++) {
    const o = 84 + i * 50 + 12;
    for (let k = 0; k < 9; k++) tri[i * 9 + k] = buf.readFloatLE(o + k * 4);
  }
  return tri;
}

const teeth = [];
for (const [key, entry] of Object.entries(meta.teeth)) {
  const fdi = Number(key);
  const tri = readStl(resolve(libDir, entry.file));
  const upper = fdi < 30;
  const mid = upper ? meta.midline_x.upper : meta.midline_x.lower;
  const mirror = new Float64Array(tri.length);
  for (let i = 0; i < tri.length; i += 3) {
    mirror[i] = 2 * mid - tri[i]; mirror[i + 1] = tri[i + 1]; mirror[i + 2] = tri[i + 2];
  }
  teeth.push({ fdi, tri });
  teeth.push({ fdi: upper ? fdi - 10 : fdi + 10, tri: mirror });
}

// the occlusal plane at the front: midway between the upper and lower incisal edges
const edgeZ = (fdi) => {
  const t = teeth.find((tooth) => tooth.fdi === fdi);
  let z = fdi < 30 ? Infinity : -Infinity;
  for (let i = 2; i < t.tri.length; i += 3) z = fdi < 30 ? Math.min(z, t.tri[i]) : Math.max(z, t.tri[i]);
  return z;
};
const occlusalZ = (edgeZ(21) + edgeZ(31)) / 2;
// Seen strictly from the front the premolars and molars hide one another, and a tooth one can
// hardly see one can hardly press. Each of them is moved out sideways, whole and unturned, by a
// share of its distance from the midline growing with its depth behind the canine: the arch is
// opened a little, the way a chart is read, and every back tooth shows a fair part of itself.
const SPREAD = ENV("CHART_SPREAD", 0.22);
const SPREAD_FROM_MM = 10, SPREAD_OVER_MM = 30;
// project: u across, v up, w depth; one scale at the central incisors' labial face (y = 0)
for (const t of teeth) {
  const n = t.tri.length / 3;
  let cx = 0, cy = 0;
  for (let i = 0; i < n; i++) { cx += t.tri[i * 3]; cy += t.tri[i * 3 + 1]; }
  cx /= n; cy /= n;
  const shift = t.fdi % 10 >= 4 ? cx * SPREAD * Math.max(0, cy - SPREAD_FROM_MM) / SPREAD_OVER_MM : 0;
  t.p = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) {
    const x = t.tri[i * 3] + shift, y = t.tri[i * 3 + 1], z = t.tri[i * 3 + 2];
    const s = CAMERA_MM / (CAMERA_MM + y);
    t.p[i * 3] = x * s; t.p[i * 3 + 1] = occlusalZ + (z - occlusalZ) * s; t.p[i * 3 + 2] = y;
  }
}

// --- the gum line of the upper teeth ---
// The crowns end at the cemento-enamel junction of a scanned arch, and in the default set the
// canine's junction stands 1.2 mm above the central's. In a pleasing smile the gingival zeniths of
// central and canine are level and the lateral's is about a millimetre nearer the edge, the
// premolars' a little nearer than the canine's (Calamita, Esthetics in Function, pp. 101–108, as
// `src/scene/gingivalLine.ts`). A tooth that reaches above its line is first lowered whole, by up
// to LOWER_MAX_MM, so it keeps its own narrowing neck: cut across lower down, a canine came out
// as a wide dome. What still reaches above is cut on a scalloped line and rounded with the neck.
const ZENITH_BELOW_CENTRAL_MM = { 2: 0.8, 3: -0.05, 4: 0.2, 5: 0.4, 6: 0.6, 7: 0.8 };
// The arc of the gum is laid this far below the crown's own top, so that it cuts a clean curve
// across the closing cut instead of grazing its corners.
const ZENITH_INSET_MM = { 3: ENV("CHART_INSET", 0.8), 4: ENV("CHART_INSET", 0.8), 5: ENV("CHART_INSET", 0.8), 6: 0.6, 7: 0.6 };
const LOWER_MAX_MM = { 3: 0.9, 4: 0.6, 5: 0.5, 6: 0.4, 7: 0.4 };
const topV = (t) => { let v = -Infinity; for (let i = 1; i < t.p.length; i += 3) v = Math.max(v, t.p[i]); return v; };
const centralTopV = Math.max(...teeth.filter((t) => t.fdi === 11 || t.fdi === 21).map(topV));
for (const t of teeth) {
  const kind = t.fdi % 10;
  const below = t.fdi < 30 ? ZENITH_BELOW_CENTRAL_MM[kind] : undefined;
  t.lineV = below === undefined ? Infinity : centralTopV - below;
  const lower = Math.min(LOWER_MAX_MM[kind] ?? 0, Math.max(0, topV(t) - t.lineV - (ZENITH_INSET_MM[kind] ?? 0)));
  if (t.fdi < 30 && lower > 0) for (let i = 1; i < t.p.length; i += 3) t.p[i] -= lower;
}
let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
for (const t of teeth) for (let i = 0; i < t.p.length; i += 3) {
  uMin = Math.min(uMin, t.p[i]); uMax = Math.max(uMax, t.p[i]);
  vMin = Math.min(vMin, t.p[i + 1]); vMax = Math.max(vMax, t.p[i + 1]);
}
const W = Math.ceil((uMax - uMin) * PX) + 2 * PAD, H = Math.ceil((vMax - vMin) * PX) + 2 * PAD;
const toX = (u) => (u - uMin) * PX + PAD, toY = (v) => (vMax - v) * PX + PAD;

// From the canine back, the library crowns end in a flat closing cut, which seen from the front is
// a straight top. Their cervical outline is drawn as the gum draws it: an arc that falls from the
// gingival zenith, a little distal of the middle, to each side, its depth a share of the width.
const SCALLOP_SHARE = { 2: 0.3, 3: ENV("CHART_SCALLOP_CANINE", 0.42), 4: ENV("CHART_SCALLOP_PREMOLAR", 0.38), 5: ENV("CHART_SCALLOP_PREMOLAR", 0.38), 6: 0.3, 7: 0.3 };
const ZENITH_DISTAL = 0.12; // the zenith's shift from the middle, as a share of the half width
// From the canine back the gum line never rises again: each zenith stands at least this much
// nearer the edge than the one in front of it (the molars' crowns are taller than the premolars'
// and stood above them).
const ZENITH_STEP_MM = 0.15;
for (const t of teeth) {
  const kind = t.fdi % 10;
  t.zenithV = kind >= 3 ? Math.min(t.lineV, topV(t) - (ZENITH_INSET_MM[kind] ?? 0)) : t.lineV;
  t.scallop = SCALLOP_SHARE[kind] ?? 0;
}
for (const quadrant of [10, 20]) {
  for (let kind = 4; kind <= 7; kind++) {
    const front = teeth.find((t) => t.fdi === quadrant + kind - 1), back = teeth.find((t) => t.fdi === quadrant + kind);
    if (front && back) back.zenithV = Math.min(back.zenithV, front.zenithV - ZENITH_STEP_MM);
  }
}
for (const t of teeth) t.clipRow = Number.isFinite(t.zenithV) ? toY(t.zenithV) : -Infinity;

// --- each tooth alone: its depth, its silhouette, the silhouette smoothed ---
function rasterTooth(t) {
  const p = t.p;
  let xa = Infinity, xb = -Infinity, ya = Infinity, yb = -Infinity;
  for (let i = 0; i < p.length; i += 3) {
    const x = toX(p[i]), y = toY(p[i + 1]);
    xa = Math.min(xa, x); xb = Math.max(xb, x); ya = Math.min(ya, y); yb = Math.max(yb, y);
  }
  const m = 4;
  const ox = Math.max(0, Math.floor(xa) - m), oy = Math.max(0, Math.floor(ya) - m);
  const w = Math.min(W, Math.ceil(xb) + m) - ox, h = Math.min(H, Math.ceil(yb) + m) - oy;
  const z = new Float64Array(w * h).fill(Infinity);
  const half = Math.max(1, (xb - xa) / 2);
  const distal = Math.sign((xa + xb) / 2 - toX(0)) || 1;
  const zenith = (xa + xb) / 2 + distal * ZENITH_DISTAL * half;
  const gumAt = (x) => t.clipRow + t.scallop * 2 * half * Math.min(1, ((x - zenith) / half) ** 2);
  for (let i = 0; i < p.length; i += 9) {
    const x0 = toX(p[i]) - ox, y0 = toY(p[i + 1]) - oy, z0 = p[i + 2];
    const x1 = toX(p[i + 3]) - ox, y1 = toY(p[i + 4]) - oy, z1 = p[i + 5];
    const x2 = toX(p[i + 6]) - ox, y2 = toY(p[i + 7]) - oy, z2 = p[i + 8];
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (Math.abs(area) < 1e-9) continue;
    const xs = Math.max(0, Math.floor(Math.min(x0, x1, x2))), xe = Math.min(w - 1, Math.ceil(Math.max(x0, x1, x2)));
    const ys = Math.max(0, Math.floor(Math.min(y0, y1, y2))), ye = Math.min(h - 1, Math.ceil(Math.max(y0, y1, y2)));
    for (let y = Math.max(ys, Math.ceil(t.clipRow - oy - 0.5)); y <= ye; y++) {
      const py = y + 0.5;
      for (let x = xs; x <= xe; x++) {
        const px = x + 0.5;
        if (py + oy < gumAt(px + ox)) continue;
        const w0 = ((x1 - px) * (y2 - py) - (x2 - px) * (y1 - py)) / area;
        const w1 = ((x2 - px) * (y0 - py) - (x0 - px) * (y2 - py)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const d = w0 * z0 + w1 * z1 + w2 * z2;
        if (d < z[y * w + x]) z[y * w + x] = d;
      }
    }
  }
  if (NECK_WIDTH_SHARE[t.fdi % 10]) taperNeck(t, z, w, h);
  return { ox, oy, w, h, z };
}

// The canines, premolars and molars of the set are closed at the cemento-enamel junction, and seen
// from the front that cut stands as wide as the crown or wider: the canine came out as a trapezoid
// widening towards the gum. A tooth narrows from its contacts to its neck, to about 0.7 of its
// width at the junction (canine 5.5 / 7.5 mm, premolars 5 / 7). So from about the contacts
// towards the neck the outline is drawn in along a smooth curve.
const NECK_WIDTH_SHARE = { 3: ENV("CHART_NECK_SHARE", 0.66), 4: ENV("CHART_NECK_SHARE", 0.66), 5: ENV("CHART_NECK_SHARE", 0.66), 6: 0.78, 7: 0.78 };
const TAPER_FROM = ENV("CHART_TAPER_FROM", 0.55); // share of the crown's height from the neck
function taperNeck(t, z, w, h) {
  const upper = t.fdi < 30;
  const rows = [];
  for (let y = 0; y < h; y++) {
    let a = -1, b = -1;
    for (let x = 0; x < w; x++) if (Number.isFinite(z[y * w + x])) { if (a < 0) a = x; b = x; }
    if (a >= 0) rows.push({ y, a, b });
  }
  if (rows.length < 4) return;
  const neckEnd = upper ? rows[0].y : rows[rows.length - 1].y;
  const edgeEnd = upper ? rows[rows.length - 1].y : rows[0].y;
  const height = Math.abs(edgeEnd - neckEnd);
  // Seen from the front the library canine is widest high up, in its cervical third, and reads as
  // a shield. The narrowing starts at the contacts instead, a little nearer the edge than the middle.
  const start = rows.reduce((m, r) => (Math.abs(Math.abs(r.y - neckEnd) / height - TAPER_FROM) < Math.abs(Math.abs(m.y - neckEnd) / height - TAPER_FROM) ? r : m), rows[0]);
  const middle = (start.a + start.b + 1) / 2, half = (start.b - start.a + 1) / 2;
  const share = NECK_WIDTH_SHARE[t.fdi % 10];
  const span = Math.abs(start.y - neckEnd);
  for (const { y } of rows) {
    const f = upper ? (start.y - y) / span : (y - start.y) / span; // 0 where the narrowing starts, 1 at the neck
    if (f <= 0) continue;
    const allowed = half * (1 - (1 - share) * f ** 1.6);
    for (let x = 0; x < w; x++) if (Math.abs(x + 0.5 - middle) > allowed) z[y * w + x] = Infinity;
  }
}

// closed curve: even spacing, then Gaussian smoothing with a sigma (in points) per point
function resample(pts, step) {
  const out = [];
  let carry = 0;
  for (let i = 0; i < pts.length; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
    const len = Math.hypot(bx - ax, by - ay);
    let s = carry;
    while (s < len) { out.push([ax + (bx - ax) * s / len, ay + (by - ay) * s / len]); s += step; }
    carry = s - len;
  }
  return out;
}
function smoothRing(pts, sigmaOf) {
  const n = pts.length;
  return pts.map((_, i) => {
    const sigma = Math.min(sigmaOf(i), n / 6);
    if (sigma < 0.5) return pts[i];
    const reach = Math.ceil(3 * sigma);
    let sx = 0, sy = 0, sw = 0;
    for (let k = -reach; k <= reach; k++) {
      const q = pts[(i + k + n) % n], wgt = Math.exp(-(k * k) / (2 * sigma * sigma));
      sx += q[0] * wgt; sy += q[1] * wgt; sw += wgt;
    }
    return [sx / sw, sy / sw];
  });
}
function fillRing(pts, w, h) {
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const py = y + 0.5, xs = [];
    for (let i = 0; i < pts.length; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
      if ((ay <= py) !== (by <= py)) xs.push(ax + (py - ay) * (bx - ax) / (by - ay));
    }
    xs.sort((a, b) => a - b);
    for (let j = 0; j + 1 < xs.length; j += 2) {
      for (let x = Math.max(0, Math.ceil(xs[j] - 0.5)); x <= Math.min(w - 1, Math.floor(xs[j + 1] - 0.5)); x++) mask[y * w + x] = 1;
    }
  }
  return mask;
}

const depth = new Float64Array(W * H).fill(Infinity);
const label = new Int16Array(W * H).fill(-1);
teeth.forEach((t, id) => {
  const r = rasterTooth(t);
  const own = new Int16Array(r.w * r.h).map((_, k) => (Number.isFinite(r.z[k]) ? 0 : -1));
  const outer = loopsOf(own, r.w, r.h, 0).sort((a, b) => Math.abs(signedArea(b)) - Math.abs(signedArea(a)))[0];
  const ring = resample(outer, 1);
  const ys = ring.map((q) => q[1]), top = Math.min(...ys), bottom = Math.max(...ys);
  const upper = t.fdi < 30;
  // The neck is the cervical edge across the whole width of the crown, even where the cut is
  // slanted (back teeth): distance is measured from the silhouette's own edge in that column.
  const column = Math.round(0.5 * PX);
  const edgeAt = new Map();
  for (const [x, y] of ring) {
    const c = Math.round(x / column);
    const e = edgeAt.get(c);
    edgeAt.set(c, e === undefined ? y : upper ? Math.min(e, y) : Math.max(e, y));
  }
  const neckEdge = (x) => {
    const c = Math.round(x / column);
    const near = [edgeAt.get(c - 1), edgeAt.get(c), edgeAt.get(c + 1)].filter((v) => v !== undefined);
    return upper ? Math.min(...near) : Math.max(...near);
  };
  // Two smooth outlines, lightly and strongly smoothed, blended by a weight that is itself smooth
  // along the outline: 1 at the neck, fading towards the edge. Varying the smoothing itself point
  // by point would leave a shoulder where it changes.
  const neckWeight = ring.map(([x, y]) => {
    const fromNeck = Math.abs(y - neckEdge(x)) / (bottom - top);
    return Math.max(0, 1 - fromNeck / NECK_SHARE) ** 2;
  });
  const weight = smoothRing(neckWeight.map((v) => [v, 0]), () => NECK_BLEND_MM * PX).map(([v]) => v);
  const light = smoothRing(ring, () => SMOOTH_MM * PX);
  const strong = smoothRing(ring, () => NECK_SMOOTH_MM * PX);
  const smoothed = light.map(([lx, ly], i) => {
    const k = weight[i];
    return [lx * (1 - k) + strong[i][0] * k, ly * (1 - k) + strong[i][1] * k];
  });
  const mask = fillRing(smoothed, r.w, r.h);
  // the smoothed silhouette lies almost wholly inside the drawn one; a pixel outside takes the
  // depth of the nearest drawn pixel in its row, or else sits behind everything of this tooth
  let far = -Infinity;
  for (const d of r.z) if (Number.isFinite(d)) far = Math.max(far, d);
  for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) {
    const k = y * r.w + x;
    if (!mask[k]) continue;
    let d = r.z[k];
    if (!Number.isFinite(d)) {
      d = far;
      for (let s = 1; s < 12; s++) {
        const a = x - s >= 0 ? r.z[k - s] : Infinity, b = x + s < r.w ? r.z[k + s] : Infinity;
        const c = Math.min(a, b);
        if (Number.isFinite(c)) { d = c; break; }
      }
    }
    const g = (y + r.oy) * W + (x + r.ox);
    if (d < depth[g]) { depth[g] = d; label[g] = id; }
  }
});

// outlines: boundary edges of each tooth's pixels, joined into loops (clockwise on screen)
function loopsOf(grid, W, H, id) {
  const inside = (x, y) => x >= 0 && y >= 0 && x < W && y < H && grid[y * W + x] === id;
  const next = new Map();
  const key = (x, y) => y * (W + 1) + x;
  const add = (ax, ay, bx, by) => {
    const k = key(ax, ay);
    if (!next.has(k)) next.set(k, []);
    next.get(k).push([bx, by]);
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (grid[y * W + x] !== id) continue;
    if (!inside(x, y - 1)) add(x, y, x + 1, y);
    if (!inside(x + 1, y)) add(x + 1, y, x + 1, y + 1);
    if (!inside(x, y + 1)) add(x + 1, y + 1, x, y + 1);
    if (!inside(x - 1, y)) add(x, y + 1, x, y);
  }
  const loops = [];
  for (const [k0, list] of next) {
    while (list.length) {
      let x = k0 % (W + 1), y = Math.floor(k0 / (W + 1));
      const loop = [[x, y]];
      let [nx, ny] = list.pop();
      while (!(nx === loop[0][0] && ny === loop[0][1])) {
        loop.push([nx, ny]);
        const outs = next.get(key(nx, ny));
        if (!outs || !outs.length) break;
        [nx, ny] = outs.pop();
      }
      loops.push(loop);
    }
  }
  return loops;
}

function signedArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % pts.length];
    a += x0 * y1 - x1 * y0;
  }
  return a / 2;
}
function rdp(pts, eps) {
  if (pts.length < 3) return pts;
  const [ax, ay] = pts[0], [bx, by] = pts[pts.length - 1];
  const len = Math.hypot(bx - ax, by - ay) || 1e-9;
  let best = -1, bi = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / len;
    if (d > best) { best = d; bi = i; }
  }
  if (best <= eps) return [pts[0], pts[pts.length - 1]];
  return [...rdp(pts.slice(0, bi + 1), eps).slice(0, -1), ...rdp(pts.slice(bi), eps)];
}
function simplifyClosed(pts, eps) {
  // split the ring at its two farthest points so the ends are fixed
  let far = 0, fd = -1;
  for (let i = 0; i < pts.length; i++) {
    const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]);
    if (d > fd) { fd = d; far = i; }
  }
  const a = rdp(pts.slice(0, far + 1), eps), b = rdp([...pts.slice(far), pts[0]], eps);
  return [...a.slice(0, -1), ...b.slice(0, -1)];
}

const mm = (x) => Math.round(x * 100) / 100;
const shapes = [];
teeth.forEach((t, id) => {
  const loops = loopsOf(label, W, H, id).filter((l) => Math.abs(signedArea(l)) >= MIN_PIECE_PX);
  if (!loops.length) return;
  let cx = 0, n = 0;
  for (let i = 0; i < label.length; i++) {
    if (label[i] !== id) continue;
    cx += i % W; n++;
  }
  const d = loops.map((loop) => {
    const smooth = simplifyClosed(smoothRing(resample(loop, 1), () => EDGE_SMOOTH_MM * PX), 0.02 * PX);
    return smooth.map(([x, y], i) => `${i ? "L" : "M"}${mm(x / PX)} ${mm(y / PX)}`).join("") + "Z";
  }).join("");
  // The number stands clear of the whole arch at this place, not only of its own tooth:
  // a back tooth's top is often covered by the outline of the tooth behind it.
  const upper = t.fdi < 30;
  const x = cx / n, half = LABEL_HALF_WIDTH_MM * PX;
  let edge = upper ? Infinity : -Infinity;
  for (let col = Math.max(0, Math.floor(x - half)); col <= Math.min(W - 1, Math.ceil(x + half)); col++) {
    for (let row = 0; row < H; row++) {
      const other = label[row * W + col];
      if (other < 0 || (teeth[other].fdi < 30) !== upper) continue;
      edge = upper ? Math.min(edge, row) : Math.max(edge, row + 1);
    }
  }
  const labelY = upper ? edge / PX - LABEL_GAP_MM : edge / PX + LABEL_GAP_MM;
  shapes.push({ fdi: t.fdi, d, label: [mm(x / PX), mm(labelY)] });
});
const order = [17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37];
shapes.sort((a, b) => order.indexOf(a.fdi) - order.indexOf(b.fdi));
// Numbers of neighbouring back teeth that would touch are moved apart, the farther back one
// outwards, from the midline towards each end.
const LABEL_MIN_GAP_MM = 2 * LABEL_HALF_WIDTH_MM + 0.6;
for (const quadrant of [[16, 17], [26, 27], [46, 47], [36, 37]]) {
  for (const fdi of quadrant) {
    const front = shapes.find((s) => s.fdi === fdi - 1), back = shapes.find((s) => s.fdi === fdi);
    if (!front || !back || Math.abs(front.label[1] - back.label[1]) > 1.2) continue;
    const outward = Math.sign(back.label[0] - front.label[0]) || ([1, 4].includes(Math.floor(fdi / 10)) ? -1 : 1);
    const gap = Math.abs(back.label[0] - front.label[0]);
    if (gap < LABEL_MIN_GAP_MM) back.label = [mm(front.label[0] + outward * LABEL_MIN_GAP_MM), back.label[1]];
  }
}
const viewBox = [0, mm(-LABEL_BAND_MM), mm(W / PX), mm(H / PX + 2 * LABEL_BAND_MM)];

writeFileSync(out, `/* Generated by scripts/build-treatment-chart.mjs from the crowns of public/libraries/natural/
   (both arches seen from the front in occlusion; only the visible part of each tooth). Do not edit. */
export const CHART_VIEWBOX = "${viewBox.join(" ")}";
export const CHART_TEETH: readonly { readonly fdi: number; readonly d: string; readonly label: readonly [number, number] }[] = ${JSON.stringify(shapes, null, 0).replace(/\},\{/g, "},\n  {").replace(/^\[/, "[\n  ").replace(/\]$/, ",\n]")};
`);
console.log(`chart ${W}x${H} px, ${shapes.length} teeth, ${Math.round(readFileSync(out).length / 1024)} KiB, missing: ${order.filter((f) => !shapes.some((s) => s.fdi === f)).join(" ") || "none"}`);
