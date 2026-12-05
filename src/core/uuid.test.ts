import { afterEach, expect, it, vi } from "vitest";
import { randomId } from "./uuid";

afterEach(() => vi.unstubAllGlobals());

it("makes version 4 UUIDs, also where crypto.randomUUID is missing (a page over plain http)", () => {
  const form = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  expect(randomId()).toMatch(form);
  const real = globalThis.crypto;
  vi.stubGlobal("crypto", { getRandomValues: (a: Uint8Array) => real.getRandomValues(a) });
  const ids = new Set(Array.from({ length: 50 }, randomId));
  expect(ids.size).toBe(50);
  for (const id of ids) expect(id).toMatch(form);
});
