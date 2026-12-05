/**
 * How the drawn crowns sit on the visible teeth, measured against an
 * EasyPortrait mask (class 8 teeth, 7 lips, 5 / 6 eyes) when there is one.
 * The estimators of the first panel harness for B.4–B.5, with one difference:
 * a photo counts as unambiguous for the incisal edge only when a dark gap
 * separates the upper teeth from whatever is below them in most central
 * columns; touching rows give no ground truth and are reported apart.
 *
 * Without a mask only design-side numbers are given (crown proportions).
 */
const IPD_MM = 63;

function inv3(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d].map((v) => v / det);
}
function apply(m, p) { const w = m[6] * p.x + m[7] * p.y + m[8]; return { x: (m[0] * p.x + m[1] * p.y + m[2]) / w, y: (m[3] * p.x + m[4] * p.y + m[5]) / w }; }
const median = (v) => { const s = v.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };

/** Designed teeth outlines in photo pixels. */
export function designedOutlines(plan) {
  const photoFromFace = inv3(plan.frames["face<-photo"]);
  const out = {};
  for (const [fdi, t] of Object.entries(plan.teeth)) {
    if (t.state === "kept" || !t.outline2d?.points) continue;
    if (plan.treatmentFdis && !plan.treatmentFdis.includes(Number(fdi))) continue;
    out[fdi] = t.outline2d.points.map((p) => apply(photoFromFace, p));
  }
  return out;
}

/** Max relative width/height difference and incisal level gap across contralateral anterior pairs in face mm. */
function contralateralPairMetrics(plan) {
  const pairs = [[11, 21], [12, 22], [13, 23]];
  const faceBox = (fdi) => {
    const t = plan.teeth?.[fdi];
    if (!t || t.state === "kept" || !t.outline2d?.points?.length) return null;
    if (plan.treatmentFdis && !plan.treatmentFdis.includes(fdi)) return null;
    const pts = t.outline2d.points;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of pts) {
      if (p.x < x0) x0 = p.x;
      if (p.x > x1) x1 = p.x;
      if (p.y < y0) y0 = p.y;
      if (p.y > y1) y1 = p.y;
    }
    return { w: x1 - x0, h: y1 - y0, incisal: y1 };
  };
  let maxW = 0, maxH = 0, maxIncisal = 0, count = 0;
  for (const [l, r] of pairs) {
    const a = faceBox(l), b = faceBox(r);
    if (!a || !b) continue;
    count++;
    const dw = Math.abs(a.w - b.w) / Math.max(a.w, b.w, 1e-6);
    const dh = Math.abs(a.h - b.h) / Math.max(a.h, b.h, 1e-6);
    const di = Math.abs(a.incisal - b.incisal);
    if (dw > maxW) maxW = dw;
    if (dh > maxH) maxH = dh;
    if (di > maxIncisal) maxIncisal = di;
  }
  if (!count) return {};
  return {
    pairWidthDiffMax: maxW,
    pairHeightDiffMax: maxH,
    pairSizeDiffMax: Math.max(maxW, maxH),
    pairIncisalDiffMm: maxIncisal,
  };
}

function maskFrame(mask) {
  const { width, height, data } = mask;
  const e5 = [0, 0, 0], e6 = [0, 0, 0];
  for (let i = 0; i < data.length; i++) {
    const k = data[i];
    if (k === 5) { e5[0]++; e5[1] += i % width; e5[2] += (i / width) | 0; }
    else if (k === 6) { e6[0]++; e6[1] += i % width; e6[2] += (i / width) | 0; }
  }
  if (e5[0] < 20 || e6[0] < 20) return null;
  let a = { x: e5[1] / e5[0], y: e5[2] / e5[0] }, b = { x: e6[1] / e6[0], y: e6[2] / e6[0] };
  if (a.x > b.x) [a, b] = [b, a];
  const ipd = Math.hypot(b.x - a.x, b.y - a.y);
  const hx = { x: (b.x - a.x) / ipd, y: (b.y - a.y) / ipd }, hy = { x: -hx.y, y: hx.x };
  return { mmPerPx: IPD_MM / ipd, toFace: (p) => ({ x: p.x * hx.x + p.y * hx.y, y: p.x * hy.x + p.y * hy.y }), width, height, data };
}

/** Upper teeth per face-frame column: top, bottom of the first run, and whether a gap ends it. */
function upperBand(f) {
  const cols = new Map();
  const { width, data } = f;
  for (let i = 0; i < data.length; i++) {
    if (data[i] !== 8) continue;
    const q = f.toFace({ x: i % width, y: (i / width) | 0 });
    const k = Math.round(q.x);
    let arr = cols.get(k); if (!arr) cols.set(k, (arr = [])); arr.push(q.y);
  }
  const keys = [...cols.keys()].sort((a, b) => a - b);
  if (keys.length < 10) return null;
  const band = new Map();
  for (const k of keys) {
    const ys = cols.get(k).sort((a, b) => a - b);
    let bot = ys[0], gap = false;
    for (let i = 1; i < ys.length; i++) { if (ys[i] - ys[i - 1] > 2.2) { gap = true; break; } bot = ys[i]; }
    band.set(k, { top: ys[0], bot, gap });
  }
  const lo = keys[0], hi = keys.at(-1);
  return { band, lo, hi, mid: (lo + hi) / 2, width: hi - lo };
}

function rasterize(poly, width, height, into) {
  let y0 = Infinity, y1 = -Infinity;
  for (const p of poly) { y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
  for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(height - 1, Math.ceil(y1)); y++) {
    const py = y + 0.5, xs = [];
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[j], b = poly[i];
      if ((a.y <= py && b.y > py) || (b.y <= py && a.y > py)) xs.push(a.x + ((py - a.y) * (b.x - a.x)) / (b.y - a.y));
    }
    xs.sort((u, v) => u - v);
    for (let k = 0; k + 1 < xs.length; k += 2)
      for (let x = Math.max(0, Math.ceil(xs[k] - 0.5)); x <= Math.min(width - 1, Math.floor(xs[k + 1] - 0.5)); x++) into[y * width + x] = 1;
  }
}

function labL(r, g, b) {
  const dec = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const Y = 0.2126729 * dec(r) + 0.7151522 * dec(g) + 0.072175 * dec(b);
  return 116 * (Y > 216 / 24389 ? Math.cbrt(Y) : ((24389 / 27) * Y + 16) / 116) - 16;
}

function lab(r, g, b) {
  const dec = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const R = dec(r), G = dec(g), B = dec(b);
  const X = (0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / 0.95047;
  const Y = 0.2126729 * R + 0.7151522 * G + 0.072175 * B;
  const Z = (0.0193339 * R + 0.119192 * G + 0.9503041 * B) / 1.08883;
  const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
}

/**
 * The incisal band of the drawn centrals (0.78–0.95 of their length) against their middle (0.35–0.6),
 * over the pixels the mask calls teeth: how much darker (L*) and bluer (b* falls) the drawn edge is than
 * the drawn body, less the same for the photographed teeth. 0 is the photo's own contrast.
 */
function incisalBand(png, plan, teeth, mask) {
  if (!teeth[11] || !teeth[21] || !mask) return {};
  const half = png.width / 2, k = half / plan.records.photo.widthPx, c = png.channels;
  const acc = { inc: [[0, 0, 0, 0], [0, 0, 0, 0]], body: [[0, 0, 0, 0], [0, 0, 0, 0]] };
  for (const fdi of [11, 21]) {
    const pts = teeth[fdi];
    const ys = pts.map((p) => p.y), y0 = Math.min(...ys), h = Math.max(...ys) - y0;
    const into = new Uint8Array(mask.width * mask.height);
    rasterize(pts, mask.width, mask.height, into);
    for (let i = 0; i < into.length; i++) {
      if (!into[i] || mask.data[i] !== 8) continue;
      const x = i % mask.width, y = (i / mask.width) | 0, t = (y - y0) / h;
      const band = t >= 0.78 && t <= 0.95 ? "inc" : t >= 0.35 && t <= 0.6 ? "body" : null;
      if (!band) continue;
      const px = Math.min(half - 1, Math.round(x * k)), py = Math.min(png.height - 1, Math.round(y * k));
      for (const side of [0, 1]) {
        const o = (py * png.width + px + side * half) * c;
        const v = lab(png.data[o], png.data[o + 1], png.data[o + 2]);
        const a = acc[band][side];
        a[0] += v[0]; a[1] += v[1]; a[2] += v[2]; a[3]++;
      }
    }
  }
  if (acc.inc[0][3] < 20 || acc.body[0][3] < 20) return {};
  const m = (a) => a.slice(0, 3).map((v) => v / a[3]);
  const [ib, ia, bb, ba] = [m(acc.inc[0]), m(acc.inc[1]), m(acc.body[0]), m(acc.body[1])];
  return {
    incisalDropL: (ba[0] - ia[0]) - (bb[0] - ib[0]),
    incisalDropB: (ba[2] - ia[2]) - (bb[2] - ib[2]),
    photoIncisalDropL: bb[0] - ib[0], photoIncisalDropB: bb[2] - ib[2],
  };
}

/**
 * C.4: lips always cover teeth. Of the pixels the mask calls lip within 8 % of the opening's width of
 * it, the share the design changed (by more than 12 of 255 in a channel), and the same for skin above
 * the upper lip: painted gingiva or enamel over the lip.
 */
function drawnOnLip(png, plan, mask) {
  const opening = plan.face.mouthOpening?.points;
  if (!opening || !mask) return {};
  const half = png.width / 2, k = half / plan.records.photo.widthPx, c = png.channels;
  const xs = opening.map((p) => p.x), ys = opening.map((p) => p.y);
  const pad = 0.08 * (Math.max(...xs) - Math.min(...xs));
  const x0 = Math.max(0, Math.floor(Math.min(...xs) - pad)), x1 = Math.min(mask.width - 1, Math.ceil(Math.max(...xs) + pad));
  const y0 = Math.max(0, Math.floor(Math.min(...ys) - pad)), y1 = Math.min(mask.height - 1, Math.ceil(Math.max(...ys) + pad));
  let n = 0, m = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    if (mask.data[y * mask.width + x] !== 7) continue;
    const px = Math.min(half - 1, Math.round(x * k)), py = Math.min(png.height - 1, Math.round(y * k));
    const a = (py * png.width + px) * c, b = a + half * c;
    n++;
    if (Math.max(Math.abs(png.data[a] - png.data[b]), Math.abs(png.data[a + 1] - png.data[b + 1]), Math.abs(png.data[a + 2] - png.data[b + 2])) > 12) m++;
  }
  return n ? { drawnOnLip: m / n } : {};
}

/** B.2: the share of the mask's teeth that lie inside the proposed opening. */
function teethInOpening(plan, mask) {
  const opening = plan.face.mouthOpening?.points;
  if (!opening || !mask) return {};
  const inside = new Uint8Array(mask.width * mask.height);
  rasterize(opening, mask.width, mask.height, inside);
  let n = 0, m = 0;
  for (let i = 0; i < inside.length; i++) if (mask.data[i] === 8) { n++; if (inside[i]) m++; }
  return n ? { teethInOpening: m / n } : {};
}

/** Median CIELAB L* inside the designed crowns and the opening: the photo (before) and the design (after). */
function enamelLightness(png, plan, teeth) {
  const half = png.width / 2, k = half / plan.records.photo.widthPx, H = png.height;
  const drawn = new Uint8Array(half * H), mouth = new Uint8Array(half * H);
  for (const pts of Object.values(teeth)) rasterize(pts.map((p) => ({ x: p.x * k, y: p.y * k })), half, H, drawn);
  const opening = plan.face.mouthOpening?.points;
  if (!opening) return {};
  rasterize(opening.map((p) => ({ x: p.x * k, y: p.y * k })), half, H, mouth);
  const before = [], after = [];
  const c = png.channels;
  for (let y = 0; y < H; y++) for (let x = 0; x < half; x++) {
    const i = y * half + x;
    if (!drawn[i] || !mouth[i]) continue;
    const a = (y * png.width + x) * c, b = (y * png.width + x + half) * c;
    before.push(labL(png.data[a], png.data[a + 1], png.data[a + 2]));
    after.push(labL(png.data[b], png.data[b + 1], png.data[b + 2]));
  }
  // The lit enamel: the upper half of lightness in each picture.
  const lit = (v) => { const s = v.sort((p, q) => p - q); return s.length ? s[Math.floor(s.length * 0.75)] : null; };
  return { photoTeethL: lit(before), drawnTeethL: lit(after) };
}

export function fitMetrics(comparison, plan, mask) {
  const teeth = designedOutlines(plan);
  const box = (pts) => ({ x0: Math.min(...pts.map((p) => p.x)), x1: Math.max(...pts.map((p) => p.x)), y0: Math.min(...pts.map((p) => p.y)), y1: Math.max(...pts.map((p) => p.y)) });
  const b = Object.fromEntries(Object.entries(teeth).map(([k, v]) => [k, box(v)]));
  const summary = { ...contralateralPairMetrics(plan) };
  if (b[11] && b[21] && b[12] && b[22]) {
    const w = (k) => b[k].x1 - b[k].x0, h = (k) => b[k].y1 - b[k].y0;
    summary.lateralToCentral = (w(12) + w(22)) / (w(11) + w(21));
    summary.centralWidthToLength = (w(11) + w(21)) / (h(11) + h(21));
  }
  if (comparison) Object.assign(summary, enamelLightness(comparison, plan, teeth));
  if (!mask) return { summary };
  Object.assign(summary, teethInOpening(plan, mask));
  if (comparison) Object.assign(summary, incisalBand(comparison, plan, teeth, mask), drawnOnLip(comparison, plan, mask));
  const f = maskFrame(mask);
  const ub = f && upperBand(f);
  if (!f || !ub) return { summary };
  const mm = f.mmPerPx;
  // Incisal edge of the centrals: in the mask, the bottom of the upper run over the middle 28 %.
  const central = [...ub.band.entries()].filter(([k]) => Math.abs(k - ub.mid) <= ub.width * 0.14);
  const truthIncisal = median(central.map(([, v]) => v.bot));
  const gapShare = central.filter(([, v]) => v.gap).length / Math.max(1, central.length);
  const faceMax = (pts) => Math.max(...pts.map((p) => f.toFace(p).y));
  if (teeth[11] && teeth[21]) {
    const design = (faceMax(teeth[11]) + faceMax(teeth[21])) / 2;
    summary.incisalErrMm = Math.abs(design - truthIncisal) * mm;
    summary.incisalSignedMm = (design - truthIncisal) * mm;
    summary.unambiguous = gapShare >= 0.6 ? 1 : 0;
    // The contact between the two centrals against the centre of the visible teeth.
    const seam = (Math.max(...teeth[11].map((p) => f.toFace(p).x)) + Math.min(...teeth[21].map((p) => f.toFace(p).x))) / 2;
    summary.seamErrMm = Math.abs(seam - ub.mid) * mm;
  }
  const row = [13, 12, 11, 21, 22, 23].filter((k) => teeth[k]);
  if (row.length === 6) {
    const xs = row.flatMap((k) => teeth[k].map((p) => f.toFace(p).x));
    const span = Math.max(...xs) - Math.min(...xs);
    summary.widthRelErr = Math.abs(span - ub.width) / ub.width;
    summary.widthSigned = (span - ub.width) / ub.width;
  }
  // Pixels: designed crowns inside the opening drawn over something that is not a tooth,
  // and the upper teeth of the mask inside the row that the design leaves showing.
  const { width, height, data } = f;
  const drawn = new Uint8Array(width * height);
  for (const pts of Object.values(teeth)) rasterize(pts, width, height, drawn);
  const mouth = new Uint8Array(width * height);
  const opening = plan.face.mouthOpening?.points;
  if (opening) rasterize(opening, width, height, mouth);
  let inMouth = 0, onTeeth = 0, teethInRow = 0, teethCovered = 0;
  const rowBox = row.length ? row.map((k) => b[k]).reduce((a, c) => ({ x0: Math.min(a.x0, c.x0), x1: Math.max(a.x1, c.x1) })) : null;
  for (let i = 0; i < drawn.length; i++) {
    if (!mouth[i]) continue;
    if (drawn[i]) { inMouth++; if (data[i] === 8) onTeeth++; }
    const x = i % width;
    if (data[i] === 8 && rowBox && x >= rowBox.x0 && x <= rowBox.x1) {
      const q = f.toFace({ x, y: (i / width) | 0 });
      const col = ub.band.get(Math.round(q.x));
      if (col && q.y <= col.bot + 0.5) { teethInRow++; if (drawn[i]) teethCovered++; }
    }
  }
  summary.drawnOnTeeth = inMouth ? onTeeth / inMouth : null;
  summary.upperTeethCovered = teethInRow ? teethCovered / teethInRow : null;
  return { summary };
}

/**
 * Against marks made by eye on the photo (a `--truth=` file outside the
 * repository): the lower edge of the upper centrals and their contact, in
 * photo pixels. Millimetres use 63 mm between the pupils.
 */
export function truthMetrics(plan, mark) {
  const teeth = designedOutlines(plan);
  const eyes = plan.face.lines.interpupillary?.points;
  if (!teeth[11] || !teeth[21] || !eyes || !mark) return {};
  const mm = 63 / Math.hypot(eyes[1].x - eyes[0].x, eyes[1].y - eyes[0].y);
  const edge = (pts) => Math.max(...pts.map((p) => p.y));
  const out = { incisalVsMarkMm: ((edge(teeth[11]) + edge(teeth[21])) / 2 - mark.incisalY) * mm };
  if (mark.seamX != null) {
    const seam = (Math.max(...teeth[11].map((p) => p.x)) + Math.min(...teeth[21].map((p) => p.x))) / 2;
    out.seamVsMarkMm = (seam - mark.seamX) * mm;
  }
  return out;
}
