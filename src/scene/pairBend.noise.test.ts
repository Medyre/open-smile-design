import { expect, it } from "vitest";
import { transformPoint2, type Matrix3 } from "../core/frames";
import type { Point } from "../core/view";
import { fitBentMatch } from "./pairBend";

/** The measured numbers, printed only when asked (`SMILE_REPORT=1 pnpm test`): an ordinary run stays quiet. */
const report = (line: string) => { if (import.meta.env.SMILE_REPORT) console.log(line); };

/*
 * Pairs made by a known similarity, with or without a known rise, and with the marks of both
 * photographs jittered as a hand or the offered match places them (1–3 px). The five places are the
 * contacts 12/13, 11/12, 11/21, 21/22, 22/23 of a retracted photograph about 560 px across them.
 */
const retracted: Point[] = [{ x: 143, y: 150 }, { x: 199, y: 160 }, { x: 278, y: 168 }, { x: 358, y: 160 }, { x: 414, y: 150 }];

/** The least-squares similarity from the retracted photograph to the portrait (the matching's plain fit). */
function similarity(pairs: readonly { moving: Point; reference: Point }[]): Matrix3 {
  const n = pairs.length;
  const a = { x: pairs.reduce((v, p) => v + p.moving.x, 0) / n, y: pairs.reduce((v, p) => v + p.moving.y, 0) / n };
  const b = { x: pairs.reduce((v, p) => v + p.reference.x, 0) / n, y: pairs.reduce((v, p) => v + p.reference.y, 0) / n };
  let variance = 0, dot = 0, cross = 0;
  for (const { moving, reference } of pairs) {
    const x = moving.x - a.x, y = moving.y - a.y, u = reference.x - b.x, v = reference.y - b.y;
    variance += x * x + y * y; dot += x * u + y * v; cross += x * v - y * u;
  }
  const c = dot / variance, s = cross / variance;
  return [c, -s, b.x - c * a.x + s * a.y, s, c, b.y - s * a.x - c * a.y, 0, 0, 1];
}

function random(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}
function gauss(next: () => number) {
  return Math.sqrt(-2 * Math.log(Math.max(1e-12, next()))) * Math.cos(2 * Math.PI * next());
}

/** A portrait in which the row of five places is `scale` times the retracted one, turned by up to 4°. */
function pair(seed: number, scale: number, rise: number, jitter: number) {
  const next = random(seed);
  const turn = (next() - 0.5) * 0.14;
  const truth: Matrix3 = [scale * Math.cos(turn), -scale * Math.sin(turn), 400, scale * Math.sin(turn), scale * Math.cos(turn), 600, 0, 0, 1];
  const mid = transformPoint2(truth, retracted[2]!);
  const pairs = retracted.map((p) => {
    const q = transformPoint2(truth, p);
    const t = (q.x - mid.x) * Math.cos(turn) + (q.y - mid.y) * Math.sin(turn);
    const lift = rise * t * t;
    return {
      moving: { x: p.x + jitter * gauss(next), y: p.y + jitter * gauss(next) },
      reference: { x: q.x + lift * Math.sin(turn) + jitter * gauss(next), y: q.y - lift * Math.cos(turn) + jitter * gauss(next) },
    };
  });
  const plain = similarity(pairs);
  const { bend } = fitBentMatch(pairs, plain, retracted[2]);
  // The rise at the end of the marked row, portrait pixels.
  const half = scale * 136;
  return bend ? bend.c * half * half : 0;
}

const quantile = (v: number[], q: number) => [...v].sort((a, b) => a - b)[Math.floor(q * (v.length - 1))]!;

it("bends a straight row half as often when the marks are a few pixels off", () => {
  for (const [scale, jitter] of [[0.4, 1], [0.4, 2], [0.4, 3], [1, 1], [1, 2], [1, 3]] as const) {
    const rises = Array.from({ length: 200 }, (_, i) => Math.abs(pair(1000 * jitter + i, scale, 0, jitter)));
    const bent = rises.filter((r) => r > 0).length / rises.length;
    report(`straight row, portrait ${scale}× the retracted, jitter ${jitter} px: bent in ${(100 * bent).toFixed(1)} %, 95th percentile rise ${quantile(rises, 0.95).toFixed(2)} px`);
    // Without the floor 1 px of scatter bent 63 % of such rows. Five places cannot tell more (see LEAST_SIGNIFICANCE).
    expect(bent).toBeLessThanOrEqual(0.4);
    expect(quantile(rises, 0.95)).toBeLessThan(3.5 * jitter);
  }
});

it("still finds a real rise through the same jitter", () => {
  // A row that rises by a quarter of a crown (about 8 px at a portrait 0.4× the retracted) at its end.
  for (const jitter of [1, 2]) {
    const scale = 0.4, half = scale * 136, rise = 8 / (half * half);
    const found = Array.from({ length: 200 }, (_, i) => pair(77 + 1000 * jitter + i, scale, rise, jitter));
    const median = quantile(found, 0.5), missed = found.filter((r) => r === 0).length / found.length;
    report(`row rising 8 px, jitter ${jitter} px: median found ${median.toFixed(2)} px, missed in ${(100 * missed).toFixed(1)} %`);
    // With marks 2 px off, a rise of a quarter of a crown is at the edge of what five places can show:
    // it is kept in more than half of such pairs, and where it is kept it is the right size.
    const kept = found.filter((r) => r !== 0);
    expect(Math.abs(quantile(kept, 0.5) - 8)).toBeLessThan(1.5);
    expect(missed).toBeLessThan(jitter === 1 ? 0.05 : 0.5);
  }
});
