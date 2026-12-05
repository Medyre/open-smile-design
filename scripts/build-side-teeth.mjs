#!/usr/bin/env node
/**
 * The canines, premolars and molars of the three built-in crown sets, from the University of Dundee
 * School of Dentistry's permanent dentition (https://sketchfab.com/DundeeDental, CC BY 4.0): whole
 * anatomical crowns — their cusps, proximal walls and the cemento-enamel junction as the cervical
 * line — in place of the scanned crowns, whose side teeth a scanner saw only from the cheek.
 *
 *   node scripts/build-side-teeth.mjs <dundee crowns folder> [--write]
 *
 * The folder holds the Dundee crowns of the patient's left side cut at the cemento-enamel junction
 * and closed (`<fdi>.stl`, `library.json`, millimetres, x to the patient's left, y posterior, z up).
 * For every set (`public/libraries/natural*`) and every left canine, premolar and molar it holds:
 *
 * - the Dundee crown is stood upright: its long axis (the tooth's, root to cusp) on the vertical, its
 *   mesiodistal axis along the arch tangent the loader computes at that tooth from the set's own
 *   centres (`naturalLibrary.ts`, `archTangentForLeftTooth`), its buccal face to the front;
 * - it is scaled by one factor per jaw, the set's own incisors against Dundee's (the mean of the
 *   ratios of the two incisors' widths along the arch and of the central's length), so each set's side
 *   teeth keep the Dundee proportions among themselves and are as large as its own incisors ask;
 * - it is put at the set's centre of that tooth, which the metadata keeps unchanged, so the incisors'
 *   arch tangents (and so the incisors themselves) are exactly as before.
 *
 * Without `--write` it only prints the factors and sizes.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const LIBS = join(HERE, "..", "public", "libraries");
const SETS = ["natural", "natural-2", "natural-3"];
const SIDE = [23, 24, 25, 26, 27, 33, 34, 35, 36, 37];
const [src, flag] = process.argv.slice(2);
if (!src) { console.error("usage: node scripts/build-side-teeth.mjs <dundee crowns folder> [--write]"); process.exit(2); }
const write = flag === "--write";

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };

function readStl(path) {
  const buf = readFileSync(path);
  const n = buf.readUInt32LE(80);
  if (84 + 50 * n !== buf.length) throw new Error(`${path}: not a binary STL`);
  const tris = [];
  for (let i = 0; i < n; i++) {
    const o = 84 + 50 * i + 12;
    const t = [];
    for (let k = 0; k < 3; k++) t.push([buf.readFloatLE(o + 12 * k), buf.readFloatLE(o + 12 * k + 4), buf.readFloatLE(o + 12 * k + 8)]);
    tris.push(t);
  }
  return tris;
}

function writeStl(path, tris, header) {
  const buf = Buffer.alloc(84 + 50 * tris.length);
  buf.write(header.slice(0, 80), 0, "ascii");
  buf.writeUInt32LE(tris.length, 80);
  tris.forEach((t, i) => {
    const o = 84 + 50 * i;
    const nrm = cross(sub(t[1], t[0]), sub(t[2], t[0]));
    const l = Math.hypot(...nrm) || 1;
    [nrm[0] / l, nrm[1] / l, nrm[2] / l, ...t.flat()].forEach((v, k) => buf.writeFloatLE(v, o + 4 * k));
  });
  writeFileSync(path, buf);
}

/** The loader's arch tangent at a left tooth (`archTangentForLeftTooth`). */
function tangent(meta, fdi) {
  const c = meta.teeth[fdi].centre_mm;
  const mid = fdi < 30 ? meta.midline_x.upper : meta.midline_x.lower;
  const prev = fdi % 10 === 1 ? [2 * mid - c[0], c[1], c[2]] : meta.teeth[fdi - 1]?.centre_mm ?? c;
  const next = meta.teeth[fdi + 1]?.centre_mm ?? c;
  const t = [next[0] - prev[0], next[1] - prev[1], 0];
  return norm(t);
}

/** Extents of a crown along the tangent (width) and the vertical (length), as the loader measures them. */
function extents(tris, t) {
  let w0 = Infinity, w1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const tri of tris) for (const p of tri) {
    const w = p[0] * t[0] + p[1] * t[1];
    w0 = Math.min(w0, w); w1 = Math.max(w1, w); z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]);
  }
  return { width: w1 - w0, length: z1 - z0 };
}

const dundee = JSON.parse(readFileSync(join(src, "library.json"), "utf8"));
const dTris = Object.fromEntries([21, 22, 31, 32, ...SIDE].map((f) => [f, readStl(join(src, `${f}.stl`))]));
const dExt = (f) => extents(dTris[f], tangent(dundee, f));

for (const set of SETS) {
  const dir = join(LIBS, set);
  const meta = JSON.parse(readFileSync(join(dir, "library.json"), "utf8"));
  const own = (f) => extents(readStl(join(dir, meta.teeth[f].file)), tangent(meta, f));
  const factor = {};
  for (const [jaw, c, l] of [["upper", 21, 22], ["lower", 31, 32]]) {
    const width = (own(c).width + own(l).width) / (dExt(c).width + dExt(l).width);
    const length = own(c).length / dExt(c).length;
    factor[jaw] = (width + length) / 2;
    console.log(`${set} ${jaw}: incisor widths ×${width.toFixed(3)}, central length ×${length.toFixed(3)} → ×${factor[jaw].toFixed(3)}`);
  }
  for (const fdi of SIDE) {
    const entry = meta.teeth[fdi];
    if (!entry) continue; // a tooth the set does not hold is taken from the first set by the loader
    const d = dundee.teeth[fdi];
    const s = fdi < 30 ? factor.upper : factor.lower;
    // Dundee's frame of the tooth: root direction, mesiodistal along its arch, buccolingual.
    const root = norm(d.long_axis_to_occlusal.map((v) => -v));
    const td = tangent(dundee, fdi);
    const md = norm(sub(td, root.map((v) => v * dot(td, root))));
    const bd = cross(md, root);
    // The set's: the root straight up (upper) or down (lower), the mesiodistal axis along the set's arch.
    const rootS = fdi < 30 ? [0, 0, 1] : [0, 0, -1];
    const ms = tangent(meta, fdi);
    const bs = cross(ms, rootS);
    const cd = d.centre_mm;
    const placed = dTris[fdi].map((tri) => tri.map((p) => {
      const q = sub(p, cd);
      const X = dot(q, md) * s, Y = dot(q, root) * s, Z = dot(q, bd) * s;
      return [X * ms[0] + Y * rootS[0] + Z * bs[0], X * ms[1] + Y * rootS[1] + Z * bs[1], X * ms[2] + Y * rootS[2] + Z * bs[2]];
    }));
    // Its vertices' mean on the set's centre of the tooth.
    const mean = [0, 0, 0];
    let n = 0;
    for (const tri of placed) for (const p of tri) { mean[0] += p[0]; mean[1] += p[1]; mean[2] += p[2]; n++; }
    const shift = sub(entry.centre_mm, mean.map((v) => v / n));
    const tris = placed.map((tri) => tri.map((p) => [p[0] + shift[0], p[1] + shift[1], p[2] + shift[2]]));
    const e = extents(tris, ms);
    console.log(`  ${set} ${fdi}: width ${entry.crown_width_mm} → ${e.width.toFixed(2)} mm, height ${entry.crown_height_mm} → ${e.length.toFixed(2)} mm`);
    if (!write) continue;
    writeStl(join(dir, entry.file), tris, `Dundee ${fdi} (CC BY 4.0), upright on ${set}'s arch, x${s.toFixed(3)}`);
    const { scan_fit_p95_mm: _fit, ...rest } = entry;
    meta.teeth[fdi] = {
      ...rest,
      crown_height_mm: Number(e.length.toFixed(2)),
      crown_width_mm: Number(e.width.toFixed(2)),
      long_axis_to_occlusal: fdi < 30 ? [0, 0, -1] : [0, 0, 1],
      faces: tris.length,
      source: "dundee",
    };
  }
  if (write) writeFileSync(join(dir, "library.json"), JSON.stringify(meta, null, 1) + "\n");
}
