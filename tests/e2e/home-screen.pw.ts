import { expect, test } from "@playwright/test";
import { syntheticPortrait } from "../../fixtures/syntheticPortrait";
import { createCaseDesign } from "./caseDesignFixture";

// The home screen is the title, the two ways in and the haze behind them (`src/app/silk.ts`): no object is drawn
// beside the title, and when motion is not wanted the haze is one frame that stays.
test("the home screen is the title and the ways in on a haze that holds still when motion is not wanted", async ({ page }) => {
  await page.goto("/");
  const haze = page.locator(".sd-home-haze");
  // The haze has drawn its one still frame (or cannot be drawn here): the picture is whole.
  await expect(page.locator(".sd-home-haze:is([data-live], [data-off])")).toHaveCount(1, { timeout: 15_000 });
  const home = page.getByRole("region", { name: "Projects" });
  await expect(home.locator("img, canvas:not(.sd-home-haze)")).toHaveCount(0);
  const first = await haze.screenshot();
  await page.waitForTimeout(900);
  expect((await haze.screenshot()).equals(first)).toBe(true);
  await expect(page.getByRole("heading", { name: "Open Smile Design" })).toBeVisible();
  await expect(page.getByRole("button", { name: "New project", exact: true })).toBeEnabled();
  // The top left of the home screen is the way back to the site, not the page's name a second time.
  await expect(page.getByRole("banner").getByRole("link", { name: "Medyre", exact: true })).toHaveAttribute("href", "https://medyre.com/");
  await expect(page.getByRole("banner").getByText("Open Smile Design", { exact: true })).toBeHidden();
});

test.describe("with motion", () => {
  test.use({ reducedMotion: "no-preference" });
  // The foot says one thing — what the page is for — whole as the page opens, and nothing in it moves.
  test("the foot of the home screen says only what the page is for, and holds still", async ({ page }) => {
    await page.goto("/");
    const about = page.getByRole("group", { name: "About this tool" });
    const purpose = about.getByText("For learning and research in smile aesthetics, not for diagnosis or treatment", { exact: true });
    await expect(purpose).toBeInViewport({ ratio: 1 });
    await expect(about.getByRole("listitem")).toHaveCount(0);
    expect((await about.innerText()).trim()).toBe("For learning and research in smile aesthetics, not for diagnosis or treatment");
    expect(await about.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
  });
  // The project files stand in the window on the same haze; no line sweeps the screen or a slot, and nothing but the haze moves.
  test("the screens after the home screen stand in the window, and only the haze moves", async ({ page }) => {
    await page.goto("/");
    expect(await page.locator(".sd-home-footer").evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
    await page.getByRole("button", { name: "New project", exact: true }).click();
    const files = page.getByRole("region", { name: "Project files" });
    await expect(files.getByRole("heading", { name: "Project 1" })).toBeVisible();
    await expect(files.getByRole("button", { name: "Design smile", exact: true })).toBeDisabled();
    // An empty slot says in words which photograph belongs in it.
    await expect(files.locator('.sd-photo-slot[data-role="retracted"] .sd-photo-frame')).toContainText("Retracted photo");
    await expect(files.locator('.sd-photo-slot[data-role="portrait"] .sd-photo-frame')).toContainText("Face photo");
    await expect(files.locator(".sd-photo-frame svg")).toHaveCount(0);
    await expect(page.locator(".sd-studio > .sd-home-haze-slot > .sd-home-haze")).toHaveCount(1);
    const sweeps = () => files.evaluate(el => el.getAnimations({ subtree: true })
      .map(animation => (animation as CSSAnimation).animationName ?? "").filter(name => /scan/.test(name)));
    expect(await sweeps()).toEqual([]);
    await files.locator('.sd-photo-slot[data-role="retracted"] .sd-photo-frame').hover();
    expect(await sweeps()).toEqual([]);
    await page.waitForTimeout(1_200);
    expect(await files.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
    expect(await files.evaluate(el => el.getAnimations({ subtree: true }).filter(animation => animation.playState === "running").length)).toBe(0);
  });
});

test("the teeth to design are asked on a page of their own: nothing of the editor shows behind the chart", async ({ page }) => {
  await page.goto("/");
  const portrait = Buffer.from(await page.evaluate(syntheticPortrait), "base64");
  await createCaseDesign(page, { name: "synthetic.png", mimeType: "image/png", buffer: portrait });
  const chart = page.getByRole("dialog", { name: "Teeth to design" });
  await expect(chart.getByRole("heading", { name: "Teeth to design" })).toBeVisible();
  // The page covers the whole editor, bars and photograph: every corner and the middle belong to it.
  const room = page.locator(".sd-app > .sd-intro-room");
  await expect(room).toHaveCount(1);
  const covered = await page.evaluate(() => {
    const w = innerWidth, h = innerHeight;
    return [[4, 4], [w - 4, 4], [4, h - 4], [w - 4, h - 4], [w / 2, h / 2]]
      .every(([x, y]) => !!document.elementFromPoint(x!, y!)?.closest(".sd-intro-room"));
  });
  expect(covered).toBe(true);
  await expect(room.locator(".sd-home-haze")).toHaveCount(1);
  // The numbers of an arch stand in one row.
  const rows = await chart.locator('[data-jaw="upper"] .sd-treatment-scope__number').evaluateAll((els) => new Set(els.map((el) => el.getAttribute("y"))).size);
  expect(rows).toBe(1);
  // The step forward is the files' pale pill, and it holds the focus: Enter goes on.
  const done = chart.getByRole("button", { name: "Done", exact: true });
  await expect(done).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(chart).toBeHidden();
  await expect(room).toHaveCount(0);
  await expect(page.getByRole("toolbar", { name: "Display" })).toBeVisible();
});
