/**
 * The numbers of ACCEPTANCE "The panel", sections A–C, for `pnpm panel:fit`.
 *
 * Ported from the first panel harness (`scripts/panel.mjs`), which drove the
 * page through a single photo input and read the design from the browser's
 * storage; the estimators are the same, the plan now comes from the saved
 * work file. Section by section:
 *
 * - A.1 time from the photo to the proposal (the person's presses excluded),
 *   A.3 page and console errors (counted by the runner).
 * - B.1 a face found; B.2 teeth of the mask inside the proposed mouth opening
 *   and the opening's area against teeth plus the dark between the lips;
 *   B.3 the midline against the middle of the visible teeth; B.4 / B.5 come
 *   from `fitMetrics.mjs`; B.6 the same numbers on the photo turned 15°.
 * - C.1 the after picture equals the photo outside the opening dilated by
 *   3 px; C.2 luminance and hue of the drawn enamel against the teeth of the
 *   mask; C.3 the feathered edge; C.4 no drawn pixel on the lips.
 *
 * EasyPortrait masks: class 5 / 6 eyes, 7 lips, 8 teeth. 63 mm between the
 * pupils gives millimetres.
 */
import { curveThrough, sampleCurve } from "../src/scene/geometry.ts";
import { anteriorRowBands } from "./rowBands.mjs";

const IPD_MM = 63;

function invert3(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) throw new Error("Singular 3x3 matrix");
  return [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d].map((v) => v / det);
}
function multiply3(a, b) {
  const out = new Array(9).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return out;
}
function apply3(m, p) {
  const w = m[6] * p.x + m[7] * p.y + m[8];
  return { x: (m[0] * p.x + m[1] * p.y + m[2]) / w, y: (m[3] * p.x + m[4] * p.y + m[5]) / w };
}

export function rasterizePolygon(poly, width, height) {
  const mask = new Uint8Array(width * height);
  if (poly.length < 3) return mask;
  let minY = height, maxY = -1;
  for (const p of poly) { if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y; }
  const xs = [];
  for (let y = Math.max(0, Math.floor(minY)); y <= Math.min(height - 1, Math.ceil(maxY)); y++) {
    const py = y + 0.5;
    xs.length = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[j], b = poly[i];
      if ((a.y <= py && b.y > py) || (b.y <= py && a.y > py)) xs.push(a.x + ((py - a.y) * (b.x - a.x)) / (b.y - a.y));
    }
    xs.sort((u, v) => u - v);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const x1 = Math.min(width - 1, Math.floor(xs[k + 1] - 0.5));
      for (let x = Math.max(0, Math.ceil(xs[k] - 0.5)); x <= x1; x++) mask[y * width + x] = 1;
    }
  }
  return mask;
}

function dilate(mask, width, height, radius) {
  const offsets = [];
  for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) if (dx * dx + dy * dy <= radius * radius) offsets.push([dx, dy]);
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (!mask[y * width + x]) continue;
    for (const [dx, dy] of offsets) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && nx < width && ny >= 0 && ny < height) out[ny * width + nx] = 1;
    }
  }
  return out;
}

export function median(values) {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : 0.5 * (v[m - 1] + v[m]);
}
export function percentile(values, p) {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  return v.length ? v[Math.min(v.length - 1, Math.max(0, Math.floor(p * (v.length - 1))))] : null;
}
const rate = (values, ok) => { const v = values.filter((x) => x !== null && x !== undefined && !Number.isNaN(x)); return v.length ? v.filter(ok).length / v.length : null; };
const max = (values) => { const v = values.filter(Number.isFinite); return v.length ? Math.max(...v) : null; };

function hueDeg(r, g, b) {
  const hi = Math.max(r, g, b), lo = Math.min(r, g, b), d = hi - lo;
  if (d < 1e-6) return 0;
  let h = hi === r ? ((g - b) / d) % 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
}
function circularMean(angles) {
  if (!angles.length) return null;
  let sx = 0, sy = 0;
  for (const a of angles) { sx += Math.cos((a * Math.PI) / 180); sy += Math.sin((a * Math.PI) / 180); }
  const d = (Math.atan2(sy, sx) * 180) / Math.PI;
  return d < 0 ? d + 360 : d;
}
function circularDiff(a, b) { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; }

/** Lines, mouth opening and teeth of a saved plan in upright photo pixels; `detected` when the face was found. */
export function uprightGeometry(plan) {
  const up = plan.frames["upright<-photo"];
  const faceFromPhoto = plan.frames["face<-photo"];
  const upFromFace = faceFromPhoto ? multiply3(up, invert3(faceFromPhoto)) : null;
  const lines = {};
  for (const [key, line] of Object.entries(plan.face?.lines ?? {})) if (line) lines[key] = { origin: line.origin, points: line.points.map((p) => apply3(up, p)) };
  const m = plan.face?.mouthOpening;
  const mouthOpening = m ? { origin: m.origin, points: m.points.map((p) => apply3(up, p)) } : null;
  const teeth = {};
  for (const [fdi, tooth] of Object.entries(plan.teeth ?? {})) {
    if (!tooth?.outline2d?.points) continue;
    if (plan.treatmentFdis && !plan.treatmentFdis.includes(Number(fdi))) continue;
    teeth[Number(fdi)] = { state: tooth.state, points: upFromFace ? tooth.outline2d.points.map((p) => apply3(upFromFace, p)) : tooth.outline2d.points };
  }
  const detected = mouthOpening?.origin === "detected" && lines.interpupillary?.origin === "detected" && lines.midline?.origin === "detected";
  return { detected, lines, mouthOpening, teeth };
}

/** What the mask says: the face frame, teeth area, teeth plus the dark between the lips, the visible upper row. */
export function maskTruth(maskPng, detectedEyes) {
  const { width, height, data } = maskPng;
  let c5 = [0, 0, 0], c6 = [0, 0, 0], teethCount = 0;
  let mMinX = width, mMaxX = -1, mMinY = height, mMaxY = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const k = data[y * width + x];
    if (k === 5) { c5[0]++; c5[1] += x; c5[2] += y; }
    else if (k === 6) { c6[0]++; c6[1] += x; c6[2] += y; }
    else if (k === 7 || k === 8) {
      if (k === 8) teethCount++;
      if (x < mMinX) mMinX = x; if (x > mMaxX) mMaxX = x;
      if (y < mMinY) mMinY = y; if (y > mMaxY) mMaxY = y;
    }
  }
  let eyeA = null, eyeB = null;
  if (c5[0] > 20 && c6[0] > 20) {
    const e5 = { x: c5[1] / c5[0], y: c5[2] / c5[0] }, e6 = { x: c6[1] / c6[0], y: c6[2] / c6[0] };
    [eyeA, eyeB] = e5.x <= e6.x ? [e5, e6] : [e6, e5];
  } else if (detectedEyes?.length >= 2) {
    const [a, b] = detectedEyes;
    [eyeA, eyeB] = a.x <= b.x ? [a, b] : [b, a];
  }
  const ipdPx = eyeA && eyeB ? Math.hypot(eyeB.x - eyeA.x, eyeB.y - eyeA.y) : 0;
  const mmPerPx = ipdPx > 10 ? IPD_MM / ipdPx : null;
  const hx = ipdPx > 10 ? { x: (eyeB.x - eyeA.x) / ipdPx, y: (eyeB.y - eyeA.y) / ipdPx } : { x: 1, y: 0 };
  const hy = { x: -hx.y, y: hx.x };
  const origin = { x: 0.5 * (mMinX + mMaxX), y: 0.5 * (mMinY + mMaxY) };
  const toFace = (x, y) => { const dx = x - origin.x, dy = y - origin.y; return { x: dx * hx.x + dy * hx.y, y: dx * hy.x + dy * hy.y }; };

  // Teeth and the dark enclosed by lips and teeth: flood from the border of the mouth box, stopping at 7 and 8,
  // plus the non-lip pixels between the outermost lip or teeth pixels of each row (lips parted at a corner leak).
  const pad = 2;
  const bx0 = Math.max(0, mMinX - pad), by0 = Math.max(0, mMinY - pad);
  const bw = Math.min(width - 1, mMaxX + pad) - bx0 + 1, bh = Math.min(height - 1, mMaxY + pad) - by0 + 1;
  let teethPlusDarkArea = 0;
  if (bw > 0 && bh > 0) {
    const outside = new Uint8Array(bw * bh), queue = new Int32Array(bw * bh);
    let qh = 0, qt = 0;
    const push = (lx, ly) => {
      const i = ly * bw + lx;
      if (outside[i]) return;
      const k = data[(by0 + ly) * width + bx0 + lx];
      if (k === 7 || k === 8) return;
      outside[i] = 1; queue[qt++] = i;
    };
    for (let lx = 0; lx < bw; lx++) { push(lx, 0); push(lx, bh - 1); }
    for (let ly = 0; ly < bh; ly++) { push(0, ly); push(bw - 1, ly); }
    while (qh < qt) {
      const c = queue[qh++], lx = c % bw, ly = (c - lx) / bw;
      if (lx > 0) push(lx - 1, ly); if (lx + 1 < bw) push(lx + 1, ly);
      if (ly > 0) push(lx, ly - 1); if (ly + 1 < bh) push(lx, ly + 1);
    }
    for (let ly = 0; ly < bh; ly++) {
      let left = -1, right = -1;
      for (let lx = 0; lx < bw; lx++) { const k = data[(by0 + ly) * width + bx0 + lx]; if (k === 7 || k === 8) { if (left < 0) left = lx; right = lx; } }
      for (let lx = 0; lx < bw; lx++) {
        const k = data[(by0 + ly) * width + bx0 + lx];
        if (k === 8 || (!outside[ly * bw + lx] && k !== 7) || (left >= 0 && lx > left && lx < right && k !== 7 && k !== 2)) teethPlusDarkArea++;
      }
    }
  }

  // The visible upper row per face column: from the top of the teeth down to the first gap.
  const cols = new Map();
  for (let y = Math.max(0, mMinY); y <= mMaxY; y++) for (let x = Math.max(0, mMinX); x <= mMaxX; x++) {
    if (data[y * width + x] !== 8) continue;
    const f = toFace(x, y), k = Math.round(f.x);
    let arr = cols.get(k); if (!arr) cols.set(k, (arr = [])); arr.push(f.y);
  }
  const keys = [...cols.keys()].sort((a, b) => a - b);
  const band = new Map();
  for (const k of keys) {
    const ys = cols.get(k).sort((a, b) => a - b);
    let bot = ys[0];
    for (let i = 1; i < ys.length && ys[i] - ys[i - 1] <= 2.2; i++) bot = ys[i];
    band.set(k, { top: ys[0], bot });
  }
  const lo = keys[0] ?? 0, hi = keys.at(-1) ?? 0;
  const teethWidthPx = Math.max(1, hi - lo), teethMidFx = 0.5 * (lo + hi);
  const central = keys.filter((k) => Math.abs(k - teethMidFx) <= teethWidthPx * 0.14).map((k) => band.get(k));
  return {
    teethCount, teethPlusDarkArea, mmPerPx, toFace, teethWidthPx, teethMidFx,
    teethMidFy: median(central.map((c) => 0.5 * (c.top + c.bot))) ?? 0,
    upperIncisalFy: median(central.map((c) => c.bot)) ?? median([...band.values()].map((c) => c.bot)) ?? 0,
  };
}

/** B.2, B.3 (and the B.4 / B.5 positions B.6 compares) of one photo against its mask. */
export function sectionB(geom, truth, maskPng) {
  if (!geom.detected || !geom.mouthOpening) return { detected: false };
  const { width, height, data } = maskPng;
  const mouth = sampleCurve(curveThrough(geom.mouthOpening.points, true), 12);
  const inside = rasterizePolygon(mouth, width, height);
  let mouthArea = 0, teethInMouth = 0;
  for (let i = 0; i < inside.length; i++) if (inside[i]) { mouthArea++; if (data[i] === 8) teethInMouth++; }
  const mm = truth.mmPerPx;
  let midFx = null, midlineErrMm = null;
  const mid = geom.lines.midline?.points;
  if (mid?.length >= 2 && mm) {
    const a = truth.toFace(mid[0].x, mid[0].y), b = truth.toFace(mid.at(-1).x, mid.at(-1).y);
    const dy = b.y - a.y;
    midFx = Math.abs(dy) > 1e-6 ? a.x + ((truth.teethMidFy - a.y) / dy) * (b.x - a.x) : 0.5 * (a.x + b.x);
    midlineErrMm = Math.abs(midFx - truth.teethMidFx) * mm;
  }
  let incisalFy = null;
  if (geom.teeth[11] && geom.teeth[21]) {
    const low = (t) => Math.max(...t.points.map((p) => truth.toFace(p.x, p.y).y));
    incisalFy = 0.5 * (low(geom.teeth[11]) + low(geom.teeth[21]));
  }
  let rowWidthPx = null;
  if ([13, 12, 11, 21, 22, 23].every((k) => geom.teeth[k])) {
    const xs = [13, 12, 11, 21, 22, 23].flatMap((k) => geom.teeth[k].points.map((p) => truth.toFace(p.x, p.y).x));
    rowWidthPx = Math.max(...xs) - Math.min(...xs);
  }
  let cx = 0, cy = 0;
  for (const p of mouth) { const f = truth.toFace(p.x, p.y); cx += f.x; cy += f.y; }
  return {
    detected: true,
    teethRecall: truth.teethCount ? teethInMouth / truth.teethCount : 0,
    areaRatio: truth.teethPlusDarkArea ? mouthArea / truth.teethPlusDarkArea : null,
    midlineErrMm,
    mouthArea, teethInMouth, midFx, incisalFy, rowWidthPx,
    mouthCentre: { x: cx / mouth.length, y: cy / mouth.length },
  };
}

/** C.1–C.4 (and the row fill A1 / A2 of the first harness) on the downloaded before | after picture. */
export function sectionC(png, geom, maskPng, photoW, photoH) {
  const halfW = png.width >> 1, h = png.height, ch = png.channels;
  const sx = halfW / photoW, sy = h / photoH;
  const scaled = (pts, n) => sampleCurve(curveThrough(pts, true), n).map((p) => ({ x: p.x * sx, y: p.y * sy }));
  const mouthMask = rasterizePolygon(scaled(geom.mouthOpening.points, 12), halfW, h);
  const near = dilate(mouthMask, halfW, h, 3);
  const teethUnion = new Uint8Array(halfW * h);
  for (const tooth of Object.values(geom.teeth)) {
    if (tooth.state === "kept") continue;
    const m = rasterizePolygon(scaled(tooth.points, 8), halfW, h);
    for (let i = 0; i < m.length; i++) if (m[i]) teethUnion[i] = 1;
  }
  let outsideDiffPx = 0, lipOverlapPx = 0;
  const origL = [], origH = [], drawnL = [], drawnH = [];
  const diff = new Float32Array(halfW * h);
  const maskData = maskPng?.data, mw = maskPng?.width ?? 0, mh = maskPng?.height ?? 0;
  for (let y = 0; y < h; y++) {
    const my = maskPng ? Math.min(mh - 1, Math.floor((y + 0.5) / sy)) : 0;
    for (let x = 0; x < halfW; x++) {
      const ob = (y * png.width + x) * ch, oa = (y * png.width + halfW + x) * ch;
      const rB = png.data[ob], gB = png.data[ob + 1], bB = png.data[ob + 2];
      const rA = png.data[oa], gA = png.data[oa + 1], bA = png.data[oa + 2];
      const d = Math.max(Math.abs(rA - rB), Math.abs(gA - gB), Math.abs(bA - bB));
      const i = y * halfW + x;
      diff[i] = d;
      if (d > 0) {
        if (!near[i]) outsideDiffPx++;
        if (teethUnion[i] && mouthMask[i]) {
          drawnL.push((0.2126 * rA + 0.7152 * gA + 0.0722 * bA) / 255);
          drawnH.push(hueDeg(rA / 255, gA / 255, bA / 255));
        }
      }
      if (maskPng) {
        const k = maskData[my * mw + Math.min(mw - 1, Math.floor((x + 0.5) / sx))];
        if (k === 7 && d > 0) lipOverlapPx++;
        if (k === 8) { origL.push((0.2126 * rB + 0.7152 * gB + 0.0722 * bB) / 255); origH.push(hueDeg(rB / 255, gB / 255, bB / 255)); }
      }
    }
  }
  // C.3: no column of the difference image steps by more than 40 % of the local contrast within 2 px of the mouth edge.
  let maxEdgeStepRatio = 0, edgeStepViolations = 0;
  for (let x = 0; x < halfW; x++) {
    let top = -1, bot = -1, colMax = 0;
    for (let y = 0; y < h; y++) {
      const i = y * halfW + x;
      if (mouthMask[i]) { if (top < 0) top = y; bot = y; }
      if (diff[i] > colMax) colMax = diff[i];
    }
    if (top < 0 || colMax < 20) continue;
    let worst = 0;
    for (const { edge, y0, y1 } of [{ edge: top, y0: Math.max(0, top - 2), y1: Math.min(h - 3, top + 1) }, { edge: bot, y0: Math.max(0, bot - 3), y1: Math.min(h - 3, bot) }]) {
      let contrast = 0;
      for (let yy = Math.max(0, edge - 14); yy <= Math.min(h - 1, edge + 14); yy++) contrast = Math.max(contrast, diff[yy * halfW + x]);
      if (contrast < 20) continue;
      for (let y = y0; y <= y1; y++) worst = Math.max(worst, Math.abs(diff[(y + 2) * halfW + x] - diff[y * halfW + x]) / contrast);
    }
    maxEdgeStepRatio = Math.max(maxEdgeStepRatio, worst);
    if (worst > 0.4) edgeStepViolations++;
  }
  const oL = median(origL), dL = median(drawnL);
  const oH = circularMean(origH), dH = circularMean(drawnH);
  // Row 13–23 (first harness, A1 / A2): no black between the gingival line and the edge; dark between crowns ≤ 2 %.
  let gumToothFill = null, interproxDark = null;
  const row = [13, 12, 11, 21, 22, 23];
  if (row.every((k) => geom.teeth[k]?.points?.length >= 3)) {
    const bands = anteriorRowBands(row.map((k) => geom.teeth[k].points.map((p) => ({ x: p.x * sx, y: p.y * sy }))));
    const rowMask = rasterizePolygon(bands.row, halfW, h);
    const gaps = new Uint8Array(halfW * h);
    for (const quad of bands.contacts) { const q = rasterizePolygon(quad, halfW, h); for (let i = 0; i < q.length; i++) if (q[i]) gaps[i] = 1; }
    const ref = oL ?? dL;
    const dark = ref ? Math.min(0.24, Math.max(0.12, ref * 0.38)) : 0.22;
    let area = 0, darkPx = 0, gapDark = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < halfW; x++) {
      const i = y * halfW + x;
      if (!mouthMask[i] || !rowMask[i]) continue;
      area++;
      const o = (y * png.width + halfW + x) * ch;
      if ((0.2126 * png.data[o] + 0.7152 * png.data[o + 1] + 0.0722 * png.data[o + 2]) / 255 < dark) { darkPx++; if (gaps[i]) gapDark++; }
    }
    if (area) { gumToothFill = (area - darkPx) / area; interproxDark = gapDark / area; }
  }
  return {
    outsideDiffPx,
    lumRatio: oL && dL ? dL / oL : null,
    hueDiffDeg: oH !== null && dH !== null ? circularDiff(oH, dH) : null,
    maxEdgeStepRatio, edgeStepViolations, lipOverlapPx: maskPng ? lipOverlapPx : null,
    gumToothFill, interproxDark,
  };
}

/** The photo turned by `angleDeg` about its centre on a dark ground, as PNG bytes, drawn by the browser. */
export async function rotatePhoto(page, bytes, mimeType, angleDeg) {
  const r = await page.evaluate(async ({ b64, mimeType, angleDeg }) => {
    const bmp = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: mimeType }));
    const rad = (angleDeg * Math.PI) / 180, c = Math.cos(rad), s = Math.sin(rad);
    const outW = Math.ceil(Math.abs(bmp.width * c) + Math.abs(bmp.height * s)), outH = Math.ceil(Math.abs(bmp.width * s) + Math.abs(bmp.height * c));
    const canvas = document.createElement("canvas");
    canvas.width = outW; canvas.height = outH;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#181416"; ctx.fillRect(0, 0, outW, outH);
    ctx.translate(outW / 2, outH / 2); ctx.rotate(rad); ctx.drawImage(bmp, -bmp.width / 2, -bmp.height / 2);
    const out = new Uint8Array(await (await new Promise((res) => canvas.toBlob(res, "image/png"))).arrayBuffer());
    let bin = "";
    for (let i = 0; i < out.length; i += 0x8000) bin += String.fromCharCode(...out.subarray(i, i + 0x8000));
    return { w: bmp.width, h: bmp.height, outW, outH, b64: btoa(bin) };
  }, { b64: Buffer.from(bytes).toString("base64"), mimeType, angleDeg });
  return { buffer: Buffer.from(r.b64, "base64"), origW: r.w, origH: r.h, rotW: r.outW, rotH: r.outH, angleDeg };
}

/** A turned photo's geometry put back on the photo as it was. */
export function unrotateGeometry(geom, rot) {
  const rad = (-rot.angleDeg * Math.PI) / 180, c = Math.cos(rad), s = Math.sin(rad);
  const back = (p) => { const dx = p.x - rot.rotW / 2, dy = p.y - rot.rotH / 2; return { x: dx * c - dy * s + rot.origW / 2, y: dx * s + dy * c + rot.origH / 2 }; };
  return {
    detected: geom.detected,
    lines: Object.fromEntries(Object.entries(geom.lines).map(([k, l]) => [k, { origin: l.origin, points: l.points.map(back) }])),
    mouthOpening: geom.mouthOpening && { origin: geom.mouthOpening.origin, points: geom.mouthOpening.points.map(back) },
    teeth: Object.fromEntries(Object.entries(geom.teeth).map(([k, t]) => [k, { ...t, points: t.points.map(back) }])),
  };
}

/** B.6: how far the proposal moved, in mm, between the photo and the photo turned (both read on the first's mask). */
export function rollShift(base, turned, truth) {
  const mm = truth.mmPerPx;
  const keys = ["midFx", "incisalFy", "rowWidthPx"];
  if (!turned.detected || !(mm > 0) || keys.some((k) => !Number.isFinite(base[k]) || !Number.isFinite(turned[k]))) return { detected: false };
  const heightScale = mm / truth.teethWidthPx;
  const shifts = {
    mouthShiftMm: Math.hypot(turned.mouthCentre.x - base.mouthCentre.x, turned.mouthCentre.y - base.mouthCentre.y) * mm,
    openingHeightShiftMm: Math.abs(turned.mouthArea - base.mouthArea) * heightScale,
    coverageHeightShiftMm: Math.abs(turned.teethInMouth - base.teethInMouth) * heightScale,
    midlineShiftMm: Math.abs(turned.midFx - base.midFx) * mm,
    incisalShiftMm: Math.abs(turned.incisalFy - base.incisalFy) * mm,
    widthShiftMm: Math.abs(turned.rowWidthPx - base.rowWidthPx) * mm,
  };
  return { detected: true, ...shifts, maxShiftMm: Math.max(...Object.values(shifts)) };
}

/** The section numbers of a run, with the ACCEPTANCE targets beside them. */
export function summarizeSections(results, rolls) {
  const ok = results.filter((r) => !r.error);
  const B = ok.map((r) => r.B).filter(Boolean), Bd = B.filter((b) => b.detected), C = ok.map((r) => r.C).filter(Boolean);
  const out = {
    A: {
      a1_proposalMsMedian: median(ok.map((r) => r.proposalMs)), a1_proposalMsP90: percentile(ok.map((r) => r.proposalMs), 0.9), a1_targetMs: 5000,
    },
    B: {
      b1_faceFoundRate: ok.length ? ok.filter((r) => r.faceFound).length / ok.length : null, b1_target: 0.95,
    },
    C: {},
  };
  if (B.length) Object.assign(out.B, {
    withMask: B.length,
    b2_teethRecallMedian: median(Bd.map((b) => b.teethRecall)), b2_teethRecallP10: percentile(Bd.map((b) => b.teethRecall), 0.1), b2_recallTarget: 0.95,
    b2_areaRatioMedian: median(Bd.map((b) => b.areaRatio)), b2_areaRatioP90: percentile(Bd.map((b) => b.areaRatio), 0.9), b2_areaRatioTarget: 2.2,
    b3_midlineWithin1mmRate: rate(Bd.map((b) => b.midlineErrMm), (e) => e <= 1), b3_midlineErrMedianMm: median(Bd.map((b) => b.midlineErrMm)), b3_target: 0.8,
  });
  if (rolls?.length) {
    const d = rolls.filter((r) => r.detected);
    out.B.b6_headRoll15 = {
      tested: rolls.length, detected: d.length,
      within0_5mmRate: rolls.filter((r) => r.detected && r.maxShiftMm <= 0.5).length / rolls.length,
      medianMaxShiftMm: median(d.map((r) => r.maxShiftMm)), p90MaxShiftMm: percentile(d.map((r) => r.maxShiftMm), 0.9),
      maxMidlineShiftMm: max(d.map((r) => r.midlineShiftMm)), maxIncisalShiftMm: max(d.map((r) => r.incisalShiftMm)), maxWidthShiftMm: max(d.map((r) => r.widthShiftMm)),
    };
  }
  if (C.length) Object.assign(out.C, {
    checked: C.length,
    c1_zeroOutsideRate: C.filter((c) => c.outsideDiffPx === 0).length / C.length, c1_maxOutsidePx: max(C.map((c) => c.outsideDiffPx)),
    c2_lumRatioMedian: median(C.map((c) => c.lumRatio)), c2_lumRatioInRangeRate: rate(C.map((c) => c.lumRatio), (r) => r >= 0.85 && r <= 1.25),
    c2_hueDiffMedianDeg: median(C.map((c) => c.hueDiffDeg)), c2_hueWithin12DegRate: rate(C.map((c) => c.hueDiffDeg), (d) => d <= 12),
    c3_zeroStepViolationRate: C.filter((c) => c.edgeStepViolations === 0).length / C.length, c3_maxEdgeStepMedian: median(C.map((c) => c.maxEdgeStepRatio)),
    c4_zeroLipOverlapRate: rate(C.map((c) => c.lipOverlapPx), (n) => n === 0), c4_lipOverlapMaxPx: max(C.map((c) => c.lipOverlapPx)),
    rowFillMedian: median(C.map((c) => c.gumToothFill)), rowGapDarkMedian: median(C.map((c) => c.interproxDark)),
  });
  return out;
}
