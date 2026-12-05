import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";

/**
 * A stand-in for a retracted photograph: the synthetic portrait with everything above the mouth painted over,
 * so that no face is found in it and the program takes it for the retracted photograph (`project/photoRole.ts`).
 * The mouth stays where it is in `frontal-synthetic.jpg`, so places pressed on it keep their photo pixels.
 */
export async function facelessPhoto(page: Page): Promise<Buffer> {
  const original = await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url));
  const base64 = await page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))]));
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const g = canvas.getContext("2d")!;
    g.drawImage(bitmap, 0, 0);
    g.fillStyle = "#6f6a6c";
    g.fillRect(0, 0, bitmap.width, Math.round(bitmap.height * 0.58));
    const blob: Blob = await new Promise((resolve) => canvas.toBlob((b) => resolve(b!), "image/jpeg", 0.92));
    let text = "";
    for (const byte of new Uint8Array(await blob.arrayBuffer())) text += String.fromCharCode(byte);
    return btoa(text);
  }, original.toString("base64"));
  return Buffer.from(base64, "base64");
}
