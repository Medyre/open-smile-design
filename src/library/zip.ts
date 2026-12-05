// PKWARE APPNOTE §4.3: https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT
const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const DESCRIPTOR = 0x08074b50;
const END = 0x06054b50;
const LOCAL_SIZE = 30;
const CENTRAL_SIZE = 46;
const END_SIZE = 22;
const MAX_COMMENT = 0xffff;
const ZIP32_SENTINEL = 0xffffffff;
const ZIP64_EXTRA = 0x0001;
const HAS_DESCRIPTOR = 1 << 3;
const UTF8_PATH = 1 << 11;
const ENCRYPTED = (1 << 0) | (1 << 6) | (1 << 13);
const SUPPORTED_FLAGS = (1 << 1) | (1 << 2) | HAS_DESCRIPTOR | UTF8_PATH;
const STORED = 0;
const DEFLATED = 8;
const MAX_ARCHIVE_BYTES = 128 * 1024 * 1024;
const MAX_DIRECTORY_BYTES = 8 * 1024 * 1024;
const MAX_ENTRIES = 2048;
const MAX_PATH_BYTES = 1024;
const MAX_MESHES = 64;
const MAX_MESH_BYTES = 12 * 1024 * 1024;
const MAX_METADATA_BYTES = 1024 * 1024;
const MAX_LIBRARY_BYTES = 96 * 1024 * 1024;
// Small compressed chunks bound what the native inflater can emit per write.
const DEFLATE_CHUNK_BYTES = 8 * 1024;
const MESH_EXTENSION = /\.(?:stl|ply|obj|off|eoff)$/i;
const METADATA_XML_EXTENSION = /\.xml$/i;
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const CP437_HIGH = "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»" +
  "░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀" +
  "αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0";

type Entry = {
  readonly nameBytes: Uint8Array;
  readonly name: string;
  readonly path: string;
  readonly mesh: boolean;
  readonly metadataXml: boolean;
  readonly flags: number;
  readonly method: number;
  readonly crc: number;
  readonly compressedSize: number;
  readonly size: number;
  readonly offset: number;
};

export type LibraryZipEntry = { readonly path: string; readonly size: number };
export type ExtractedLibraryZipEntry = { readonly path: string; readonly file: File };
type ExtractOptions = { readonly paths?: readonly string[]; readonly signal?: AbortSignal };

const u16 = (view: DataView, offset: number) => view.getUint16(offset, true);
const u32 = (view: DataView, offset: number) => view.getUint32(offset, true);
const malformed = () => new Error("The tooth library ZIP is incomplete or malformed.");
const zip64 = () => new Error("ZIP64 tooth libraries are unsupported.");

async function readView(file: Blob, offset: number, end: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const bytes = await file.slice(offset, end).arrayBuffer();
  signal?.throwIfAborted();
  return new DataView(bytes);
}

async function findDirectory(file: Blob, signal?: AbortSignal) {
  const start = Math.max(0, file.size - END_SIZE - MAX_COMMENT);
  const tail = await readView(file, start, file.size, signal);
  for (let index = tail.byteLength - END_SIZE; index >= 0; index--) {
    if (u32(tail, index) !== END || index + END_SIZE + u16(tail, index + 20) !== tail.byteLength) continue;
    const count = u16(tail, index + 10);
    const size = u32(tail, index + 12);
    const offset = u32(tail, index + 16);
    if (count === MAX_COMMENT || size === ZIP32_SENTINEL || offset === ZIP32_SENTINEL) throw zip64();
    if (u16(tail, index + 4) !== 0 || u16(tail, index + 6) !== 0 || u16(tail, index + 8) !== count) {
      throw new Error("Multi-volume tooth library ZIPs are unsupported.");
    }
    if (count > MAX_ENTRIES || size > MAX_DIRECTORY_BYTES) throw new Error("The tooth library ZIP has too many entries.");
    if (offset + size !== start + index) throw malformed();
    return { count, size, offset };
  }
  throw malformed();
}

function checkExtras(view: DataView, index: number, end: number): void {
  while (index < end) {
    if (index + 4 > end) throw malformed();
    if (u16(view, index) === ZIP64_EXTRA) throw zip64();
    index += 4 + u16(view, index + 2);
  }
  if (index !== end) throw malformed();
}

function entryPath(bytes: Uint8Array, utf8: boolean): string {
  let path: string;
  try {
    path = decoder.decode(bytes);
  } catch {
    if (utf8) throw new Error("The tooth library ZIP contains an invalid UTF-8 filename.");
    // Older ZIP writers don't mark their name encoding. Preserve the ASCII
    // path separators and tooth numbers using ZIP's legacy code page.
    path = Array.from(bytes, (byte) => byte < 128 ? String.fromCharCode(byte) : CP437_HIGH[byte - 128]!).join("");
  }
  // One terminal slash is the directory marker. All other segments are relative names.
  const segments = (path.endsWith("/") ? path.slice(0, -1) : path).split("/");
  if (/[\\:\u0000-\u001f\u007f]/.test(path) || segments.some((part) => !part || part === "." || part === "..")) {
    throw new Error("The tooth library ZIP contains an unsafe path.");
  }
  return path;
}

function directoryEntries(view: DataView, count: number, directoryOffset: number): Entry[] {
  const entries: Entry[] = [];
  const meshPaths = new Set<string>();
  let index = 0;
  for (let i = 0; i < count; i++) {
    if (index + CENTRAL_SIZE > view.byteLength || u32(view, index) !== CENTRAL) throw malformed();
    const flags = u16(view, index + 8);
    const method = u16(view, index + 10);
    const crc = u32(view, index + 16);
    const compressedSize = u32(view, index + 20);
    const size = u32(view, index + 24);
    const nameLength = u16(view, index + 28);
    const extraLength = u16(view, index + 30);
    const commentLength = u16(view, index + 32);
    const attributes = u32(view, index + 38);
    const offset = u32(view, index + 42);
    const nameStart = index + CENTRAL_SIZE;
    const extraStart = nameStart + nameLength;
    const extraEnd = extraStart + extraLength;
    const next = extraEnd + commentLength;
    if ((flags & ENCRYPTED) || method === 99) throw new Error("Encrypted tooth library ZIPs are unsupported.");
    if (u16(view, index + 34) !== 0) throw new Error("Multi-volume tooth library ZIPs are unsupported.");
    if ([compressedSize, size, offset].includes(ZIP32_SENTINEL)) throw zip64();
    if (next > view.byteLength || offset + LOCAL_SIZE > directoryOffset || compressedSize > directoryOffset - offset) {
      throw malformed();
    }
    if (nameLength === 0 || nameLength > MAX_PATH_BYTES) throw new Error("A tooth library ZIP filename has an unsupported length.");
    checkExtras(view, extraStart, extraEnd);
    const nameBytes = new Uint8Array(view.buffer, view.byteOffset + nameStart, nameLength);
    const path = entryPath(nameBytes, Boolean(flags & UTF8_PATH));
    const name = path.slice(path.lastIndexOf("/") + 1);
    const host = view.getUint8(index + 5);
    const fileType = host === 3 || host === 19 ? attributes >>> 28 : 0;
    const directory = path.endsWith("/") || Boolean(attributes & 0x10) || fileType === 4;
    const metadata = path.startsWith("__MACOSX/") || name.startsWith("._");
    const mesh = !directory && !metadata && MESH_EXTENSION.test(name);
    const metadataXml = !directory && !metadata && METADATA_XML_EXTENSION.test(name) && (fileType === 0 || fileType === 8);
    if (mesh) {
      if (fileType !== 0 && fileType !== 8) throw new Error("Tooth library ZIP meshes must be regular files.");
      if (meshPaths.has(path)) throw new Error("The tooth library ZIP contains duplicate mesh paths.");
      meshPaths.add(path);
    }
    entries.push({ nameBytes, name, path, mesh, metadataXml, flags, method, crc, compressedSize, size, offset });
    index = next;
  }
  if (index !== view.byteLength) throw malformed();
  entries.sort((a, b) => a.offset - b.offset);
  for (const [i, entry] of entries.entries()) {
    const boundary = entries[i + 1]?.offset ?? directoryOffset;
    if (entry.offset + LOCAL_SIZE + entry.compressedSize > boundary) throw malformed();
  }
  return entries;
}

function sizesMatch(view: DataView, index: number, entry: Entry): boolean {
  return u32(view, index) === entry.crc && u32(view, index + 4) === entry.compressedSize && u32(view, index + 8) === entry.size;
}

async function compressedData(file: Blob, entry: Entry, boundary: number, signal?: AbortSignal) {
  const { offset, flags, method, nameBytes, compressedSize } = entry;
  if (offset + LOCAL_SIZE > boundary) throw malformed();
  const header = await readView(file, offset, offset + LOCAL_SIZE, signal);
  if (u32(header, 0) !== LOCAL || u16(header, 6) !== flags || u16(header, 8) !== method) throw malformed();
  const descriptor = Boolean(flags & HAS_DESCRIPTOR);
  const localEmpty = u32(header, 14) === 0 && u32(header, 18) === 0 && u32(header, 22) === 0;
  if (!(descriptor && localEmpty) && !sizesMatch(header, 14, entry)) throw malformed();
  const nameLength = u16(header, 26);
  const extraLength = u16(header, 28);
  const nameStart = offset + LOCAL_SIZE;
  const dataStart = nameStart + nameLength + extraLength;
  const dataEnd = dataStart + compressedSize;
  if (nameLength !== nameBytes.length || dataEnd > boundary) throw malformed();
  const nameAndExtras = await readView(file, nameStart, dataStart, signal);
  if (!nameBytes.every((byte, index) => byte === nameAndExtras.getUint8(index))) throw malformed();
  checkExtras(nameAndExtras, nameLength, nameAndExtras.byteLength);
  if (descriptor) {
    if (boundary - dataEnd < 12) throw malformed();
    const fields = await readView(file, dataEnd, Math.min(boundary, dataEnd + 16), signal);
    if (!sizesMatch(fields, 0, entry) &&
        !(fields.byteLength === 16 && u32(fields, 0) === DESCRIPTOR && sizesMatch(fields, 4, entry))) {
      throw malformed();
    }
  }
  return file.slice(dataStart, dataEnd);
}

const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let crc = index;
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  return crc;
});

function inflate(blob: Blob, signal?: AbortSignal): ReadableStream<Uint8Array> {
  let decompressor: DecompressionStream;
  try {
    decompressor = new DecompressionStream("deflate-raw");
  } catch {
    throw new Error("This browser cannot open deflated tooth library ZIPs.");
  }
  let offset = 0;
  const source = new ReadableStream<Uint8Array<ArrayBuffer>>({
    async pull(controller) {
      const end = Math.min(blob.size, offset + DEFLATE_CHUNK_BYTES);
      const view = await readView(blob, offset, end, signal);
      offset = end;
      controller.enqueue(new Uint8Array(view.buffer as ArrayBuffer));
      if (offset === blob.size) controller.close();
    },
  });
  return source.pipeThrough(decompressor);
}

async function extract(data: Blob, entry: Entry, signal?: AbortSignal): Promise<File> {
  const stored = entry.method === STORED;
  const stream = stored ? data.stream() : inflate(data, signal);
  const reader = stream.getReader();
  const output = stored ? undefined : new Uint8Array(entry.size);
  let length = 0;
  let crc = 0xffffffff;
  const abort = () => { void reader.cancel(signal?.reason).catch(() => {}); };
  signal?.addEventListener("abort", abort, { once: true });
  try {
    while (true) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      if (length + value.length > entry.size) throw malformed();
      output?.set(value, length);
      length += value.length;
      for (const byte of value) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff]!;
    }
    if (length !== entry.size || ((crc ^ 0xffffffff) >>> 0) !== entry.crc) {
      throw new Error("A tooth library ZIP mesh failed verification.");
    }
    return new File([output ?? data], entry.name);
  } finally {
    signal?.removeEventListener("abort", abort);
    // Cancel the upstream read on an early exit. Releasing the lock allows GC.
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function readDirectory(file: Blob, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (file.size > MAX_ARCHIVE_BYTES) throw new Error("Tooth library ZIPs can be up to 128 MiB.");
  const { count, size, offset } = await findDirectory(file, signal);
  const view = await readView(file, offset, offset + size, signal);
  return { entries: directoryEntries(view, count, offset), offset };
}

/** List mesh paths without reading or inflating any member data. */
export async function listLibraryZipEntries(file: Blob, signal?: AbortSignal): Promise<LibraryZipEntry[]> {
  const { entries } = await readDirectory(file, signal);
  return entries.filter((entry) => entry.mesh).map(({ path, size }) => ({ path, size }));
}

/** List companion XML metadata paths without inflating any member data. */
export async function listLibraryZipMetadata(file: Blob, signal?: AbortSignal): Promise<LibraryZipEntry[]> {
  const { entries } = await readDirectory(file, signal);
  return entries.filter((entry) => entry.metadataXml).map(({ path, size }) => ({ path, size }));
}

/** Read a single small companion XML metadata file from a library ZIP. */
export async function extractLibraryZipText(file: Blob, path: string, signal?: AbortSignal): Promise<string | null> {
  const { entries, offset } = await readDirectory(file, signal);
  const index = entries.findIndex((entry) => entry.metadataXml && entry.path === path);
  if (index === -1) return null;
  const entry = entries[index]!;
  if (entry.size === 0 || entry.size > MAX_METADATA_BYTES) return null;
  if ((entry.flags & ~SUPPORTED_FLAGS) || (entry.method !== STORED && entry.method !== DEFLATED)) return null;
  const data = await compressedData(file, entry, entries[index + 1]?.offset ?? offset, signal);
  const extracted = await extract(data, entry, signal);
  return extracted.text();
}

/** Read selected mesh entries locally without creating any filesystem paths. */
export async function extractLibraryZipEntries(
  file: Blob,
  { paths, signal }: ExtractOptions = {},
): Promise<ExtractedLibraryZipEntry[]> {
  const { entries, offset } = await readDirectory(file, signal);
  const requested = paths && new Set(paths);
  const selected = entries.filter((entry) => entry.mesh && (!requested || requested.has(entry.path)));
  if (requested && selected.length !== requested.size) throw new Error("A selected tooth library ZIP mesh is missing.");
  if (selected.length > MAX_MESHES) throw new Error("Select up to 64 tooth library ZIP meshes.");
  let librarySize = 0;
  for (const { flags, method, size, compressedSize } of selected) {
    if ((flags & ~SUPPORTED_FLAGS) || (method !== STORED && method !== DEFLATED)) {
      throw new Error("A tooth library ZIP mesh uses unsupported compression.");
    }
    if (size === 0 || compressedSize === 0 || (method === STORED && compressedSize !== size)) throw malformed();
    if (size > MAX_MESH_BYTES) throw new Error("A tooth library ZIP mesh exceeds 12 MiB.");
    librarySize += size;
    if (librarySize > MAX_LIBRARY_BYTES) throw new Error("The extracted tooth library ZIP exceeds 96 MiB.");
  }
  const selection = new Set(selected);
  const meshes: ExtractedLibraryZipEntry[] = [];
  for (const [index, entry] of entries.entries()) {
    if (!selection.has(entry)) continue;
    const data = await compressedData(file, entry, entries[index + 1]?.offset ?? offset, signal);
    meshes.push({ path: entry.path, file: await extract(data, entry, signal) });
  }
  signal?.throwIfAborted();
  return meshes;
}

export async function extractLibraryZip(file: Blob, signal?: AbortSignal): Promise<File[]> {
  const entries = await extractLibraryZipEntries(file, { signal });
  return entries.map((entry) => entry.file);
}
