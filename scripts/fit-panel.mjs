#!/usr/bin/env node
/**
 * Fit panel (`pnpm panel:fit`): runs the page over the smile panel the way a
 * person does (New project → photo → Design smile → Done), downloads the
 * before / after picture and the saved work file, and measures how the drawn
 * crowns follow the visible teeth, with the numbers of ACCEPTANCE "The panel"
 * sections A–C (`panelSections.mjs`): time to the proposal, errors, a face
 * found, the mouth opening against the mask, the midline, the after picture
 * outside the opening, its enamel against the photo's teeth, its edge, the lips;
 * `--roll=N` repeats N masked photos turned by 15° (B.6). Every request that is
 * not a GET to the page's own origin is counted (K.1).
 *
 * Private photos are read only from `SMILE_PRIVATE_FIXTURES`; every output is
 * written outside the repository (`--out=`, default
 * `$SMILE_PRIVATE_FIXTURES/fit-panel/`). Nothing here is committed.
 *
 *   SMILE_PRIVATE_FIXTURES=… node scripts/fit-panel.mjs --set=sfhq --limit=12 --label=after
 *   options: --set=sfhq|easyportrait  --offset=N --limit=N --label=NAME --skip-build
 *            --shade=<preset id> (choose a shade preset before the export)
 *            --roll=N (B.6 on the first N masked photos, turned +15° and −15° in turn)
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";
import { readZip } from "../src/export/zipArchive.ts";
import { decodePng, encodePng } from "./png.mjs";
import { fitMetrics, truthMetrics } from "./fitMetrics.mjs";
import { maskTruth, rollShift, rotatePhoto, sectionB, sectionC, summarizeSections, unrotateGeometry, uprightGeometry } from "./panelSections.mjs";

const MODULE_ROOT = path.resolve(import.meta.dirname, "..");
const REPO_ROOT = path.resolve(MODULE_ROOT, "../..");
const PORT = Number(process.env.SMILE_PANEL_PORT || 5177);
const URL_ROOT = `http://127.0.0.1:${PORT}`;

function args() {
  const o = { set: "sfhq", offset: 0, limit: 12, label: "run", skipBuild: false, out: null, shade: null, keep: false, truth: null, roll: 0 };
  for (const a of process.argv.slice(2)) {
    const [k, v] = a.replace(/^--/, "").split("=");
    if (k === "skip-build") o.skipBuild = true;
    else if (k === "keep") o.keep = true;
    else if (k === "offset" || k === "limit" || k === "roll") o[k] = Number(v);
    else if (k in o) o[k] = v;
  }
  return o;
}

function outsideRepo(dir) {
  const rel = path.relative(REPO_ROOT, path.resolve(dir));
  if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) throw new Error("Refusing to write inside the repository");
}

async function preview() {
  try { await fetch(URL_ROOT); throw new Error(`port ${PORT} is taken by another server; set SMILE_PANEL_PORT`); } catch (e) { if (String(e.message).startsWith("port")) throw e; }
  const proc = spawn("pnpm", ["exec", "vite", "preview", "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"], { cwd: MODULE_ROOT, stdio: "ignore" });
  const until = Date.now() + 20_000;
  while (Date.now() < until) {
    try { if ((await fetch(URL_ROOT)).ok) return proc; } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  proc.kill();
  throw new Error("preview did not start");
}

function list(fixtures, set, offset, limit) {
  const name = set === "sfhq" ? "sfhq-smile.txt" : "easyportrait-smile.txt";
  const all = fs.readFileSync(path.join(fixtures, "panel", name), "utf8").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  return all.slice(offset, offset + limit).map((stem) => set === "sfhq"
    ? { id: stem, photo: path.join(fixtures, "faces-sfhq", stem), mask: null }
    : { id: stem, photo: path.join(fixtures, "faces-easyportrait", `${stem}.jpg`), mask: path.join(fixtures, "faces-easyportrait", "val", `${stem}.png`) });
}

async function plainFiles(page) {
  await page.evaluate(() => {
    for (const name of ["showSaveFilePicker", "showOpenFilePicker"]) Object.defineProperty(window, name, { value: undefined, configurable: true });
  });
}

/** The saved work file, read back: the active design plan. */
async function savedPlan(page) {
  await plainFiles(page);
  const download = page.waitForEvent("download");
  await page.keyboard.press("ControlOrMeta+s");
  const entries = await readZip(new Uint8Array(fs.readFileSync(await (await download).path())));
  const manifest = JSON.parse(new TextDecoder().decode(entries.get("open-smile-design.json")));
  const plans = [];
  for (const db of manifest.databases) for (const store of db.stores) for (const rec of store.records) {
    const v = typeof rec.value === "string" ? safeJson(rec.value) : rec.value;
    if (v && typeof v === "object" && v.teeth && v.face && v.frames) plans.push(v);
    else if (v && typeof v === "object" && v.plan && v.plan.teeth) plans.push(v.plan);
  }
  return plans.at(-1) ?? null;
}
function safeJson(s) { try { return JSON.parse(s); } catch { return null; } }

async function runOne(page, item, opts) {
  await page.goto(URL_ROOT);
  await page.getByRole("button", { name: "New project", exact: true }).click();
  const records = page.getByRole("region", { name: "Project files" });
  // A.1: from the photo to the drawn teeth, the presses made as soon as they can be.
  const t0 = Date.now();
  await records.getByLabel("Add face photo", { exact: true }).setInputFiles(item.photo);
  await records.getByRole("button", { name: "Design smile", exact: true }).click();
  const chart = page.getByRole("dialog", { name: "Teeth to design" });
  await chart.waitFor({ state: "visible", timeout: 30_000 });
  await chart.getByRole("button", { name: "Done", exact: true }).click();
  const drawn = await page.locator(".sd-scene-tooth .sd-scene-stroke").first().waitFor({ timeout: 20_000 }).then(() => true, () => false);
  const proposalMs = drawn ? Date.now() - t0 : null;
  await page.waitForTimeout(1500);
  if (opts.shade) {
    await page.getByRole("button", { name: "Design parameters", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Design parameters" });
    await dialog.getByRole("radiogroup", { name: "Group" }).getByRole("radio", { name: "Colour" }).click();
    await dialog.getByRole("radiogroup", { name: "Shade" }).getByRole("radio", { name: opts.shade, exact: true }).click();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(600);
  }
  const download = page.waitForEvent("download", { timeout: 30_000 });
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await page.getByRole("button", { name: "Download before and after", exact: true }).click();
  const comparison = fs.readFileSync(await (await download).path());
  const plan = await savedPlan(page).catch(() => null);
  return { comparison, plan, proposalMs };
}

/** The mouth of the after half, cropped square-ish around the opening, `w` px wide. */
function mouthCrop(png, plan, w = 360, h = 200) {
  const half = png.width / 2;
  const m = plan?.face?.mouthOpening?.points;
  const P = plan?.frames?.["upright<-photo"];
  // The picture's half is the photo at the export's own scale (EasyPortrait photos come out at 0.83).
  const k = plan?.records?.photo?.widthPx ? half / plan.records.photo.widthPx : 1;
  const toUp = (p) => (P ? { x: k * (P[0] * p.x + P[1] * p.y + P[2]), y: k * (P[3] * p.x + P[4] * p.y + P[5]) } : { x: k * p.x, y: k * p.y });
  let cx = half / 2, cy = png.height * 0.7, span = half * 0.4;
  if (m?.length) {
    const pts = m.map(toUp);
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    cx = (Math.min(...xs) + Math.max(...xs)) / 2; cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    span = (Math.max(...xs) - Math.min(...xs)) * 1.15;
  }
  const crops = [];
  for (const side of [0, 1]) {
    const out = new Uint8Array(w * h * 4);
    const sx = span / w, x0 = side * half + cx - span / 2, y0 = cy - (h * sx) / 2;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const px = Math.round(x0 + x * sx), py = Math.round(y0 + y * sx);
      const o = (y * w + x) * 4;
      if (px < side * half || px >= (side + 1) * half || py < 0 || py >= png.height) { out[o + 3] = 255; continue; }
      const i = (py * png.width + px) * png.channels;
      out[o] = png.data[i]; out[o + 1] = png.data[i + 1]; out[o + 2] = png.data[i + 2]; out[o + 3] = 255;
    }
    crops.push(out);
  }
  return { w, h, before: crops[0], after: crops[1] };
}

/** Tiles: rows of [before | after] crops. */
function sheet(tiles, cols = 2, pad = 6) {
  const { w, h } = tiles[0];
  const cellW = w * 2 + pad, rows = Math.ceil(tiles.length / cols);
  const W = cols * cellW + pad, H = rows * (h + pad) + pad;
  const out = new Uint8Array(W * H * 4).fill(30);
  for (let i = 0; i < out.length; i += 4) out[i + 3] = 255;
  tiles.forEach((t, k) => {
    const ox = pad + (k % cols) * cellW, oy = pad + Math.floor(k / cols) * (h + pad);
    for (const [j, src] of [[0, t.before], [1, t.after]]) for (let y = 0; y < h; y++) {
      const row = src.subarray(y * w * 4, (y + 1) * w * 4);
      out.set(row, ((oy + y) * W + ox + j * w) * 4);
    }
  });
  return encodePng(W, H, out);
}

async function main() {
  const opts = args();
  const fixtures = process.env.SMILE_PRIVATE_FIXTURES;
  if (!fixtures) throw new Error("Set SMILE_PRIVATE_FIXTURES");
  const out = path.resolve(opts.out || path.join(fixtures, "fit-panel"));
  outsideRepo(out);
  fs.mkdirSync(out, { recursive: true });
  if (!opts.skipBuild) execFileSync("pnpm", ["build"], { cwd: MODULE_ROOT, stdio: "inherit" });
  const server = await preview();
  const browser = await chromium.launch();
  const results = [];
  const tiles = [];
  const truth = opts.truth ? JSON.parse(fs.readFileSync(opts.truth, "utf8")) : null;
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 820 }, reducedMotion: "reduce", acceptDownloads: true });
    const page = await context.newPage();
    const errors = [], consoleErrors = [], outward = [], beforePhoto = [];
    let photoChosen = false;
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      // The face model's runtime writes its INFO lines through console.error; they are not errors.
      if (m.type() === "error" && !/^INFO:/.test(m.text())) consoleErrors.push(m.text().slice(0, 300));
      if (m.type() === "warning" || m.type() === "error") console.log("  console:", m.text().slice(0, 300));
    });
    page.on("dialog", (d) => void d.accept());
    // K.1: every request a GET to the page's own origin; E.2: no library or face model before a photo.
    page.on("request", (req) => {
      const url = new URL(req.url());
      if (!url.protocol.startsWith("http")) return;
      if (url.origin !== URL_ROOT || req.method() !== "GET") outward.push(`${req.method()} ${url.origin}${url.pathname}`);
      if (!photoChosen) beforePhoto.push(url.pathname);
    });
    await page.goto(URL_ROOT, { waitUntil: "networkidle" });
    const prePhoto = {
      libraryRequested: beforePhoto.some((p) => p.includes("/libraries/")),
      faceModelRequested: beforePhoto.some((p) => p.includes("/face-detector/")),
    };
    photoChosen = true;
    const rolls = [];
    for (const item of list(fixtures, opts.set, opts.offset, opts.limit)) {
      const t0 = Date.now();
      const errorsBefore = errors.length + consoleErrors.length;
      try {
        const { comparison, plan, proposalMs } = await runOne(page, item, opts);
        if (opts.keep) fs.writeFileSync(path.join(out, `comparison-${opts.set}-${opts.label}-${results.length + 1}.png`), comparison);
        if (opts.keep && plan) fs.writeFileSync(path.join(out, `plan-${opts.set}-${opts.label}-${results.length + 1}.json`), JSON.stringify(plan));
        const png = decodePng(comparison);
        const mask = item.mask ? decodePng(fs.readFileSync(item.mask)) : null;
        const m = plan ? fitMetrics(png, plan, mask) : null;
        const mark = truth?.faces.find((f) => f.i === opts.offset + results.length + 1);
        if (m && mark) Object.assign(m.summary, truthMetrics(plan, mark));
        // Sections A–C of ACCEPTANCE.
        const geom = plan ? uprightGeometry(plan) : { detected: false, teeth: {} };
        const sections = { proposalMs, faceFound: geom.detected, errors: errors.length + consoleErrors.length - errorsBefore };
        let base = null, maskInfo = null;
        if (mask) {
          maskInfo = maskTruth(mask, geom.lines?.interpupillary?.points);
          base = sectionB(geom, maskInfo, mask);
          sections.B = { detected: base.detected, teethRecall: base.teethRecall, areaRatio: base.areaRatio, midlineErrMm: base.midlineErrMm };
        }
        if (geom.detected && geom.mouthOpening) sections.C = sectionC(png, geom, mask, plan.records.photo.widthPx, plan.records.photo.heightPx);
        results.push({ index: results.length, ms: Date.now() - t0, ...m, ...sections });
        if (plan) tiles.push(mouthCrop(png, plan));
        process.stdout.write(`  ${results.length}: ${m ? JSON.stringify(m.summary) : "no plan"} ${JSON.stringify({ proposalMs, faceFound: geom.detected, B: sections.B, C: sections.C })}\n`);
        // B.6: the same photo turned by 15°, its proposal turned back and read on the same mask.
        if (base?.detected && rolls.length < opts.roll) {
          const angle = rolls.length % 2 ? -15 : 15;
          const rot = await rotatePhoto(page, fs.readFileSync(item.photo), "image/jpeg", angle);
          const turned = await runOne(page, { ...item, photo: { name: `turned-${rolls.length}.png`, mimeType: "image/png", buffer: rot.buffer } }, opts);
          const turnedGeom = turned.plan ? unrotateGeometry(uprightGeometry(turned.plan), rot) : { detected: false };
          rolls.push({ angle, ...rollShift(base, sectionB(turnedGeom, maskInfo, mask), maskInfo) });
          process.stdout.write(`     turned ${angle}°: ${JSON.stringify(rolls.at(-1))}\n`);
        }
      } catch (e) {
        results.push({ index: results.length, error: String(e.message || e).slice(0, 600) });
        await page.screenshot({ path: path.join(out, `error-${results.length}.png`) }).catch(() => {});
        process.stdout.write(`  ${results.length}: error ${String(e.message || e).slice(0, 600)}\n`);
      }
    }
    const name = `${opts.set}-${opts.label}`;
    if (tiles.length) fs.writeFileSync(path.join(out, `sheet-${name}.png`), sheet(tiles));
    const summary = summarize(results);
    const acceptance = summarizeSections(results, rolls);
    acceptance.A.a3_pageErrors = errors.length;
    acceptance.A.a3_consoleErrors = consoleErrors.length;
    acceptance.K = { k1_outwardRequests: outward.length, sample: [...new Set(outward)].slice(0, 10) };
    acceptance.E = { e2_beforePhoto: prePhoto };
    fs.writeFileSync(path.join(out, `report-${name}.json`), JSON.stringify({ opts: { ...opts, out: undefined }, summary, acceptance, results, rolls, pageErrors: errors.length, consoleErrors: consoleErrors.slice(0, 10) }, null, 2));
    console.log(JSON.stringify({ summary, acceptance, pageErrors: errors.length }, null, 2));
  } finally {
    await browser.close();
    server.kill();
  }
}

function median(v) { const s = v.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; }
function summarize(results) {
  const ok = results.filter((r) => r.summary);
  const keys = [...new Set(ok.flatMap((r) => Object.keys(r.summary)))];
  const out = { photos: results.length, measured: ok.length, errors: results.filter((r) => r.error).length };
  for (const k of keys) out[k] = median(ok.map((r) => r.summary[k]));
  const rate = (rs, k, limit) => { const v = rs.map((r) => r.summary[k]).filter(Number.isFinite); return v.length ? v.filter((x) => x <= limit).length / v.length : null; };
  if (keys.includes("pairSizeDiffMax")) Object.assign(out, {
    pairWidthWithin5pct: rate(ok, "pairWidthDiffMax", 0.05),
    pairHeightWithin5pct: rate(ok, "pairHeightDiffMax", 0.05),
    pairWithin5pct: rate(ok, "pairSizeDiffMax", 0.05),
    pairSizeDiffWorst: Math.max(...ok.map((r) => r.summary.pairSizeDiffMax).filter(Number.isFinite)),
    pairIncisalDiffWorstMm: Math.max(...ok.map((r) => r.summary.pairIncisalDiffMm).filter(Number.isFinite)),
  });
  const clear = ok.filter((r) => r.summary.unambiguous === 1);
  if (keys.includes("incisalErrMm")) Object.assign(out, {
    incisalWithin1mm: rate(ok, "incisalErrMm", 1), unambiguousPhotos: clear.length,
    incisalErrMmUnambiguous: median(clear.map((r) => r.summary.incisalErrMm)), incisalWithin1mmUnambiguous: rate(clear, "incisalErrMm", 1),
    seamWithin1mm: rate(ok, "seamErrMm", 1), widthWithin10pct: rate(ok, "widthRelErr", 0.1),
  });
  const abs = (k) => ok.map((r) => Math.abs(r.summary[k])).filter(Number.isFinite);
  if (keys.includes("incisalVsMarkMm")) Object.assign(out, {
    incisalVsMarkAbsMm: median(abs("incisalVsMarkMm")), incisalVsMarkWithin1mm: abs("incisalVsMarkMm").filter((v) => v <= 1).length / abs("incisalVsMarkMm").length,
    seamVsMarkAbsMm: median(abs("seamVsMarkMm")), seamVsMarkWithin1mm: abs("seamVsMarkMm").filter((v) => v <= 1).length / Math.max(1, abs("seamVsMarkMm").length),
  });
  return out;
}

main().catch((e) => { console.error(e); process.exit(1); });
