/**
 * Minimal clean-room ZIP writer (STORE, UTF-8, CRC32) and reader (STORE +
 * DEFLATE via DecompressionStream) for self-contained offline lab case files.
 * Follows PKWARE APPNOTE §4.3. No third-party dependencies.
 */

const LOCAL_SIG = 0x04034b50;
const CENTRAL_SIG = 0x02014b50;
const DESCRIPTOR_SIG = 0x08074b50;
const END_SIG = 0x06054b50;

const LOCAL_HEADER_BYTES = 30;
const CENTRAL_HEADER_BYTES = 46;
const END_RECORD_BYTES = 22;
const UTF8_FLAG = 1 << 11;
const HAS_DESCRIPTOR = 1 << 3;
const ENCRYPTED_FLAGS = (1 << 0) | (1 << 6) | (1 << 13);
const STORED = 0;
const DEFLATED = 8;
const ZIP32_SENTINEL = 0xffffffff;
const MAX_COMMENT = 0xffff;
export const MAX_ARCHIVE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB (safely within ZIP32 4 GiB offsets)
const MAX_ENTRIES = 2048;
export const MAX_ENTRY_BYTES = 512 * 1024 * 1024; // 512 MiB per entry
const SLICE_READ_THRESHOLD = 64 * 1024 * 1024; // Slice-read Blobs larger than 64 MiB to avoid one huge allocation
const DEFLATE_CHUNK_BYTES = 16 * 1024;

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export type ZipWriteEntry = {
  readonly path: string;
  readonly data: Uint8Array | string;
};

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let c = index;
  for (let bit = 0; bit < 8; bit++) {
    c = (c >>> 1) ^ ((c & 1) ? 0xedb88320 : 0);
  }
  return c >>> 0;
});

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[i]!) & 0xff]!;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function assertSafePath(path: string): void {
  if (!path || path.length > 512 || path.startsWith("/") || path.endsWith("/")) {
    throw new Error(`Invalid archive path: "${path}".`);
  }
  if (/[\\:\u0000-\u001f\u007f]/.test(path)) {
    throw new Error(`Unsafe archive path: "${path}".`);
  }
  const segments = path.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    throw new Error(`Unsafe archive path segment in "${path}".`);
  }
}

function dosTimestamp(date: Date): { readonly time: number; readonly day: number } {
  const year = Math.max(1980, Math.min(2107, date.getUTCFullYear()));
  const month = date.getUTCMonth() + 1;
  const dom = date.getUTCDate();
  const hours = date.getUTCHours();
  const minutes = date.getUTCMinutes();
  const seconds = Math.floor(date.getUTCSeconds() / 2);
  return {
    time: ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f),
    day: (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (dom & 0x1f),
  };
}

type PreparedZipItem = {
  readonly nameBytes: Uint8Array<ArrayBuffer>;
  readonly dataBytes: Uint8Array;
  readonly crc: number;
};

function prepareZip(entries: readonly ZipWriteEntry[], now: Date) {
  if (entries.length > MAX_ENTRIES) {
    throw new Error(`Archive exceeds maximum of ${MAX_ENTRIES} entries.`);
  }
  const seen = new Set<string>();
  const prepared: PreparedZipItem[] = entries.map((entry) => {
    assertSafePath(entry.path);
    if (seen.has(entry.path)) throw new Error(`Duplicate archive entry: "${entry.path}".`);
    seen.add(entry.path);
    const nameBytes = encoder.encode(entry.path);
    const dataBytes = typeof entry.data === "string" ? encoder.encode(entry.data) : entry.data;
    if (dataBytes.byteLength > MAX_ENTRY_BYTES) {
      throw new Error(`Archive entry "${entry.path}" exceeds size limit.`);
    }
    return {
      nameBytes,
      dataBytes,
      crc: crc32(dataBytes),
    };
  });

  const { time, day } = dosTimestamp(now);
  let localTotal = 0;
  let centralTotal = 0;
  for (const item of prepared) {
    localTotal += LOCAL_HEADER_BYTES + item.nameBytes.byteLength + item.dataBytes.byteLength;
    centralTotal += CENTRAL_HEADER_BYTES + item.nameBytes.byteLength;
  }

  const totalBytes = localTotal + centralTotal + END_RECORD_BYTES;
  if (totalBytes > MAX_ARCHIVE_BYTES) {
    throw new Error("Archive exceeds maximum supported size.");
  }

  return { prepared, time, day, localTotal, centralTotal, totalBytes };
}

function writeLocalHeader(view: DataView, cursor: number, item: PreparedZipItem, time: number, day: number): void {
  view.setUint32(cursor, LOCAL_SIG, true);
  view.setUint16(cursor + 4, 20, true); // version needed: 2.0
  view.setUint16(cursor + 6, UTF8_FLAG, true);
  view.setUint16(cursor + 8, STORED, true);
  view.setUint16(cursor + 10, time, true);
  view.setUint16(cursor + 12, day, true);
  view.setUint32(cursor + 14, item.crc, true);
  view.setUint32(cursor + 18, item.dataBytes.byteLength, true);
  view.setUint32(cursor + 22, item.dataBytes.byteLength, true);
  view.setUint16(cursor + 26, item.nameBytes.byteLength, true);
  view.setUint16(cursor + 28, 0, true);
}

function writeCentralHeader(view: DataView, cursor: number, item: PreparedZipItem, localOffset: number, time: number, day: number): void {
  view.setUint32(cursor, CENTRAL_SIG, true);
  view.setUint16(cursor + 4, 20, true); // version made by
  view.setUint16(cursor + 6, 20, true); // version needed
  view.setUint16(cursor + 8, UTF8_FLAG, true);
  view.setUint16(cursor + 10, STORED, true);
  view.setUint16(cursor + 12, time, true);
  view.setUint16(cursor + 14, day, true);
  view.setUint32(cursor + 16, item.crc, true);
  view.setUint32(cursor + 20, item.dataBytes.byteLength, true);
  view.setUint32(cursor + 24, item.dataBytes.byteLength, true);
  view.setUint16(cursor + 28, item.nameBytes.byteLength, true);
  view.setUint16(cursor + 30, 0, true);
  view.setUint16(cursor + 32, 0, true);
  view.setUint16(cursor + 34, 0, true);
  view.setUint16(cursor + 36, 0, true);
  view.setUint32(cursor + 38, 0, true);
  view.setUint32(cursor + 42, localOffset, true);
}

function writeEndRecord(view: DataView, cursor: number, count: number, centralTotal: number, centralOffset: number): void {
  view.setUint32(cursor, END_SIG, true);
  view.setUint16(cursor + 4, 0, true);
  view.setUint16(cursor + 6, 0, true);
  view.setUint16(cursor + 8, count, true);
  view.setUint16(cursor + 10, count, true);
  view.setUint32(cursor + 12, centralTotal, true);
  view.setUint32(cursor + 16, centralOffset, true);
  view.setUint16(cursor + 20, 0, true);
}

/** Package entries into a standard uncompressed (STORE) ZIP archive in memory. */
export function createZip(entries: readonly ZipWriteEntry[], now = new Date()): Uint8Array<ArrayBuffer> {
  const { prepared, time, day, centralTotal, totalBytes } = prepareZip(entries, now);
  const buffer = new ArrayBuffer(totalBytes);
  const output = new Uint8Array(buffer);
  const view = new DataView(buffer);

  const offsets: number[] = [];
  let cursor = 0;

  for (const item of prepared) {
    offsets.push(cursor);
    writeLocalHeader(view, cursor, item, time, day);
    cursor += LOCAL_HEADER_BYTES;
    output.set(item.nameBytes, cursor);
    cursor += item.nameBytes.byteLength;
    output.set(item.dataBytes, cursor);
    cursor += item.dataBytes.byteLength;
  }

  const centralOffset = cursor;
  for (let i = 0; i < prepared.length; i++) {
    const item = prepared[i]!;
    writeCentralHeader(view, cursor, item, offsets[i]!, time, day);
    cursor += CENTRAL_HEADER_BYTES;
    output.set(item.nameBytes, cursor);
    cursor += item.nameBytes.byteLength;
  }

  writeEndRecord(view, cursor, prepared.length, centralTotal, centralOffset);
  return output;
}

/**
 * Package entries into a ZIP Blob without copying all payloads into one
 * contiguous ArrayBuffer (safe for >256 MB multi-scan work files).
 */
export function createZipBlob(entries: readonly ZipWriteEntry[], now = new Date()): Blob {
  const { prepared, time, day, localTotal, centralTotal } = prepareZip(entries, now);
  const parts: BlobPart[] = [];
  const offsets: number[] = [];
  let cursor = 0;

  for (const item of prepared) {
    offsets.push(cursor);
    const header = new Uint8Array(LOCAL_HEADER_BYTES + item.nameBytes.byteLength);
    writeLocalHeader(new DataView(header.buffer), 0, item, time, day);
    header.set(item.nameBytes, LOCAL_HEADER_BYTES);
    parts.push(header);
    const payload = item.dataBytes.buffer instanceof ArrayBuffer
      ? new Uint8Array(item.dataBytes.buffer, item.dataBytes.byteOffset, item.dataBytes.byteLength)
      : new Uint8Array(item.dataBytes);
    parts.push(payload);
    cursor += header.byteLength + item.dataBytes.byteLength;
  }

  const tail = new Uint8Array(centralTotal + END_RECORD_BYTES);
  const tailView = new DataView(tail.buffer);
  let tailCursor = 0;
  for (let i = 0; i < prepared.length; i++) {
    const item = prepared[i]!;
    writeCentralHeader(tailView, tailCursor, item, offsets[i]!, time, day);
    tailCursor += CENTRAL_HEADER_BYTES;
    tail.set(item.nameBytes, tailCursor);
    tailCursor += item.nameBytes.byteLength;
  }
  writeEndRecord(tailView, tailCursor, prepared.length, centralTotal, localTotal);
  parts.push(tail);

  return new Blob(parts, { type: "application/zip" });
}

const u16 = (view: DataView, offset: number) => view.getUint16(offset, true);
const u32 = (view: DataView, offset: number) => view.getUint32(offset, true);

async function inflateRaw(data: Uint8Array, expectedSize: number, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("This browser cannot open compressed design files.");
  }
  const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      for (let offset = 0; offset < data.byteLength; offset += DEFLATE_CHUNK_BYTES) {
        const end = Math.min(data.byteLength, offset + DEFLATE_CHUNK_BYTES);
        const slice = new Uint8Array(end - offset);
        slice.set(data.subarray(offset, end));
        controller.enqueue(slice);
      }
      controller.close();
    },
  }).pipeThrough(new DecompressionStream("deflate-raw"));

  const reader = stream.getReader();
  const out = new Uint8Array(expectedSize);
  let written = 0;
  try {
    while (true) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      if (written + value.byteLength > expectedSize) {
        throw new Error("The design file entry is larger than declared.");
      }
      out.set(value, written);
      written += value.byteLength;
    }
    if (written !== expectedSize) {
      throw new Error("The design file entry is truncated.");
    }
    return out;
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function readBlobRange(blob: Blob, start: number, end: number, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  signal?.throwIfAborted();
  const chunk = new Uint8Array(await blob.slice(start, end).arrayBuffer());
  signal?.throwIfAborted();
  return chunk;
}

/**
 * Read and verify every regular file in a ZIP archive.
 * For Blobs larger than 64 MiB, slices only the EOCD tail, central directory,
 * and each entry individually so >256 MB work files open without one giant
 * contiguous ArrayBuffer allocation.
 */
export async function readZip(source: Blob | Uint8Array, signal?: AbortSignal): Promise<Map<string, Uint8Array<ArrayBuffer>>> {
  signal?.throwIfAborted();
  const totalSize = source instanceof Uint8Array ? source.byteLength : source.size;

  if (totalSize < END_RECORD_BYTES || totalSize > MAX_ARCHIVE_BYTES) {
    throw new Error("The design file size is invalid.");
  }

  const wholeBuffer: Uint8Array | null = source instanceof Uint8Array
    ? source
    : (totalSize <= SLICE_READ_THRESHOLD ? new Uint8Array(await source.arrayBuffer()) : null);
  signal?.throwIfAborted();

  // Locate End of Central Directory record inside the tail slice
  const minStart = Math.max(0, totalSize - END_RECORD_BYTES - MAX_COMMENT);
  const tail = wholeBuffer
    ? wholeBuffer.subarray(minStart, totalSize)
    : await readBlobRange(source as Blob, minStart, totalSize, signal);
  const tailView = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);

  let eocd = -1;
  let eocdRel = -1;
  for (let rel = tail.byteLength - END_RECORD_BYTES; rel >= 0; rel--) {
    const abs = minStart + rel;
    if (u32(tailView, rel) === END_SIG && abs + END_RECORD_BYTES + u16(tailView, rel + 20) === totalSize) {
      eocd = abs;
      eocdRel = rel;
      break;
    }
  }
  if (eocd < 0) throw new Error("The file is not a valid design file (ZIP).");

  const count = u16(tailView, eocdRel + 10);
  const dirSize = u32(tailView, eocdRel + 12);
  const dirOffset = u32(tailView, eocdRel + 16);
  if (count > MAX_ENTRIES || dirOffset + dirSize !== eocd) {
    throw new Error("The design file directory is malformed.");
  }

  const dirBytes = wholeBuffer
    ? wholeBuffer.subarray(dirOffset, eocd)
    : await readBlobRange(source as Blob, dirOffset, eocd, signal);
  const dirView = new DataView(dirBytes.buffer, dirBytes.byteOffset, dirBytes.byteLength);

  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  let cursor = 0;

  for (let i = 0; i < count; i++) {
    signal?.throwIfAborted();
    if (cursor + CENTRAL_HEADER_BYTES > dirBytes.byteLength || u32(dirView, cursor) !== CENTRAL_SIG) {
      throw new Error("The design file directory entry is malformed.");
    }
    const flags = u16(dirView, cursor + 8);
    const method = u16(dirView, cursor + 10);
    const expectedCrc = u32(dirView, cursor + 16);
    const compressedSize = u32(dirView, cursor + 20);
    const uncompressedSize = u32(dirView, cursor + 24);
    const nameLen = u16(dirView, cursor + 28);
    const extraLen = u16(dirView, cursor + 30);
    const commentLen = u16(dirView, cursor + 32);
    const localOffset = u32(dirView, cursor + 42);

    if ((flags & ENCRYPTED_FLAGS) !== 0 || method === 99) {
      throw new Error("Encrypted design files are unsupported.");
    }
    if (compressedSize === ZIP32_SENTINEL || uncompressedSize === ZIP32_SENTINEL || localOffset === ZIP32_SENTINEL) {
      throw new Error("ZIP64 design files are unsupported.");
    }
    if (uncompressedSize > MAX_ENTRY_BYTES) {
      throw new Error("A file inside the design file exceeds the size limit.");
    }

    const nameStart = cursor + CENTRAL_HEADER_BYTES;
    if (nameStart + nameLen + extraLen + commentLen > dirBytes.byteLength) {
      throw new Error("The design file directory entry is malformed.");
    }
    const nameBytes = dirBytes.subarray(nameStart, nameStart + nameLen);
    cursor = nameStart + nameLen + extraLen + commentLen;

    const rawPath = decoder.decode(nameBytes);
    if (rawPath.endsWith("/") || rawPath.startsWith("__MACOSX/") || rawPath.split("/").pop()?.startsWith("._")) {
      continue;
    }
    assertSafePath(rawPath);
    if (files.has(rawPath)) {
      throw new Error(`Duplicate entry "${rawPath}" in design file.`);
    }

    if (localOffset + LOCAL_HEADER_BYTES > dirOffset) {
      throw new Error("The design file local header is malformed.");
    }
    const localHeader = wholeBuffer
      ? wholeBuffer.subarray(localOffset, localOffset + LOCAL_HEADER_BYTES)
      : await readBlobRange(source as Blob, localOffset, localOffset + LOCAL_HEADER_BYTES, signal);
    const localView = new DataView(localHeader.buffer, localHeader.byteOffset, localHeader.byteLength);
    if (u32(localView, 0) !== LOCAL_SIG) {
      throw new Error("The design file local header is malformed.");
    }
    const localNameLen = u16(localView, 26);
    const localExtraLen = u16(localView, 28);
    const dataStart = localOffset + LOCAL_HEADER_BYTES + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > dirOffset) {
      throw new Error("The design file entry extends past the directory.");
    }

    if (flags & HAS_DESCRIPTOR) {
      if (dataEnd + 12 <= dirOffset) {
        const descSig = wholeBuffer
          ? wholeBuffer.subarray(dataEnd, dataEnd + 4)
          : await readBlobRange(source as Blob, dataEnd, dataEnd + 4, signal);
        const descView = new DataView(descSig.buffer, descSig.byteOffset, descSig.byteLength);
        if (u32(descView, 0) === DESCRIPTOR_SIG && dataEnd + 16 > dirOffset) {
          throw new Error("The design file descriptor is truncated.");
        }
      }
    }

    const rawSlice = wholeBuffer
      ? wholeBuffer.subarray(dataStart, dataEnd)
      : await readBlobRange(source as Blob, dataStart, dataEnd, signal);
    let content: Uint8Array<ArrayBuffer>;
    if (method === STORED) {
      if (compressedSize !== uncompressedSize) {
        throw new Error("Stored design file entry has mismatched lengths.");
      }
      if (!wholeBuffer && rawSlice.buffer instanceof ArrayBuffer && rawSlice.byteOffset === 0 && rawSlice.byteLength === rawSlice.buffer.byteLength) {
        content = rawSlice as Uint8Array<ArrayBuffer>;
      } else {
        content = new Uint8Array(uncompressedSize);
        content.set(rawSlice);
      }
    } else if (method === DEFLATED) {
      content = await inflateRaw(rawSlice, uncompressedSize, signal);
    } else {
      throw new Error(`Unsupported compression method (${method}) in design file.`);
    }

    if (crc32(content) !== expectedCrc) {
      throw new Error(`Case archive entry "${rawPath}" failed checksum verification.`);
    }
    files.set(rawPath, content);
  }

  return files;
}
