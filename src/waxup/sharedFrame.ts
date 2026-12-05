import { add, dot, eigenpairs, gram, scale, type Vector3 } from "../alignment/math";
import { MAX_SCAN_TRIANGLES, MAX_SCAN_VERTICES, type SourceTriangleMesh } from "../scan/mesh";

const MATCH_TOLERANCE_MM = 0.05;
const LOOKUP_CELL_MM = 2 * MATCH_TOLERANCE_MM;
const REGION_CELL_MM = 2;
const MAX_SAMPLED_REGIONS = 8192;
const MIN_MATCHED_REGIONS = 12;
const MIN_COVERAGE = 0.25;
const MIN_LENGTH_MM = 12;
const MIN_WIDTH_MM = 4;
const MIN_DEPTH_MM = 0.6;
const MIN_RELATIVE_LENGTH = 0.45;
const AXIS_CELLS = 2 ** 17;
const LOOKUP_RANGE_MM = (AXIS_CELLS / 2 - 1) * LOOKUP_CELL_MM;

export type SharedFrameEvidence = {
  readonly sampledRegions: number;
  readonly matchedRegions: number;
  /** Fraction of sampled wax-up regions with a nearby scan vertex. */
  readonly coverage: number;
  /** RMS nearest-vertex distance over the matched regions only. */
  readonly rmsMm: number;
  readonly toleranceMm: number;
  /** 10th–90th percentile extent of matches along their principal axis. */
  readonly spanMm: number;
};

type Sample = {
  readonly point: Vector3;
  distanceSquared: number;
};

function visitReferencedVertices(
  { positions, indices }: SourceTriangleMesh,
  visit: (x: number, y: number, z: number) => boolean,
): boolean {
  const vertexCount = positions.length / 3;
  if (!Number.isInteger(vertexCount) || vertexCount > MAX_SCAN_VERTICES ||
      indices.length < 3 || indices.length % 3 || indices.length > 3 * MAX_SCAN_TRIANGLES) return false;
  const visited = new Uint8Array(vertexCount);
  for (const index of indices) {
    if (index >= vertexCount) return false;
    if (visited[index]) continue;
    visited[index] = 1;
    const x = positions[3 * index]!;
    const y = positions[3 * index + 1]!;
    const z = positions[3 * index + 2]!;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || !visit(x, y, z)) return false;
  }
  return true;
}

/** Pack three signed cell indices into an exact 51-bit integer. */
function cellKey(x: number, y: number, z: number): number | undefined {
  const half = AXIS_CELLS / 2;
  if (x < -half || x >= half || y < -half || y >= half || z < -half || z >= half) return;
  return ((x + half) * AXIS_CELLS + y + half) * AXIS_CELLS + z + half;
}

function collectSamples(waxup: SourceTriangleMesh) {
  let origin: Vector3 | undefined;
  const samples = new Map<number, Sample>();
  const valid = visitReferencedVertices(waxup, (x, y, z) => {
    origin ??= [x, y, z];
    const a = x - origin[0];
    const b = y - origin[1];
    const c = z - origin[2];
    // Keep all evaluated regions within the range of the finer lookup grid.
    // The origin changes numerical locality only. It is shared by both meshes.
    if (Math.abs(a) >= LOOKUP_RANGE_MM || Math.abs(b) >= LOOKUP_RANGE_MM || Math.abs(c) >= LOOKUP_RANGE_MM) return false;
    const key = cellKey(Math.floor(a / REGION_CELL_MM), Math.floor(b / REGION_CELL_MM), Math.floor(c / REGION_CELL_MM))!;
    if (!samples.has(key)) samples.set(key, { point: [a, b, c], distanceSquared: Infinity });
    return samples.size <= MAX_SAMPLED_REGIONS;
  });
  return valid && origin ? { origin, samples: [...samples.values()] } : undefined;
}

function buildLookup(samples: readonly Sample[]): Map<number, Sample[]> {
  const lookup = new Map<number, Sample[]>();
  const firstCell = (coordinate: number) => Math.floor((coordinate - MATCH_TOLERANCE_MM) / LOOKUP_CELL_MM);
  const lastCell = (coordinate: number) => Math.floor((coordinate + MATCH_TOLERANCE_MM) / LOOKUP_CELL_MM);
  for (const sample of samples) {
    const [x, y, z] = sample.point;
    // Register the sample in every fine cell touched by its tolerance box.
    // Each scan vertex can then use one lookup, without indexing the entire scan.
    for (let i = firstCell(x); i <= lastCell(x); i++) {
      for (let j = firstCell(y); j <= lastCell(y); j++) {
        for (let k = firstCell(z); k <= lastCell(z); k++) {
          const key = cellKey(i, j, k)!;
          const list = lookup.get(key);
          if (list) list.push(sample);
          else lookup.set(key, [sample]);
        }
      }
    }
  }
  return lookup;
}

function findMatches(scan: SourceTriangleMesh, origin: Vector3, samples: readonly Sample[]): boolean {
  const lookup = buildLookup(samples);
  const toleranceSquared = MATCH_TOLERANCE_MM ** 2;
  return visitReferencedVertices(scan, (x, y, z) => {
    const a = x - origin[0];
    const b = y - origin[1];
    const c = z - origin[2];
    const key = cellKey(Math.floor(a / LOOKUP_CELL_MM), Math.floor(b / LOOKUP_CELL_MM), Math.floor(c / LOOKUP_CELL_MM));
    const candidates = key === undefined ? undefined : lookup.get(key);
    if (!candidates) return true;
    for (const sample of candidates) {
      if (sample.distanceSquared === 0) continue;
      const [sx, sy, sz] = sample.point;
      const squared = (a - sx) ** 2 + (b - sy) ** 2 + (c - sz) ** 2;
      if (squared <= toleranceSquared && squared < sample.distanceSquared) sample.distanceSquared = squared;
    }
    return true;
  });
}

function trimmedExtent(samples: readonly Sample[], axis: Vector3): number {
  const coordinates = samples.map(({ point }) => dot(point, axis)).sort((a, b) => a - b);
  const tail = Math.floor(coordinates.length * 0.1);
  return coordinates[coordinates.length - 1 - tail]! - coordinates[tail]!;
}

function matchedExtents(samples: readonly Sample[], matched: readonly Sample[]) {
  const center = matched.reduce((mean, { point }) => add(mean, scale(point, 1 / matched.length)), [0, 0, 0] as Vector3);
  const centered = matched.map(({ point }) => add(point, scale(center, -1)));
  const [tertiary, secondary, primary] = eigenpairs(gram(centered, 3));
  const mainAxis: Vector3 = [primary!.vector[0]!, primary!.vector[1]!, primary!.vector[2]!];
  const crossAxis: Vector3 = [secondary!.vector[0]!, secondary!.vector[1]!, secondary!.vector[2]!];
  const depthAxis: Vector3 = [tertiary!.vector[0]!, tertiary!.vector[1]!, tertiary!.vector[2]!];
  return {
    length: trimmedExtent(matched, mainAxis),
    width: trimmedExtent(matched, crossAxis),
    depth: trimmedExtent(matched, depthAxis),
    waxupLength: trimmedExtent(samples, mainAxis),
  };
}

/**
 * Look for shared vertices at the positions already recorded in each mesh.
 * Each occupied 2 mm wax-up cell contributes one vote, regardless of mesh
 * density or duplicate triangle corners. The matching cells must cover a
 * meaningful fraction of the wax-up and have spread in all three axes. A
 * featureless plane can have extensive vertex overlap after translation.
 *
 * This is evidence for reviewing the existing placement. Remeshing or edits
 * may remove shared vertices even when the meshes have the same coordinate
 * frame. Neither mesh is moved or changed.
 */
export function checkSharedWaxupFrame(scan: SourceTriangleMesh, waxup: SourceTriangleMesh): SharedFrameEvidence | null {
  const sampled = collectSamples(waxup);
  if (!sampled || sampled.samples.length < MIN_MATCHED_REGIONS || !findMatches(scan, sampled.origin, sampled.samples)) {
    return null;
  }
  const { samples } = sampled;
  const matched = samples.filter(({ distanceSquared }) => Number.isFinite(distanceSquared));
  const coverage = matched.length / samples.length;
  if (matched.length < MIN_MATCHED_REGIONS || coverage < MIN_COVERAGE) return null;

  const { length, width, depth, waxupLength } = matchedExtents(samples, matched);
  if (length < MIN_LENGTH_MM || width < MIN_WIDTH_MM || depth < MIN_DEPTH_MM ||
      length < MIN_RELATIVE_LENGTH * waxupLength) return null;
  return {
    sampledRegions: samples.length,
    matchedRegions: matched.length,
    coverage,
    rmsMm: Math.sqrt(matched.reduce((sum, sample) => sum + sample.distanceSquared / matched.length, 0)),
    toleranceMm: MATCH_TOLERANCE_MM,
    spanMm: length,
  };
}
