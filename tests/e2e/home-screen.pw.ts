import { expect, test } from "@playwright/test";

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
    await expect(page.locator(".sd-studio > .sd-home-haze")).toHaveCount(1);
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
