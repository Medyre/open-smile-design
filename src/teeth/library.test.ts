import { describe, expect, it } from "vitest";
import { UPPER_SMILE_FDI } from "../core/fdi";
import {
  BASIC_CROWN_PARAMETER_RANGES,
  CROWN_FAMILIES,
  createCentralIncisorForm,
  createCrownForm,
  createCrownFormFromRecord,
  createCrownOutline,
  filterVestibularTriangles,
  getDefaultCrownParameters,
  toCrownFormRecord,
  type CrownForm,
  type CrownParameters,
} from "./index";

function extents({ vertices }: CrownForm) {
  const span = (axis: 0 | 1 | 2) => {
    const values = vertices.map((vertex) => vertex[axis]);
    return Math.max(...values) - Math.min(...values);
  };
  return [span(0), span(1), span(2)];
}

function checkClosedSurface({ fdi, vertices, triangles, outline }: CrownForm) {
  const direction = fdi < 20 ? 1 : -1;
  let outlineArea = 0;
  for (const [i, a] of outline.entries()) {
    const b = outline[(i + 1) % outline.length]!;
    const c = outline[(i + 2) % outline.length]!;
    const turn = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (turn * direction <= 0) throw new Error("The crown seam must be strictly convex");
    outlineArea += (a.x * b.y - a.y * b.x) * direction;
  }

  const vertexCount = vertices.length;
  const edges = new Map<number, { count: number; direction: number }>();
  const used = new Set<number>();
  let labialArea = 0;
  let volume = 0;
  for (const [ia, ib, ic] of triangles) {
    const a = vertices[ia]!;
    const b = vertices[ib]!;
    const c = vertices[ic]!;
    const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const [vx, vy, vz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const [nx, ny, nz] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const labial = Math.min(a[2], b[2], c[2]) < 0;
    const palatal = Math.max(a[2], b[2], c[2]) > 0;
    if (labial === palatal || !(nx * nx + ny * ny + nz * nz > 0)) throw new Error("Degenerate or mixed-cap triangle");
    if (labial) {
      if (!(nz < 0)) throw new Error("Folded or inward labial triangle");
      labialArea -= nz;
    }
    volume += a[0] * nx + a[1] * ny + a[2] * nz;

    for (const [i, j] of [[ia, ib], [ib, ic], [ic, ia]] as const) {
      const key = Math.min(i, j) * vertexCount + Math.max(i, j);
      const edge = edges.get(key) ?? { count: 0, direction: 0 };
      edge.count++;
      edge.direction += i < j ? 1 : -1;
      edges.set(key, edge);
      used.add(i);
    }
  }

  if (used.size !== vertexCount || edges.size * 2 !== triangles.length * 3
    || vertexCount - edges.size + triangles.length !== 2
    || [...edges.values()].some(({ count, direction }) => count !== 2 || direction !== 0)) throw new Error("Open or non-manifold surface");
  if (!Number.isFinite(volume) || volume <= 0 || Math.abs(labialArea - outlineArea) > 1e-8) {
    throw new Error("The labial face must cover the outline exactly and enclose positive volume");
  }
}

describe("maxillary crown library", () => {
  it("builds the ten upper crowns at the sourced width and length in every family", () => {
    const measurements = {
      11: [8.5, 10.5, 7],
      12: [6.5, 9, 6],
      13: [7.5, 10, 8],
      14: [7, 8.5, 9],
      15: [6.5, 8.5, 9],
      21: [8.5, 10.5, 7],
      22: [6.5, 9, 6],
      23: [7.5, 10, 8],
      24: [7, 8.5, 9],
      25: [6.5, 8.5, 9],
    };
    for (const fdi of UPPER_SMILE_FDI) {
      for (const family of CROWN_FAMILIES) {
        const form = createCrownForm(fdi, { family });
        expect(form.unit).toBe("mm");
        extents(form).forEach((value, i) => expect(value).toBeCloseTo(measurements[fdi][i]!, 12));
        expect(form.outline).toEqual(createCrownOutline(fdi, { family }));
        expect(form.outline).toEqual(form.vertices.filter(([, , z]) => z === 0).map(([x, y]) => ({ x, y })));
        expect(form.outline[0]!.x).toBeCloseTo(0);
        expect(form.outline[0]!.y).toBe(0);
        checkClosedSurface(form);
      }
    }
  });

  it("mirrors each anatomical class without reversing the outward normals", () => {
    for (const [right, left] of [[11, 21], [12, 22], [13, 23], [14, 24], [15, 25]] as const) {
      for (const family of CROWN_FAMILIES) {
        const source = createCrownForm(right, { family });
        const mirror = createCrownForm(left, { family });
        expect(mirror.outline).toEqual(source.outline.map(({ x, y }) => ({ x: -x, y })));
        expect(mirror.vertices.every(([x, y, z], index) => {
          const [a, b, c] = source.vertices[index]!;
          return x === -a && y === b && z === c;
        })).toBe(true);
        expect(mirror.triangles).toEqual(source.triangles.map(([a, b, c]) => [a, c, b]));
      }
    }
  });

  it("keeps every class manifold at every combination of parameter limits", () => {
    // The generator's own controls; the finer shape of a natural crown does not reach it.
    const keys = Object.keys(BASIC_CROWN_PARAMETER_RANGES) as (keyof typeof BASIC_CROWN_PARAMETER_RANGES)[];
    const corners = keys.reduce<CrownParameters[]>(
      (sets, key) => sets.flatMap((set) => BASIC_CROWN_PARAMETER_RANGES[key].map((value) => ({ ...set, [key]: value }))),
      [getDefaultCrownParameters(11)],
    );
    // Central incisor limits are already exhaustively covered by the legacy test.
    for (const [right, left] of [[12, 22], [13, 23], [14, 24], [15, 25]] as const) {
      for (const [i, parameters] of corners.entries()) {
        const form = createCrownForm(i % 2 === 0 ? right : left, { parameters });
        extents(form).forEach((value, axis) => {
          expect(value).toBeCloseTo([parameters.widthMm, parameters.lengthMm, parameters.depthMm][axis]!, 12);
        });
        checkClosedSurface(form);
      }
    }
  // Many crowns are built here: about three seconds alone, more than the default five when the machine is busy.
  }, 30_000);

  it("retains class and family anatomy and gives premolars separate buccal and palatal crests", () => {
    const classForms = ([11, 12, 13, 14, 15] as const).map((fdi) => createCrownForm(fdi));
    const profiles = classForms.map(({ parameters: { widthMm, lengthMm }, outline }) => {
      return outline.map(({ x, y }) => [x / widthMm, y / lengthMm]);
    });
    expect(new Set(profiles.map((profile) => JSON.stringify(profile))).size).toBe(5);
    expect(profiles[2]![32]![0]).toBeGreaterThan(profiles[1]![32]![0]!);

    const familyForms = CROWN_FAMILIES.map((family) => createCrownForm(11, { family }));
    const neckOffsets = familyForms.map(({ outline }) => outline[4]!.x);
    expect(neckOffsets[1]).toBeGreaterThan(neckOffsets[0]!);
    expect(neckOffsets[0]).toBeGreaterThan(neckOffsets[2]!);

    for (const premolar of classForms.slice(-2)) {
      const palatalDepth = Math.max(...premolar.vertices.map(([, , z]) => z));
      const incisalExtentAtLevel = (fraction: number) => Math.max(...premolar.vertices
        .filter(([, , z]) => Math.abs(z / palatalDepth - fraction) < 1e-10)
        .map(([, y]) => y));
      expect(incisalExtentAtLevel(0)).toBeGreaterThan(incisalExtentAtLevel(0.47));
      expect(incisalExtentAtLevel(0.47)).toBeGreaterThan(incisalExtentAtLevel(0.24) + 0.2);
    }
  });

  it("blends families before overrides and round-trips authored and legacy records", () => {
    const from = getDefaultCrownParameters(13, "square");
    const to = getDefaultCrownParameters(13, "tapered");
    const form = createCrownForm(13, { family: "square", blend: { family: "tapered", weight: 0.25 }, parameters: { widthMm: 7.6 } });
    expect(form.parameters.cervicalFullness).toBeCloseTo(from.cervicalFullness * 0.75 + to.cervicalFullness * 0.25);
    expect(form.parameters.widthMm).toBe(7.6);
    expect(createCrownFormFromRecord(13, toCrownFormRecord(form))).toEqual(form);
    expect(createCrownFormFromRecord(14, toCrownFormRecord(form))).toBeNull();
    expect(createCrownFormFromRecord(13, { ...toCrownFormRecord(form), version: 2 })).toBeNull();

    const legacy = createCentralIncisorForm(11);
    const restored = createCrownFormFromRecord(11, { id: legacy.id, version: 1, params: legacy.parameters });
    expect(restored?.outline).toEqual(legacy.outline);
    expect(restored?.triangles).toEqual(legacy.triangles);
    expect(restored?.vertices).toEqual(legacy.vertices);
  });

  it("extracts only the vestibular wall for posterior teeth without modifying the 3D crown mesh", () => {
    const central = createCrownForm(21);
    const premolar = createCrownForm(24);
    expect(filterVestibularTriangles(central.vertices, central.triangles, "central")).toBe(central.triangles);

    const buccal = filterVestibularTriangles(premolar.vertices, premolar.triangles, "premolar1", (42 * Math.PI) / 180);
    expect(buccal.length).toBeGreaterThanOrEqual(12);
    expect(buccal.length).toBeLessThan(premolar.triangles.length);
    const zs = premolar.vertices.map(([, , z]) => z);
    const minZ = Math.min(...zs);
    const maxZ = Math.max(...zs);
    const depth = maxZ - minZ;
    for (const [a, b, c] of buccal) {
      const zMean = (premolar.vertices[a]![2] + premolar.vertices[b]![2] + premolar.vertices[c]![2]) / 3;
      expect(zMean).toBeLessThanOrEqual(minZ + depth * 0.42 + 1e-9);
    }
    // Underlying 3D mesh stays full 360° and watertight
    checkClosedSurface(premolar);
  });
});
