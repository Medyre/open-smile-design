import { leaveTeethProposed } from "./treatmentChart";
import { detailed, slider } from "./designParameters";
import { expect, test, type Page } from "@playwright/test";
import { syntheticPortrait } from "../../fixtures/syntheticPortrait";
import { createCaseDesign } from "./caseDesignFixture";
import { facelessPhoto } from "./faceless";
import { inTeeth } from "./stages";
import { dragFrom, zonePoint } from "./toothZones";

async function chosenCentral(page: Page) {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  const portrait = Buffer.from(await page.evaluate(syntheticPortrait), "base64");
  await createCaseDesign(page, { name: "synthetic-portrait.png", mimeType: "image/png", buffer: portrait });
  await leaveTeethProposed(page);
  await (await inTeeth(page, "Tooth 11")).click();
  await (await inTeeth(page, "Tooth settings")).click();
  const dialog = page.getByRole("dialog", { name: "Tooth 11 settings" });
  await expect(dialog).toBeVisible();
  return dialog;
}

const d = (page: Page, fdi: number) => page.locator(`.sd-scene-tooth[data-fdi="${fdi}"] .sd-scene-stroke`).last();
const measure = (page: Page) => page.locator(".sd-scene-measure");

test("Outline: the outline is taken anywhere and lit whole; neck, tilt, turn and a piece of the outline, the twin with them, ⌥ for one tooth", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const dialog = await chosenCentral(page);
  // Back to proposal, the turn and the inclination are under Detailed settings.
  await detailed(page.locator(".sd-tooth-window"));
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  const asDesigned = await d(page, 11).getAttribute("d");
  const twinAsDesigned = await d(page, 21).getAttribute("d");
  // The chosen tooth carries its seven points on the outline and the ring of its tilt, nothing else.
  await expect(page.locator('[data-target^="tooth:11:pt:"]')).toHaveCount(8);

  // Beside a side nothing whole-tooth is taken: a side is shaped on its line, where the hand takes it (below).
  const beside = await zonePoint(page, 11, "side-m");
  await page.mouse.move(beside.x - 1, beside.y);
  await page.mouse.move(beside.x, beside.y);
  await expect(page.locator('.sd-scene-zone[data-zone^="side"]')).toHaveCount(0);
  for (const [kind, by, unit] of [["neck", { x: 0, y: -6 }, "mm"], ["tilt", { x: -6, y: 14 }, "°"]] as const) {
    const at = await zonePoint(page, 11, kind);
    await page.mouse.move(at.x - 1, at.y);
    await page.mouse.move(at.x, at.y);
    await expect(page.locator(`.sd-scene-zone[data-zone="${kind}"]`)).toBeVisible();
    await dragFrom(page, at, by, { release: false });
    await expect(measure(page)).toContainText(unit);
    await page.mouse.up();
    await expect(measure(page)).toHaveCount(0);
    await expect(d(page, 11)).not.toHaveAttribute("d", asDesigned!);
    // The tooth pressed alone by default.
    await expect(d(page, 21)).toHaveAttribute("d", twinAsDesigned!);
    await undo.click();
    await expect(d(page, 11)).toHaveAttribute("d", asDesigned!);
    await expect(d(page, 21)).toHaveAttribute("d", twinAsDesigned!);
  }

  // ⌥ through the drag: the other way, its twin with it.
  await dragFrom(page, await zonePoint(page, 11, "edge"), { x: 0, y: 10 }, { keys: ["Alt"] });
  await expect(d(page, 11)).not.toHaveAttribute("d", asDesigned!);
  await expect(d(page, 21)).not.toHaveAttribute("d", twinAsDesigned!);
  await undo.click();

  // Escape abandons a drag.
  await dragFrom(page, await zonePoint(page, 11, "edge"), { x: 0, y: 10 }, { release: false });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(d(page, 11)).toHaveAttribute("d", asDesigned!);

  // ⌘ inside: sideways turns the crown about its long axis, up and down inclines it; the window says the degrees.
  await dragFrom(page, await zonePoint(page, 11, "body"), { x: 40, y: 2 }, { keys: ["Meta"] });
  await expect(dialog.getByLabel("Turn about long axis", { exact: true })).not.toHaveValue("0");
  await dragFrom(page, await zonePoint(page, 11, "body"), { x: 2, y: -40 }, { keys: ["Meta"] });
  await expect(dialog.getByLabel("Labial inclination", { exact: true })).not.toHaveValue("0");
  await undo.click();
  await undo.click();
  await expect(d(page, 11)).toHaveAttribute("d", asDesigned!);

  // A piece of the outline pulled; it stays through a typed tilt and a turn, and Back to proposal takes it away (the
  // pull and the turn: the tooth's form as proposed, where it stands).
  const back = dialog.getByRole("button", { name: "Back to proposal" });
  // The photograph stands whole in the middle at first, the teeth small: the wheel brings them near, and the
  // outline is taken between its points.
  const near = await zonePoint(page, 11, "body");
  await page.mouse.move(near.x, near.y);
  // A pinch, the one way near that every browser's wheel gives alike: by half as large again.
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -40);
  await page.keyboard.up("Control");
  await expect(d(page, 11)).not.toHaveAttribute("d", asDesigned!);
  await page.waitForTimeout(300);
  // The same tooth, as the screen draws it nearer.
  const asDesignedNear = await d(page, 11).getAttribute("d");
  const piece = await zonePoint(page, 11, "line", 22);
  await page.mouse.move(piece.x - 1, piece.y);
  await page.mouse.move(piece.x, piece.y);
  // The whole outline is lit, thin, with a dot where it is taken.
  await expect(page.locator('.sd-scene-zone[data-zone="line"]')).toBeVisible();
  await expect(page.locator(".sd-scene-zone-grab")).toHaveCount(1);
  await dragFrom(page, piece, { x: 8, y: 0 });
  const pulled = await d(page, 11).getAttribute("d");
  const tilt = dialog.getByLabel("Tilt", { exact: true });
  const t = Number(await tilt.inputValue());
  await slider(dialog, "Tilt").type(t + 3);
  await expect(tilt).toHaveValue(String(t + 3));
  await slider(dialog, "Turn about long axis").type(10);
  await expect(dialog.getByLabel("Turn about long axis", { exact: true })).toHaveValue("10");
  await expect(d(page, 11)).not.toHaveAttribute("d", pulled!);
  await back.click();
  await expect(dialog.getByLabel("Turn about long axis", { exact: true })).toHaveValue("0");
  // Every one of those was one step.
  for (let i = 0; i < 4; i++) await undo.click();
  await expect(d(page, 11)).toHaveAttribute("d", asDesignedNear!);
  expect(errors).toEqual([]);
});

test("Points: the seven points on the outline and the ring stand at once; each point takes the outline where it stands, the twin with it", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await chosenCentral(page);
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  const asDesigned = await d(page, 11).getAttribute("d");
  const twinAsDesigned = await d(page, 21).getAttribute("d");
  // No choice of a way: the points are there with the outline. No zenith (the neck stands on the gum) and no grip in
  // the middle (a press inside moves the tooth).
  for (const name of ["mLine", "mContact", "mCorner", "edge", "dCorner", "dContact", "dLine", "tilt"]) {
    await expect(page.locator(`[data-target="tooth:11:pt:${name}"]`)).toHaveCount(1);
  }
  for (const name of ["zenith", "turn"]) await expect(page.locator(`[data-target="tooth:11:pt:${name}"]`)).toHaveCount(0);
  const centre = async (name: string) => {
    const b = (await page.locator(`[data-target="tooth:11:pt:${name}"] circle`).last().boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  for (const [name, by, unit] of [["dCorner", { x: 4, y: -8 }, "mm"], ["mContact", { x: 8, y: 0 }, "mm"], ["edge", { x: 0, y: 10 }, "mm"], ["dLine", { x: -6, y: 0 }, "mm"], ["tilt", { x: 20, y: 0 }, "°"]] as const) {
    await dragFrom(page, await centre(name), by, { release: false });
    await expect(measure(page)).toContainText(unit);
    await page.mouse.up();
    await expect(d(page, 11)).not.toHaveAttribute("d", asDesigned!);
    await expect(d(page, 21)).toHaveAttribute("d", twinAsDesigned!);
    await undo.click();
    await expect(d(page, 11)).toHaveAttribute("d", asDesigned!);
  }
  expect(errors).toEqual([]);
});

test("hovering beside the chosen tooth paints nothing, and a drag paints the whole picture only on release", async ({ page }) => {
  await chosenCentral(page);
  const canvas = page.locator(".sd-scene canvas").locator("visible=true").first();
  const paints = async () => Number(await page.locator(".sd-scene canvas").evaluateAll((els) => els.reduce((n, e) => n + Number((e as HTMLCanvasElement).dataset.paints ?? 0), 0)));
  await expect(canvas).toBeVisible();
  const side = await zonePoint(page, 11, "edge");
  await page.mouse.move(side.x, side.y);
  await page.waitForTimeout(400);
  const atRest = await paints();
  // Along the line and round the zones: only the overlay changes.
  for (let i = 0; i < 24; i++) await page.mouse.move(side.x - 14 + i, side.y + (i % 6) * 3);
  await page.waitForTimeout(300);
  expect(await paints()).toBe(atRest);
  // A drag carries the crowns it changes; the whole picture is painted again once, on release.
  await dragFrom(page, side, { x: 0, y: 12 }, { steps: 16, release: false });
  await page.waitForTimeout(300);
  expect(await paints()).toBe(atRest);
  await page.mouse.up();
  await expect.poll(paints).toBeGreaterThan(atRest);
  await page.waitForTimeout(500);
  expect(await paints()).toBeLessThanOrEqual(atRest + 2);

  // A drag begun at once after a release and an undo (before the picture at rest is painted again) carries too.
  await dragFrom(page, side, { x: 0, y: 12 });
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  const before = await paints();
  await dragFrom(page, await zonePoint(page, 11, "tilt"), { x: -6, y: 14 }, { release: false });
  await page.waitForTimeout(300);
  expect(await paints()).toBe(before);
  await page.mouse.up();
});

test("Single | Pair is a field of the tooth's window, nothing comes up beside it; Compare carries no points", async ({ page }) => {
  const dialog = await chosenCentral(page);
  // With the window open the choice is its field; no switch stands over the scene.
  const reach = page.getByRole("radiogroup", { name: "Tooth edit scope" });
  await expect(reach).toHaveCount(1);
  await expect(dialog.getByRole("radiogroup", { name: "Tooth edit scope" })).toBeVisible();
  await expect(page.locator(".sd-tooth-scope-quick")).toHaveCount(0);
  await expect(page.locator(".sd-scene-dot").first()).toBeVisible();
  // Compare is a picture to look at: the chosen tooth keeps its window and its field, its points leave the picture.
  const shown = page.getByRole("toolbar", { name: "Display" });
  await shown.getByText("Compare", { exact: true }).click();
  await expect(page.locator(".sd-scene-dot")).toHaveCount(0);
  await expect(page.locator(".sd-scene-handle")).toHaveCount(0);
  await expect(dialog.getByRole("radiogroup", { name: "Tooth edit scope" })).toBeVisible();
  // Pressing through the stages leaves it so.
  await page.getByRole("button", { name: "Gingiva", exact: true }).click();
  await expect(page.locator(".sd-scene-handle")).toHaveCount(0);
  await page.getByRole("button", { name: "Colour", exact: true }).click();
  await expect(page.locator(".sd-scene-handle")).toHaveCount(0);
  // Back in After, with the window closed, the points and the choice over the scene's corner are there again.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", {name: "Design parameters"})).toHaveCount(0);
  await shown.getByText("After", { exact: true }).click();
  await expect(page.locator(".sd-scene-dot").first()).toBeVisible();
});

test("a browser's bar passing does not stretch the picture: the scene is drawn at its new size at once, painted whole after", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");
  await createCaseDesign(page, { name: "teeth.jpg", mimeType: "image/jpeg", buffer: await facelessPhoto(page) });
  await leaveTeethProposed(page);
  await expect(page.locator('.sd-scene-tooth[data-fdi="11"]').first()).toBeVisible();
  await page.waitForTimeout(800);
  // Frame by frame: is the picture's own height that of the box it is shown in, and how many times it was painted
  // whole. (Counted in frames and paintings, not in milliseconds: a slow computer draws four frames a second.)
  await page.evaluate(() => {
    const canvas = [...document.querySelectorAll<HTMLCanvasElement>(".sd-scene-canvas")].sort((a, b) => b.width * b.height - a.width * a.height)[0]!;
    const log: { box: number; fits: boolean; paints: number }[] = [];
    (window as unknown as { sizeLog: typeof log }).sizeLog = log;
    // The first entry is read here and now, before the window changes: a first frame may come after that.
    const tick = () => {
      const box = canvas.getBoundingClientRect();
      const ratio = canvas.width / box.width;
      log.push({ box: Math.round(box.height), fits: Math.abs(canvas.height / ratio - box.height) <= 3, paints: Number(canvas.dataset.paints ?? 0) });
      requestAnimationFrame(tick);
    };
    tick();
  });
  // The bar comes: the height is a little less.
  await page.setViewportSize({ width: 1280, height: 750 });
  await expect.poll(() => page.evaluate(() => {
    const log = (window as unknown as { sizeLog: { box: number; fits: boolean; paints: number }[] }).sizeLog;
    const first = log[0]!;
    return log.some(f => f.box !== first.box && f.fits && f.paints > first.paints);
  }), { timeout: 20_000 }).toBe(true);
  const log = await page.evaluate(() => (window as unknown as { sizeLog: { box: number; fits: boolean; paints: number }[] }).sizeLog);
  const first = log[0]!;
  // The picture stood in the new box at its own size before the whole painting was made: it waited stretched for that
  // painting otherwise.
  expect(log.some(f => f.box !== first.box && f.fits && f.paints === first.paints)).toBe(true);
});
