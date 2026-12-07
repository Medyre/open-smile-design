import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";

const { policy } = JSON.parse(readFileSync(new URL("./csp.json", import.meta.url), "utf8")) as { policy: string };

/** Every built page may talk only to its own origin and its own blobs (ACCEPTANCE K). */
const onlyOwnFiles = (): Plugin => ({
  name: "only-own-files",
  apply: "build",
  transformIndexHtml: html => html.replace(/<meta charset="utf-8" \/>/,
    m => `${m}\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`),
});

// Three pages: the application, the scene alone on a stand for its own work, and the credits the licences ask for.
export default defineConfig({
  plugins: [react(), onlyOwnFiles()],
  build: {
    rollupOptions: {
      input: {
        app: "index.html",
        scene: "scene.html",
        licences: "licences.html",
      },
    },
  },
});
