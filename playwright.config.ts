import { defineConfig } from "@playwright/test";

// A second run beside a page someone is working in takes its own port and its own build:
// `SMILE_E2E_PORT=5299 SMILE_E2E_DIST=/tmp/osd-dist pnpm exec playwright test --project=chromium`
// after `pnpm exec vite build --outDir /tmp/osd-dist`. Without them: port 5186 and `dist`.
const port = Number(process.env.SMILE_E2E_PORT ?? 5186);
const dist = process.env.SMILE_E2E_DIST;
const baseURL = "http://127.0.0.1:" + port;
// On a shared machine (GitHub's, two slow cores) the first design takes several times as long as on a computer:
// the waits there are three times as long.
const slow = !!process.env.CI;

export default defineConfig({
  testDir: "tests/e2e",
  testMatch: "**/*.pw.ts",
  workers: 1,
  reporter: "list",
  ...(slow ? { timeout: 120_000, expect: { timeout: 15_000 } } : {}),
  use: {
    baseURL,
    reducedMotion: "reduce",
    viewport: { width: 1280, height: 900 },
  },
  // Chromium, Firefox and WebKit (ACCEPTANCE M5). One browser alone: `--project=chromium` (or firefox, webkit).
  projects: (["chromium", "firefox", "webkit"] as const).map((name) => ({ name, use: { browserName: name } })),
  webServer: {
    command: "pnpm exec vite preview --host 127.0.0.1 --port " + port + " --strictPort" + (dist ? " --outDir " + JSON.stringify(dist) : ""),
    url: baseURL,
  },
});
