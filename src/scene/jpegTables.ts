/**
 * The JPEG quantisation of a photograph, so that a drawn crown can be given
 * the same: on a heavily compressed photo every 8 × 8 block of the teeth
 * around a crown has lost its fine detail and shows its edges, and a crown
 * drawn clean in it reads as pasted on. The tables are read from the file
 * itself (ITU-T T.81, the DQT and SOF segments; the EXIF orientation from
 * APP1, CIPA DC-008), so a photo that is not a JPEG, or one compressed
 * lightly, is left as it is: nothing is guessed.
 */

export type JpegQuantisation = {
  /** The luminance table, 64 steps in natural order (index = 8 × vertical frequency + horizontal frequency). */
  readonly luma: Float32Array;
  /** EXIF orientation of the file (1–8); the browser draws the photo upright. */
  readonly orientation: number;
  /** Stored width and height (before the orientation is applied). */
  readonly storedW: number;
  readonly storedH: number;
};

const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];

/** The quantisation of a JPEG file, or null when the bytes are not a JPEG with a luminance table. */
export function readJpegQuantisation(bytes: Uint8Array): JpegQuantisation | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const tables = new Map<number, Float32Array>();
  let lumaTable = -1, storedW = 0, storedH = 0, orientation = 1;
  let p = 2;
  while (p + 4 <= bytes.length) {
    if (bytes[p] !== 0xff) return null;
    const marker = bytes[p + 1]!;
    if (marker === 0xff) { p++; continue; }
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker >= 0xd0 && marker <= 0xd7) { p += 2; continue; }
    const length = (bytes[p + 2]! << 8) | bytes[p + 3]!;
    const start = p + 4, end = p + 2 + length;
    if (end > bytes.length || length < 2) return null;
    if (marker === 0xdb) {
      let q = start;
      while (q < end) {
        const precision = bytes[q]! >> 4, id = bytes[q]! & 15;
        q++;
        const table = new Float32Array(64);
        for (let k = 0; k < 64; k++) {
          table[ZIGZAG[k]!] = precision ? (bytes[q + 2 * k]! << 8) | bytes[q + 2 * k + 1]! : bytes[q + k]!;
        }
        q += precision ? 128 : 64;
        tables.set(id, table);
      }
    } else if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
      storedH = (bytes[start + 1]! << 8) | bytes[start + 2]!;
      storedW = (bytes[start + 3]! << 8) | bytes[start + 4]!;
      if (bytes[start + 5]! >= 1) lumaTable = bytes[start + 8]! & 15;
    } else if (marker === 0xe1 && end - start > 14 && String.fromCharCode(...bytes.subarray(start, start + 4)) === "Exif") {
      orientation = exifOrientation(bytes.subarray(start + 6, end)) ?? orientation;
    }
    p = end;
  }
  const luma = tables.get(lumaTable < 0 ? 0 : lumaTable);
  if (!luma || !(storedW > 0 && storedH > 0)) return null;
  return { luma, orientation, storedW, storedH };
}

function exifOrientation(tiff: Uint8Array): number | null {
  if (tiff.length < 8) return null;
  const little = tiff[0] === 0x49;
  const u16 = (o: number) => (little ? tiff[o]! | (tiff[o + 1]! << 8) : (tiff[o]! << 8) | tiff[o + 1]!);
  const u32 = (o: number) => (little ? u16(o) + u16(o + 2) * 65536 : u16(o) * 65536 + u16(o + 2));
  const ifd = u32(4);
  if (ifd + 2 > tiff.length) return null;
  const count = u16(ifd);
  for (let i = 0; i < count; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > tiff.length) return null;
    if (u16(e) === 0x0112) { const v = u16(e + 8); return v >= 1 && v <= 8 ? v : null; }
  }
  return null;
}

/**
 * Where the 8 × 8 blocks lie on the upright photo, and how the table turns
 * with it: per upright axis the phase of the block edges (0 when the axis
 * runs as stored, the stored length modulo 8 when it runs backwards), and
 * whether the photo's horizontal is the file's vertical.
 */
export function blockGrid(q: JpegQuantisation): { readonly phaseX: number; readonly phaseY: number; readonly transposed: boolean } {
  const o = q.orientation;
  const transposed = o >= 5;
  // Upright axes: which stored axis each is, and whether it runs backwards (CIPA DC-008 orientation table).
  const reverseX = o === 2 || o === 3 || o === 6 || o === 7;
  const reverseY = o === 3 || o === 4 || o === 7 || o === 8;
  const lenX = transposed ? q.storedH : q.storedW, lenY = transposed ? q.storedW : q.storedH;
  return { phaseX: reverseX ? lenX % 8 : 0, phaseY: reverseY ? lenY % 8 : 0, transposed };
}

const COS = (() => {
  const c = new Float32Array(64);
  for (let x = 0; x < 8; x++) for (let u = 0; u < 8; u++) c[x * 8 + u] = Math.cos(((2 * x + 1) * u * Math.PI) / 16) * (u === 0 ? Math.SQRT1_2 : 1) * 0.5;
  return c;
})();

/** One 8 × 8 block (values 0..255, row by row) through the JPEG's quantisation of luminance, in place. */
export function quantiseBlock(block: Float32Array, table: Float32Array, transposed = false): void {
  const tmp = new Float32Array(64), coef = new Float32Array(64);
  // Forward DCT, rows then columns.
  for (let y = 0; y < 8; y++) for (let u = 0; u < 8; u++) {
    let s = 0;
    for (let x = 0; x < 8; x++) s += (block[y * 8 + x]! - 128) * COS[x * 8 + u]!;
    tmp[y * 8 + u] = s;
  }
  for (let u = 0; u < 8; u++) for (let v = 0; v < 8; v++) {
    let s = 0;
    for (let y = 0; y < 8; y++) s += tmp[y * 8 + u]! * COS[y * 8 + v]!;
    const step = table[transposed ? u * 8 + v : v * 8 + u]!;
    coef[v * 8 + u] = step > 0 ? Math.round(s / step) * step : s;
  }
  // Inverse.
  for (let u = 0; u < 8; u++) for (let y = 0; y < 8; y++) {
    let s = 0;
    for (let v = 0; v < 8; v++) s += coef[v * 8 + u]! * COS[y * 8 + v]!;
    tmp[y * 8 + u] = s;
  }
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    let s = 0;
    for (let u = 0; u < 8; u++) s += tmp[y * 8 + u]! * COS[x * 8 + u]!;
    block[y * 8 + x] = s + 128;
  }
}

/**
 * The drawn layer `pixels` (RGBA, sRGB, straight alpha) over the photo
 * `original` (same region, same size) through the photo's own JPEG
 * quantisation of luminance, on the photo's own 8 × 8 grid: the picture as
 * seen (layer over photo) is read at the photo's pixels, each block that a
 * crown reaches is quantised as the file was, and what that changed is laid
 * on the crown. The photo's pixels in the block were quantised already and
 * change by little; the crown loses the detail the photo's teeth lost, and
 * shows the block edges they show.
 *
 * `scale`, `originX`, `originY`: layer = photo × scale + origin.
 */
export function quantiseLikePhoto(
  pixels: Uint8ClampedArray,
  original: Uint8ClampedArray,
  width: number,
  height: number,
  q: JpegQuantisation,
  scale: number,
  originX: number,
  originY: number,
): void {
  if (!(scale > 0) || width < 2 || height < 2) return;
  // A file saved at the finest steps (the largest at most 2) has no blocks to show: nothing is done.
  if (!(Math.max(...q.luma) > 2)) return;
  const grid = blockGrid(q);
  const lumaOf = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;
  // The photo-pixel range the region covers.
  const px0 = Math.floor((0 - originX) / scale), px1 = Math.ceil((width - originX) / scale);
  const py0 = Math.floor((0 - originY) / scale), py1 = Math.ceil((height - originY) / scale);
  const bx0 = Math.floor((px0 - grid.phaseX) / 8), bx1 = Math.floor((px1 - grid.phaseX) / 8);
  const by0 = Math.floor((py0 - grid.phaseY) / 8), by1 = Math.floor((py1 - grid.phaseY) / 8);
  const gw = (bx1 - bx0 + 1) * 8, gh = (by1 - by0 + 1) * 8;
  if (gw * gh > 4e6) return;
  const gx0 = bx0 * 8 + grid.phaseX, gy0 = by0 * 8 + grid.phaseY;
  // The picture as seen, at each photo pixel's centre (bilinear on the layer), and the crown's share there.
  const seen = new Float32Array(gw * gh), cover = new Float32Array(gw * gh);
  const at = (buf: Uint8ClampedArray, x: number, y: number, c: number) => buf[(y * width + x) * 4 + c]!;
  for (let j = 0; j < gh; j++) {
    const ly = (gy0 + j + 0.5) * scale + originY - 0.5;
    const y0 = Math.max(0, Math.min(height - 1, Math.floor(ly))), y1 = Math.min(height - 1, y0 + 1), fy = Math.max(0, Math.min(1, ly - y0));
    for (let i = 0; i < gw; i++) {
      const lx = (gx0 + i + 0.5) * scale + originX - 0.5;
      const x0 = Math.max(0, Math.min(width - 1, Math.floor(lx))), x1 = Math.min(width - 1, x0 + 1), fx = Math.max(0, Math.min(1, lx - x0));
      let y = 0, a = 0;
      for (const [xx, yy, w] of [[x0, y0, (1 - fx) * (1 - fy)], [x1, y0, fx * (1 - fy)], [x0, y1, (1 - fx) * fy], [x1, y1, fx * fy]] as const) {
        const alpha = at(pixels, xx, yy, 3) / 255;
        const layer = lumaOf(at(pixels, xx, yy, 0), at(pixels, xx, yy, 1), at(pixels, xx, yy, 2));
        const photo = lumaOf(at(original, xx, yy, 0), at(original, xx, yy, 1), at(original, xx, yy, 2));
        y += w * (alpha * layer + (1 - alpha) * photo);
        a += w * alpha;
      }
      seen[j * gw + i] = y;
      cover[j * gw + i] = a;
    }
  }
  // Each block a crown reaches, through the quantisation; the change it makes.
  const change = new Float32Array(gw * gh);
  const block = new Float32Array(64);
  for (let by = 0; by < gh; by += 8) for (let bx = 0; bx < gw; bx += 8) {
    let reach = 0;
    for (let k = 0; k < 64; k++) reach = Math.max(reach, cover[(by + (k >> 3)) * gw + bx + (k & 7)]!);
    if (reach < 0.02) continue;
    for (let k = 0; k < 64; k++) block[k] = seen[(by + (k >> 3)) * gw + bx + (k & 7)]!;
    quantiseBlock(block, q.luma, grid.transposed);
    for (let k = 0; k < 64; k++) {
      const i = (by + (k >> 3)) * gw + bx + (k & 7);
      change[i] = block[k]! - seen[i]!;
    }
  }
  // Laid on the crown at each layer pixel, as the photo is drawn (bilinear between photo pixels).
  for (let y = 0; y < height; y++) {
    const gy = (y + 0.5 - originY) / scale - 0.5 - gy0;
    const j0 = Math.max(0, Math.min(gh - 1, Math.floor(gy))), j1 = Math.min(gh - 1, j0 + 1), fy = Math.max(0, Math.min(1, gy - j0));
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      if (pixels[p + 3]! === 0) continue;
      const gx = (x + 0.5 - originX) / scale - 0.5 - gx0;
      const i0 = Math.max(0, Math.min(gw - 1, Math.floor(gx))), i1 = Math.min(gw - 1, i0 + 1), fx = Math.max(0, Math.min(1, gx - i0));
      const d = (change[j0 * gw + i0]! * (1 - fx) + change[j0 * gw + i1]! * fx) * (1 - fy)
        + (change[j1 * gw + i0]! * (1 - fx) + change[j1 * gw + i1]! * fx) * fy;
      pixels[p] = pixels[p]! + d;
      pixels[p + 1] = pixels[p + 1]! + d;
      pixels[p + 2] = pixels[p + 2]! + d;
    }
  }
}

/**
 * How blocky a picture is on a grid of 8 (`phaseX`, `phaseY`): the mean step
 * in luminance across block edges against the mean step between the other
 * neighbouring pixels, where `mask` is set (both pixels). About 1 on a clean
 * picture, above it where a JPEG's blocks show.
 */
export function blockiness(rgba: Uint8ClampedArray, width: number, height: number, mask: (x: number, y: number) => boolean, phaseX = 0, phaseY = 0): number | null {
  let edge = 0, edgeN = 0, inner = 0, innerN = 0;
  const l = (x: number, y: number) => { const p = (y * width + x) * 4; return 0.299 * rgba[p]! + 0.587 * rgba[p + 1]! + 0.114 * rgba[p + 2]!; };
  for (let y = 0; y < height; y++) for (let x = 0; x + 1 < width; x++) {
    if (!mask(x, y) || !mask(x + 1, y)) continue;
    const d = Math.abs(l(x + 1, y) - l(x, y));
    if ((x + 1 - phaseX) % 8 === 0) { edge += d; edgeN++; } else { inner += d; innerN++; }
  }
  for (let y = 0; y + 1 < height; y++) for (let x = 0; x < width; x++) {
    if (!mask(x, y) || !mask(x, y + 1)) continue;
    const d = Math.abs(l(x, y + 1) - l(x, y));
    if ((y + 1 - phaseY) % 8 === 0) { edge += d; edgeN++; } else { inner += d; innerN++; }
  }
  if (edgeN < 16 || innerN < 64) return null;
  // A twentieth of an 8-bit step: flat blocks (all detail quantised away) read as very blocky, not as nothing.
  return (edge / edgeN) / Math.max(0.05, inner / innerN);
}
