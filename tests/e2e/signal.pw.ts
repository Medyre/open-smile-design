import { expect, test, type Page } from "@playwright/test";

/** The names of the pictures the page asks for from the arch's folder. */
function archPictures(page: Page) {
  const names: string[] = [];
  page.on("request", request => {
    const name = new URL(request.url()).pathname.match(/\/studio-glass\/([^/]+)$/)?.[1];
    if (name) names.push(name);
  });
  return names;
}

// The home artwork is the module's own drawing (the Hologram) of the module's own render
// (`src/app/signalArch.ts`): nothing but the rose render is asked for, nothing
// in it is text, and when motion is not wanted it is one frame that stays.
test("the home arch is drawn from the rose render alone and holds still when motion is not wanted", async ({ page }) => {
  const pictures = archPictures(page);
  await page.goto("/");
  const arch = page.locator(".sd-glass-arch");
  await expect(arch).toHaveAttribute("data-live", "", { timeout: 15_000 });
  expect(pictures.length).toBeGreaterThan(0);
  expect(pictures.filter(name => !/^rose-\d+\.webp$/.test(name))).toEqual([]);
  await expect(arch).toHaveText("");
  // The haze behind the arch has drawn its one still frame (or cannot be drawn here): the picture is whole.
  await expect(page.locator(".sd-home-haze:is([data-live], [data-off])")).toHaveCount(1, { timeout: 15_000 });
  const canvas = arch.locator("canvas");
  const first = await canvas.screenshot();
  // A drawn arch, not an empty rectangle.
  expect(first.length).toBeGreaterThan(20_000);
  await page.waitForTimeout(900);
  expect((await canvas.screenshot()).equals(first)).toBe(true);
  // The title and the two actions stand clear of it, as before.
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
  // The home arch is the Hologram: always alive, so two pictures a second apart differ; the foot under it stays still.
  test("the home arch moves, and the screens after it still stand in the window", async ({ page }) => {
    await page.goto("/");
    const arch = page.locator(".sd-glass-arch");
    await expect(arch).toHaveAttribute("data-live", "", { timeout: 15_000 });
    const canvas = arch.locator("canvas");
    const first = await canvas.screenshot();
    await page.waitForTimeout(1_000);
    expect((await canvas.screenshot()).equals(first)).toBe(false);
    expect(await page.locator(".sd-home-footer").evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
    // Arriving on the project files plays its slip and leaves the layout as it was; no line sweeps the screen or a slot.
    await page.getByRole("button", { name: "New project", exact: true }).click();
    const files = page.getByRole("region", { name: "Project files" });
    await expect(files.getByRole("heading", { name: "Project 1" })).toBeVisible();
    await expect(files.getByRole("button", { name: "Design smile", exact: true })).toBeDisabled();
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
