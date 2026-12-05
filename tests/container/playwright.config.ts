import { defineConfig } from "@playwright/test";

/**
 * The browser tests in a container (`scripts/e2e-container.sh`): WebKit and Chromium of Playwright's Linux image,
 * no window on the screen. The page is served from the host. The container draws in software and is several times
 * slower than a computer: waits are three times as long. Its Firefox has no WebGL at all, so it cannot find a face
 * there; it is left out unless asked for (`SMILE_E2E_BROWSERS=firefox`).
 */
export default defineConfig({
  testDir: "../e2e",
  testMatch: "**/*.pw.ts",
  workers: Number(process.env.SMILE_E2E_WORKERS ?? 3),
  reporter: "line",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  outputDir: "../../test-results/container",
  use: {
    baseURL: process.env.SMILE_E2E_URL ?? "http://host.docker.internal:5253",
    reducedMotion: "reduce",
    viewport: { width: 1280, height: 900 },
    screenshot: "only-on-failure",
  },
  projects: (process.env.SMILE_E2E_BROWSERS ?? "webkit").split(",").map((name) => ({
    name,
    use: { browserName: name as "chromium" | "firefox" | "webkit" },
  })),
});
