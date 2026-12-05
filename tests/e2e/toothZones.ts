import type { Page } from "@playwright/test";

/**
 * Where a hand takes the chosen tooth (`src/scene/toothZones.ts`), in page px,
 * read from the tooth's drawn outline. A generated outline has 127 points: the
 * zenith first, then the mesial side, the mesial contact at 32, the corners at
 * 47 and 81, the edge at 64, the distal contact at 96.
 */
export type Pt = { x: number; y: number };

export async function outlineOf(page: Page, fdi: number): Promise<Pt[]> {
  return page.locator(`.sd-scene-tooth[data-fdi="${fdi}"] .sd-scene-stroke`).last().evaluate((el) => {
    const path = el as SVGPathElement;
    const m = path.getScreenCTM()!;
    const pt = path.ownerSVGElement!.createSVGPoint();
    return (path.getAttribute("d") ?? "").match(/-?[\d.]+ -?[\d.]+/g)!.map((s) => {
      const [x, y] = s.split(" ").map(Number);
      pt.x = x!; pt.y = y!;
      const q = pt.matrixTransform(m);
      return { x: q.x, y: q.y };
    });
  });
}

const centroid = (q: Pt[]): Pt => ({ x: q.reduce((s, p) => s + p.x, 0) / q.length, y: q.reduce((s, p) => s + p.y, 0) / q.length });
const away = (p: Pt, from: Pt, px: number): Pt => {
  const dx = p.x - from.x, dy = p.y - from.y, l = Math.hypot(dx, dy) || 1;
  return { x: p.x + (dx / l) * px, y: p.y + (dy / l) * px };
};

export type ZoneKind = "line" | "side-m" | "side-d" | "edge" | "neck" | "tilt" | "body";

/** A page point in a zone of a tooth; for "line", the outline point `index`. */
export async function zonePoint(page: Page, fdi: number, kind: ZoneKind, index = 20): Promise<Pt> {
  const q = await outlineOf(page, fdi);
  const c = centroid(q);
  const lowest = q.reduce((a, b) => (b.y > a.y ? b : a));
  switch (kind) {
    case "line": return q[index % q.length]!;
    case "body": return c;
    case "edge": return { x: lowest.x, y: lowest.y + 12 };
    case "neck": return { x: q[0]!.x, y: q[0]!.y - 10 };
    case "side-m": case "side-d": {
      // Halfway down the side, 12 px out from it.
      const i = kind === "side-m" ? 22 : 106;
      return away(q[i]!, { x: c.x, y: q[i]!.y }, 12);
    }
    case "tilt": return away(q[47]!, c, 14);
  }
}

/** A drag in steps, with the keys held through it. */
export async function dragFrom(page: Page, from: Pt, by: Pt, opts: { keys?: string[]; steps?: number; release?: boolean } = {}) {
  await page.mouse.move(from.x - 1, from.y);
  await page.mouse.move(from.x, from.y);
  for (const k of opts.keys ?? []) await page.keyboard.down(k);
  await page.mouse.down();
  const n = opts.steps ?? 8;
  for (let i = 1; i <= n; i++) await page.mouse.move(from.x + (by.x * i) / n, from.y + (by.y * i) / n);
  if (opts.release !== false) {
    await page.mouse.up();
    for (const k of opts.keys ?? []) await page.keyboard.up(k);
  }
}
