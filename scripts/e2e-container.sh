#!/usr/bin/env bash
# The browser tests in WebKit (Safari's engine) without a window on the screen: Playwright's image in Docker.
#   scripts/e2e-container.sh                      every test in WebKit
#   scripts/e2e-container.sh colour.pw.ts         some files
#   SMILE_E2E_BROWSERS=webkit,chromium scripts/e2e-container.sh
# Builds the page into a scratch folder, serves it on the host (port SMILE_E2E_PORT, 5253) and runs the container
# against it. Needs Docker running. The image follows the Playwright version in package.json.
set -euo pipefail
cd "$(dirname "$0")/.."
port="${SMILE_E2E_PORT:-5253}"
dist="$(mktemp -d)"
version="$(node -p 'require("@playwright/test/package.json").version')"
pnpm exec vite build --outDir "$dist" --emptyOutDir >/dev/null
__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS=host.docker.internal \
  pnpm exec vite preview --host 127.0.0.1 --port "$port" --strictPort --outDir "$dist" >/dev/null 2>&1 &
server=$!
disown "$server"
trap 'kill "$server" 2>/dev/null; rm -rf "$dist"' EXIT
for _ in $(seq 50); do curl -fs "http://127.0.0.1:$port/" >/dev/null && break; sleep 0.2; done
docker run --rm --ipc=host --add-host=host.docker.internal:host-gateway \
  -e SMILE_E2E_URL="http://host.docker.internal:$port" -e SMILE_E2E_BROWSERS -e SMILE_E2E_WORKERS \
  -v "$PWD":/work -w /work "mcr.microsoft.com/playwright:v$version-noble" \
  node node_modules/@playwright/test/cli.js test -c tests/container/playwright.config.ts "$@"
