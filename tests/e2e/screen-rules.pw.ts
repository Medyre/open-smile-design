import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { createCaseDesign } from "./caseDesignFixture";

/*
 * ACCEPTANCE section L, the screen rules of DESIGN.md that a machine can check:
 * how many words stand on the screen, no capitals for show, a name on every
 * icon button, readable text, the rails' width at the two window sizes, a phone
 * held upright, and stillness when motion is not wanted.
 */

/** The words a person sees: visible text of the page, the bottom bar's words included. */
function visibleWords(page: Page) {
  return page.evaluate(() => {
    const words: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const host = node.parentElement;
      if (!host || !node.textContent?.trim()) continue;
      if (host.closest("[hidden], [inert], [aria-hidden='true'], script, style, option")) continue;
      const style = getComputedStyle(host);
      if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) === 0) continue;
      const box = host.getBoundingClientRect();
      if (box.width === 0 || box.height === 0 || box.bottom < 0 || box.right < 0 || box.top > innerHeight || box.left > innerWidth) continue;
      // A tooltip that is not open, or text clipped away for screen readers only.
      if (box.width <= 1 && box.height <= 1) continue;
      words.push(...node.textContent.trim().split(/\s+/).filter(word => /[\p{L}\p{N}]/u.test(word)));
    }
    return words;
  });
}

/** Elements shouting in capitals: by CSS, or a label of three or more capitals other than the format names. */
function capitals(page: Page) {
  return page.evaluate(() => {
    const allowed = new Set(["FDI", "STL", "PNG", "PLY", "OBJ"]);
    const found: string[] = [];
    for (const el of document.body.querySelectorAll<HTMLElement>("*")) {
      if (getComputedStyle(el).textTransform === "uppercase" && el.textContent?.trim()) found.push("uppercase: " + el.textContent.trim().slice(0, 40));
    }
    const text = document.body.innerText;
    for (const word of text.match(/\b[A-Z]{3,}\b/g) ?? []) if (!allowed.has(word)) found.push("capitals: " + word);
    return found;
  });
}

/** Buttons and links that carry no name a screen reader can say. */
function nameless(page: Page) {
  return page.evaluate(() => {
    const found: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>("button, a[href], [role='button']")) {
      const box = el.getBoundingClientRect();
      if (box.width === 0 || box.height === 0 || el.closest("[hidden], [inert]")) continue;
      const labelledBy = el.getAttribute("aria-labelledby");
      const name = (el.getAttribute("aria-label") ?? "").trim()
        || (labelledBy ? labelledBy.split(/\s+/).map(id => document.getElementById(id)?.textContent ?? "").join(" ").trim() : "")
        || (el.textContent ?? "").trim() || (el.getAttribute("title") ?? "").trim()
        || [...el.querySelectorAll("img[alt]")].map(img => img.getAttribute("alt")).join(" ").trim();
      if (!name) found.push(el.outerHTML.slice(0, 120));
    }
    return found;
  });
}

/**
 * Text whose contrast with the colour behind it is under 4.5 : 1. The colour behind is the first opaque
 * background up the tree; text over a picture or a gradient is counted as not judged (the annotation says how many).
 * Disabled controls are exempt (WCAG 1.4.3).
 */
function lowContrast(page: Page) {
  return page.evaluate(() => {
    const parse = (c: string) => { const m = c.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0, 0]; return { r: m[0]!, g: m[1]!, b: m[2]!, a: m[3] ?? 1 }; };
    const lum = ({ r, g, b }: { r: number; g: number; b: number }) => {
      const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const found: string[] = [];
    let judged = 0, unjudged = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const host = node.parentElement;
      if (!host || !node.textContent?.trim()) continue;
      if (host.closest("[hidden], [inert], [aria-hidden='true'], :disabled, [aria-disabled='true'], script, style, option")) continue;
      const style = getComputedStyle(host);
      if (style.visibility === "hidden" || style.display === "none") continue;
      const box = host.getBoundingClientRect();
      if (box.width <= 1 || box.height <= 1) continue;
      let opacity = 1;
      for (let el: HTMLElement | null = host; el; el = el.parentElement) opacity *= Number(getComputedStyle(el).opacity);
      if (opacity < 0.05) continue;
      // The colour behind: the first opaque background up the tree. Text over a gradient or a picture is not
      // judged here (a gradient's stops include decorative highlights that are not behind the text).
      let backs: { r: number; g: number; b: number; a: number }[] | null = null;
      for (let el: HTMLElement | null = host; el; el = el.parentElement) {
        const s = getComputedStyle(el);
        if (s.backgroundImage !== "none") break;
        const c = parse(s.backgroundColor);
        if (c.a >= 0.9) { backs = [c]; break; }
      }
      if (!backs) { unjudged++; continue; }
      judged++;
      const fg = parse(style.color);
      const a = fg.a * opacity;
      const ratio = Math.min(...backs.map(back => {
        const mixed = { r: fg.r * a + back.r * (1 - a), g: fg.g * a + back.g * (1 - a), b: fg.b * a + back.b * (1 - a) };
        const [l1, l2] = [lum(mixed), lum(back)].sort((x, y) => y - x);
        return (l1! + 0.05) / (l2! + 0.05);
      }));
      if (ratio < 4.5) found.push(`${ratio.toFixed(2)} «${node.textContent.trim().slice(0, 30)}»`);
    }
    return { found, judged, unjudged };
  });
}

async function designOpen(page: Page, atChart?: () => Promise<void>) {
  await page.goto("/");
  const bytes = await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url));
  await createCaseDesign(page, { name: "portrait.jpg", mimeType: "image/jpeg", buffer: bytes });
  await atChart?.();
  await page.getByRole("dialog", { name: "Teeth to design" }).getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByRole("toolbar", { name: "Tools" })).toBeVisible();
  await page.waitForTimeout(800);
}

for (const width of [1280, 1920] as const) {
  test.describe(`at ${width} px`, () => {
    test.use({ viewport: { width, height: width === 1280 ? 800 : 1147 } });

    test(`the screen rules hold before a photo and with a design open (${width} px)`, async ({ page }) => {
      await page.goto("/");
      await expect(page.getByRole("button", { name: "New project", exact: true })).toBeVisible();
      const home = await visibleWords(page);
      expect(await capitals(page)).toEqual([]);
      expect(await nameless(page)).toEqual([]);
      const homeContrast = await lowContrast(page);
      // The home screen carries the line of promises DESIGN.md allows; L1 counts the project files before a photo.
      await page.getByRole("button", { name: "New project", exact: true }).click();
      await expect(page.getByRole("region", { name: "Project files" })).toBeVisible();
      const files = await visibleWords(page);
      expect(await capitals(page)).toEqual([]);
      expect(await nameless(page)).toEqual([]);
      const filesContrast = await lowContrast(page);

      await designOpen(page);
      const design = await visibleWords(page);
      expect(await capitals(page)).toEqual([]);
      expect(await nameless(page)).toEqual([]);
      const designContrast = await lowContrast(page);
      test.info().annotations.push({ type: "words", description: `home ${home.length}, files ${files.length}, design ${design.length}` });
      test.info().annotations.push({ type: "contrast", description: [homeContrast, filesContrast, designContrast].map(c => `${c.judged} judged, ${c.unjudged} over a picture or gradient`).join("; ") });

      expect([...home, ...files, ...design].filter(word => /patient/i.test(word))).toEqual([]);
      expect.soft(files.length, files.join(" ")).toBeLessThanOrEqual(25);
      expect.soft(design.length, design.join(" ")).toBeLessThanOrEqual(30);
      expect.soft(homeContrast.found).toEqual([]);
      expect.soft(filesContrast.found).toEqual([]);
      expect.soft(designContrast.found).toEqual([]);

      // L4: the rails are 64 px wide at 1280 and 96 px at 1920: the scene stands that far from either side.
      const rail = width === 1280 ? 64 : 96;
      const scene = (await page.getByRole("main", { name: "Scene" }).boundingBox())!;
      expect.soft(Math.round(scene.x), "left rail").toBe(rail);
      expect.soft(Math.round(width - scene.x - scene.width), "right rail").toBe(rail);
      for (const name of ["Objects", "Tools"]) {
        const box = (await page.getByRole("toolbar", { name }).boundingBox())!;
        expect.soft(box.width, `${name} inside its rail`).toBeLessThanOrEqual(rail);
      }

      // The Export window stands beside the teeth, not on them (DESIGN rule 12).
      await page.getByRole("button", { name: "Export", exact: true }).click();
      const exportBox = (await page.getByRole("dialog", { name: "Export", exact: true }).boundingBox())!;
      // The window lies over the scene; the picture was fitted left of its place, so it is clear of the teeth.
      const teethRight = await page.locator(".sd-scene-layer .sd-scene-tooth").evaluateAll((nodes) =>
        Math.max(...nodes.map((n) => n.getBoundingClientRect()).filter((r) => r.width > 0).map((r) => r.right)));
      expect.soft(exportBox.x, "Export window clear of the teeth").toBeGreaterThanOrEqual(teethRight - 1);
    });
  });
}

test.describe("a phone held upright", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("nothing scrolls sideways and the bars do not overlap", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("button", { name: "New project", exact: true })).toBeVisible();
    const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(await sideways()).toBeLessThanOrEqual(0);
    // The chart on a phone: its side buttons speak of the person, never of a patient (DESIGN, "What the tool is for").
    await designOpen(page, async () => {
      await expect(page.getByRole("group", { name: "Show chart side" })).toBeVisible();
      expect((await visibleWords(page)).filter(word => /patient/i.test(word))).toEqual([]);
    });
    expect(await sideways()).toBeLessThanOrEqual(0);
    const boxes = await page.evaluate(() => ["header.sd-bar", ".sd-objects", ".sd-tools", ".sd-display"].map(selector => {
      const r = document.querySelector(selector)?.getBoundingClientRect();
      return r ? { selector, left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null;
    }).filter(Boolean) as { selector: string; left: number; top: number; right: number; bottom: number }[]);
    const overlaps: string[] = [];
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]!, b = boxes[j]!;
      if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) overlaps.push(`${a.selector} × ${b.selector}`);
    }
    expect(overlaps).toEqual([]);
    // The photograph takes the whole width of the phone; the rails stand over its edges.
    const scene = (await page.locator("main.sd-scene").boundingBox())!;
    expect(scene.width).toBeGreaterThanOrEqual(388);
  });
});

test("with motion not wanted, nothing on the editor moves", async ({ page }) => {
  await designOpen(page);
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => document.getAnimations().filter(a => a.playState === "running").map(a => (a as CSSAnimation).animationName ?? "transition"))).toEqual([]);
});
