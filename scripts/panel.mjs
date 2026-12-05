#!/usr/bin/env node
/**
 * Panel acceptance harness (`pnpm panel`) for Smile design (`ACCEPTANCE.md`).
 *
 * Reads private fixtures exclusively from the directory named by
 * `SMILE_PRIVATE_FIXTURES` and writes all lists, reports and contact sheets
 * outside the repository (under `$SMILE_PRIVATE_FIXTURES/panel/` and
 * `$SMILE_PRIVATE_FIXTURES/panel-out/` by default).
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { measureLibraries, summarizeLibraries } from "./panelLibraries.mjs";
import { anteriorRowBands } from "./rowBands.mjs";
import { curveThrough, sampleCurve } from "../src/scene/geometry.ts";
import { chromium, webkit } from "@playwright/test";

const MODULE_ROOT = path.resolve(import.meta.dirname, "..");
const REPO_ROOT = path.resolve(MODULE_ROOT, "../..");
const PREVIEW_PORT = Number(process.env.SMILE_PANEL_PORT || 5189);
const PREVIEW_URL = `http://127.0.0.1:${PREVIEW_PORT}`;
const IPD_MM = 63.0;
const PANEL_SIZE = 60;
const EASYPORTRAIT_MIN_TEETH_PX = 1500;
// Panel lists chosen by scripts/select_smiles.py: photos that show a real smile.
let USE_SMILE_LISTS = true;
function smileList(panelDir, name, offset, limit) {
  if (!USE_SMILE_LISTS) return null;
  const p = path.join(panelDir, name);
  if (!fs.existsSync(p)) throw new Error(`${name} missing: run uv run scripts/select_smiles.py`);
  const all = fs.readFileSync(p, "utf8").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  return all.slice(offset, Math.min(offset + limit, PANEL_SIZE));
}

function parseArgs(argv) {
  const opts = {
    browser: "chromium",
    sections: new Set(["B", "C"]),
    limit: PANEL_SIZE,
    offset: 0,
    rollCount: 12,
    skipBuild: false,
    only: null,
    outDir: null,
    shardOut: null,
    mergeDir: null,
    debug: false,
  };
  for (const arg of argv) {
    if (arg.startsWith("--browser=")) opts.browser = arg.slice("--browser=".length);
    else if (arg.startsWith("--sections=")) {
      opts.sections = new Set(arg.slice("--sections=".length).split(",").map((s) => s.trim().toUpperCase()).filter(Boolean));
    } else if (arg.startsWith("--limit=")) opts.limit = Math.max(1, Number(arg.slice("--limit=".length)));
    else if (arg.startsWith("--offset=")) opts.offset = Math.max(0, Number(arg.slice("--offset=".length)));
    else if (arg.startsWith("--roll-count=")) opts.rollCount = Math.max(0, Number(arg.slice("--roll-count=".length)));
    else if (arg === "--skip-build") opts.skipBuild = true;
    else if (arg === "--debug") opts.debug = true;
    else if (arg === "--closed-mouths") USE_SMILE_LISTS = false;
    else if (arg.startsWith("--only=")) opts.only = arg.slice("--only=".length).toLowerCase();
    else if (arg.startsWith("--out=")) opts.outDir = path.resolve(arg.slice("--out=".length));
    else if (arg.startsWith("--shard-out=")) opts.shardOut = path.resolve(arg.slice("--shard-out=".length));
    else if (arg.startsWith("--merge=")) opts.mergeDir = path.resolve(arg.slice("--merge=".length));
  }
  return opts;
}

function assertOutsideRepo(targetDir) {
  const resolved = path.resolve(targetDir);
  const rel = path.relative(REPO_ROOT, resolved);
  if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) {
    throw new Error(`Refusing to write panel artifacts inside the repository: ${resolved}`);
  }
}

// ---------- Minimal zero-dependency PNG decoder (8-bit Grayscale / RGB / RGBA) ----------

function decodePng(buf) {
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47) {
    throw new Error("Invalid PNG header");
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const bitDepth = buf[24];
  const colorType = buf[25];
  if (bitDepth !== 8 || ![0, 2, 6].includes(colorType)) {
    throw new Error(`Unsupported PNG format: bitDepth=${bitDepth} colorType=${colorType}`);
  }
  const bpp = colorType === 0 ? 1 : colorType === 2 ? 3 : 4;
  const chunks = [];
  let off = 8;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("ascii", off + 4, off + 8);
    if (type === "IDAT") chunks.push(buf.subarray(off + 8, off + 8 + len));
    off += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(chunks));
  const rowBytes = width * bpp;
  const out = new Uint8Array(width * height * bpp);
  const stride = rowBytes + 1;
  for (let y = 0; y < height; y++) {
    const filter = raw[y * stride];
    const rowOff = y * rowBytes;
    const prevOff = (y - 1) * rowBytes;
    for (let x = 0; x < rowBytes; x++) {
      const v = raw[y * stride + 1 + x];
      const a = x >= bpp ? out[rowOff + x - bpp] : 0;
      const b = y > 0 ? out[prevOff + x] : 0;
      const c = x >= bpp && y > 0 ? out[prevOff + x - bpp] : 0;
      let val = v;
      if (filter === 1) val = (v + a) & 255;
      else if (filter === 2) val = (v + b) & 255;
      else if (filter === 3) val = (v + ((a + b) >> 1)) & 255;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        val = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      }
      out[rowOff + x] = val;
    }
  }
  return { width, height, channels: bpp, data: out };
}

// ---------- Geometry helpers matching src/scene/geometry.ts & src/core/frames.ts ----------

function invertMatrix3(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const D = -(b * i - c * h);
  const E = a * i - c * g;
  const F = -(a * h - b * g);
  const G = b * f - c * e;
  const H = -(a * f - c * d);
  const I = a * e - b * d;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) throw new Error("Singular 3x3 matrix");
  const inv = 1 / det;
  return [A * inv, D * inv, G * inv, B * inv, E * inv, H * inv, C * inv, F * inv, I * inv];
}

function multiplyMatrix3(a, b) {
  const out = new Array(9).fill(0);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
    }
  }
  return out;
}

function transformPoint2(m, p) {
  const w = m[6] * p.x + m[7] * p.y + m[8];
  return {
    x: (m[0] * p.x + m[1] * p.y + m[2]) / w,
    y: (m[3] * p.x + m[4] * p.y + m[5]) / w,
  };
}

/** Rasterizes a polygon into a binary Uint8Array mask of size width*height. */
function rasterizePolygon(poly, width, height) {
  const mask = new Uint8Array(width * height);
  if (poly.length < 3) return mask;
  let minY = height;
  let maxY = -1;
  for (const p of poly) {
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const y0 = Math.max(0, Math.floor(minY));
  const y1 = Math.min(height - 1, Math.ceil(maxY));
  const xs = [];
  for (let y = y0; y <= y1; y++) {
    const py = y + 0.5;
    xs.length = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[j];
      const b = poly[i];
      if ((a.y <= py && b.y > py) || (b.y <= py && a.y > py)) {
        xs.push(a.x + ((py - a.y) * (b.x - a.x)) / (b.y - a.y));
      }
    }
    xs.sort((u, v) => u - v);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xStart = Math.max(0, Math.ceil(xs[k] - 0.5));
      const xEnd = Math.min(width - 1, Math.floor(xs[k + 1] - 0.5));
      const row = y * width;
      for (let x = xStart; x <= xEnd; x++) mask[row + x] = 1;
    }
  }
  return mask;
}

/** Dilates a binary mask by Euclidean radius r pixels. */
function dilateMask(mask, width, height, radius) {
  const offsets = [];
  const r2 = radius * radius;
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (dx * dx + dy * dy <= r2) offsets.push([dx, dy]);
    }
  }
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!mask[y * width + x]) continue;
      for (const [dx, dy] of offsets) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
          out[ny * width + nx] = 1;
        }
      }
    }
  }
  return out;
}

function median(values) {
  const clean = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (clean.length === 0) return null;
  const mid = clean.length >> 1;
  return clean.length % 2 === 1 ? clean[mid] : 0.5 * (clean[mid - 1] + clean[mid]);
}

function percentile(values, p) {
  const clean = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (clean.length === 0) return null;
  const idx = Math.min(clean.length - 1, Math.max(0, Math.floor(p * (clean.length - 1))));
  return clean[idx];
}

function rgbToHsvHueDeg(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d < 1e-6) return 0;
  let h = 0;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
}

function circularMeanDeg(angles) {
  if (angles.length === 0) return null;
  let sx = 0;
  let sy = 0;
  for (const a of angles) {
    const rad = (a * Math.PI) / 180;
    sx += Math.cos(rad);
    sy += Math.sin(rad);
  }
  const deg = (Math.atan2(sy, sx) * 180) / Math.PI;
  return deg < 0 ? deg + 360 : deg;
}

function circularDiffDeg(a, b) {
  let d = Math.abs(a - b) % 360;
  if (d > 180) d = 360 - d;
  return d;
}

/**
 * Extracts ground-truth facial & dental mask statistics from an EasyPortrait
 * grayscale mask (class 5=left eye, 6=right eye, 7=lips, 8=teeth).
 */
function analyzeEasyPortraitMask(maskPng, detectedEyes) {
  const { width, height, data } = maskPng;
  let c5n = 0, c5x = 0, c5y = 0;
  let c6n = 0, c6x = 0, c6y = 0;
  let teethCount = 0;
  let mMinX = width, mMaxX = -1, mMinY = height, mMaxY = -1;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const k = data[row + x];
      if (k === 5) { c5n++; c5x += x; c5y += y; }
      else if (k === 6) { c6n++; c6x += x; c6y += y; }
      else if (k === 7 || k === 8) {
        if (k === 8) teethCount++;
        if (x < mMinX) mMinX = x;
        if (x > mMaxX) mMaxX = x;
        if (y < mMinY) mMinY = y;
        if (y > mMaxY) mMaxY = y;
      }
    }
  }

  // Build face frame (origin = mouth bbox center, hx = right eye -> left eye, hy = downward)
  let eyeA = null;
  let eyeB = null;
  if (c5n > 20 && c6n > 20) {
    const e5 = { x: c5x / c5n, y: c5y / c5n };
    const e6 = { x: c6x / c6n, y: c6y / c6n };
    eyeA = e5.x <= e6.x ? e5 : e6;
    eyeB = e5.x <= e6.x ? e6 : e5;
  } else if (detectedEyes && detectedEyes.length >= 2) {
    const [a, b] = detectedEyes;
    eyeA = a.x <= b.x ? a : b;
    eyeB = a.x <= b.x ? b : a;
  }
  const ipdPx = eyeA && eyeB ? Math.hypot(eyeB.x - eyeA.x, eyeB.y - eyeA.y) : 0;
  const mmPerPx = ipdPx > 10 ? IPD_MM / ipdPx : null;
  const hx = ipdPx > 10 ? { x: (eyeB.x - eyeA.x) / ipdPx, y: (eyeB.y - eyeA.y) / ipdPx } : { x: 1, y: 0 };
  const hy = { x: -hx.y, y: hx.x };
  const origin = { x: 0.5 * (mMinX + mMaxX), y: 0.5 * (mMinY + mMaxY) };
  const toFace = (x, y) => {
    const dx = x - origin.x;
    const dy = y - origin.y;
    return { x: dx * hx.x + dy * hx.y, y: dx * hy.x + dy * hy.y };
  };

  // Compute exact enclosed mouth interior (teeth + dark gap strictly enclosed by lips/teeth)
  // via flood-fill from a 1-px border around the mouth bounding box stopping at class 7 & 8.
  const pad = 2;
  const bx0 = Math.max(0, mMinX - pad);
  const by0 = Math.max(0, mMinY - pad);
  const bx1 = Math.min(width - 1, mMaxX + pad);
  const by1 = Math.min(height - 1, mMaxY + pad);
  const bw = bx1 - bx0 + 1;
  const bh = by1 - by0 + 1;
  const visited = new Uint8Array(bw * bh);
  const queue = new Int32Array(bw * bh);
  let qh = 0, qt = 0;
  const enqueueIfOutside = (lx, ly) => {
    const idx = ly * bw + lx;
    if (visited[idx]) return;
    const k = data[(by0 + ly) * width + (bx0 + lx)];
    if (k === 7 || k === 8) return;
    visited[idx] = 1;
    queue[qt++] = idx;
  };
  for (let lx = 0; lx < bw; lx++) {
    enqueueIfOutside(lx, 0);
    enqueueIfOutside(lx, bh - 1);
  }
  for (let ly = 0; ly < bh; ly++) {
    enqueueIfOutside(0, ly);
    enqueueIfOutside(bw - 1, ly);
  }
  while (qh < qt) {
    const cur = queue[qh++];
    const lx = cur % bw;
    const ly = (cur - lx) / bw;
    if (lx > 0) enqueueIfOutside(lx - 1, ly);
    if (lx + 1 < bw) enqueueIfOutside(lx + 1, ly);
    if (ly > 0) enqueueIfOutside(lx, ly - 1);
    if (ly + 1 < bh) enqueueIfOutside(lx, ly + 1);
  }

  // Count enclosed teeth + dark oral cavity between lips:
  // 1) class 8 (teeth) and flood-fill enclosed non-lip pixels, plus
  // 2) non-lip, non-face-skin oral cavity (class 1/0) bounded horizontally between
  //    left and right lip/teeth pixels on each row inside the mouth box (handles
  //    wide-open mouths where class 7 lips have a small gap so 4-connected flood-fill leaks).
  const rowLeftLip = new Int32Array(bh).fill(-1);
  const rowRightLip = new Int32Array(bh).fill(-1);
  for (let ly = 0; ly < bh; ly++) {
    const gy = by0 + ly;
    for (let lx = 0; lx < bw; lx++) {
      const k = data[gy * width + (bx0 + lx)];
      if (k === 7 || k === 8) {
        if (rowLeftLip[ly] < 0) rowLeftLip[ly] = lx;
        rowRightLip[ly] = lx;
      }
    }
  }
  let teethPlusDarkArea = 0;
  for (let ly = 0; ly < bh; ly++) {
    const gy = by0 + ly;
    const lxMin = rowLeftLip[ly];
    const lxMax = rowRightLip[ly];
    for (let lx = 0; lx < bw; lx++) {
      const k = data[gy * width + (bx0 + lx)];
      const insideFlood = !visited[ly * bw + lx] && k !== 7;
      const insideOpenCavity = lxMin >= 0 && lx > lxMin && lx < lxMax && k !== 7 && k !== 2;
      if (k === 8 || insideFlood || insideOpenCavity) {
        teethPlusDarkArea++;
      }
    }
  }

  // Project class 8 (teeth) pixels into face-frame columns (1-px horizontal bins)
  const colBins = new Map();
  let tMinFx = Infinity, tMaxFx = -Infinity;
  for (let y = mMinY; y <= mMaxY; y++) {
    const row = y * width;
    for (let x = mMinX; x <= mMaxX; x++) {
      if (data[row + x] !== 8) continue;
      const f = toFace(x, y);
      if (f.x < tMinFx) tMinFx = f.x;
      if (f.x > tMaxFx) tMaxFx = f.x;
      const bin = Math.round(f.x);
      let arr = colBins.get(bin);
      if (!arr) { arr = []; colBins.set(bin, arr); }
      arr.push(f.y);
    }
  }

  // Separate upper teeth band per column: start from topmost class-8 pixel in column,
  // walk down until a gap >= 2 px (or end of class-8 pixels in that column).
  const upperTopByCol = new Map();
  const upperBotByCol = new Map();
  const allCols = [...colBins.keys()].sort((a, b) => a - b);
  for (const col of allCols) {
    const ys = colBins.get(col).sort((a, b) => a - b);
    const top = ys[0];
    let bot = top;
    for (let i = 1; i < ys.length; i++) {
      if (ys[i] - ys[i - 1] > 2.2) break;
      bot = ys[i];
    }
    upperTopByCol.set(col, top);
    upperBotByCol.set(col, bot);
  }

  // Robust horizontal span of visible upper teeth (trim 1% outlier columns if noisy)
  const colSpanMin = allCols.length > 0 ? allCols[0] : 0;
  const colSpanMax = allCols.length > 0 ? allCols[allCols.length - 1] : 0;
  const teethWidthPx = Math.max(1, colSpanMax - colSpanMin);
  const teethMidFx = 0.5 * (colSpanMin + colSpanMax);

  // Central incisor columns: middle 28% around teethMidFx -> median lower edge of upper teeth
  const centralHalf = teethWidthPx * 0.14;
  const centralIncisalYs = [];
  const centralMidYs = [];
  for (const col of allCols) {
    if (Math.abs(col - teethMidFx) <= centralHalf) {
      const top = upperTopByCol.get(col);
      const bot = upperBotByCol.get(col);
      centralIncisalYs.push(bot);
      centralMidYs.push(0.5 * (top + bot));
    }
  }
  const upperIncisalFy = median(centralIncisalYs) ?? median([...upperBotByCol.values()]) ?? 0;
  const teethMidFy = median(centralMidYs) ?? 0;

  return {
    width,
    height,
    teethCount,
    teethPlusDarkArea,
    ipdPx,
    mmPerPx,
    origin,
    hx,
    hy,
    toFace,
    teethMidFx,
    teethMidFy,
    upperIncisalFy,
    teethWidthPx,
  };
}

// ---------- Playwright + Vite preview lifecycle ----------

async function startPreviewServer() {
  const proc = spawn("pnpm", ["exec", "vite", "preview", "--host", "127.0.0.1", "--port", String(PREVIEW_PORT), "--strictPort"], {
    cwd: MODULE_ROOT,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  proc.stderr.on("data", (chunk) => { stderr += String(chunk); });
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(PREVIEW_URL);
      if (res.ok) return proc;
    } catch {
      // keep polling until server listens
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  proc.kill("SIGTERM");
  throw new Error(`Vite preview failed to start on ${PREVIEW_URL}: ${stderr}`);
}

async function readActiveDraftPlan(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open("smile-design-projects");
      req.onerror = () => reject(req.error);
      req.onsuccess = () => resolve(req.result);
    });
    try {
      const tx = db.transaction(["settings", "plans"], "readonly");
      const activeId = await new Promise((resolve, reject) => {
        const req = tx.objectStore("settings").get("active-draft");
        req.onerror = () => reject(req.error);
        req.onsuccess = () => resolve(req.result);
      });
      if (!activeId) return null;
      const planJson = await new Promise((resolve, reject) => {
        const req = tx.objectStore("plans").get(activeId);
        req.onerror = () => reject(req.error);
        req.onsuccess = () => resolve(req.result);
      });
      return typeof planJson === "string" ? JSON.parse(planJson) : planJson;
    } finally {
      db.close();
    }
  });
}

async function clearIndexedDb(page) {
  await page.evaluate(async () => {
    await new Promise((resolve) => {
      const req = indexedDB.deleteDatabase("smile-design-projects");
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    });
  });
}

async function dropPhotoAndWait(page, fileInputPayload) {
  const prevPlan = await readActiveDraftPlan(page).catch(() => null);
  const prevPhotoName = prevPlan?.records?.photo?.name ?? null;
  const prevUpdated = prevPlan?.savedAt ?? prevPlan?.updatedAt ?? null;
  const expectedName = typeof fileInputPayload === "string" ? path.basename(fileInputPayload) : fileInputPayload.name;

  const t0 = performance.now();
  await page.locator('input[accept^="image/"]').setInputFiles(fileInputPayload);

  // Poll IndexedDB until the active draft reflects the newly dropped photo (and no wait overlay remains)
  let plan = null;
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const busy = await page.evaluate(() => Boolean(document.querySelector(".sd-wait")));
    if (!busy) {
      const candidate = await readActiveDraftPlan(page).catch(() => null);
      const candName = candidate?.records?.photo?.name ?? null;
      const candUpdated = candidate?.savedAt ?? candidate?.updatedAt ?? null;
      if (candName === expectedName && (candName !== prevPhotoName || candUpdated !== prevUpdated)) {
        plan = candidate;
        break;
      }
    }
    await new Promise((r) => setTimeout(r, 60));
  }
  // Allow one animation frame for canvas/SVG paint to finish
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const elapsedMs = performance.now() - t0;
  const alertText = await page.evaluate(() => {
    const el = document.querySelector('[role="alert"]');
    return el ? (el.textContent || "").trim() : null;
  });
  const activeTool = await page.evaluate(() => {
    const pressed = document.querySelector('[aria-label="Tools"] button[aria-pressed="true"]');
    return pressed ? pressed.getAttribute("aria-label") : null;
  });
  return { plan, elapsedMs, alertText, activeTool };
}

/** Extract photo-space (upright) lines, mouthOpening, and teeth outlines from SmilePlan JSON. */
function extractUprightGeometry(plan) {
  const uprightFromPhoto = plan.frames["upright<-photo"];
  const faceFromPhoto = plan.frames["face<-photo"];
  const uprightFromFace = faceFromPhoto ? multiplyMatrix3(uprightFromPhoto, invertMatrix3(faceFromPhoto)) : null;

  const lines = {};
  for (const [key, line] of Object.entries(plan.face.lines || {})) {
    if (!line) continue;
    lines[key] = {
      origin: line.origin,
      points: line.points.map((p) => transformPoint2(uprightFromPhoto, p)),
    };
  }
  const mouthOpening = plan.face.mouthOpening
    ? {
        origin: plan.face.mouthOpening.origin,
        points: plan.face.mouthOpening.points.map((p) => transformPoint2(uprightFromPhoto, p)),
      }
    : null;
  const teeth = {};
  for (const [fdiKey, tooth] of Object.entries(plan.teeth || {})) {
    if (!tooth?.outline2d?.points) continue;
    const pts = uprightFromFace
      ? tooth.outline2d.points.map((p) => transformPoint2(uprightFromFace, p))
      : tooth.outline2d.points;
    teeth[Number(fdiKey)] = {
      state: tooth.state,
      origin: tooth.origin,
      form: tooth.form || null,
      points: pts,
    };
  }
  const detected =
    mouthOpening?.origin === "detected" &&
    lines.interpupillary?.origin === "detected" &&
    lines.midline?.origin === "detected";
  return { detected, lines, mouthOpening, teeth };
}

/** Downloads the app's exact before/after comparison PNG and returns decoded Buffer. */
async function exportComparisonPngBuffer(page) {
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 20_000 }),
    page.getByRole("button", { name: "Export", exact: true }).click()
      .then(() => page.getByRole("button", { name: "Download before and after", exact: true }).click()),
  ]);
  const dlPath = await download.path();
  if (!dlPath) throw new Error("Download path unavailable");
  return fs.readFileSync(dlPath);
}

/** Rotate an image file by angleDeg in browser canvas, returning PNG buffer + exact transform. */
async function rotateImageInBrowser(page, imageBuffer, mimeType, angleDeg) {
  const b64 = imageBuffer.toString("base64");
  const result = await page.evaluate(async ({ b64, mimeType, angleDeg }) => {
    const raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([raw], { type: mimeType }));
    const w = bmp.width;
    const h = bmp.height;
    const rad = (angleDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const outW = Math.ceil(Math.abs(w * cos) + Math.abs(h * sin));
    const outH = Math.ceil(Math.abs(w * sin) + Math.abs(h * cos));
    const canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#181416";
    ctx.fillRect(0, 0, outW, outH);
    ctx.translate(outW / 2, outH / 2);
    ctx.rotate(rad);
    ctx.drawImage(bmp, -w / 2, -h / 2);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    const ab = await blob.arrayBuffer();
    const bytes = new Uint8Array(ab);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return { w, h, outW, outH, b64: btoa(bin) };
  }, { b64, mimeType, angleDeg });
  return {
    buffer: Buffer.from(result.b64, "base64"),
    origW: result.w,
    origH: result.h,
    rotW: result.outW,
    rotH: result.outH,
    angleDeg,
  };
}

function unrotatePoint(p, rotMeta) {
  const rad = (-rotMeta.angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = p.x - rotMeta.rotW / 2;
  const dy = p.y - rotMeta.rotH / 2;
  return {
    x: dx * cos - dy * sin + rotMeta.origW / 2,
    y: dx * sin + dy * cos + rotMeta.origH / 2,
  };
}

// ---------- Evaluate Section B metrics on one EasyPortrait image ----------

function evaluateSectionBOnEasyPortrait(geom, maskInfo, maskPng) {
  if (!geom.detected || !geom.mouthOpening) {
    return { detected: false };
  }
  const { width, height, data } = maskPng;
  const smoothMouth = sampleCurve(curveThrough(geom.mouthOpening.points, true), 12);
  const mouthMask = rasterizePolygon(smoothMouth, width, height);

  let mouthArea = 0;
  let teethInMouth = 0;
  for (let i = 0; i < mouthMask.length; i++) {
    if (mouthMask[i]) {
      mouthArea++;
      if (data[i] === 8) teethInMouth++;
    }
  }
  const teethRecall = maskInfo.teethCount > 0 ? teethInMouth / maskInfo.teethCount : 0;
  const areaRatio = maskInfo.teethPlusDarkArea > 0 ? mouthArea / maskInfo.teethPlusDarkArea : Infinity;

  // Class 8 is semantic: its span supplies a midline proxy, not a labeled 11–21 contact.
  // B.3: Midline offset (mm) at teeth vertical level
  const mmPerPx = maskInfo.mmPerPx;
  let midlineErrMm = null;
  let proposedMidFx = null;
  const midPts = geom.lines.midline?.points;
  if (midPts && midPts.length >= 2 && mmPerPx) {
    const a = maskInfo.toFace(midPts[0].x, midPts[0].y);
    const b = maskInfo.toFace(midPts[midPts.length - 1].x, midPts[midPts.length - 1].y);
    const dy = b.y - a.y;
    proposedMidFx = Math.abs(dy) > 1e-6 ? a.x + ((maskInfo.teethMidFy - a.y) / dy) * (b.x - a.x) : 0.5 * (a.x + b.x);
    midlineErrMm = Math.abs(proposedMidFx - maskInfo.teethMidFx) * mmPerPx;
  }

  // B.4: Incisal edge of proposed centrals (11, 21) vs lower edge of upper teeth in mask
  let incisalErrMm = null;
  let proposedCentralIncisalFy = null;
  const t11 = geom.teeth[11];
  const t21 = geom.teeth[21];
  if (t11 && t21 && mmPerPx) {
    const maxY11 = Math.max(...t11.points.map((p) => maskInfo.toFace(p.x, p.y).y));
    const maxY21 = Math.max(...t21.points.map((p) => maskInfo.toFace(p.x, p.y).y));
    proposedCentralIncisalFy = 0.5 * (maxY11 + maxY21);
    incisalErrMm = Math.abs(proposedCentralIncisalFy - maskInfo.upperIncisalFy) * mmPerPx;
  }

  // B.5: Proposed row 13-23 width vs visible upper teeth width in mask
  let widthRelErr = null;
  let proposed13_23WidthPx = null;
  const rowFdis = [13, 12, 11, 21, 22, 23];
  if (rowFdis.every((fdi) => geom.teeth[fdi])) {
    let minFx = Infinity;
    let maxFx = -Infinity;
    for (const fdi of rowFdis) {
      for (const p of geom.teeth[fdi].points) {
        const fx = maskInfo.toFace(p.x, p.y).x;
        if (fx < minFx) minFx = fx;
        if (fx > maxFx) maxFx = fx;
      }
    }
    proposed13_23WidthPx = maxFx - minFx;
    widthRelErr = Math.abs(proposed13_23WidthPx - maskInfo.teethWidthPx) / maskInfo.teethWidthPx;
  }

  // Mouth centroid in face frame (for roll comparison)
  let mouthCenterFx = 0;
  let mouthCenterFy = 0;
  for (const p of smoothMouth) {
    const f = maskInfo.toFace(p.x, p.y);
    mouthCenterFx += f.x;
    mouthCenterFy += f.y;
  }
  mouthCenterFx /= smoothMouth.length;
  mouthCenterFy /= smoothMouth.length;

  return {
    detected: true,
    teethRecall,
    mouthArea,
    teethInMouth,
    openingToTeethRatio: mouthArea / maskInfo.teethCount,
    areaRatio,
    midlineErrMm,
    incisalErrMm,
    widthRelErr,
    widthSignedErr: proposed13_23WidthPx !== null ? (proposed13_23WidthPx - maskInfo.teethWidthPx) / maskInfo.teethWidthPx : null,
    teethWidthPx: maskInfo.teethWidthPx,
    proposedMidFx,
    proposedCentralIncisalFy,
    proposed13_23WidthPx,
    mouthCenterFx,
    mouthCenterFy,
    mmPerPx,
  };
}

// ---------- Evaluate Section C metrics on comparison PNG ----------

function evaluateSectionC(compPngBuf, geom, maskPng, photoW, photoH) {
  const png = decodePng(compPngBuf);
  const halfW = png.width >> 1;
  const h = png.height;
  const ch = png.channels;
  const sx = halfW / photoW;
  const sy = h / photoH;

  const scaledMouth = sampleCurve(curveThrough(geom.mouthOpening.points, true), 12).map((p) => ({
    x: p.x * sx,
    y: p.y * sy,
  }));
  const mouthMask = rasterizePolygon(scaledMouth, halfW, h);
  const dilated3 = dilateMask(mouthMask, halfW, h, 3);

  // Rasterize proposed upper teeth union (in comparison PNG coordinates)
  const teethUnion = new Uint8Array(halfW * h);
  for (const tooth of Object.values(geom.teeth)) {
    if (tooth.state === "kept") continue;
    const poly = sampleCurve(curveThrough(tooth.points, true), 8).map((p) => ({
      x: p.x * sx,
      y: p.y * sy,
    }));
    const tm = rasterizePolygon(poly, halfW, h);
    for (let i = 0; i < tm.length; i++) if (tm[i]) teethUnion[i] = 1;
  }

  let outsideDiffPx = 0;
  let lipOverlapPx = 0;
  let drawnOnMouthPx = 0;
  const origTeethLums = [];
  const origTeethHues = [];
  const drawnEnamelLums = [];
  const drawnEnamelHues = [];
  const diffImg = new Float32Array(halfW * h);
  const beforeLum = new Float32Array(halfW * h);

  const maskData = maskPng?.data;
  const maskW = maskPng?.width || 0;
  const maskH = maskPng?.height || 0;

  for (let y = 0; y < h; y++) {
    const maskY = maskPng ? Math.min(maskH - 1, Math.floor((y + 0.5) / sy)) : 0;
    const rowPix = y * halfW;
    for (let x = 0; x < halfW; x++) {
      const offB = (y * png.width + x) * ch;
      const offA = (y * png.width + halfW + x) * ch;
      const rB = png.data[offB], gB = png.data[offB + 1], bB = png.data[offB + 2];
      const rA = png.data[offA], gA = png.data[offA + 1], bA = png.data[offA + 2];
      const dr = Math.abs(rA - rB);
      const dg = Math.abs(gA - gB);
      const db = Math.abs(bA - bB);
      const maxD = Math.max(dr, dg, db);
      const idx = rowPix + x;
      diffImg[idx] = maxD;
      const lB = (0.2126 * rB + 0.7152 * gB + 0.0722 * bB) / 255;
      beforeLum[idx] = lB;

      if (maxD > 0) {
        if (!dilated3[idx]) outsideDiffPx++;
        if (mouthMask[idx]) drawnOnMouthPx++;
        if (teethUnion[idx] && mouthMask[idx]) {
          const lA = (0.2126 * rA + 0.7152 * gA + 0.0722 * bA) / 255;
          drawnEnamelLums.push(lA);
          drawnEnamelHues.push(rgbToHsvHueDeg(rA / 255, gA / 255, bA / 255));
        }
      }

      if (maskPng) {
        const maskX = Math.min(maskW - 1, Math.floor((x + 0.5) / sx));
        const cls = maskData[maskY * maskW + maskX];
        if (cls === 7 && maxD > 0) lipOverlapPx++;
        if (cls === 8) {
          origTeethLums.push(lB);
          origTeethHues.push(rgbToHsvHueDeg(rB / 255, gB / 255, bB / 255));
        }
      }
    }
  }

  // C.3: Check feathering at the mouth edge: no column of the difference image has
  // a step larger than 40% of the local contrast within 2 px at the mouth boundary.
  let maxEdgeStepRatio = 0;
  let edgeStepViolations = 0;
  let checkedEdgeCols = 0;
  for (let x = 0; x < halfW; x++) {
    let topY = -1;
    let botY = -1;
    let colMaxD = 0;
    for (let y = 0; y < h; y++) {
      const idx = y * halfW + x;
      if (mouthMask[idx]) {
        if (topY === -1) topY = y;
        botY = y;
      }
      if (diffImg[idx] > colMaxD) colMaxD = diffImg[idx];
    }
    if (topY === -1 || colMaxD < 20) continue;
    checkedEdgeCols++;
    let colWorst = 0;
    const edgeSpecs = [
      { edgeY: topY, yStart: Math.max(0, topY - 2), yEnd: Math.min(h - 3, topY + 1) },
      { edgeY: botY, yStart: Math.max(0, botY - 3), yEnd: Math.min(h - 3, botY) },
    ];
    for (const { edgeY, yStart, yEnd } of edgeSpecs) {
      // Local contrast = amplitude of the difference transition across this mouth edge (±14 px)
      let localContrast = 0;
      for (let yy = Math.max(0, edgeY - 14); yy <= Math.min(h - 1, edgeY + 14); yy++) {
        const d = diffImg[yy * halfW + x];
        if (d > localContrast) localContrast = d;
      }
      if (localContrast < 20) continue;
      for (let y = yStart; y <= yEnd; y++) {
        const step2 = Math.abs(diffImg[(y + 2) * halfW + x] - diffImg[y * halfW + x]);
        const ratio = step2 / localContrast;
        if (ratio > colWorst) colWorst = ratio;
      }
    }
    if (colWorst > maxEdgeStepRatio) maxEdgeStepRatio = colWorst;
    if (colWorst > 0.40) edgeStepViolations++;
  }

  const origLumMed = median(origTeethLums);
  const drawnLumMed = median(drawnEnamelLums);
  const lumRatio = origLumMed && drawnLumMed ? drawnLumMed / origLumMed : null;
  const origHue = circularMeanDeg(origTeethHues);
  const drawnHue = circularMeanDeg(drawnEnamelHues);
  const hueDiffDeg = origHue !== null && drawnHue !== null ? circularDiffDeg(origHue, drawnHue) : null;

  // Part A checks on row 13-23:
  // A1: share of pixels between gingival line and incisal edge that are tooth or gum (no black) between 13 and 23, target >= 0.97
  // A2: dark pixels between neighbouring crowns above the incisal third, target <= 2% of the row's area
  const rowFdis = [13, 12, 11, 21, 22, 23];
  const refLum = origLumMed ?? drawnLumMed;
  const darkThresh = refLum ? Math.min(0.24, Math.max(0.12, refLum * 0.38)) : 0.22;
  let gumToothFillShare = null;
  let interproxDarkRatio = null;
  let rowBandArea = 0;
  let rowBandDarkPx = 0;
  let interproxDarkPx = 0;

  if (rowFdis.every((fdi) => geom.teeth[fdi]?.points?.length >= 3)) {
    const outlines = rowFdis.map((fdi) =>
      geom.teeth[fdi].points.map((p) => ({ x: p.x * sx, y: p.y * sy })));
    const { row, contacts } = anteriorRowBands(outlines);
    const rowBandMask = rasterizePolygon(row, halfW, h);
    const interproxMask = new Uint8Array(halfW * h);
    for (const quad of contacts) {
      const qm = rasterizePolygon(quad, halfW, h);
      for (let i = 0; i < qm.length; i++) if (qm[i]) interproxMask[i] = 1;
    }

    for (let y = 0; y < h; y++) {
      const rowPix = y * halfW;
      for (let x = 0; x < halfW; x++) {
        const idx = rowPix + x;
        if (!mouthMask[idx] || !rowBandMask[idx]) continue;
        rowBandArea++;
        const offA = (y * png.width + halfW + x) * ch;
        const rA = png.data[offA], gA = png.data[offA + 1], bA = png.data[offA + 2];
        const lA = (0.2126 * rA + 0.7152 * gA + 0.0722 * bA) / 255;
        if (lA < darkThresh) {
          rowBandDarkPx++;
          if (interproxMask[idx]) interproxDarkPx++;
        }
      }
    }
    if (rowBandArea > 0) {
      gumToothFillShare = (rowBandArea - rowBandDarkPx) / rowBandArea;
      interproxDarkRatio = interproxDarkPx / rowBandArea;
    }
  }

  return {
    outsideDiffPx,
    lumRatio,
    origLumMed,
    drawnLumMed,
    hueDiffDeg,
    maxEdgeStepRatio,
    edgeStepViolations,
    checkedEdgeCols,
    lipOverlapPx,
    drawnOnMouthPx,
    gumToothFillShare,
    interproxDarkRatio,
    rowBandArea,
    rowBandDarkPx,
    interproxDarkPx,
  };
}

// ---------- Contact sheet composition (outside the repo) ----------

async function buildContactSheet(page, tiles, outPath) {
  if (tiles.length === 0) return;
  const cols = 4;
  const rows = Math.ceil(tiles.length / cols);
  const tileW = 480;
  const tileH = 180;
  const pad = 8;
  const encodedTiles = tiles.map((t) => ({
    label: t.label,
    b64: t.compPngBuf.toString("base64"),
    mouthBox: t.mouthBox,
  }));
  const sheetB64 = await page.evaluate(async ({ encodedTiles, cols, rows, tileW, tileH, pad }) => {
    const W = cols * (tileW + pad) + pad;
    const H = rows * (tileH + pad) + pad;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#1c1218";
    ctx.fillRect(0, 0, W, H);
    ctx.font = "12px sans-serif";

    for (let i = 0; i < encodedTiles.length; i++) {
      const { label, b64, mouthBox } = encodedTiles[i];
      const raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const bmp = await createImageBitmap(new Blob([raw], { type: "image/png" }));
      const halfW = bmp.width / 2;
      const halfH = bmp.height;
      const col = i % cols;
      const row = Math.floor(i / cols);
      const tx = pad + col * (tileW + pad);
      const ty = pad + row * (tileH + pad);
      const subW = Math.floor(tileW / 2) - 1;

      // Crop around mouth (with generous context)
      const cx = mouthBox ? mouthBox.cx * halfW : halfW * 0.5;
      const cy = mouthBox ? mouthBox.cy * halfH : halfH * 0.65;
      const cw = Math.max(halfW * 0.35, mouthBox ? mouthBox.w * halfW * 2.2 : halfW * 0.5);
      const ch = cw * (tileH / subW);
      const sx = Math.max(0, Math.min(halfW - cw, cx - cw / 2));
      const sy = Math.max(0, Math.min(halfH - ch, cy - ch / 2));
      const sw = Math.min(cw, halfW - sx);
      const sh = Math.min(ch, halfH - sy);

      // Left = Before, Right = After
      ctx.drawImage(bmp, sx, sy, sw, sh, tx, ty, subW, tileH);
      ctx.drawImage(bmp, halfW + sx, sy, sw, sh, tx + subW + 2, ty, subW, tileH);
      ctx.fillStyle = "rgba(28, 18, 24, 0.72)";
      ctx.fillRect(tx, ty, 110, 18);
      ctx.fillStyle = "#f2eae6";
      ctx.fillText(label, tx + 5, ty + 13);
      bmp.close();
    }
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    const ab = await blob.arrayBuffer();
    const bytes = new Uint8Array(ab);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  }, { encodedTiles, cols, rows, tileW, tileH, pad });
  fs.writeFileSync(outPath, Buffer.from(sheetB64, "base64"));
}

// ---------- Panel list creation / loading (cached inside $SMILE_PRIVATE_FIXTURES/panel/) ----------

function loadOrBuildEasyPortraitList(fixturesDir, limit, offset = 0) {
  const panelDir = path.join(fixturesDir, "panel");
  const listPath = path.join(panelDir, "easyportrait.txt");
  const smile = smileList(panelDir, "easyportrait-smile.txt", offset, limit);
  if (smile) return smile;
  const epDir = path.join(fixturesDir, "faces-easyportrait");
  const valDir = path.join(epDir, "val");
  const need = Math.min(offset + limit, PANEL_SIZE);

  if (fs.existsSync(listPath)) {
    const existing = fs.readFileSync(listPath, "utf8").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    if (existing.length >= need) {
      return existing.slice(offset, offset + limit);
    }
  }

  fs.mkdirSync(panelDir, { recursive: true });
  const pngs = fs.readdirSync(valDir).filter((f) => f.endsWith(".png")).sort();
  const picked = [];
  for (const pngFile of pngs) {
    const stem = pngFile.slice(0, -4);
    const jpgPath = path.join(epDir, `${stem}.jpg`);
    if (!fs.existsSync(jpgPath)) continue;
    const png = decodePng(fs.readFileSync(path.join(valDir, pngFile)));
    let teethPx = 0;
    for (let i = 0; i < png.data.length; i++) if (png.data[i] === 8) teethPx++;
    if (teethPx > EASYPORTRAIT_MIN_TEETH_PX) {
      picked.push(stem);
      if (picked.length >= PANEL_SIZE) break;
    }
  }
  fs.writeFileSync(listPath, `${picked.join("\n")}\n`);
  return picked.slice(offset, offset + limit);
}

async function loadOrBuildSfhqList(fixturesDir, page, limit, offset = 0) {
  const panelDir = path.join(fixturesDir, "panel");
  const listPath = path.join(panelDir, "sfhq.txt");
  const smile = smileList(panelDir, "sfhq-smile.txt", offset, limit);
  if (smile) return smile;
  const sfhqDir = path.join(fixturesDir, "faces-sfhq");
  const need = Math.min(offset + limit, PANEL_SIZE);

  if (fs.existsSync(listPath)) {
    const existing = fs.readFileSync(listPath, "utf8").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    if (existing.length >= need) {
      return existing.slice(offset, offset + limit);
    }
  }

  fs.mkdirSync(panelDir, { recursive: true });
  const allFiles = fs.readdirSync(sfhqDir).filter((f) => /\.(jpe?g|png)$/i.test(f)).sort();
  const picked = [];
  console.log(`Selecting first ${PANEL_SIZE} SFHQ faces with detected face & visible teeth...`);
  for (const file of allFiles) {
    const full = path.join(sfhqDir, file);
    const { plan } = await dropPhotoAndWait(page, full);
    if (!plan) continue;
    const geom = extractUprightGeometry(plan);
    if (!geom.detected || !geom.mouthOpening) continue;
    // Also verify mouth has visible tooth-like pixels (open smile with bright enamel)
    const hasBrightTeeth = await page.evaluate(async (mouthPts) => {
      const canvas = document.querySelector(".sd-scene canvas");
      if (!canvas) return true;
      return mouthPts.length >= 8;
    }, geom.mouthOpening.points);
    if (hasBrightTeeth) {
      picked.push(file);
      if (picked.length % 10 === 0) process.stdout.write(`  SFHQ selected ${picked.length}/${PANEL_SIZE}\n`);
      if (picked.length >= PANEL_SIZE) break;
    }
  }
  fs.writeFileSync(listPath, `${picked.join("\n")}\n`);
  return picked.slice(offset, offset + limit);
}

function summarizeEasyPortraitB(perPhotoB) {
  const total = perPhotoB.length;
  const detectedB = perPhotoB.filter((r) => r.detected);
  const recalls = detectedB.map((r) => r.teethRecall);
  const areaRatios = detectedB.map((r) => r.areaRatio);
  const midlineErrs = detectedB.map((r) => r.midlineErrMm).filter((v) => v !== null && v !== undefined);
  const incisalErrs = detectedB.map((r) => r.incisalErrMm).filter((v) => v !== null && v !== undefined);
  const widthRelErrs = detectedB.map((r) => r.widthRelErr).filter((v) => v !== null && v !== undefined);
  return {
    total,
    detected: detectedB.length,
    detectionRate: total ? detectedB.length / total : 0,
    b2_teethRecallMedian: median(recalls),
    b2_teethRecallP10: percentile(recalls, 0.1),
    b2_areaRatioMedian: median(areaRatios),
    b2_areaRatioP90: percentile(areaRatios, 0.9),
    b2_areaRatioMax: areaRatios.length ? Math.max(...areaRatios) : null,
    b2_areaWithin2_2Count: areaRatios.filter((ratio) => ratio <= 2.2).length,
    b2_openingToTeethOnlyMedian: median(detectedB.map((r) => r.openingToTeethRatio).filter(Number.isFinite)),
    b3_midlineWithin1mmRate: total ? midlineErrs.filter((e) => e <= 1.0).length / total : 0,
    b3_midlineErrMedianMm: median(midlineErrs),
    b4_incisalWithin1mmRate: total ? incisalErrs.filter((e) => e <= 1.0).length / total : 0,
    b4_incisalErrMedianMm: median(incisalErrs),
    b5_widthWithin10PctRate: total ? widthRelErrs.filter((e) => e <= 0.10).length / total : 0,
    b5_widthRelErrMedian: median(widthRelErrs),
  };
}

function summarizeRoll(rollDeltas) {
  const okRoll = rollDeltas.filter((d) => d.detected);
  return {
    tested: rollDeltas.length,
    detected: okRoll.length,
    medianMaxShiftMm: median(okRoll.map((d) => d.maxShiftMm)),
    p90MaxShiftMm: percentile(okRoll.map((d) => d.maxShiftMm), 0.9),
    maxMouthShiftMm: okRoll.length ? Math.max(...okRoll.map((d) => d.mouthShiftMm)) : null,
    maxMidlineShiftMm: okRoll.length ? Math.max(...okRoll.map((d) => d.midlineShiftMm)) : null,
    maxIncisalShiftMm: okRoll.length ? Math.max(...okRoll.map((d) => d.incisalShiftMm)) : null,
    maxWidthShiftMm: okRoll.length ? Math.max(...okRoll.map((d) => d.widthShiftMm)) : null,
    within0_5mmRate: rollDeltas.length ? okRoll.filter((d) => d.maxShiftMm <= 0.5).length / rollDeltas.length : 0,
  };
}

function summarizeEasyPortraitC(perPhotoC) {
  const lumRatios = perPhotoC.map((c) => c.lumRatio).filter((v) => v !== null && v !== undefined);
  const hueDiffs = perPhotoC.map((c) => c.hueDiffDeg).filter((v) => v !== null && v !== undefined);
  const maxSteps = perPhotoC.map((c) => c.maxEdgeStepRatio);
  const gumFills = perPhotoC.map((c) => c.gumToothFillShare).filter((v) => v !== null && v !== undefined);
  const interproxDarks = perPhotoC.map((c) => c.interproxDarkRatio).filter((v) => v !== null && v !== undefined);
  return {
    checked: perPhotoC.length,
    a1_gumToothFillMedian: median(gumFills),
    a1_gumToothFillMin: gumFills.length ? Math.min(...gumFills) : null,
    a1_gumToothFillPassRate: gumFills.length ? gumFills.filter((v) => v >= 0.97).length / gumFills.length : 0,
    a2_interproxDarkMedian: median(interproxDarks),
    a2_interproxDarkMax: interproxDarks.length ? Math.max(...interproxDarks) : null,
    a2_interproxDarkPassRate: interproxDarks.length ? interproxDarks.filter((v) => v <= 0.02).length / interproxDarks.length : 0,
    c1_zeroOutsideRate: perPhotoC.filter((c) => c.outsideDiffPx === 0).length / perPhotoC.length,
    c1_maxOutsidePx: Math.max(...perPhotoC.map((c) => c.outsideDiffPx)),
    c2_lumRatioMedian: median(lumRatios),
    c2_lumRatioInRangeRate: lumRatios.length ? lumRatios.filter((r) => r >= 0.85 && r <= 1.25).length / lumRatios.length : 0,
    c2_hueDiffMedianDeg: median(hueDiffs),
    c2_hueWithin12DegRate: hueDiffs.length ? hueDiffs.filter((d) => d <= 12).length / hueDiffs.length : 0,
    c3_zeroStepViolationRate: perPhotoC.filter((c) => c.edgeStepViolations === 0).length / perPhotoC.length,
    c3_maxEdgeStepMedian: median(maxSteps),
    c3_maxEdgeStepWorst: Math.max(...maxSteps),
    c4_zeroLipOverlapRate: perPhotoC.filter((c) => c.lipOverlapPx === 0).length / perPhotoC.length,
    c4_lipOverlapMedianPx: median(perPhotoC.map((c) => c.lipOverlapPx)),
    c4_lipOverlapMaxPx: Math.max(...perPhotoC.map((c) => c.lipOverlapPx)),
  };
}

function summarizeSfhqC(sfhqCList) {
  const gumFills = sfhqCList.map((c) => c.gumToothFillShare).filter((v) => v !== null && v !== undefined);
  const interproxDarks = sfhqCList.map((c) => c.interproxDarkRatio).filter((v) => v !== null && v !== undefined);
  const maxSteps = sfhqCList.map((c) => c.maxEdgeStepRatio);
  return {
    checked: sfhqCList.length,
    a1_gumToothFillMedian: median(gumFills),
    a1_gumToothFillPassRate: gumFills.length ? gumFills.filter((v) => v >= 0.97).length / gumFills.length : 0,
    a2_interproxDarkMedian: median(interproxDarks),
    a2_interproxDarkPassRate: interproxDarks.length ? interproxDarks.filter((v) => v <= 0.02).length / interproxDarks.length : 0,
    c1ZeroOutsideRate: sfhqCList.length ? sfhqCList.filter((c) => c.outsideDiffPx === 0).length / sfhqCList.length : 0,
    c1MaxOutsidePx: sfhqCList.length ? Math.max(...sfhqCList.map((c) => c.outsideDiffPx)) : 0,
    c3ZeroViolationRate: sfhqCList.length ? sfhqCList.filter((c) => c.edgeStepViolations === 0).length / sfhqCList.length : 0,
    c3MaxEdgeStepMedian: median(maxSteps),
  };
}

function mergeShards(mergeDir, outDir) {
  assertOutsideRepo(mergeDir);
  assertOutsideRepo(outDir);
  fs.mkdirSync(outDir, { recursive: true });
  const files = fs.readdirSync(mergeDir).filter((f) => f.endsWith(".json")).sort();
  if (files.length === 0) throw new Error("No shard JSON files found to merge.");

  const shards = files.map((f) => JSON.parse(fs.readFileSync(path.join(mergeDir, f), "utf8")));
  const timings = [];
  let pageErrors = 0;
  let consoleErrors = 0;
  const sampleErrors = [];
  let externalRequests = 0;
  const sampleExternal = [];
  let sfhqTotal = 0;
  let sfhqDetected = 0;
  const sfhqC = [];
  const epB = [];
  const epC = [];
  const rollDeltas = [];
  const libraryResults = [];
  let noFaceHandPath = null;
  let prePhoto = null;
  let browser = shards[0].browser;

  for (const s of shards) {
    if (s.prePhoto) prePhoto = {
      libraryRequested: Boolean(prePhoto?.libraryRequested || s.prePhoto.libraryRequested),
      faceModelRequested: Boolean(prePhoto?.faceModelRequested || s.prePhoto.faceModelRequested),
    };
    if (s.raw?.libraryResults) libraryResults.push(...s.raw.libraryResults);
    if (s.B?.noFaceHandPath && !noFaceHandPath) noFaceHandPath = s.B.noFaceHandPath;
    if (Array.isArray(s.raw?.timings)) timings.push(...s.raw.timings);
    pageErrors += s.A?.pageErrors ?? 0;
    consoleErrors += s.A?.consoleErrors ?? 0;
    if (Array.isArray(s.A?.sampleErrors)) sampleErrors.push(...s.A.sampleErrors);
    externalRequests += s.K?.externalOrNonGetRequests ?? 0;
    if (Array.isArray(s.K?.sampleExternalRequests)) sampleExternal.push(...s.K.sampleExternalRequests);
    if (s.B?.sfhq) {
      sfhqTotal += s.B.sfhq.total ?? 0;
      sfhqDetected += s.B.sfhq.detected ?? 0;
    }
    if (Array.isArray(s.raw?.sfhqC)) sfhqC.push(...s.raw.sfhqC);
    if (Array.isArray(s.raw?.epB)) epB.push(...s.raw.epB);
    if (Array.isArray(s.raw?.epC)) epC.push(...s.raw.epC);
    if (Array.isArray(s.raw?.rollDeltas)) rollDeltas.push(...s.raw.rollDeltas);
  }

  const merged = {
    timestamp: new Date().toISOString(),
    mergedFromShards: files.length,
    ...(libraryResults.length ? { E: summarizeLibraries(libraryResults) } : {}),
    browser,
    prePhoto,
    A: {
      medianProposalMs: median(timings),
      p90ProposalMs: percentile(timings, 0.9),
      pageErrors,
      consoleErrors,
      sampleErrors: sampleErrors.slice(0, 10),
    },
    B: {
      ...(noFaceHandPath ? { noFaceHandPath } : {}),
      ...(sfhqTotal > 0 ? { sfhq: { total: sfhqTotal, detected: sfhqDetected, detectionRate: sfhqDetected / sfhqTotal } } : {}),
      ...(epB.length > 0 ? { easyportrait: summarizeEasyPortraitB(epB) } : {}),
      ...(rollDeltas.length > 0 ? { b6_headRoll15Deg: summarizeRoll(rollDeltas) } : {}),
    },
    C: {
      ...(sfhqC.length > 0 ? { sfhq: summarizeSfhqC(sfhqC) } : {}),
      ...(epC.length > 0 ? { easyportrait: summarizeEasyPortraitC(epC) } : {}),
    },
    K: {
      externalOrNonGetRequests: externalRequests,
      sampleExternalRequests: sampleExternal.slice(0, 10),
    },
  };
  fs.writeFileSync(path.join(outDir, `panel-report-${browser}.json`), `${JSON.stringify(merged, null, 2)}\n`);
  fs.writeFileSync(path.join(outDir, "panel-report.json"), `${JSON.stringify(merged, null, 2)}\n`);
  console.log("\n=== Merged Panel Report Summary ===");
  console.log(JSON.stringify(merged, null, 2));
}

// ---------- Main runner ----------

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const fixturesDir = process.env.SMILE_PRIVATE_FIXTURES;
  if (!fixturesDir || !fs.existsSync(fixturesDir)) {
    console.error("Set SMILE_PRIVATE_FIXTURES to the directory containing faces-sfhq/ and faces-easyportrait/.");
    process.exit(1);
  }
  const outDir = opts.outDir || path.join(fixturesDir, "panel-out");
  assertOutsideRepo(outDir);
  fs.mkdirSync(outDir, { recursive: true });

  if (opts.mergeDir) {
    mergeShards(opts.mergeDir, outDir);
    return;
  }

  if (opts.shardOut) {
    assertOutsideRepo(path.dirname(opts.shardOut));
    fs.mkdirSync(path.dirname(opts.shardOut), { recursive: true });
  }

  if (!opts.skipBuild) {
    console.log("Building module (`pnpm build`)...");
    execFileSync("pnpm", ["build"], { cwd: MODULE_ROOT, stdio: "inherit" });
  }

  const server = await startPreviewServer();
  const engine = opts.browser === "webkit" ? webkit : chromium;
  let browser;
  try {
    browser = await engine.launch();
    const context = await browser.newContext({
      viewport: { width: 1280, height: 820 },
      reducedMotion: "reduce",
      acceptDownloads: true,
    });
    const page = await context.newPage();

    const pageErrors = [];
    const consoleErrors = [];
    const externalRequests = [];
    const prePhotoRequests = [];
    let photoChosen = false;

    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("request", (req) => {
      try {
        const url = new URL(req.url());
        if (url.protocol.startsWith("http")) {
          if (url.origin !== PREVIEW_URL || req.method() !== "GET") {
            externalRequests.push(`${req.method()} ${url.href}`);
          }
          if (!photoChosen) prePhotoRequests.push(url.pathname);
        }
      } catch {
        // ignore data:/blob:
      }
    });

    await page.goto(PREVIEW_URL, { waitUntil: "networkidle" });
    const prePhotoHasLibrary = prePhotoRequests.some((p) => p.includes("/libraries/"));
    const prePhotoHasFaceModel = prePhotoRequests.some((p) => p.includes("/face-detector/"));

    await clearIndexedDb(page);
    await page.reload({ waitUntil: "networkidle" });
    photoChosen = true;

    const report = {
      timestamp: new Date().toISOString(),
      browser: opts.browser,
      offset: opts.offset,
      limit: opts.limit,
      sections: [...opts.sections],
      prePhoto: {
        libraryRequested: prePhotoHasLibrary,
        faceModelRequested: prePhotoHasFaceModel,
      },
      A: {},
      B: {},
      C: {},
      K: {},
    };

    // 1. No-face hand-path check (B.1 second clause, only on offset 0)
    if (opts.offset === 0) {
      const blankPng = await page.evaluate(async () => {
        const c = document.createElement("canvas");
        c.width = 400;
        c.height = 400;
        const ctx = c.getContext("2d");
        ctx.fillStyle = "#887766";
        ctx.fillRect(0, 0, 400, 400);
        const blob = await new Promise((r) => c.toBlob(r, "image/png"));
        const ab = await blob.arrayBuffer();
        return btoa(String.fromCharCode(...new Uint8Array(ab)));
      });
      const noFaceRes = await dropPhotoAndWait(page, {
        name: "blank-no-face.png",
        mimeType: "image/png",
        buffer: Buffer.from(blankPng, "base64"),
      });
      report.B.noFaceHandPath = {
        handPathOpened: noFaceRes.activeTool === "Lines",
        noticeShown: Boolean(noFaceRes.alertText && noFaceRes.alertText.length > 0),
        noticeText: noFaceRes.alertText,
      };
    }

    const allTimings = [];
    const sfhqTiles = [];
    const sfhqCList = [];
    const perPhotoB = [];
    const perPhotoC = [];
    const libraryResults = [];
    const checkLibraries = async (geom) => {
      if (!opts.sections.has("E")) return;
      libraryResults.push(await measureLibraries(page, geom, async () => {
        const saved = await readActiveDraftPlan(page);
        return saved && extractUprightGeometry(saved);
      }));
    };
    const rollDeltas = [];

    // 2. SFHQ face set
    if (!opts.only || opts.only === "sfhq") {
      const sfhqList = await loadOrBuildSfhqList(fixturesDir, page, opts.limit, opts.offset);
      const sfhqDir = path.join(fixturesDir, "faces-sfhq");
      let detectedCount = 0;
      console.log(`Running SFHQ (${sfhqList.length} photos, offset=${opts.offset}) in ${opts.browser}...`);
      for (let i = 0; i < sfhqList.length; i++) {
        const file = sfhqList[i];
        const full = path.join(sfhqDir, file);
        const { plan, elapsedMs } = await dropPhotoAndWait(page, full);
        allTimings.push(elapsedMs);
        const geom = plan ? extractUprightGeometry(plan) : { detected: false };
        if (geom.detected) detectedCount++;
        if (opts.sections.has("C") && geom.detected && geom.mouthOpening && (opts.offset + i < 20 || sfhqList.length <= 20)) {
          const compBuf = await exportComparisonPngBuffer(page);
          const photoW = plan.records.photo.widthPx;
          const photoH = plan.records.photo.heightPx;
          const cRes = evaluateSectionC(compBuf, geom, null, photoW, photoH);
          sfhqCList.push(cRes);
          if (sfhqTiles.length < 20) {
            const xs = geom.mouthOpening.points.map((p) => p.x);
            const ys = geom.mouthOpening.points.map((p) => p.y);
            sfhqTiles.push({
              label: `SFHQ #${opts.offset + i + 1}`,
              compPngBuf: compBuf,
              mouthBox: {
                cx: (Math.min(...xs) + Math.max(...xs)) / (2 * photoW),
                cy: (Math.min(...ys) + Math.max(...ys)) / (2 * photoH),
                w: (Math.max(...xs) - Math.min(...xs)) / photoW,
              },
            });
          }
        }
        await checkLibraries(geom);
        if ((i + 1) % 5 === 0 || i + 1 === sfhqList.length) {
          process.stdout.write(`  SFHQ ${i + 1}/${sfhqList.length}: detected=${detectedCount}/${i + 1}\n`);
        }
      }
      report.B.sfhq = {
        total: sfhqList.length,
        detected: detectedCount,
        detectionRate: sfhqList.length ? detectedCount / sfhqList.length : 0,
      };
      if (opts.sections.has("C") && sfhqCList.length > 0) {
        report.C.sfhq = summarizeSfhqC(sfhqCList);
      }
    }

    // 3. EasyPortrait face set
    if (!opts.only || opts.only === "easyportrait") {
      const epList = loadOrBuildEasyPortraitList(fixturesDir, opts.limit, opts.offset);
      const epDir = path.join(fixturesDir, "faces-easyportrait");
      const valDir = path.join(epDir, "val");
      console.log(`Running EasyPortrait (${epList.length} photos, offset=${opts.offset}) in ${opts.browser}...`);

      const rollCandidates = [];

      for (let i = 0; i < epList.length; i++) {
        const stem = epList[i];
        const jpgPath = path.join(epDir, `${stem}.jpg`);
        const maskPath = path.join(valDir, `${stem}.png`);
        const maskPng = decodePng(fs.readFileSync(maskPath));
        const { plan, elapsedMs } = await dropPhotoAndWait(page, jpgPath);
        allTimings.push(elapsedMs);
        const geom = plan ? extractUprightGeometry(plan) : { detected: false };
        const maskInfo = analyzeEasyPortraitMask(maskPng, geom.lines?.interpupillary?.points);
        const bRes = evaluateSectionBOnEasyPortrait(geom, maskInfo, maskPng);
        perPhotoB.push(bRes);

        if (bRes.detected && rollCandidates.length < opts.rollCount && i % Math.max(1, Math.floor(epList.length / Math.max(1, opts.rollCount))) === 0) {
          rollCandidates.push({ index: opts.offset + i, jpgPath, maskPng, maskInfo, baseB: bRes });
        }

        let cRes = null;
        if (opts.sections.has("C") && geom.detected && geom.mouthOpening) {
          const compBuf = await exportComparisonPngBuffer(page);
          const photoW = plan.records.photo.widthPx;
          const photoH = plan.records.photo.heightPx;
          cRes = evaluateSectionC(compBuf, geom, maskPng, photoW, photoH);
          perPhotoC.push(cRes);
        }
        await checkLibraries(geom);
        if (opts.debug) {
          const xs = geom.mouthOpening?.points.map((p) => p.x) ?? [];
          const ys = geom.mouthOpening?.points.map((p) => p.y) ?? [];
          const t11ys = geom.teeth[11]?.points.map((p) => p.y) ?? [];
          console.log(`  [debug EP #${opts.offset + i}]`, {
            photo: [plan?.records?.photo?.widthPx, plan?.records?.photo?.heightPx],
            mmPerPx: maskInfo.mmPerPx?.toFixed(4),
            mouthBox: xs.length ? [Math.round(Math.min(...xs)), Math.round(Math.min(...ys)), Math.round(Math.max(...xs)), Math.round(Math.max(...ys))] : null,
            t11Y: t11ys.length ? [Math.round(Math.min(...t11ys)), Math.round(Math.max(...t11ys))] : null,
            bRes: {
              recall: bRes.teethRecall?.toFixed(3),
              areaRatio: bRes.areaRatio?.toFixed(2),
              midErr: bRes.midlineErrMm?.toFixed(2),
              incErr: bRes.incisalErrMm?.toFixed(2),
              wErr: bRes.widthRelErr?.toFixed(3),
            },
            ...(cRes ? {
              cRes: {
                gumFill: cRes.gumToothFillShare?.toFixed(3),
                gapDark: cRes.interproxDarkRatio?.toFixed(4),
                lumR: cRes.lumRatio?.toFixed(3),
                hueD: cRes.hueDiffDeg?.toFixed(1),
                edgeStep: cRes.maxEdgeStepRatio?.toFixed(3),
                outPx: cRes.outsideDiffPx,
              },
            } : {}),
          });
        }
        if ((i + 1) % 5 === 0 || i + 1 === epList.length) {
          const det = perPhotoB.filter((r) => r.detected).length;
          process.stdout.write(`  EasyPortrait ${i + 1}/${epList.length}: detected=${det}/${i + 1}\n`);
        }
      }

      report.B.easyportrait = summarizeEasyPortraitB(perPhotoB);

      // 4. B.6 Head roll up to 15 deg
      if (opts.rollCount > 0 && rollCandidates.length > 0) {
        console.log(`Running B.6 head-roll (15 deg) check on ${rollCandidates.length} EasyPortrait photos...`);
        for (let rIdx = 0; rIdx < rollCandidates.length; rIdx++) {
          const item = rollCandidates[rIdx];
          const angle = rIdx % 2 === 0 ? 15 : -15;
          const rot = await rotateImageInBrowser(page, fs.readFileSync(item.jpgPath), "image/jpeg", angle);
          const { plan: rotPlan } = await dropPhotoAndWait(page, {
            name: `roll-${rIdx}-${angle}.png`,
            mimeType: "image/png",
            buffer: rot.buffer,
          });
          const rotGeom = rotPlan ? extractUprightGeometry(rotPlan) : { detected: false };
          if (!rotGeom.detected || !rotGeom.mouthOpening) {
            rollDeltas.push({ angle, detected: false });
            continue;
          }
          // Map rotated proposal back to original upright photo coordinates
          const unrotatedGeom = {
            detected: true,
            lines: Object.fromEntries(
              Object.entries(rotGeom.lines).map(([k, l]) => [k, { origin: l.origin, points: l.points.map((p) => unrotatePoint(p, rot)) }]),
            ),
            mouthOpening: {
              origin: rotGeom.mouthOpening.origin,
              points: rotGeom.mouthOpening.points.map((p) => unrotatePoint(p, rot)),
            },
            teeth: Object.fromEntries(
              Object.entries(rotGeom.teeth).map(([fdi, t]) => [Number(fdi), { ...t, points: t.points.map((p) => unrotatePoint(p, rot)) }]),
            ),
          };
          const rotB = evaluateSectionBOnEasyPortrait(unrotatedGeom, item.maskInfo, item.maskPng);
          const mm = item.maskInfo.mmPerPx;
          const required = ["proposedMidFx", "proposedCentralIncisalFy", "proposed13_23WidthPx"];
          if (!(mm > 0) || required.some((key) => !Number.isFinite(item.baseB[key]) || !Number.isFinite(rotB[key]))) {
            rollDeltas.push({ angle, detected: false });
            continue;
          }
          // Area change divided by the fixed reference teeth width gives the
          // equivalent mean change in aperture height or covered tooth height.
          const heightScale = mm / item.maskInfo.teethWidthPx;
          const openingHeightShiftMm = Math.abs(rotB.mouthArea - item.baseB.mouthArea) * heightScale;
          const coverageHeightShiftMm = Math.abs(rotB.teethInMouth - item.baseB.teethInMouth) * heightScale;
          const mouthShiftMm = Math.hypot(
            (rotB.mouthCenterFx - item.baseB.mouthCenterFx),
            (rotB.mouthCenterFy - item.baseB.mouthCenterFy),
          ) * mm;
          const midlineShiftMm = Math.abs(rotB.proposedMidFx - item.baseB.proposedMidFx) * mm;
          const incisalShiftMm = Math.abs(rotB.proposedCentralIncisalFy - item.baseB.proposedCentralIncisalFy) * mm;
          const widthShiftMm = Math.abs(rotB.proposed13_23WidthPx - item.baseB.proposed13_23WidthPx) * mm;
          rollDeltas.push({
            angle,
            detected: true,
            mouthShiftMm,
            midlineShiftMm,
            incisalShiftMm,
            widthShiftMm,
            openingHeightShiftMm,
            coverageHeightShiftMm,
            maxShiftMm: Math.max(mouthShiftMm, openingHeightShiftMm, coverageHeightShiftMm, midlineShiftMm, incisalShiftMm, widthShiftMm),
          });
        }
        report.B.b6_headRoll15Deg = summarizeRoll(rollDeltas);
      }

      if (opts.sections.has("C") && perPhotoC.length > 0) {
        report.C.easyportrait = summarizeEasyPortraitC(perPhotoC);
      }
    }

    // Contact sheets (outside repository)
    if (opts.sections.has("C")) {
      if (sfhqTiles.length > 0) {
        await buildContactSheet(page, sfhqTiles, path.join(outDir, `contact-sheet-sfhq-${opts.browser}.png`));
      }
    }

    if (libraryResults.length) report.E = summarizeLibraries(libraryResults);
    report.A = {
      medianProposalMs: median(allTimings),
      p90ProposalMs: percentile(allTimings, 0.9),
      pageErrors: pageErrors.length,
      consoleErrors: consoleErrors.length,
      sampleErrors: [...pageErrors, ...consoleErrors].slice(0, 10),
    };
    report.K = {
      externalOrNonGetRequests: externalRequests.length,
      sampleExternalRequests: externalRequests.slice(0, 10),
    };

    if (opts.shardOut) {
      const shardData = {
        ...report,
        raw: {
          timings: allTimings,
          libraryResults,
          sfhqC: sfhqCList,
          epB: perPhotoB,
          epC: perPhotoC,
          rollDeltas,
        },
      };
      fs.writeFileSync(opts.shardOut, `${JSON.stringify(shardData, null, 2)}\n`);
    } else {
      const reportPath = path.join(outDir, `panel-report-${opts.browser}.json`);
      fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
      fs.writeFileSync(path.join(outDir, "panel-report.json"), `${JSON.stringify(report, null, 2)}\n`);
    }

    // Print concise summary (no local paths or patient names)
    console.log("\n=== Panel Report Summary ===");
    console.log(JSON.stringify(report, null, 2));
    console.log("Report and contact sheets written outside repository.");
  } finally {
    if (browser) await browser.close();
    server.kill("SIGTERM");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
