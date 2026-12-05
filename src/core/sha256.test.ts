import { expect, it } from "vitest";
import { sha256Hex, sha256Plain } from "./sha256";

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const text = (s: string) => new TextEncoder().encode(s);

it("computes SHA-256 in plain code: the standard's vectors, and as the platform does about every block edge", async () => {
  expect(hex(sha256Plain(text("")))).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  expect(hex(sha256Plain(text("abc")))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  expect(hex(sha256Plain(text("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"))))
    .toBe("248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
  for (const n of [1, 55, 56, 57, 63, 64, 65, 119, 120, 1000, 100_003]) {
    const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 131 + 7) & 255);
    const platform = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
    expect(hex(sha256Plain(bytes))).toBe(platform);
    expect(await sha256Hex(bytes)).toBe(platform);
  }
});
