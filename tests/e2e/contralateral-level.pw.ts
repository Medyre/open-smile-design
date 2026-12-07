import { leaveTeethProposed } from "./treatmentChart";
import { createCaseDesign } from "./caseDesignFixture";
import { expect, test } from "@playwright/test";
import { syntheticPortrait } from "../../fixtures/syntheticPortrait";
import { inTeeth, teethStage } from "./stages";
import { zonePoint } from "./toothZones";

test("single canine drag indicates contralateral level without snapping either outline", async ({ page }) => {
  await page.goto("/");
  const png = Buffer.from(await page.evaluate(syntheticPortrait), "base64");
  await createCaseDesign(page, {
    name: "synthetic.png", mimeType: "image/png", buffer: png,
  });
  await leaveTeethProposed(page);
  await (await inTeeth(page, "Tooth 13")).click();
  await teethStage(page);
  const active = page.locator('.sd-scene-tooth[data-fdi="13"] .sd-scene-stroke');
  const reference = page.locator('.sd-scene-tooth[data-fdi="23"] .sd-scene-stroke');
  const referencePath = await reference.getAttribute("d");
  // Under the canine's edge (the Outline way): its length; ⌥ held, the canine alone.
  const { x, y } = await zonePoint(page, 13, "edge");
  const guide = page.locator(".sd-contralateral-level");
  const alignedShapes = new Set<string | null>();
  const states = new Set<string | null>();
  await page.mouse.move(x, y);
  // One canine alone: the default.
  await page.mouse.down();
  // The two canines start at the edges measured on the photo, which need not be level.
  for (let offset = 60; offset >= -60; offset--) {
    await page.mouse.move(x, y + offset);
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
    const state = await guide.evaluateAll(nodes => nodes[0]?.getAttribute("data-aligned") ?? null);
    states.add(state);
    if (state === "true") alignedShapes.add(await active.getAttribute("d"));
    if (states.size === 3 && alignedShapes.size >= 2) break;
  }
  expect(states).toEqual(new Set([null, "false", "true"]));
  expect(alignedShapes.size).toBeGreaterThanOrEqual(2);
  await expect(reference).toHaveAttribute("d", referencePath!);
  await page.mouse.up();
  await expect(guide).toHaveCount(0);
});
