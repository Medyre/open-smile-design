import type { ExifOrientation } from "../core/frames";

export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
type PhotoType = (typeof PHOTO_TYPES)[number];

/** Encoded image size and the orientation of its primary image, before browser decoding. */
export type PhotoSource = {
  readonly mediaType: PhotoType;
  readonly widthPx: number;
  readonly heightPx: number;
  readonly exifOrientation: ExifOrientation;
};

/** Skip compressed image data while keeping adjacent header reads on the same page. */
class BlobReader {
  private page = new ArrayBuffer(0);
  private pageStart = 0;

  constructor(private readonly blob: Blob) {}

  get size(): number {
    return this.blob.size;
  }

  async read(offset: number, length: number): Promise<DataView> {
    const end = offset + length;
    if (end > this.size) throw new RangeError("Truncated image header");
    if (offset < this.pageStart || end > this.pageStart + this.page.byteLength) {
      this.page = await this.blob.slice(offset, offset + Math.max(length, 64 * 1024)).arrayBuffer();
      this.pageStart = offset;
    }
    return new DataView(this.page, offset - this.pageStart, length);
  }
}

function hasBytes(data: DataView, offset: number, bytes: readonly number[]): boolean {
  return offset + bytes.length <= data.byteLength &&
    bytes.every((byte, i) => data.getUint8(offset + i) === byte);
}

const FOUR_CC = {
  RIFF: 0x52494646,
  WEBP: 0x57454250,
  VP8X: 0x56503858,
  VP8L: 0x5650384c,
  VP8: 0x56503820,
  EXIF: 0x45584946,
  IHDR: 0x49484452,
  eXIf: 0x65584966,
  IDAT: 0x49444154,
  IEND: 0x49454e44,
};

const EXIF_ID = [0x45, 0x78, 0x69, 0x66, 0, 0]; // "Exif\0\0"
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_FRAME_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/** Read the inline SHORT orientation tag in TIFF IFD0, leaving other metadata untouched. */
async function readExif(reader: BlobReader, offset: number, length: number): Promise<ExifOrientation | undefined> {
  if (length < 8) return;
  if (hasBytes(await reader.read(offset, EXIF_ID.length), 0, EXIF_ID)) {
    offset += EXIF_ID.length;
    length -= EXIF_ID.length;
  }
  if (length < 8) return;
  const header = await reader.read(offset, 8);
  const order = header.getUint16(0);
  if (order !== 0x4949 && order !== 0x4d4d) return;
  const littleEndian = order === 0x4949;
  if (header.getUint16(2, littleEndian) !== 42) return;
  const directory = header.getUint32(4, littleEndian);
  if (directory < 8 || directory + 2 > length) return;
  const count = (await reader.read(offset + directory, 2)).getUint16(0, littleEndian);
  const entries = directory + 2;
  if (entries + count * 12 > length) return;
  const table = await reader.read(offset + entries, count * 12);
  for (let i = 0; i < table.byteLength; i += 12) {
    if (table.getUint16(i, littleEndian) !== 0x0112) continue;
    if (table.getUint16(i + 2, littleEndian) !== 3 || table.getUint32(i + 4, littleEndian) !== 1) return;
    const orientation = table.getUint16(i + 8, littleEndian);
    return orientation >= 1 && orientation <= 8 ? orientation as ExifOrientation : undefined;
  }
}

function source(
  mediaType: PhotoType,
  widthPx: number,
  heightPx: number,
  exifOrientation: ExifOrientation = 1,
): PhotoSource {
  if (!widthPx || !heightPx) throw new RangeError("Missing original image dimensions");
  return { mediaType, widthPx, heightPx, exifOrientation };
}

async function readJpeg(reader: BlobReader): Promise<PhotoSource> {
  let width = 0;
  let height = 0;
  let orientation: ExifOrientation | undefined;
  let offset = 2; // After SOI.
  while (offset < reader.size) {
    const marker = await reader.read(offset++, 1);
    if (marker.getUint8(0) !== 0xff) throw new RangeError("Invalid JPEG marker");
    let code: number;
    do {
      code = (await reader.read(offset++, 1)).getUint8(0);
    } while (code === 0xff);
    if (code === 0xda || code === 0xd9) break; // SOS or EOI.
    if (code === 0x01) continue; // TEM has no length field.
    const length = (await reader.read(offset, 2)).getUint16(0);
    if (length < 2 || offset + length > reader.size) throw new RangeError("Invalid JPEG segment length");
    if (JPEG_FRAME_MARKERS.has(code) && length >= 7 && !width) {
      const frame = await reader.read(offset + 2, 5);
      height = frame.getUint16(1);
      width = frame.getUint16(3);
    }
    if (code === 0xe1 && orientation === undefined && length >= 8 &&
        hasBytes(await reader.read(offset + 2, EXIF_ID.length), 0, EXIF_ID)) {
      orientation = await readExif(reader, offset + 2 + EXIF_ID.length, length - 2 - EXIF_ID.length);
    }
    offset += length;
  }
  return source("image/jpeg", width, height, orientation);
}

async function readPng(reader: BlobReader): Promise<PhotoSource> {
  const header = await reader.read(8, 21);
  if (header.getUint32(0) !== 13 || header.getUint32(4) !== FOUR_CC.IHDR) {
    throw new RangeError("Missing PNG image header");
  }
  const width = header.getUint32(8);
  const height = header.getUint32(12);
  for (let offset = 33; offset < reader.size;) {
    const chunk = await reader.read(offset, 8);
    const length = chunk.getUint32(0);
    const type = chunk.getUint32(4);
    const end = offset + 12 + length; // Length, type, data and CRC.
    if (end > reader.size) throw new RangeError("Invalid PNG chunk length");
    if (type === FOUR_CC.eXIf) {
      return source("image/png", width, height, await readExif(reader, offset + 8, length));
    }
    // PNG eXIf must precede the first image-data chunk.
    if (type === FOUR_CC.IDAT || type === FOUR_CC.IEND) break;
    offset = end;
  }
  return source("image/png", width, height);
}

const uint24LE = (view: DataView, offset: number): number =>
  view.getUint16(offset, true) + view.getUint8(offset + 2) * 65536;

async function readWebp(reader: BlobReader, end: number): Promise<PhotoSource> {
  if (end > reader.size) throw new RangeError("Invalid WebP container size");
  let width = 0;
  let height = 0;
  let orientation: ExifOrientation | undefined;
  for (let offset = 12; offset < end;) {
    if (offset + 8 > end) throw new RangeError("Truncated WebP chunk header");
    const chunk = await reader.read(offset, 8);
    const type = chunk.getUint32(0);
    const length = chunk.getUint32(4, true);
    const data = offset + 8;
    offset = data + length + length % 2;
    if (offset > end) throw new RangeError("Invalid WebP chunk length");
    if (type === FOUR_CC.VP8X && length === 10) {
      const extended = await reader.read(data, 10);
      width = uint24LE(extended, 4) + 1;
      height = uint24LE(extended, 7) + 1;
    } else if (!width && type === FOUR_CC.VP8L && length >= 5) {
      const lossless = await reader.read(data, 5);
      if (lossless.getUint8(0) !== 0x2f) throw new RangeError("Invalid lossless WebP header");
      const size = lossless.getUint32(1, true);
      width = (size & 0x3fff) + 1;
      height = ((size >>> 14) & 0x3fff) + 1;
    } else if (!width && type === FOUR_CC.VP8 && length >= 10) {
      const lossy = await reader.read(data, 10);
      if (!hasBytes(lossy, 3, [0x9d, 0x01, 0x2a])) throw new RangeError("Invalid lossy WebP header");
      width = lossy.getUint16(6, true) & 0x3fff;
      height = lossy.getUint16(8, true) & 0x3fff;
    } else if (type === FOUR_CC.EXIF && orientation === undefined) {
      orientation = await readExif(reader, data, length);
    }
  }
  return source("image/webp", width, height, orientation);
}

/** Identify the image from its signature and read only container metadata. */
export async function readPhotoSource(blob: Blob): Promise<PhotoSource | null> {
  const reader = new BlobReader(blob);
  const header = await reader.read(0, Math.min(12, reader.size));
  if (hasBytes(header, 0, [0xff, 0xd8])) return readJpeg(reader);
  if (hasBytes(header, 0, PNG_SIGNATURE)) return readPng(reader);
  if (header.byteLength >= 12 && header.getUint32(0) === FOUR_CC.RIFF && header.getUint32(8) === FOUR_CC.WEBP) {
    return readWebp(reader, header.getUint32(4, true) + 8);
  }
  return null;
}
