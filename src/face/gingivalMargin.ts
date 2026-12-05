import type { Point } from "../core/view";

export type GingivalSample = { readonly margin: Point; readonly shadow?: Point };

/** Trace the enamel–gingiva transition in upright photo pixels. A dark line
 * can refine a transition supported by tissue colour, but cannot create one. */
export function traceGingivalMargin(
  rgba: Uint8ClampedArray, width: number, height: number,
  span: { readonly left: number; readonly right: number; readonly neck: Point; readonly crownHeight: number; readonly upper: boolean },
): GingivalSample[] {
  const { left, right, neck, crownHeight } = span;
  const toothWidth = right - left;
  if (toothWidth < 12 || crownHeight < 12 || rgba.length !== 4 * width * height) return [];
  const direction = span.upper ? 1 : -1;
  const step = Math.max(2, Math.round(crownHeight * 0.035));
  const deltaX = Math.max(1, Math.round(toothWidth / 24));
  const first = Math.max(1, Math.ceil(left + toothWidth * 0.11));
  const last = Math.min(width - 2, Math.floor(right - toothWidth * 0.11));
  // The initial enamel band may start below a cervical restoration. Search
  // farther toward the attached gingiva than toward the incisal edge.
  const apical = Math.min(crownHeight * 0.52, toothWidth * 0.66);
  const coronal = Math.min(crownHeight * 0.28, toothWidth * 0.45);
  const minY = Math.max(step * 8, Math.floor(neck.y - (span.upper ? apical : coronal)));
  const maxY = Math.min(height - 1 - step * 8, Math.ceil(neck.y + (span.upper ? coronal : apical)));
  if (minY >= maxY || last <= first) return [];

  function pixel(x: number, y: number) {
    const offset = (y * width + x) * 4;
    const [r, g, b, alpha] = [rgba[offset]!, rgba[offset + 1]!, rgba[offset + 2]!, rgba[offset + 3]!];
    const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const pink = (r - g - 0.65 * Math.max(0, g - b)) / Math.max(45, light);
    return { light, pink, yellow: (g - b) / Math.max(45, light), valid: alpha > 230 };
  }

  type Candidate = { y: number; score: number; shadow: number | undefined };
  const columns: { x: number; candidates: Candidate[] }[] = [];
  const middle = (values: number[]) => values.sort((a, b) => a - b)[1]!;
  for (let x = first; x <= last; x += deltaX) {
    const candidates: Candidate[] = [];
    const startY = span.upper ? minY : maxY;
    for (let y = startY; y >= minY && y <= maxY; y += direction) {
      const gum = [1, 2, 3].map((i) => pixel(x, y - direction * step * i));
      const enamel = [1, 2, 3].map((i) => pixel(x, y + direction * step * i));
      if ([...gum, ...enamel].some((p) => !p.valid || p.light < 42)) continue;
      const gumPink = middle(gum.map((p) => p.pink));
      const enamelPink = middle(enamel.map((p) => p.pink));
      const contrast = gumPink - enamelPink;
      if (gumPink < 0.15 || enamelPink > Math.max(0.27, gumPink * 0.74) || contrast < 0.105) continue;
      const yellow = middle(enamel.map((p) => p.yellow));
      const yellowRise = yellow - middle(gum.map((p) => p.yellow));
      if (enamelPink > 0.27 && (yellow < 0.10 || yellowRise < 0.034)) continue;
      const nearLight = middle(enamel.map((p) => p.light));
      // A later edge must still have continuous gum on its apical side. A
      // pale band followed by a reddish/dark rim is enamel and restoration.
      const apicalBand = [2, 3, 4, 5, 6].map((i) => pixel(x, y - direction * step * i));
      const tissueFloor = Math.max(0.12, enamelPink + contrast * 0.18);
      const attached = apicalBand.filter((p) => p.valid && p.pink >= tissueFloor).length;
      const glints = apicalBand.filter((p) => p.valid && p.pink < tissueFloor &&
        p.yellow < 0.08 && p.light > nearLight + 12).length;
      if (attached < 2 || attached + glints < 4) continue;
      // A near-edge contrast keeps the path out of the broad band between the
      // distal sampling windows when the actual boundary has a sharp edge.
      const near = pixel(x, y - direction * step).pink - pixel(x, y + direction * step).pink;
      if (near < 0.042) continue;
      if (yellow < 0.11 && [[4, 5, 6], [4, 6, 8]].some((offsets) => {
        const deeper = offsets.map((i) => pixel(x, y + direction * step * i));
        const pinkReturn = middle(deeper.map((p) => p.pink)) - enamelPink;
        const lightDrop = nearLight - middle(deeper.map((p) => p.light));
        return pinkReturn > 0.036 && lightDrop > Math.max(7, nearLight * 0.075);
      })) continue;
      const local = Math.max(0, pixel(x, y - direction).pink - pixel(x, y + direction).pink);
      const flankLight = Math.min(middle(gum.map((p) => p.light)), nearLight);
      let shadow: number | undefined;
      let valley = Math.max(8, flankLight * 0.07);
      for (let offset = -step; offset <= 0; offset++) {
        const darkY = y + direction * offset;
        const depth = flankLight - pixel(x, darkY).light;
        if (depth > valley) { shadow = darkY; valley = depth; }
      }
      const before = candidates[0];
      // Competing, deeper transitions get no bonus for a sharper dark rim.
      // Let neighbouring columns disambiguate close edges and wet glints.
      const later = before ? Math.max(0, direction * (y - before.y) - step) : 0;
      const depth = Math.abs(y - neck.y) / Math.max(apical, coronal);
      candidates.push({ y, score: Math.min(0.48, contrast) + 0.38 * Math.min(0.40, near) + 0.16 * Math.min(0.45, local) -
        0.035 * depth - 0.16 * Math.min(2, later / (step * 3)) + (shadow === undefined ? 0 : 0.022), shadow });
    }
    if (candidates.length) columns.push({ x, candidates });
  }

  // Pick a continuous path across the crown. Short interruptions from wet
  // highlights are allowed. Missing or discontinuous shoulders stay unfitted.
  type Path = { sample: GingivalSample; score: number; length: number; start: number; previous?: Path };
  const history: { x: number; paths: Path[] }[] = [];
  let best: Path | undefined;
  for (const { x, candidates } of columns) {
    const current = candidates.map(({ y, score, shadow }) => {
      let parent: Path | undefined;
      let carried = 0;
      for (const earlier of history) {
        const gap = x - earlier.x;
        if (gap > deltaX * 4) continue;
        for (const path of earlier.paths) {
          const rise = Math.abs(y - path.sample.margin.y);
          if (rise > 1.9 * gap + 1) continue;
          const value = path.score - 0.065 * rise / gap - 0.16 * (gap / deltaX - 1);
          if (value > carried) { parent = path; carried = value; }
        }
      }
      const sample = { margin: { x, y: y + 0.5 }, shadow: shadow === undefined ? undefined : { x, y: shadow + 0.5 } };
      const path = { sample, score: score + carried, length: (parent?.length ?? 0) + 1, start: parent?.start ?? x, previous: parent };
      if (path.length >= 6 && x - path.start >= toothWidth * 0.45 && path.length * deltaX >= toothWidth * 0.38 &&
          path.start < neck.x && x > neck.x && (!best || path.score > best.score)) best = path;
      return path;
    });
    history.push({ x, paths: current });
    while (history[0] && x - history[0].x >= deltaX * 4) history.shift();
  }
  const trace: GingivalSample[] = [];
  for (let path = best; path; path = path.previous) trace.unshift(path.sample);
  return trace;
}
