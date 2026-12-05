import { expect, it } from "vitest";
import { CROWN_FDIS } from "./parameters";
import { createCrownForm, createCrownFormFromRecord, toCrownFormRecord } from "./index";

it("generates 28 retrievable jaw-specific forms, with closed, outward first and second molars", () => {
  expect(CROWN_FDIS).toHaveLength(28);
  for (const fdi of CROWN_FDIS) {
    const crown = createCrownForm(fdi);
    const saved = createCrownFormFromRecord(fdi, toCrownFormRecord(crown));
    expect(saved?.id).toBe(crown.id);
    expect(crown.id.startsWith(fdi < 30 ? "maxillary" : "mandibular")).toBe(true);
    if (fdi % 10 < 6) continue;
    const edges = new Map<string, number>();
    let volume = 0;
    for (const [ia, ib, ic] of crown.triangles) {
      const a = crown.vertices[ia]!,
        b = crown.vertices[ib]!,
        c = crown.vertices[ic]!;
      const ux = b[0] - a[0],
        uy = b[1] - a[1],
        uz = b[2] - a[2];
      const vx = c[0] - a[0],
        vy = c[1] - a[1],
        vz = c[2] - a[2];
      const normal = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
      if (Math.hypot(...normal) < 1e-9) throw Error("Collapsed molar face");
      volume += a[0] * normal[0]! + a[1] * normal[1]! + a[2] * normal[2]!;
      for (const [i, j] of [
        [ia, ib],
        [ib, ic],
        [ic, ia],
      ] as const) {
        const key = Math.min(i, j) + "," + Math.max(i, j);
        edges.set(key, (edges.get(key) ?? 0) + (i < j ? 1 : -1));
      }
    }
    expect(volume).toBeGreaterThan(0);
    expect(edges.size * 2).toBe(crown.triangles.length * 3);
    expect([...edges.values()].every((v) => v === 0)).toBe(true);
    expect(crown.outline.every((p) => Number.isFinite(p.y) && Number.isFinite(p.x))).toBe(true);
  }

  // A mandibular first molar has an additional distal buccal cusp.
  const countPeaks = (fdi: 16 | 36 | 37) => {
    const crown = createCrownForm(fdi),
      neighbors = crown.vertices.map(() => new Set<number>());
    for (const [a, b, c] of crown.triangles) {
      neighbors[a]!.add(b).add(c);
      neighbors[b]!.add(a).add(c);
      neighbors[c]!.add(a).add(b);
    }
    return crown.vertices.filter(
      (p, i) =>
        p[1] > 0.8 * crown.parameters.lengthMm &&
        [...neighbors[i]!].every((j) => p[1] > crown.vertices[j]![1]),
    ).length;
  };
  expect([countPeaks(16), countPeaks(36), countPeaks(37)]).toEqual([4, 5, 4]);
});
