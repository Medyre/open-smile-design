/**
 * The work of one sitting lives in this page's memory and nowhere else: the
 * case, design and library stores keep their usual IndexedDB code, but on an
 * in-memory IndexedDB. Nothing is written into the browser. The user keeps the
 * work as one file on the computer (`.smiledesign`, a ZIP) and opens it again.
 */
import { IDBDatabase as MemoryDatabase, IDBFactory as MemoryFactory } from "fake-indexeddb";
import { createZipBlob, readZip, type ZipWriteEntry } from "../export/zipArchive";

export const WORK_FILE_EXTENSION = ".smiledesign";
export const WORK_FILE_ACCEPT = ".smiledesign,.zip,application/zip";
const SCHEMA = "open-smile-design/1";
const MANIFEST = "open-smile-design.json";

let factory = new MemoryFactory() as unknown as IDBFactory;
let generation = 0;
let changed = false;
let fileHandle: FileSystemFileHandle | null = null;
const listeners = new Set<() => void>();
const notify = () => { for (const listener of listeners) listener(); };

// A write transaction is a change the user may want to keep; one that only keeps how the work is looked at (what is
// shown, the tooth chosen) is not: it goes into the file when the work is saved, but asks nothing on its own.
let viewOnly = 0;
const transaction = MemoryDatabase.prototype.transaction;
MemoryDatabase.prototype.transaction = function (this: IDBDatabase, ...args: Parameters<typeof transaction>) {
  if (args[1] === "readwrite" && !changed && !viewOnly) { changed = true; queueMicrotask(notify); }
  return transaction.apply(this, args);
};
/** Runs `start`, whose transactions (opened synchronously within it) keep only the view, not the work. */
export function asViewOnly<T>(start: () => T): T {
  viewOnly++;
  try { return start(); } finally { viewOnly--; }
}

/** The storage every repository opens; replaced as a whole when a file is opened. */
export function workStorage(): IDBFactory { return factory; }
/** Changes each time the work is replaced, so the screen remounts on the new stores. */
export function workGeneration(): number { return generation; }
/** True after any change since the work was last saved or opened. */
export function hasUnsavedWork(): boolean { return changed; }
export function onWorkChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

type Binary =
  | { readonly $file: string; readonly kind: "ArrayBuffer" }
  | { readonly $file: string; readonly kind: "Uint8Array" | "Float32Array" | "Float64Array" | "Uint32Array" | "Int32Array" | "Uint16Array" }
  | { readonly $file: string; readonly kind: "Blob"; readonly type: string; readonly name?: string; readonly lastModified?: number };
type StoreDump = {
  readonly name: string;
  readonly keyPath: string | string[] | null;
  readonly autoIncrement: boolean;
  readonly indexes: readonly { name: string; keyPath: string | string[]; unique: boolean; multiEntry: boolean }[];
  readonly records: readonly { key: unknown; value: unknown }[];
};
type DatabaseDump = { readonly name: string; readonly version: number; readonly stores: readonly StoreDump[] };
type Manifest = { readonly schema: typeof SCHEMA; readonly savedAt: string; readonly databases: readonly DatabaseDump[] };

const TYPED = { Uint8Array, Float32Array, Float64Array, Uint32Array, Int32Array, Uint16Array } as const;

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
}

function open(storage: IDBFactory, name: string, version?: number, upgrade?: (db: IDBDatabase) => void): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = storage.open(name, version);
    req.onupgradeneeded = () => upgrade?.(req.result);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function encode(value: unknown, files: ZipWriteEntry[]): Promise<unknown> {
  const file = (data: Uint8Array, name?: string) => {
    const path = `files/${files.length + 1}${name ? "-" + name.replace(/[^\w.-]+/g, "_").slice(0, 80) : ""}`;
    files.push({ path, data });
    return path;
  };
  if (value instanceof ArrayBuffer) return { $file: file(new Uint8Array(value)), kind: "ArrayBuffer" } satisfies Binary;
  if (ArrayBuffer.isView(value)) {
    const kind = value.constructor.name as keyof typeof TYPED;
    if (!(kind in TYPED)) throw new Error(`Cannot save ${kind}.`);
    return { $file: file(new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) as ArrayBuffer)), kind } satisfies Binary;
  }
  if (value instanceof Blob) {
    const name = value instanceof File ? value.name : undefined;
    return { $file: file(new Uint8Array(await value.arrayBuffer()), name), kind: "Blob", type: value.type, name,
      lastModified: value instanceof File ? value.lastModified : undefined } satisfies Binary;
  }
  if (Array.isArray(value)) return Promise.all(value.map(item => encode(item, files)));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) out[key] = await encode(item, files);
    return out;
  }
  return value;
}

function decode(value: unknown, files: Map<string, Uint8Array<ArrayBuffer>>): unknown {
  if (Array.isArray(value)) return value.map(item => decode(item, files));
  if (value && typeof value === "object") {
    const binary = value as Partial<Binary> & Record<string, unknown>;
    if (typeof binary.$file === "string") {
      const bytes = files.get(binary.$file);
      if (!bytes) throw new Error("The file is incomplete: a saved photo or scan is missing.");
      if (binary.kind === "ArrayBuffer") return bytes.slice().buffer;
      if (binary.kind === "Blob") {
        return binary.name !== undefined
          ? new File([bytes], binary.name, { type: binary.type, lastModified: binary.lastModified })
          : new Blob([bytes], { type: binary.type });
      }
      const Typed = TYPED[binary.kind as keyof typeof TYPED];
      if (!Typed) throw new Error("The file holds data this version cannot read.");
      const copy = bytes.slice().buffer;
      return new Typed(copy, 0, copy.byteLength / Typed.BYTES_PER_ELEMENT);
    }
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) out[key] = decode(item, files);
    return out;
  }
  return value;
}

async function dump(): Promise<{ manifest: Manifest; files: ZipWriteEntry[] }> {
  const files: ZipWriteEntry[] = [];
  const databases: DatabaseDump[] = [];
  for (const info of await factory.databases()) {
    if (!info.name) continue;
    const db = await open(factory, info.name);
    try {
      const stores: StoreDump[] = [];
      for (const name of Array.from(db.objectStoreNames)) {
        const store = db.transaction(name, "readonly").objectStore(name);
        const [keys, values] = await Promise.all([request(store.getAllKeys()), request(store.getAll())]);
        const records = [];
        for (let i = 0; i < keys.length; i++) records.push({ key: keys[i], value: await encode(values[i], files) });
        const indexes = Array.from(store.indexNames).map(index => {
          const item = store.index(index);
          return { name: index, keyPath: item.keyPath, unique: item.unique, multiEntry: item.multiEntry };
        });
        stores.push({ name, keyPath: store.keyPath, autoIncrement: store.autoIncrement, indexes, records });
      }
      databases.push({ name: info.name, version: db.version, stores });
    } finally { db.close(); }
  }
  return { manifest: { schema: SCHEMA, savedAt: new Date().toISOString(), databases }, files };
}

async function workFileBlob(): Promise<Blob> {
  const { manifest, files } = await dump();
  return createZipBlob([{ path: MANIFEST, data: JSON.stringify(manifest) }, ...files]);
}

/** A name for the file: the most recently changed case, else the tool's name. */
async function suggestedName(): Promise<string> {
  const info = (await factory.databases()).find(item => item.name === "smile-design-cases");
  let name = "Smile design";
  if (info?.name) {
    const db = await open(factory, info.name);
    try {
      if (db.objectStoreNames.contains("cases")) {
        const cases = await request(db.transaction("cases", "readonly").objectStore("cases").getAll()) as { name: string; updatedAt: number }[];
        const latest = cases.sort((a, b) => b.updatedAt - a.updatedAt)[0];
        if (latest?.name) name = latest.name;
      }
    } finally { db.close(); }
  }
  return name.replace(/[\\/:*?"<>|]+/g, " ").trim() + WORK_FILE_EXTENSION;
}

type SavePicker = (options: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<FileSystemFileHandle>;

/** Saves the work to a file on the computer: into the same file again where the browser allows it, else as a download. */
export async function saveWork(): Promise<"saved" | "cancelled"> {
  const blob = await workFileBlob();
  const name = await suggestedName();
  const picker = (globalThis as { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
  if (picker) {
    try {
      fileHandle ??= await picker({ suggestedName: name, types: [{ description: "Open Smile Design", accept: { "application/zip": [WORK_FILE_EXTENSION] } }] });
      const writable = await fileHandle.createWritable();
      await writable.write(blob);
      await writable.close();
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return "cancelled";
      throw cause;
    }
  } else {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
  changed = false;
  notify();
  return "saved";
}

/** Replaces the work of this sitting with a saved file. */
export async function openWork(file: Blob, handle: FileSystemFileHandle | null = null): Promise<void> {
  const entries = await readZip(file);
  const raw = entries.get(MANIFEST);
  if (!raw) throw new Error("This is not an Open Smile Design file.");
  const manifest = JSON.parse(new TextDecoder().decode(raw)) as Manifest;
  if (manifest.schema !== SCHEMA) throw new Error("This file was saved by a newer version. Update the page and open it again.");
  const next = new MemoryFactory() as unknown as IDBFactory;
  for (const saved of manifest.databases) {
    const db = await open(next, saved.name, saved.version, created => {
      for (const store of saved.stores) {
        const made = created.createObjectStore(store.name, { keyPath: store.keyPath, autoIncrement: store.autoIncrement });
        for (const index of store.indexes) made.createIndex(index.name, index.keyPath, { unique: index.unique, multiEntry: index.multiEntry });
      }
    });
    try {
      for (const store of saved.stores) {
        if (!store.records.length) continue;
        const tx = db.transaction(store.name, "readwrite");
        const target = tx.objectStore(store.name);
        for (const record of store.records) {
          const value = decode(record.value, entries);
          if (store.keyPath === null) target.put(value, record.key as IDBValidKey); else target.put(value);
        }
        await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); });
      }
    } finally { db.close(); }
  }
  // Show the opened file's latest case unless the address already names one of its cases.
  const latest = await latestCaseIn(next);
  const url = new URL(location.href);
  const named = url.hash.match(/^#case\/([a-z\d-]+)$/i)?.[1];
  if (latest && (!url.hash || (named && !(await caseIds(next)).includes(named)))) {
    url.hash = "case/" + latest;
    history.replaceState(null, "", url);
  }
  factory = next;
  fileHandle = handle;
  generation += 1;
  changed = false;
  opened = true;
  notify();
}

let opened = false;
/** True once after a saved file was opened: the screen that mounts on it goes on to the design that was saved. */
export function takeOpenedFile(): boolean {
  const was = opened;
  opened = false;
  return was;
}

async function cases(storage: IDBFactory): Promise<{ id: string; updatedAt: number }[]> {
  const info = (await storage.databases()).find(item => item.name === "smile-design-cases");
  if (!info?.name) return [];
  const db = await open(storage, info.name);
  try {
    if (!db.objectStoreNames.contains("cases")) return [];
    return await request(db.transaction("cases", "readonly").objectStore("cases").getAll()) as { id: string; updatedAt: number }[];
  } finally { db.close(); }
}
const caseIds = async (storage: IDBFactory) => (await cases(storage)).map(item => item.id);
/** The most recently changed case of a work. */
async function latestCaseIn(storage: IDBFactory): Promise<string | null> {
  return (await cases(storage)).sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id ?? null;
}
