import { readFile } from "node:fs/promises";
import { expect, test, type Locator } from "@playwright/test";

/**
 * The design changes the photograph only where it stands: inside its crowns, their necks running on under the
 * gum (and, once it is painted, the designed gum, `scene/designedGum.ts`). What of the person's own teeth shows round the crowns stays as the
 * photograph has it — it is never painted over with pixels taken from beside it (* such a fill is close to patented methods).
 */

/** The pane's canvas as pixels, with each crown's outline drawn onto a mask in the canvas's own pixels. */
async function read(pane: Locator) {
  return pane.evaluate((node) => {
    const svg = node.querySelector("svg.sd-scene-overlay") as SVGSVGElement;
    const canvas = node.querySelector("canvas") as HTMLCanvasElement;
    const [s] = (svg.getAttribute("data-camera") ?? "1 0 0").split(" ").map(Number) as [number];
    const box = canvas.getBoundingClientRect(), sbox = svg.getBoundingClientRect(), view = svg.viewBox.baseVal;
    const kx = (sbox.width / view.width) * (canvas.width / box.width), ky = (sbox.height / view.height) * (canvas.height / box.height);
    const ox = ((sbox.left - box.left) * canvas.width) / box.width, oy = ((sbox.top - box.top) * canvas.height) / box.height;
    const crowns = [...node.querySelectorAll(".sd-scene-tooth:not(.is-kept) .sd-scene-stroke")].map((stroke) => {
      const nums = (stroke.getAttribute("d") ?? "").match(/-?\d+(?:\.\d+)?(?:e-?\d+)?/g)!.map(Number);
      const pts: [number, number][] = [];
      // The overlay's path is in the overlay's own space (a photo point times the camera's scale, plus its offset).
      for (let i = 0; i + 1 < nums.length; i += 2) pts.push([nums[i]! * kx + ox, nums[i + 1]! * ky + oy]);
      return pts;
    });
    const copy = document.createElement("canvas");
    copy.width = canvas.width; copy.height = canvas.height;
    const g = copy.getContext("2d")!;
    g.drawImage(canvas, 0, 0);
    // The designed gum the painter lays (`designedGum`: margins and papillae), from the overlay's hidden group.
    const gum = [...node.querySelectorAll("[data-designed-gum] path")].map((path) => {
      const nums = (path.getAttribute("d") ?? "").match(/-?\d+(?:\.\d+)?(?:e-?\d+)?/g)?.map(Number) ?? [];
      const pts: [number, number][] = [];
      for (let i = 0; i + 1 < nums.length; i += 2) pts.push([nums[i]! * kx + ox, nums[i + 1]! * ky + oy]);
      return pts;
    });
    return { width: canvas.width, height: canvas.height, crowns, gum, scale: s * kx, url: copy.toDataURL("image/png") };
  });
}

test("the design changes no pixel of a retracted photograph outside its crowns and its designed gum: old teeth round them are not painted over", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).click();
  const records = page.getByRole("region", { name: "Project files" });
  // The synthetic mouth, five times as large: its centrals are wide enough that a fill would have been laid.
  const original = await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url));
  const crop = await page.evaluate(async (base64) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0))]));
    const canvas = document.createElement("canvas");
    canvas.width = 1700; canvas.height = 800;
    canvas.getContext("2d")!.drawImage(bitmap, 345, 585, 340, 160, 0, 0, 1700, 800);
    return canvas.toDataURL("image/jpeg", 0.92).split(",")[1]!;
  }, original.toString("base64"));
  await records.getByLabel("Add retracted photo", { exact: true }).setInputFiles({ name: "retracted.jpg", mimeType: "image/jpeg", buffer: Buffer.from(crop, "base64") });
  await records.getByRole("button", { name: "Design smile", exact: true }).click();
  await page.getByRole("dialog", { name: "Teeth to design" }).getByRole("button", { name: "Done" }).click();
  const pane = page.getByRole("group", { name: "Retracted design photo" });
  await expect(pane.locator(".sd-scene-tooth:not(.is-kept) .sd-scene-stroke")).toHaveCount(6);

  const display = (name: string) => page.getByRole("toolbar", { name: "Display" }).getByRole("button", { name, exact: true });
  const settled = async () => {
    let last = "";
    for (let i = 0; i < 20; i++) {
      const sig = await pane.locator("canvas").first().evaluate((c: HTMLCanvasElement) => { const u = c.toDataURL(); return `${u.length}:${u.slice(-160)}`; });
      if (sig === last) return;
      last = sig;
      await page.waitForTimeout(600);
    }
  };
  await display("Before").click();
  await settled();
  const before = await read(pane);
  await display("After").click();
  await settled();
  const after = await read(pane);
  expect(after.width).toBe(before.width);

  const result = await page.evaluate(async ({ before, after }) => {
    const pixels = async (url: string) => {
      const img = new Image(); img.src = url; await img.decode();
      const c = document.createElement("canvas"); c.width = img.width; c.height = img.height;
      const g = c.getContext("2d")!; g.drawImage(img, 0, 0);
      return g.getImageData(0, 0, c.width, c.height).data;
    };
    const [a, b] = [await pixels(before.url), await pixels(after.url)];
    // The crowns, with their soft edge: about two photo pixels, and at least three of the canvas's.
    const mask = document.createElement("canvas"); mask.width = after.width; mask.height = after.height;
    const m = mask.getContext("2d")!;
    m.fillStyle = m.strokeStyle = "#fff";
    m.lineWidth = 2 * Math.max(3, 2 * after.scale);
    m.lineJoin = "round";
    // A crown is painted as a body whose neck runs on under the gum to the gum the photograph has (`seatNecks.ts`),
    // above the outline the overlay draws, as wide as the crown's cervical third (`crownShape.ts`, `bodyNeck`):
    // that neck stands here as the band from a fifth of the crown's length above its top down to that third.
    for (const crown of after.crowns) {
      m.beginPath();
      crown.forEach(([x, y], i) => (i ? m.lineTo(x, y) : m.moveTo(x, y)));
      m.closePath(); m.fill(); m.stroke();
      const ys = crown.map(([, y]) => y), top = Math.min(...ys), length = Math.max(...ys) - top, third = top + length / 3;
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < crown.length; i++) {
        const [x0, y0] = crown[i]!, [x1, y1] = crown[(i + 1) % crown.length]!;
        if ((y0 - third) * (y1 - third) > 0 || y0 === y1) continue;
        const x = x0 + ((third - y0) / (y1 - y0)) * (x1 - x0);
        lo = Math.min(lo, x); hi = Math.max(hi, x);
      }
      if (hi > lo) { m.fillRect(lo, top - 0.2 * length, hi - lo, third - top + 0.2 * length); m.strokeRect(lo, top - 0.2 * length, hi - lo, third - top + 0.2 * length); }
    }
    // Beside a crown's cervical third and over its neck, the old gum margin's dark-red line is brought back to the gum
    // above it (`applyRetractedCervicalAdaptation`): within a seventh of the crowns' mean length of their outline.
    const meanLength = after.crowns.reduce((s, c) => s + Math.max(...c.map(([, y]) => y!)) - Math.min(...c.map(([, y]) => y!)), 0) / after.crowns.length;
    for (const crown of after.crowns) {
      const ys = crown.map(([, y]) => y), top = Math.min(...ys), length = Math.max(...ys) - top;
      m.save();
      m.beginPath(); m.rect(0, 0, mask.width, top + 0.3 * length); m.clip();
      m.beginPath();
      crown.forEach(([x, y], i) => (i ? m.lineTo(x, y) : m.moveTo(x, y)));
      m.closePath();
      m.lineWidth = 2 * Math.max(3, 0.15 * meanLength);
      m.stroke();
      m.restore();
    }
    // Where two crowns touch, the slit between their facing sides is closed with the crowns (`closeContacts`, at
    // most 0.6 mm wide; a millimetre being the widest crown's width over 8.6, a central's).
    const spanAt = (crown: number[][], y: number): [number, number] | null => {
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < crown.length; i++) {
        const [x0, y0] = crown[i]!, [x1, y1] = crown[(i + 1) % crown.length]!;
        if ((y0! - y) * (y1! - y) > 0 || y0 === y1) continue;
        const x = x0! + ((y - y0!) / (y1! - y0!)) * (x1! - x0!);
        lo = Math.min(lo, x); hi = Math.max(hi, x);
      }
      return hi >= lo ? [lo, hi] : null;
    };
    const widest = Math.max(...after.crowns.map((c) => Math.max(...c.map(([x]) => x!)) - Math.min(...c.map(([x]) => x!))));
    const slit = (0.6 * widest) / 8.6;
    for (let y = 0; y < mask.height; y++) {
      const spans = after.crowns.map((c) => spanAt(c, y + 0.5)).filter((v): v is [number, number] => v !== null).sort((p, q) => p[0] - q[0]);
      for (let k = 1; k < spans.length; k++) {
        const gap = spans[k]![0] - spans[k - 1]![1];
        if (gap > 0 && gap <= slit) m.fillRect(spans[k - 1]![1] - 1, y, gap + 2, 1);
      }
    }
    // The designed gum is the design too, with the same soft edge.
    for (const region of after.gum) {
      m.beginPath();
      region.forEach(([x, y], i) => (i ? m.lineTo(x, y) : m.moveTo(x, y)));
      m.closePath(); m.fill(); m.stroke();
    }
    const inside = m.getImageData(0, 0, mask.width, mask.height).data;
    let changedOutside = 0, changedInside = 0, most = 0;
    for (let i = 0; i < a.length; i += 4) {
      const changed = Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!) > 6;
      if (!changed) continue;
      if (inside[i]! > 0) changedInside++; else { changedOutside++; most = Math.max(most, Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!)); }
    }
    return { changedOutside, changedInside, most };
  }, { before, after });
  test.info().annotations.push({ type: "pixels", description: JSON.stringify(result) });
  // The crowns are drawn; nothing round them is.
  expect(result.changedInside).toBeGreaterThan(1000);
  expect(result.changedOutside).toBe(0);
});
