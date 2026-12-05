import { createCaseDesign } from "./caseDesignFixture";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { inTeeth, libraryCard, showPortrait } from "./stages";
import { evidenceDir } from "./evidence";

const EVIDENCE_DIR = evidenceDir("natural-sets");
const FRONTAL_FIXTURE = path.resolve(process.cwd(), "fixtures/frontal-synthetic.jpg");

test("the three built-in natural sets are offered, drawn, and each changes the design", async ({ page, browserName }) => {
  const requested: string[] = [];
  page.on("request", (req) => {
    try {
      requested.push(new URL(req.url()).pathname);
    } catch {
      // not a URL
    }
  });
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await createCaseDesign(page, FRONTAL_FIXTURE);
  // The facial references stand on the portrait of the pair (the retracted photograph keeps the room).
  await showPortrait(page);
  await expect(page.locator('.sd-scene-face-line[data-origin="detected"]')).toHaveCount(5, { timeout: 15_000 });
  // The front six: a new design ends at the canines (since 2 December; premolars only when marked).
  await expect(page.locator(".sd-scene-tooth .sd-scene-stroke")).toHaveCount(6);
  // the proposal takes the default set only
  expect(requested.some((p) => p.includes("/libraries/natural/21.stl"))).toBe(true);
  expect(requested.some((p) => p.includes("/libraries/natural-2/"))).toBe(false);

  const outlines = async () => page.locator(".sd-scene-tooth .sd-scene-stroke").evaluateAll(
    (nodes) => nodes.map((node) => node.getAttribute("d") ?? node.getAttribute("points") ?? "").join("|"),
  );
  const first = await outlines();

  await (await inTeeth(page, "Crown library")).click();
  const dialog = page.getByRole("dialog", { name: "Crown library" });
  // Natural 1 is the library; the other two sets are its variants, folded until opened.
  await libraryCard(dialog, "Natural 1");
  const cards = [1, 2, 3].map((n) => dialog.getByRole("button", { name: new RegExp(`^Natural ${n}\\b`) }));
  for (const card of cards) await expect(card.locator("img, svg").first()).toBeVisible();
  await expect(cards[0]!).toHaveAttribute("aria-pressed", "true");
  await expect(cards[1]!.locator("img")).toBeVisible({ timeout: 15_000 });
  await expect(cards[2]!.locator("img")).toBeVisible({ timeout: 15_000 });
  await expect(dialog).toContainText("figshare");
  await expect(dialog).toContainText("University of Dundee");
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await dialog.screenshot({ path: path.join(EVIDENCE_DIR, `gallery-${browserName}.png`) });

  const seen = [first];
  for (const n of [2, 3]) {
    await cards[n - 1]!.click();
    await expect(cards[n - 1]!).toHaveAttribute("aria-pressed", "true");
    await expect(cards[0]!).toHaveAttribute("aria-pressed", "false");
    expect(requested.some((p) => p.includes(`/libraries/natural-${n}/21.stl`))).toBe(true);
    await expect.poll(outlines).not.toBe(seen[seen.length - 1]);
    seen.push(await outlines());
    await page.screenshot({ path: path.join(EVIDENCE_DIR, `natural-${n}-${browserName}.png`) });
  }
  expect(new Set(seen).size).toBe(3);

  await cards[0]!.click();
  await expect(cards[0]!).toHaveAttribute("aria-pressed", "true");
  await expect.poll(outlines).not.toBe(seen[2]);
  await page.screenshot({ path: path.join(EVIDENCE_DIR, `natural-1-${browserName}.png`) });
});
