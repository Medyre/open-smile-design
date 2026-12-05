import type { Page } from "@playwright/test";

/**
 * A retracted photograph made from a test portrait: its own mouth cut out and enlarged twice. Where the mouth stands
 * is known for the two test portraits: `fixtures/frontal-synthetic.jpg` (1024 px) and the drawn `syntheticPortrait`
 * (640 px); another size is cut as the first, in shares of the picture.
 */
export async function mouthCrop(page: Page, portrait: Buffer): Promise<Buffer> {
  const base64 = await page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0))]), { imageOrientation: "from-image" });
    const [sx, sy, sw, sh] = bitmap.width === 640 && bitmap.height === 640 ? [226, 430, 188, 88]
      : [345 * bitmap.width / 1024, 585 * bitmap.height / 1024, 340 * bitmap.width / 1024, 160 * bitmap.width / 1024];
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(sw * 2); canvas.height = Math.round(sh * 2);
    canvas.getContext("2d")!.drawImage(bitmap, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png").split(",")[1]!;
  }, portrait.toString("base64"));
  return Buffer.from(base64, "base64");
}
