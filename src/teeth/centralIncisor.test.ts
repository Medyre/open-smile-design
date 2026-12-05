import { describe, expect, it } from "vitest";
import {
  CENTRAL_INCISOR_PARAMETER_RANGES,
  createCentralIncisorForm,
  DEFAULT_CENTRAL_INCISOR_PARAMETERS,
  type CentralIncisorFdi,
  type CentralIncisorForm,
} from "./index";

function dimensions({ vertices }: CentralIncisorForm): number[] {
  return [0, 1, 2].map((axis) => {
    const values = vertices.map((v) => v[axis]!);
    return Math.max(...values) - Math.min(...values);
  });
}

function checkClosedForm(form: CentralIncisorForm) {
  const { vertices, triangles, outline, fdi } = form;
  const direction = fdi === 11 ? 1 : -1;
  let profileArea = 0;
  for (const [i, a] of outline.entries()) {
    const b = outline[(i + 1) % outline.length]!;
    const c = outline[(i + 2) % outline.length]!;
    const turn = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    expect(turn * direction).toBeGreaterThan(0);
    profileArea += a.x * b.y - a.y * b.x;
  }

  const edges = new Map<string, { count: number; direction: number }>();
  const capSummary = (side: "labial" | "palatal") => ({ side, area: 0, projections: new Set<string>() });
  const labial = capSummary("labial");
  const palatal = capSummary("palatal");
  const usedVertices = new Set<number>();
  for (const [ia, ib, ic] of triangles) {
    const a = vertices[ia]!;
    const b = vertices[ib]!;
    const c = vertices[ic]!;
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const hasLabial = Math.min(a[2], b[2], c[2]) < 0;
    const hasPalatal = Math.max(a[2], b[2], c[2]) > 0;
    if (!Number.isFinite(area) || hasLabial === hasPalatal || (hasLabial ? area >= 0 : area <= 0)) {
      throw new Error(`Degenerate triangle, mixed cap, or inward winding at [${ia}, ${ib}, ${ic}]`);
    }

    const cap = hasLabial ? labial : palatal;
    cap.area += Math.abs(area);
    const projected = [a, b, c].map(([x, y]) => `${x},${y}`).sort().join("/");
    if (cap.projections.has(projected)) throw new Error(`Duplicate ${cap.side} triangle at [${ia}, ${ib}, ${ic}]`);
    cap.projections.add(projected);

    for (const [i, j] of [[ia, ib], [ib, ic], [ic, ia]] as const) {
      const key = i < j ? `${i},${j}` : `${j},${i}`;
      const edge = edges.get(key) ?? { count: 0, direction: 0 };
      edge.count++;
      edge.direction += i < j ? 1 : -1;
      edges.set(key, edge);
      usedVertices.add(i);
    }
  }

  expect(vertices.every((v) => v.every(Number.isFinite))).toBe(true);
  expect(usedVertices.size).toBe(vertices.length);
  expect([...edges.values()].every((edge) => edge.count === 2 && edge.direction === 0)).toBe(true);
  expect(vertices.length - edges.size + triangles.length).toBe(2);
  expect(labial.area).toBeCloseTo(Math.abs(profileArea), 8);
  expect(palatal.area).toBeCloseTo(Math.abs(profileArea), 8);
  expect(labial.projections.size).toBe(palatal.projections.size);
  expect([...labial.projections].every((projection) => palatal.projections.has(projection))).toBe(true);
}

describe("central incisor crown forms", () => {
  it("uses the sourced default width and length and projects its exact shared seam", () => {
    const form = createCentralIncisorForm(11);
    expect(form.unit).toBe("mm");
    expect(dimensions(form)).toEqual([8.5, 10.5, 7]);
    expect(form.outline[0]).toEqual({ x: 0, y: 0 });
    expect(form.outline[1]!.x).toBeGreaterThan(0);
    expect(form.vertices.filter(([, , z]) => z === 0).map(([x, y]) => ({ x, y }))).toEqual(form.outline);
    checkClosedForm(form);
  });

  it("reflects 11 to 21 across X=0 and reverses each triangle to retain outward normals", () => {
    const right = createCentralIncisorForm(11);
    const left = createCentralIncisorForm(21);
    expect(left.vertices).toHaveLength(right.vertices.length);
    expect(left.vertices.every(([x, y, z], i) => {
      const [rx, ry, rz] = right.vertices[i]!;
      return x === -rx && y === ry && z === rz;
    })).toBe(true);
    expect(left.outline).toEqual(right.outline.map(({ x, y }) => ({ x: -x, y })));
    expect(left.triangles).toEqual(right.triangles.map(([a, b, c]) => [a, c, b]));
    expect(left.outline[1]!.x).toBeLessThan(0);
    checkClosedForm(left);
  });

  it("keeps both caps nondegenerate, closed and consistently wound at every combination of limits", () => {
    const keys = Object.keys(CENTRAL_INCISOR_PARAMETER_RANGES) as (keyof typeof DEFAULT_CENTRAL_INCISOR_PARAMETERS)[];
    const cases = keys.reduce(
      (sets, key) => sets.flatMap((set) => CENTRAL_INCISOR_PARAMETER_RANGES[key].map((value) => ({ ...set, [key]: value }))),
      [DEFAULT_CENTRAL_INCISOR_PARAMETERS],
    );
    for (const [i, parameters] of cases.entries()) {
      const form = createCentralIncisorForm(i % 2 === 0 ? 11 : 21, parameters);
      const [width, length, depth] = dimensions(form);
      expect(width).toBeCloseTo(parameters.widthMm, 10);
      expect(length).toBeCloseTo(parameters.lengthMm, 10);
      expect(depth).toBeCloseTo(parameters.depthMm, 10);
      checkClosedForm(form);
    }
  });

  it("rounds the distal contact independently and changes labial relief without changing the outline", () => {
    const defaults = DEFAULT_CENTRAL_INCISOR_PARAMETERS;
    const low = createCentralIncisorForm(11, { ...defaults, distalEmbrasure: 0 });
    const high = createCentralIncisorForm(11, { ...defaults, distalEmbrasure: 1 });
    expect(high.outline.find(({ x }) => x === -defaults.widthMm / 2)!.y)
      .toBeLessThan(low.outline.find(({ x }) => x === -defaults.widthMm / 2)!.y);
    expect(high.outline.filter(({ x }) => x > 0)).toEqual(low.outline.filter(({ x }) => x > 0));

    const shallow = createCentralIncisorForm(11, { ...defaults, labialConvexity: 0, lineAngleFullness: 0 });
    const full = createCentralIncisorForm(11, { ...defaults, labialConvexity: 1, lineAngleFullness: 1 });
    expect(full.outline).toEqual(shallow.outline);
    expect(full.vertices.filter(([, , z]) => z > 0)).toEqual(shallow.vertices.filter(([, , z]) => z > 0));
    expect(full.vertices.some(([, , z], i) => z < shallow.vertices[i]![2])).toBe(true);
  });

  it("rejects unsupported FDI values and invalid dimension or shape values", () => {
    expect(() => createCentralIncisorForm(12 as CentralIncisorFdi)).toThrow(RangeError);
    for (const [key, [min, max]] of Object.entries(CENTRAL_INCISOR_PARAMETER_RANGES)) {
      for (const value of [NaN, -Infinity, Infinity, min - 0.01, max + 0.01, String(min)]) {
        const params = { ...DEFAULT_CENTRAL_INCISOR_PARAMETERS, [key]: value };
        expect(() => createCentralIncisorForm(11, params)).toThrow(key);
      }
    }
  });
});
