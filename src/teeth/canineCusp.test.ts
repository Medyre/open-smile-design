import { expect, it } from "vitest";
import { CROWN_COLLECTIONS, CROWN_FAMILIES, createCollectionCrownForm, createCrownForm, type CrownFdi } from "./index";

type P = { readonly x: number; readonly y: number };

/** The tip of an outline (y towards the edge): its radius from the width 4 % of the length above it, and where it lies across the crown. */
function cusp(outline: readonly P[], mesialSign: number) {
  const xs = outline.map((p) => p.x), ys = outline.map((p) => p.y);
  const width = Math.max(...xs) - Math.min(...xs), length = Math.max(...ys) - Math.min(...ys);
  const bottom = Math.max(...ys), depth = 0.04 * length;
  const near: number[] = [];
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length]!;
    const level = bottom - depth;
    if ((a.y - level) * (b.y - level) <= 0 && a.y !== b.y) near.push(a.x + (level - a.y) / (b.y - a.y) * (b.x - a.x));
  });
  const half = (Math.max(...near) - Math.min(...near)) / 2;
  const tip = outline.find((p) => p.y === bottom)!;
  return {
    radius: half * half / (2 * depth) / width,
    mesial: (tip.x - (Math.max(...xs) + Math.min(...xs)) / 2) * mesialSign / width,
  };
}

it("rounds the cusp of every canine and premolar form and keeps the canine's tip mesial", () => {
  const forms = [
    ...CROWN_FAMILIES.flatMap((family) => ([13, 23, 14, 15, 33] as CrownFdi[]).map((fdi) => createCrownForm(fdi, { family }))),
    ...CROWN_COLLECTIONS.flatMap((collection) => ([13, 23] as CrownFdi[]).map((fdi) => createCollectionCrownForm(fdi, collection))),
  ];
  for (const form of forms) {
    // The local +X of a form runs mesially in quadrants 1 and 3 (`isReflected` in ./index.ts).
    const mesialSign = Math.floor(form.fdi / 10) % 2 === 1 ? 1 : -1;
    const { radius, mesial } = cusp(form.outline, mesialSign);
    // Scanned adult canines (the built-in sets) measure 0.5–1.0; a point measured 0.08–0.20 before.
    expect(radius, `${form.id} ${form.fdi}`).toBeGreaterThan(0.25);
    if (form.fdi % 10 === 3) expect(mesial, `${form.id} ${form.fdi}`).toBeGreaterThan(0.03);
  }
});
