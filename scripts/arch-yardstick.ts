/**
 * The yardstick of the arch (`src/arch/`): fit arch and camera to the front six of real photographs
 * and predict where the premolars must appear, against today's fixed shares of the central's width.
 *
 *   node <vite-node> scripts/arch-yardstick.ts <truth.json> [out.json]
 *
 * The truth file lies outside the repository (the photographs are private). Per photograph:
 * `front` = { seams: {"14|13": x, "13|12": x, … "23|24": x}, zen: {"13": y, …}, inc: {"12": y, "11": y, …} }
 * (the canine and lateral zeniths and the incisors' edges, at the middle of their seams), and
 * `back` = { L: side, R: side }, side = { s45, s56, c3, c4, c5, z4, s34 } (seams between the
 * premolars and the first molar, tips [x, y] of the canine and the premolars' buccal cusps, the first
 * premolar's zenith [x, y], and the canine's distal seam where it corrects the front truth); null
 * where not seen; `width` the photograph's width in the same pixels (a seam within 3.5 % of the frame's
 * edge is where the tooth leaves the picture and is not counted). Errors are in shares of the centrals' mean width in the picture.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fitArch, type ArchFit, type ArchMarks } from "../src/arch";
import { EDGE_RISE_SHARE } from "../src/arch/seeArch";

type Side = { s45: number | null; s56: number | null; c3: number[] | null; c4: number[] | null; c5: number[] | null; z4?: number[] | null; s34?: number | null };
type Entry = { kind: string; width?: number; front: { seams: Record<string, number | null>; zen: Record<string, number | null>; inc: Record<string, number | null> }; back: { L: Side; R: Side } };

/** Today's shares (`fitPairedCrowns.ts`, `EXPECTED_WIDTH_RATIO.upper`): the first and second premolar. */
const TODAY_SHARE = [0.38, 0.26];

const [truthPath, outPath] = process.argv.slice(2);
if (!truthPath) throw new Error("usage: arch-yardstick.ts <truth.json> [out.json]");
const all = JSON.parse(readFileSync(truthPath, "utf8")) as Record<string, Entry>;
// ARCH_SUBSET=odd|even keeps every other photograph (a two-fold check of anything tuned on the truth).
const subset = process.env.ARCH_SUBSET;
const truth = Object.fromEntries(Object.entries(all).filter((_, i) => !subset || (subset === "odd") === (i % 2 === 1)));
type Opt = { bulge?: number; distance?: number; prior?: Record<string, number> };
const opt = (process.env.ARCH_OPTS ? JSON.parse(process.env.ARCH_OPTS) : {}) as Opt;

type Row = { name: string; kind: string; side: "L" | "R"; what: string; today: number; arch: number };

const kindOf = (tag: string) => (/contraster/.test(tag) ? "contraster" : /soft/.test(tag) ? "soft light" : "occlusion / other");

function measure(opt: Opt): { rows: Row[]; fits: Record<string, unknown> } {
const rows: Row[] = [];
const fits: Record<string, unknown> = {};
for (const [name, e] of Object.entries(truth)) {
  const S = { ...e.front.seams };
  if (e.back.L.s34 != null) S["14|13"] = e.back.L.s34;
  if (e.back.R.s34 != null) S["23|24"] = e.back.R.s34;
  const seamAt = (k: string) => S[k] ?? null;
  const mid = (a: string, b: string) => { const x = seamAt(a), y = seamAt(b); return x != null && y != null ? (x + y) / 2 : null; };
  const bounds: Record<string, [string, string]> = { "13": ["14|13", "13|12"], "12": ["13|12", "12|11"], "11": ["12|11", "11|21"], "21": ["11|21", "21|22"], "22": ["21|22", "22|23"], "23": ["22|23", "23|24"] };
  const zen = (f: string) => { const y = e.front.zen[f], x = mid(...bounds[f]!); return y != null && x != null ? { x, y } : null; };
  const inc = (f: string) => { const y = e.front.inc[f], x = mid(...bounds[f]!); return y != null && x != null ? { x, y } : null; };
  const wc = [mid("12|11", "11|21") !== null ? Math.abs(seamAt("11|21")! - seamAt("12|11")!) : null, mid("11|21", "21|22") !== null ? Math.abs(seamAt("21|22")! - seamAt("11|21")!) : null].filter((v): v is number => v !== null);
  if (!wc.length) continue;
  const Wc = wc.reduce((a, b) => a + b, 0) / wc.length;
  // Mid-crown heights for the seams: between the neighbours' zeniths and edges where both are known.
  const midY = (f: string) => { const z = e.front.zen[f], i = e.front.inc[f] ?? (f === "13" ? e.back.L.c3?.[1] : f === "23" ? e.back.R.c3?.[1] : undefined); return z != null && i != null ? (z + i) / 2 : null; };
  const pairs: [string, number, number][] = [["14|13", 13, 14], ["13|12", 12, 13], ["12|11", 11, 12], ["11|21", 11, 21], ["21|22", 21, 22], ["22|23", 22, 23], ["23|24", 23, 24]];
  const seams: { mesial: number; distal: number; x: number; y?: number }[] = [];
  for (const [k, a, b] of pairs) {
    const x = seamAt(k);
    if (x == null) continue;
    const ya = midY(String(a)), yb = midY(String(b));
    const y = ya != null && yb != null ? (ya + yb) / 2 : ya ?? undefined;
    seams.push({ mesial: a, distal: b, x, ...(y != null ? { y } : {}) });
  }
  const tips: { fdi: number; point: { x: number; y: number } }[] = [];
  for (const f of ["12", "11", "21", "22"]) { const p = inc(f); if (p) tips.push({ fdi: Number(f), point: p }); }
  if (e.back.L.c3) tips.push({ fdi: 13, point: { x: e.back.L.c3[0]!, y: e.back.L.c3[1]! } });
  if (e.back.R.c3) tips.push({ fdi: 23, point: { x: e.back.R.c3[0]!, y: e.back.R.c3[1]! } });
  const zeniths: { fdi: number; point: { x: number; y: number } }[] = [];
  for (const f of ["13", "12", "11", "21", "22", "23"]) { const p = zen(f); if (p) zeniths.push({ fdi: Number(f), point: p }); }
  const marks: ArchMarks = { seams, tips, zeniths };
  const t0 = performance.now();
  const fit: ArchFit | null = fitArch(marks, { kind: "retracted", teeth: { bulgeScale: opt.bulge ?? 1 }, ...(opt.prior ? { prior: opt.prior as never } : {}), ...(opt.distance ? { distanceMm: opt.distance } : {}) });
  const ms = performance.now() - t0;
  if (!fit) continue;
  fits[name] = { ok: fit.ok, rms: fit.rms, determined: fit.determined, ms, shape: fit.shape, yawDeg: (fit.camera.yaw * 180) / Math.PI, pitchDeg: (fit.camera.pitch * 180) / Math.PI, d: fit.camera.distanceMm, lat: fit.teeth.lateralFactor, can: fit.teeth.canineFactor };
  // Today's levels for the tips: the centrals' edge minus the rise of the class.
  const cEdges = ["11", "21"].map((f) => e.front.inc[f]).filter((v): v is number => v != null);
  const cZen = ["11", "21"].map((f) => e.front.zen[f]).filter((v): v is number => v != null);
  const edgeY = cEdges.length ? cEdges.reduce((a, b) => a + b, 0) / cEdges.length : null;
  const H = edgeY !== null && cZen.length ? edgeY - cZen.reduce((a, b) => a + b, 0) / cZen.length : null;
  for (const side of ["L", "R"] as const) {
    const b = e.back[side];
    const sign = side === "L" ? -1 : 1, q = side === "L" ? 1 : 2;
    const edgeOfFrame = (x: number | null | undefined) => x != null && !!e.width && (x < 0.035 * e.width || x > 0.965 * e.width);
    const s34 = seamAt(side === "L" ? "14|13" : "23|24");
    if (s34 == null) continue;
    const t45 = s34 + sign * TODAY_SHARE[0]! * Wc, t56 = t45 + sign * TODAY_SHARE[1]! * Wc;
    // Where the fit is not taken the page keeps today's way: so does the yardstick.
    const a45 = fit.ok ? fit.seen.get(q * 10 + 5)?.seam.x : t45, a56 = fit.ok ? fit.seen.get(q * 10 + 6)?.seam.x : t56;
    // Seams and x positions are signed distally (+: predicted further back than seen).
    const add = (what: string, today: number, arch: number | undefined, truthV: number | null | undefined) => {
      if (truthV == null || arch === undefined) return;
      // A seam at the frame's edge is where the tooth leaves the picture, not a seam.
      const uses45 = what === "seam 4|5" || what === "width 4" || what === "width 5", uses56 = what === "seam 5|6" || what === "width 5";
      if ((uses45 && edgeOfFrame(b.s45)) || (uses56 && edgeOfFrame(b.s56))) return;
      const k = / x$|^seam/.test(what) ? sign : 1;
      rows.push({ name, kind: kindOf(e.kind), side, what, today: (k * (today - truthV)) / Wc, arch: (k * (arch - truthV)) / Wc });
    };
    add("seam 4|5", t45, a45, b.s45);
    add("seam 5|6", t56, a56, b.s56);
    if (b.s45 != null) add("width 4", Math.abs(t45 - s34), a45 !== undefined ? Math.abs(a45 - s34) : undefined, Math.abs(b.s45 - s34));
    if (b.s45 != null && b.s56 != null) add("width 5", Math.abs(t56 - t45), a45 !== undefined && a56 !== undefined ? Math.abs(a56 - a45) : undefined, Math.abs(b.s56 - b.s45));
    if (edgeY !== null && H !== null) {
      const t4 = edgeY - EDGE_RISE_SHARE[3]! * H, t5 = edgeY - EDGE_RISE_SHARE[4]! * H;
      add("tip 4 y", t4, fit.ok ? fit.seen.get(q * 10 + 4)?.tip.y : t4, b.c4?.[1]);
      add("tip 5 y", t5, fit.ok ? fit.seen.get(q * 10 + 5)?.tip.y : t5, b.c5?.[1]);
    }
    add("tip 4 x", (s34 + t45) / 2, fit.ok ? fit.seen.get(q * 10 + 4)?.tip.x : (s34 + t45) / 2, b.c4?.[0]);
  }
}
return { rows, fits };
}

const stat = (v: number[]) => {
  const a = v.map(Math.abs).sort((x, y) => x - y);
  const med = a.length ? (a.length % 2 ? a[(a.length - 1) / 2]! : (a[a.length / 2 - 1]! + a[a.length / 2]!) / 2) : NaN;
  const mean = v.reduce((s, x) => s + x, 0) / Math.max(1, v.length);
  return { n: v.length, medianAbs: med, meanAbs: a.reduce((s, x) => s + x, 0) / Math.max(1, a.length), bias: mean };
};
if (process.env.ARCH_GRID) {
  for (const o of JSON.parse(process.env.ARCH_GRID) as Opt[]) {
    const { rows } = measure(o);
    const med = (what: string) => stat(rows.filter((r) => r.what === what).map((r) => r.arch)).medianAbs;
    const bias = (what: string) => stat(rows.filter((r) => r.what === what).map((r) => r.arch)).bias;
    const keys = ["seam 4|5", "seam 5|6", "width 4", "width 5", "tip 4 y"];
    const total = keys.slice(0, 4).reduce((a, k) => a + med(k), 0);
    console.log(JSON.stringify(o).padEnd(60), keys.map((k) => `${k} ${(med(k) * 100).toFixed(1)}/${(bias(k) * 100).toFixed(1)}`).join("  "), " sum", (total * 100).toFixed(1));
  }
  process.exit(0);
}
const { rows, fits } = measure(opt);
const groups = new Map<string, Row[]>();
for (const r of rows) for (const key of [r.what, `${r.what} · ${r.kind}`]) groups.set(key, [...(groups.get(key) ?? []), r]);
const summary: Record<string, unknown> = {};
const fmt = (x: number) => (x * 100).toFixed(1).padStart(6);
console.log("what".padEnd(40), "n".padStart(3), " today med|mean|bias   arch med|mean|bias   (% of a central's width)");
for (const [key, rs] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
  const t = stat(rs.map((r) => r.today)), a = stat(rs.map((r) => r.arch));
  summary[key] = { today: t, arch: a };
  console.log(key.padEnd(40), String(t.n).padStart(3), fmt(t.medianAbs), fmt(t.meanAbs), fmt(t.bias), "  ", fmt(a.medianAbs), fmt(a.meanAbs), fmt(a.bias));
}
const fitList = Object.values(fits) as { ok: boolean; rms: number; determined: number; ms: number }[];
console.log("fits", fitList.length, "ok", fitList.filter((f) => f.ok).length, "median rms", stat(fitList.map((f) => f.rms)).medianAbs.toFixed(3),
  "median determined", stat(fitList.map((f) => f.determined)).medianAbs.toFixed(2), "max ms", Math.max(...fitList.map((f) => f.ms)).toFixed(1));
if (outPath) writeFileSync(outPath, JSON.stringify({ summary, rows, fits }, null, 1));
