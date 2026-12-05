import type { Point2 } from "../core/frames";

const MAX_AXIS_CELLS = 192;
const SIMPLIFY_RADIUS_SQUARED = 0.8 ** 2;

function area(points: readonly Point2[]): number {
  return points.reduce((sum, a, i) => {
    const b = points[(i + 1) % points.length]!;
    return sum + a.x * b.y - a.y * b.x;
  }, 0) / 2;
}

function distanceToSegmentSquared(p: Point2, a: Point2, b: Point2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const along = length > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length)) : 0;
  return (p.x - a.x - along * dx) ** 2 + (p.y - a.y - along * dy) ** 2;
}

function simplifyLoop(loop: readonly Point2[]): Point2[] {
  const points = [...loop, loop[0]!];
  const first = points[0]!;
  let split = 1;
  for (let i = 2; i < loop.length; i++) {
    if (distanceToSegmentSquared(points[i]!, first, first) > distanceToSegmentSquared(points[split]!, first, first)) split = i;
  }
  const keep = new Set([0, split]);
  const remaining = [[0, split], [split, loop.length]] as [number, number][];
  while (remaining.length) {
    const [start, end] = remaining.pop()!;
    let farthest = -1;
    let distance = SIMPLIFY_RADIUS_SQUARED;
    for (let i = start + 1; i < end; i++) {
      const candidate = distanceToSegmentSquared(points[i]!, points[start]!, points[end]!);
      if (candidate > distance) {
        distance = candidate;
        farthest = i;
      }
    }
    if (farthest !== -1) {
      keep.add(farthest);
      remaining.push([start, farthest], [farthest, end]);
    }
  }
  const result = loop.filter((_, i) => keep.has(i));
  return result.length >= 3 ? result : [...loop];
}

function traceMask(mask: Uint8Array, width: number, height: number): Point2[][] {
  const stride = width + 1;
  const pending = new Uint8Array(stride * (height + 1));
  const cell = (x: number, y: number) => x >= 0 && x < width && y >= 0 && y < height && mask[y * width + x] !== 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!cell(x, y)) continue;
      const key = y * stride + x;
      for (const [nearX, nearY, offset, direction] of [
        [x, y - 1, 0, 0], [x + 1, y, 1, 1], [x, y + 1, stride + 1, 2], [x - 1, y, stride, 3],
      ] as const) {
        if (!cell(nearX, nearY)) pending[key + offset] = pending[key + offset]! | (1 << direction);
      }
    }
  }

  const loops: Point2[][] = [];
  const offsets = [1, stride, -1, -stride];
  for (let start = 0; start < pending.length; start++) {
    while (pending[start]) {
      const loop: Point2[] = [];
      let index = start;
      let direction = 3;
      do {
        loop.push({ x: index % stride, y: Math.floor(index / stride) });
        // Follow the filled component on the right at a shared corner.
        const next = [1, 0, 3, 2].map((turn) => (direction + turn) % 4)
          .find((outgoing) => pending[index]! & (1 << outgoing));
        if (next === undefined) break;
        pending[index] = pending[index]! & ~(1 << next);
        index += offsets[next]!;
        direction = next;
      } while (index !== start);
      if (index !== start) throw new Error("The crown silhouette could not be traced.");
      if (loop.length >= 4) loops.push(loop);
    }
  }
  return loops;
}

/**
 * Rasterizes triangle coverage at a fixed 192-cell resolution on the longer
 * axis, then traces the boundaries. This preserves deep concavities and holes
 * and bounds projection cost for dense, possibly unwelded user meshes.
 */
export function projectUserCrownSilhouette(
  points: readonly Point2[],
  triangles: readonly (readonly [number, number, number])[] | Uint32Array,
): Point2[][] {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const { x, y } of points) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  const cell = Math.max(right - left, bottom - top) / MAX_AXIS_CELLS;
  if (!(cell > 0) || !Number.isFinite(cell)) return [];
  const width = Math.round((right - left) / cell) + 2;
  const height = Math.round((bottom - top) / cell) + 2;
  const grid = points.map(({ x, y }) => ({ x: 1 + (x - left) / cell, y: 1 + (y - top) / cell }));
  const spans = new Int32Array((width + 1) * height);

  const addTriangle = (i: number, j: number, k: number) => {
    let a = grid[i]!;
    let b = grid[j]!;
    let c = grid[k]!;
    if (a.y > b.y) [a, b] = [b, a];
    if (b.y > c.y) [b, c] = [c, b];
    if (a.y > b.y) [a, b] = [b, a];
    if (c.y === a.y) return;
    const long = (c.x - a.x) / (c.y - a.y);
    const upper = (b.x - a.x) / (b.y - a.y);
    const lower = (c.x - b.x) / (c.y - b.y);
    for (let row = Math.ceil(a.y - 0.5); row < Math.ceil(c.y - 0.5); row++) {
      const y = row + 0.5;
      const x1 = a.x + (y - a.y) * long;
      const x2 = y < b.y ? a.x + (y - a.y) * upper : b.x + (y - b.y) * lower;
      const first = Math.max(0, Math.ceil(Math.min(x1, x2) - 0.5));
      const end = Math.min(width, Math.ceil(Math.max(x1, x2) - 0.5));
      if (first >= end) continue;
      const offset = row * (width + 1);
      spans[offset + first]!++;
      spans[offset + end]!--;
    }
  };

  if (triangles instanceof Uint32Array) {
    for (let i = 0; i < triangles.length; i += 3) addTriangle(triangles[i]!, triangles[i + 1]!, triangles[i + 2]!);
  } else {
    for (const [a, b, c] of triangles) addTriangle(a, b, c);
  }
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    let covered = 0;
    for (let x = 0; x < width; x++) {
      covered += spans[y * (width + 1) + x]!;
      mask[y * width + x] = Number(covered > 0);
    }
  }
  return traceMask(mask, width, height)
    .map((loop) => ({ loop, area: Math.abs(area(loop)) }))
    .sort((a, b) => b.area - a.area)
    .map(({ loop }) => simplifyLoop(loop).map(({ x, y }) => ({ x: left + (x - 1) * cell, y: top + (y - 1) * cell })));
}

function resampleLoop(loop: readonly Point2[], count: number): Point2[] {
  const lengths = [0];
  for (let i = 1; i <= loop.length; i++) {
    const a = loop[i - 1]!, b = loop[i % loop.length]!;
    lengths.push(lengths[i - 1]! + Math.hypot(b.x - a.x, b.y - a.y));
  }
  const total = lengths[loop.length]!;
  const out: Point2[] = [];
  let j = 0;
  for (let k = 0; k < count; k++) {
    const s = (k / count) * total;
    while (lengths[j + 1]! < s) j++;
    const a = loop[j]!, b = loop[(j + 1) % loop.length]!;
    const t = (s - lengths[j]!) / Math.max(1e-12, lengths[j + 1]! - lengths[j]!);
    out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  }
  return out;
}

/**
 * The outline a crown shows on a photo: its traced silhouette with the raster
 * steps smoothed away, and with the cervical part (the top `cervicalFraction`
 * of its length, y growing towards the edge) closed over by its convex hull.
 * A crown cut at the cemento-enamel junction dips between its proximal
 * surfaces; in a mouth the gingiva fills that dip, so the outline follows the
 * gum-line scallop instead of the cut.
 */
export function crownFaceOutline(loop: readonly Point2[], cervicalFraction = 0.3, count = 120): Point2[] {
  if (loop.length < 4) return [...loop];
  let top = Infinity, bottom = -Infinity, left = Infinity, right = -Infinity;
  for (const p of loop) { top = Math.min(top, p.y); bottom = Math.max(bottom, p.y); left = Math.min(left, p.x); right = Math.max(right, p.x); }
  const size = Math.max(bottom - top, right - left);
  let points = resampleLoop(loop, count);
  // Three passes of a five-point moving average remove the cell steps (about 1 % of the size).
  for (let pass = 0; pass < 3; pass++) {
    points = points.map((_, i) => {
      let x = 0, y = 0;
      for (let d = -2; d <= 2; d++) { const q = points[(i + d + count) % count]!; x += q.x; y += q.y; }
      return { x: x / 5, y: y / 5 };
    });
  }
  // Undo the shrink of smoothing about the centre so the box stays the traced one.
  let t2 = Infinity, b2 = -Infinity, l2 = Infinity, r2 = -Infinity;
  for (const p of points) { t2 = Math.min(t2, p.y); b2 = Math.max(b2, p.y); l2 = Math.min(l2, p.x); r2 = Math.max(r2, p.x); }
  points = points.map((p) => ({
    x: left + (p.x - l2) * (right - left) / Math.max(1e-9, r2 - l2),
    y: top + (p.y - t2) * (bottom - top) / Math.max(1e-9, b2 - t2),
  }));
  const cut = top + cervicalFraction * (bottom - top);
  const isTop = points.map((p) => p.y < cut);
  // The cervical arc is one run of points above the cut, wrapping around the array.
  const start = isTop.findIndex((v, i) => v && !isTop[(i - 1 + count) % count]);
  if (start < 0 || isTop.every(Boolean)) return points;
  let end = start;
  while (isTop[(end + 1) % count] && (end + 1) % count !== start) end = (end + 1) % count;
  if (isTop.filter(Boolean).length !== ((end - start + count) % count) + 1) return points; // more than one arc: leave as traced
  const arc: Point2[] = [];
  for (let i = start; ; i = (i + 1) % count) { arc.push(points[i]!); if (i === end) break; }
  // Upper convex chain from the arc's first to last point (y down: the chain bulges to smaller y).
  const first = arc[0]!, last = arc[arc.length - 1]!;
  const side = (o: Point2, a: Point2, b: Point2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const sign = Math.sign(side(first, last, { x: (first.x + last.x) / 2, y: top - size })) || 1;
  const chain: Point2[] = [first];
  for (const p of arc.slice(1)) {
    while (chain.length >= 2 && side(chain[chain.length - 2]!, chain[chain.length - 1]!, p) * sign >= 0) chain.pop();
    chain.push(p);
  }
  // Re-sample the hull chain densely so the top stays smooth when it is splined.
  const filled: Point2[] = [];
  for (let i = 0; i + 1 < chain.length; i++) {
    const a = chain[i]!, b = chain[i + 1]!;
    const steps = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / (size / 40)));
    for (let k = 0; k < steps; k++) filled.push({ x: a.x + (b.x - a.x) * k / steps, y: a.y + (b.y - a.y) * k / steps });
  }
  filled.push(last);
  const rest: Point2[] = [];
  for (let i = (end + 1) % count; i !== start; i = (i + 1) % count) rest.push(points[i]!);
  // Gently smooth the merged cervical-hull + proximal-incisal loop so the hull
  // junctions and raster steps blend into a clean continuous anatomical outline.
  let merged = resampleLoop([...filled, ...rest], count);
  for (let pass = 0; pass < 2; pass++) {
    merged = merged.map((cur, i) => {
      const prev = merged[(i - 1 + count) % count]!;
      const next = merged[(i + 1) % count]!;
      return {
        x: 0.25 * prev.x + 0.50 * cur.x + 0.25 * next.x,
        y: 0.25 * prev.y + 0.50 * cur.y + 0.25 * next.y,
      };
    });
  }
  let tm = Infinity, bm = -Infinity, lm = Infinity, rm = -Infinity;
  for (const p of merged) { tm = Math.min(tm, p.y); bm = Math.max(bm, p.y); lm = Math.min(lm, p.x); rm = Math.max(rm, p.x); }
  return merged.map((p) => ({
    x: left + (p.x - lm) * (right - left) / Math.max(1e-9, rm - lm),
    y: top + (p.y - tm) * (bottom - top) / Math.max(1e-9, bm - tm),
  }));
}
