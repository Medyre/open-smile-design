/** Oriented crown patch: cervical at y=16, incisal at y=80, lateral extents x=16..80.
 * Coordinates increase towards the edge on either jaw. */
export const PATCH_SIZE = 96;
export const CROWN_MIN = 16;
export const CROWN_SIZE = 64;

export type CrownEdges = {
  readonly left?: number;
  readonly right?: number;
  readonly incisal: number;
  readonly cervical?: number;
};

const median = (samples: number[]) => [...samples].sort((a, b) => a - b)[Math.floor(samples.length / 2)]!;

/** Observe a coherent incisal boundary. Report width only for two persistent enamel-flanked contact shadows.
 * The expected FDI comes from the proposal; no pixel measurement alone identifies a tooth. */
export function measureToothEdges(rgba: Uint8ClampedArray, retracted: boolean): CrownEdges | null {
  if (rgba.length !== PATCH_SIZE * PATCH_SIZE * 4) return null;
  const channel = (x: number, y: number, c: number) => rgba[(Math.round(y) * PATCH_SIZE + Math.round(x)) * 4 + c]!;
  const light = (x: number, y: number) => 0.3 * channel(x, y, 0) + 0.6 * channel(x, y, 1) + 0.1 * channel(x, y, 2);
  const redness = (x: number, y: number) => channel(x, y, 0) - channel(x, y, 1);
  const enamel = (x: number, y: number) => {
    const g = channel(x, y, 1);
    return channel(x, y, 3) === 255 && g > 48 && redness(x, y) < Math.max(24, g * 0.30);
  };
  function contact(expected: number) {
    const peaks: number[] = [];
    for (const y of [40, 44, 48, 52, 56, 60, 64]) {
      let strongest = 0, best = 0;
      for (let x = expected - 10; x <= expected + 10; x++) {
        if (!enamel(x - 5, y) || !enamel(x + 5, y)) continue;
        const side = Math.min(light(x - 5, y), light(x + 5, y));
        const contrast = side - light(x, y);
        if (contrast < Math.max(9, side * 0.09)) continue;
        if (contrast > strongest) { strongest = contrast; best = x; }
      }
      if (strongest) peaks.push(best);
    }
    if (peaks.length < 5) return null;
    const center = median(peaks);
    return peaks.filter(x => Math.abs(x - center) <= 3).length >= 5 ? center : null;
  }
  const left = contact(CROWN_MIN), right = contact(CROWN_MIN + CROWN_SIZE);
  const contacts = left !== null && right !== null && right - left >= 0.72 * CROWN_SIZE && right - left <= 1.28 * CROWN_SIZE
    ? { left, right } : undefined;
  const start = contacts?.left ?? CROWN_MIN, span = contacts ? contacts.right - contacts.left : CROWN_SIZE;
  function verticalEdge(cervical: boolean) {
    const hits: number[] = [];
    for (const fraction of [0.30, 0.40, 0.50, 0.60, 0.70]) {
      const x = Math.round(start + fraction * span);
      let best = 0, strongest = 0;
      const expected = cervical ? CROWN_MIN : CROWN_MIN + CROWN_SIZE;
      for (let y = expected - 12; y <= expected + 12; y++) {
        const inside = cervical ? y + 2 : y - 2;
        const outside = cervical ? y - 2 : y + 2;
        if (!enamel(x, inside) || channel(x, outside, 3) !== 255) continue;
        const enamelLight = light(x, inside);
        const contrast = enamelLight - light(x, outside);
        const gumContrast = redness(x, outside) - redness(x, inside);
        // A lip boundary on the portrait can conceal the true cutting edge.
        // A contactless incisal observation requires a shadow beneath the enamel.
        if (!cervical && !contacts && light(x, outside) > 0.72 * enamelLight) continue;
        if (cervical && (gumContrast < 16 || redness(x, outside) < 28)) continue;
        if (contrast < Math.max(14, enamelLight * 0.12)) continue;
        const score = contrast + Math.max(0, gumContrast) * 0.25;
        if (score > strongest) { strongest = score; best = y; }
      }
      if (strongest) hits.push(best);
    }
    if (hits.length < 4) return undefined;
    const center = median(hits);
    return hits.filter(y => Math.abs(y - center) <= 4).length >= 4 ? center : undefined;
  }
  const incisal = verticalEdge(false);
  if (incisal === undefined) return null;
  const cervical = retracted ? verticalEdge(true) : undefined;
  return { ...contacts, incisal, ...(cervical === undefined ? {} : { cervical }) };
}
