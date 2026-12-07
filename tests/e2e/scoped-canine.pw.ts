import { createCaseDesign } from "./caseDesignFixture";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { chooseTreatment, leaveTeethProposed } from "./treatmentChart";
import { changedTeeth, stillBox, toothPaths } from "./photoSpace";
import { inTeeth, teethStage, stageDone } from "./stages";
import { slider, detailed } from "./designParameters";
import { dragFrom, zonePoint } from "./toothZones";
import { evidenceDir } from "./evidence";

/** Single | Pair over the scene: whether the twin follows. */
const scopeChoice = (page: import("@playwright/test").Page, kind: "Single" | "Pair") =>
  page.getByRole("radiogroup", { name: "Tooth edit scope" }).getByRole("radio", { name: kind, exact: true });

/** The tilt of the chosen tooth's window, `by` degrees more, typed. */
async function tiltBy(dialog: import("@playwright/test").Locator, by: number) {
  const tilt = slider(dialog, "Tilt");
  await tilt.type(await tilt.value() + by);
}

/** The front six chosen together on the strip: 13, then Shift and 23 (a range in arch order). */
async function chooseFront(page: import("@playwright/test").Page) {
  await (await inTeeth(page, "Tooth 13")).click();
  await (await inTeeth(page, "Tooth 23")).click({ modifiers: ["Shift"] });
}

test("mirrors a local canine shape change, skips a protected group member and moves the selected pair from the photo", async ({ page, browserName }) => {
  // One long walk (a case, the chart, a canine's form mirrored, a group with a kept member, a pair dragged on the
  // photo) that takes about 27 s on its own and ran out of the default 30 s when other sessions loaded the
  // machine. Its steps depend on one another, so it keeps one test with a longer limit rather than being split:
  // twice the configured one (60 s here, 240 s on GitHub's machines, where a slow one takes it past 60 s).
  test.setTimeout(2 * test.info().timeout);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await createCaseDesign(page, path.resolve("fixtures/frontal-synthetic.jpg"));
  // The premolars behind the canines follow them (below): they are marked, a new design being the front six.
  await chooseTreatment(page, async (chart) => {
    await chart.getByRole("group", { name: "Upper arch" }).getByRole("button", { name: "5–5", exact: true }).click();
  });
  const outline = (fdi: number) => page.locator(`.sd-scene-tooth[data-fdi="${fdi}"] .sd-scene-stroke`);
  const paths = () => toothPaths(page);
  const changed = changedTeeth;
  const settings = { click: async () => (await inTeeth(page, "Tooth settings")).click() };
  // The picture moves over when a window beside it closes: press the outline once it stands still.
  const select = async (fdi: number) => {
    let box = (await outline(fdi).boundingBox())!;
    for (;;) {
      await page.waitForTimeout(120);
      const next = (await outline(fdi).boundingBox())!;
      const still = Math.abs(next.x - box.x) < 0.5 && Math.abs(next.y - box.y) < 0.5;
      box = next;
      if (still) break;
    }
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect((await inTeeth(page, `Tooth ${fdi}`))).toHaveAttribute("aria-pressed", "true");
  };
  await expect(outline(13)).toBeVisible();
  await select(13);
  await settings.click();
  const dialog = page.getByRole("dialog", { name: "Tooth 13 settings" });
  // The tooth alone is the scope by default; Pair over the scene (beside the window) makes its twin follow.
  await expect(scopeChoice(page, "Single")).toHaveAttribute("aria-checked", "true");
  await scopeChoice(page, "Pair").click();
  await expect(scopeChoice(page, "Pair")).toHaveAttribute("aria-checked", "true");
  const before = await paths();
  // The turn about the long axis and the labial inclination are under Detailed settings.
  await detailed(page.locator(".sd-tooth-window"));
  // The canine turned about its long axis (it is drawn as a body: its form changes by a turn, its outline is not
  // pulled): its twin takes the mirror image. A change of form alone leaves the premolars behind where they
  // stand (they follow a canine moved or resized, below).
  await slider(dialog, "Turn about long axis").type(10);
  await expect.poll(async () => changed(before, await paths())).toEqual(["13", "23"]);
  // The app saves the morph as a single action; a single undo restores both original curves.
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  expect(changedTeeth(before, await paths())).toEqual([]);
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect.poll(async () => changed(before, await paths())).toEqual(["13", "23"]);
  await select(23);
  await settings.click();
  // The lock is under Detailed settings; a locked tooth shows its lock at once.
  await detailed(page.locator(".sd-tooth-window"));
  await page.getByRole("button", { name: "Lock tooth 23" }).click();
  await page.keyboard.press("Escape");
  // The front chosen together (the strip, as a frame on the photo does): a tilt reaches all but the locked 23.
  await chooseFront(page);
  await settings.click();
  const groupBefore = await paths();
  await tiltBy(page.getByRole("dialog", { name: /^Tooth \d+ settings$/ }), 3);
  await expect.poll(async () => changed(groupBefore, await paths())).toEqual(expect.arrayContaining(["11","12","13","21","22"]));
  expect(await changed(groupBefore, await paths())).not.toContain("23");
  await page.keyboard.press("Escape");
  await select(23);
  await settings.click();
  await page.getByRole("button", { name: "Lock tooth 23" }).click();
  await page.keyboard.press("Escape");
  // Back from the group to the pair: one tooth chosen alone on the strip, then Pair.
  await (await inTeeth(page, "Tooth 13")).click();
  await settings.click();
  await scopeChoice(page, "Pair").click();
  await expect(scopeChoice(page, "Pair")).toHaveAttribute("aria-checked", "true");
  // Leave the stage; what follows is taken back step by step with ⌘Z (Teeth has nothing to cancel).
  await stageDone(page);
  const toolEntry = await paths();
  const tools = page.getByRole("toolbar", { name: "Tools" });
  await teethStage(page);
  const body = await stillBox(outline(13));
  const start = { x: body.x + body.width * .5, y: body.y + body.height * .5 };
  const dragBefore = await paths();
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x - 15, start.y + 9, { steps: 4 });
  await page.mouse.up();
  // The premolars behind the dragged canines, set by no hand, follow the arch in the same step.
  await expect.poll(async () => changed(dragBefore, await paths())).toEqual(["13","14","15","23","24","25"]);
  // The twin is shown chosen with it.
  await expect(await inTeeth(page, "Tooth 23")).toHaveAttribute("aria-pressed", "true");
  // Pan the photo so both canines remain beside the inspector; opening it must preserve this view.
  const photo = page.getByRole("group", { name: /^(Photo|Retracted design photo)$/ }).locator("visible=true");
  const viewport = (await photo.boundingBox())!;
  // The wheel held down moves the photograph (a plain drag off the teeth draws a frame that chooses them).
  await page.mouse.move(viewport.x + viewport.width * .5, viewport.y + 30);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(viewport.x + viewport.width * .32, viewport.y + 30, { steps: 3 });
  await page.mouse.up({ button: "middle" });
  // The view is read once it rests (a slow engine draws the last move a frame later).
  await expect.poll(async () => {
    const was = await outline(11).getAttribute("d");
    await page.waitForTimeout(200);
    return was === await outline(11).getAttribute("d");
  }).toBe(true);
  const cameraReference = await outline(11).getAttribute("d");
  await settings.click();
  await expect(outline(11)).toHaveAttribute("d", cameraReference!);
  await expect(scopeChoice(page, "Pair")).toHaveAttribute("aria-checked", "true");
  const dir = evidenceDir("scoped-canine");
  fs.mkdirSync(dir, { recursive: true });
  const mate = (await outline(23).boundingBox())!;
  expect(mate.x + mate.width).toBeLessThan((await dialog.boundingBox())!.x);
  await page.screenshot({ path: path.join(dir, `canine-pair-${browserName}.png`) });

  await tiltBy(dialog, 3);
  // Two steps of ⌘Z take back the tilt and the drag: no press loses more than one step.
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await undo.click();
  await undo.click();
  await expect.poll(async () => changedTeeth(toolEntry, await paths())).toEqual([]);
  await tiltBy(dialog, 3);
  await stageDone(page);
  // The canines tilted together; a premolar no hand has set may follow them along the arch, the incisors stay.
  await expect.poll(async () => changed(toolEntry, await paths())).toEqual(expect.arrayContaining(["13","23"]));
  expect((await changed(toolEntry, await paths())).filter((fdi) => Number(fdi) % 10 < 3)).toEqual([]);
});

test("selects a chart range in arch order and toggles one group member", async ({ page }) => {
  await page.goto("/");
  await createCaseDesign(page, path.resolve("fixtures/frontal-synthetic.jpg"));
  await leaveTeethProposed(page);
  const tooth = (fdi: number) => inTeeth(page, `Tooth ${fdi}`);
  await (await tooth(13)).click();
  await (await tooth(23)).click({ modifiers: ["Shift"] });
  for (const fdi of [13, 12, 11, 21, 22, 23]) {
    await expect(await tooth(fdi)).toHaveAttribute("aria-pressed", "true");
  }
  await (await tooth(12)).click({ modifiers: ["ControlOrMeta"] });
  await expect(await tooth(12)).toHaveAttribute("aria-pressed", "false");
  await (await inTeeth(page, "Tooth settings")).click();
  // Teeth chosen together are no pair: Single | Pair stands away, the frame of the group says what an edit reaches.
  await expect(page.getByRole("radiogroup", { name: "Tooth edit scope" })).toHaveCount(0);
  await expect(page.locator(".sd-scene-group-frame")).toHaveCount(1);
  await expect(page.getByRole("button", { name: /^(Function|Articulator|Функция)$/ })).toHaveCount(0);
});

test("previews a grouped drag on the photo live, commits once and rolls back a cancelled drag", async ({ page }) => {
  await page.goto("/");
  await createCaseDesign(page, path.resolve("fixtures/frontal-synthetic.jpg"));
  await leaveTeethProposed(page);
  const settings = { click: async () => (await inTeeth(page, "Tooth settings")).click() };
  await chooseFront(page);
  await settings.click();
  const dialog = page.getByRole("dialog", { name: /^Tooth \d+ settings$/ });

  const paths = () => toothPaths(page);
  const before = await paths();
  const changed = async () => changedTeeth(before, await paths());
  // Under the canine's edge (Outline): the length of the whole front, live while the hand moves.
  const at = await zonePoint(page, 13, "edge");
  await dragFrom(page, at, { x: 0, y: 6 }, { release: false });
  await expect.poll(changed).toEqual(["11","12","13","21","22","23"]);
  const inProgress = await paths();
  await page.mouse.move(at.x, at.y + 12, { steps: 6 });
  await expect.poll(async () => changedTeeth(inProgress, await paths())).not.toEqual([]);
  await page.mouse.up();
  // What the release committed (the premolars behind, set by no hand, follow the arch on release).
  await page.waitForTimeout(300);
  const applied = await paths();
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  await undo.click();
  await expect.poll(async () => changedTeeth(before, await paths())).toEqual([]);
  const redo = page.getByRole("button", { name: "Redo", exact: true });
  await redo.click();
  await expect.poll(async () => changedTeeth(applied, await paths())).toEqual([]);
  await undo.click();

  // Escape during a drag takes it back, and nothing of it is kept on release.
  const again = await zonePoint(page, 13, "edge");
  await dragFrom(page, again, { x: 0, y: 10 }, { release: false });
  await expect.poll(async () => changedTeeth(before, await paths())).not.toEqual([]);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await expect.poll(async () => changedTeeth(before, await paths())).toEqual([]);
  await page.mouse.up();
  await expect.poll(async () => changedTeeth(before, await paths())).toEqual([]);
  // Redo from before the aborted drag must still be reachable.
  await redo.click();
  await expect.poll(async () => changedTeeth(applied, await paths())).toEqual([]);

  // A value of the group set in the window is one step too.
  const tilt = dialog.getByRole("slider", { name: "Tilt", exact: true });
  // The window shows the plan the redo brought back before the value is read.
  await page.waitForTimeout(600);
  const value = Number(await tilt.inputValue());
  await tilt.focus();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => Number(await tilt.inputValue())).toBeLessThan(value);
  await expect.poll(async () => changedTeeth(applied, await paths())).not.toEqual([]);
  await undo.click();
  await expect.poll(async () => changedTeeth(applied, await paths())).toEqual([]);
});
