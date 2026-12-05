import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { createCaseDesign } from "./caseDesignFixture";

// ACCEPTANCE K: the built page carries its network rule, and a whole design,
// face model and crown library included, works under it: every request is a
// GET for one of the page's own files, and the browser refuses nothing.
test("a design is made from a photo without a single request beyond the page's own files, and nothing is kept in the browser", async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const requests: string[] = [];
  const refused: string[] = [];
  page.on("request", request => {
    const url = request.url();
    if (url.startsWith("blob:") || url.startsWith("data:")) return;
    requests.push(`${request.method()} ${url}`);
  });
  page.on("console", message => {
    if (/Content.Security.Policy|Refused to/i.test(message.text())) refused.push(message.text());
  });
  await page.goto("/");
  await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute("content", /connect-src 'self' blob:/);
  await page.evaluate(() => document.addEventListener("securitypolicyviolation", event => {
    console.error(`Refused to ${event.effectiveDirective}: ${event.blockedURI}`);
  }));
  const bytes = await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url));
  await createCaseDesign(page, { name: "portrait.jpg", mimeType: "image/jpeg", buffer: bytes });
  await page.getByRole("dialog", { name: "Teeth to design" }).getByRole("button", { name: "Done" }).click();
  await expect(page.locator('.sd-scene-tooth[data-fdi="11"] .sd-scene-stroke').locator("visible=true").first()).toBeVisible({ timeout: 20_000 });
  // Nothing of the work is written into the browser: it lives in the page until saved as a file.
  expect(await page.evaluate(async () => ({
    databases: (await indexedDB.databases()).map(db => db.name),
    local: localStorage.length, session: sessionStorage.length,
    caches: "caches" in window ? (await caches.keys()).length : 0,
  }))).toEqual({ databases: [], local: 0, session: 0, caches: 0 });
  // Leaving with unsaved work asks first.
  const asked = new Promise<string>(resolve => page.once("dialog", dialog => { resolve(dialog.type()); void dialog.dismiss(); }));
  await page.evaluate(() => { location.href = "about:blank"; });
  expect(await asked).toBe("beforeunload");
  expect(refused).toEqual([]);
  expect(requests.length).toBeGreaterThan(0);
  expect(requests.filter(line => !line.startsWith(`GET ${origin}/`))).toEqual([]);
});
