import { expect, test, type Page } from "@playwright/test";
import { facelessPhoto } from "./faceless";

/**
 * The hand on the photograph: the
 * picture stays where the person left it through every window; a pull reshapes a short stretch where the hand
 * takes it, the canine included; in Gingiva a press that is not on a handle changes nothing, a handle moves its own
 * margin only, and a gum pattern laid over hand work is taken back by one ⌘Z.
 */
const photo = (page: Page) => page.getByRole("group", { name: "Retracted design photo" });
const camera = (page: Page) => photo(page).locator("svg.sd-scene-overlay").getAttribute("data-camera");
const outlines = (page: Page) => photo(page).locator(".sd-scene-tooth").evaluateAll((nodes) =>
  Object.fromEntries(nodes.map((n) => [n.getAttribute("data-fdi"), n.querySelector(".sd-scene-stroke")!.getAttribute("d")])));
const changed = (a: Record<string, string | null>, b: Record<string, string | null>) => Object.keys(a).filter((k) => a[k] !== b[k]).sort();
/** A point of a tooth's drawn outline on the page, the one that scores highest. */
const outlinePoint = (page: Page, fdi: number, kind: "edge" | "upperSide") => photo(page).locator(`.sd-scene-tooth[data-fdi="${fdi}"] .sd-scene-stroke`).evaluate((p: SVGPathElement, kind) => {
  const svg = p.ownerSVGElement!, r = svg.getBoundingClientRect(), vb = svg.viewBox.baseVal, L = p.getTotalLength();
  const pts = Array.from({ length: 300 }, (_, i) => { const q = p.getPointAtLength((L * i) / 300); return { x: r.left + (q.x * r.width) / vb.width, y: r.top + (q.y * r.height) / vb.height }; });
  const ys = pts.map((q) => q.y), xs = pts.map((q) => q.x);
  const y0 = Math.min(...ys), y1 = Math.max(...ys), cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const score = kind === "edge" ? (q: { x: number; y: number }) => q.y - 3 * Math.abs(q.x - cx)
    : (q: { x: number; y: number }) => (q.y > y0 + (y1 - y0) * 0.18 && q.y < y0 + (y1 - y0) * 0.32 ? 0 : -1e9) + Math.abs(q.x - cx);
  return pts.reduce((a, q) => (score(q) > score(a) ? q : a));
}, kind);

test("the picture stays, a pull is local, and Gingiva takes no wrong press", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).click();
  const records = page.getByRole("region", { name: "Project files" });
  await records.getByLabel("Add retracted photo", { exact: true }).setInputFiles({ name: "retracted.jpg", mimeType: "image/jpeg", buffer: await facelessPhoto(page) });
  await records.getByRole("button", { name: "Design smile", exact: true }).click();
  await page.getByRole("dialog", { name: "Teeth to design" }).getByRole("button", { name: "Done" }).click();
  await expect(photo(page).locator(".sd-scene-tooth .sd-scene-stroke")).toHaveCount(6);
  const tools = page.getByRole("toolbar", { name: "Tools" });

  // 1. Through every window the picture stays where it is.
  const still = await camera(page);
  for (const stage of ["Teeth", "Gingiva", "Colour", "Teeth"]) {
    await tools.getByRole("button", { name: stage, exact: true }).click();
    await expect.poll(() => camera(page)).toBe(still);
  }
  await page.keyboard.press("Escape");
  await expect.poll(() => camera(page)).toBe(still);
  for (const shown of ["Before", "Compare", "After"]) {
    await page.getByRole("toolbar", { name: "Display" }).getByRole("button", { name: shown, exact: true }).click();
    expect(await camera(page)).toBe(still);
  }

  // 2. A pull on the upper third of a canine's side moves that side of that canine and of its twin (the pair
  // mirrors by default, ⌥ for one), nothing else.
  const before = await outlines(page);
  const at = await outlinePoint(page, 13, "upperSide");
  await page.mouse.move(at.x, at.y);
  const lit = await page.locator(".sd-scene-zone-stroke").evaluateAll((ps) => ps.reduce((s, p) => s + (p as SVGPathElement).getTotalLength(), 0));
  const whole = await photo(page).locator('.sd-scene-tooth[data-fdi="13"] .sd-scene-stroke').evaluate((p: SVGPathElement) => p.getTotalLength());
  // The whole outline is lit, thin, with a dot where it is taken (no piece of it drawn apart to be taken).
  expect(lit).toBeGreaterThan(whole * 0.8);
  await expect(page.locator(".sd-scene-zone-grab")).toHaveCount(1);
  await page.mouse.down();
  await page.mouse.move(at.x + 6, at.y, { steps: 4 });
  await page.mouse.up();
  // The tooth pressed alone.
  await expect.poll(async () => changed(before, await outlines(page))).toEqual(["13"]);

  // 3. Gingiva: a press beside a handle, on a tooth, or a tiny slip changes nothing; a handle moves its own margin.
  await tools.getByRole("button", { name: "Gingiva", exact: true }).click();
  const zenith = async (fdi: number) => { const b = (await photo(page).locator(`[data-target="tooth:${fdi}:pt:zenith"]`).boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  const atRest = await outlines(page);
  const z21 = await zenith(21);
  await page.mouse.click(z21.x + 40, z21.y - 30);
  await page.mouse.click(z21.x, z21.y + 60);
  await page.mouse.move(z21.x + 2, z21.y + 2); await page.mouse.down(); await page.mouse.move(z21.x + 3, z21.y + 3); await page.mouse.up();
  expect(changed(atRest, await outlines(page))).toEqual([]);
  const z11 = await zenith(11);
  await page.mouse.move(z11.x, z11.y); await page.mouse.down(); await page.mouse.move(z11.x, z11.y - 10, { steps: 5 }); await page.mouse.up();
  await expect.poll(async () => changed(atRest, await outlines(page))).toEqual(["11"]);
  const handWork = await outlines(page);
  // A pattern is laid only by its own press, over the hand's margins; one ⌘Z brings the hand's work back whole.
  await page.getByRole("group", { name: "Gum pattern" }).getByRole("button", { name: "Shallow step", exact: true }).click();
  await expect.poll(async () => changed(handWork, await outlines(page)).length).toBeGreaterThan(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => changed(handWork, await outlines(page))).toEqual([]);
  expect(await camera(page)).toBe(still);
  expect(errors).toEqual([]);
});
