import type { Point } from "../core/view";
import { traceGumLine, type GumLineSeed } from "../face/gumLine";

/**
 * The gingival margin of a photograph, read where crowns placed by hand stand (`traceGumLine` seeded by
 * them). The photograph is read as the program reads it elsewhere: drawn to at most 768 px, the line
 * scaled back to the photograph's own pixels. Null when the photograph does not separate gum and enamel.
 */
export async function readGumLineUnder(photoUrl: string, seeds: readonly GumLineSeed[]): Promise<Point[] | null> {
  if (seeds.length < 2) return null;
  const image = new Image();
  image.src = photoUrl;
  await image.decode();
  const width = image.naturalWidth, height = image.naturalHeight;
  const scale = Math.min(1, 768 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const kx = canvas.width / width, ky = canvas.height / height;
  const line = traceGumLine(pixels, canvas.width, canvas.height, seeds.map((s) => ({
    x: s.x * kx, left: s.left * kx, right: s.right * kx, neckY: s.neckY * ky, crownHeight: s.crownHeight * ky,
  })));
  canvas.width = canvas.height = 0;
  return line ? line.points.map((p) => ({ x: p.x / kx, y: p.y / ky })) : null;
}
