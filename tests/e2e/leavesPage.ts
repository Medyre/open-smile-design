import { test } from "@playwright/test";

/** A request that goes to another server than the page's own (served as 127.0.0.1 here, under another name in a container). */
export function leavesPage(url: URL): boolean {
  const own = new URL(test.info().project.use.baseURL ?? "http://127.0.0.1").host;
  return url.protocol.startsWith("http") && url.host !== own;
}
