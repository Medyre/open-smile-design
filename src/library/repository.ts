import type { Fdi } from "../core/fdi";
import { workStorage } from "../project/workSession";
import type { CrownFormRecord } from "../teeth";
import { applyUserCrownFormRecord, isUserCrownFormId, readStoredUserCrown, validatePreparedCrowns } from "./crown";
import type {
  PreparedUserCrown,
  StoredUserCrown,
  UserCrownForm,
  UserCrownQuality,
  UserCrownRecord,
  UserLibrary,
} from "./types";
import { randomId } from "../core/uuid";

const DATABASE = "smile-design-user-library";
const LIBRARIES = "libraries";
const CROWNS = "crowns";
const ORIGINALS = "originals";
const LIBRARY_ID = /^user-library-[a-f0-9-]{36}$/;
const SHA256 = /^[a-f0-9]{64}$/;

export type UserLibraryRepository = {
  readonly list: () => Promise<readonly UserLibrary[]>;
  readonly get: (id: string) => Promise<UserLibrary | null>;
  readonly create: (name: string, crowns: readonly PreparedUserCrown[]) => Promise<UserLibrary>;
  readonly replace: (id: string, name: string, crowns: readonly PreparedUserCrown[]) => Promise<UserLibrary>;
  readonly remove: (id: string) => Promise<void>;
  readonly listCrownIds: () => Promise<readonly string[]>;
  readonly getCrown: (id: string) => Promise<StoredUserCrown | null>;
  readonly resolveUserCrownForm: (
    fdi: Fdi, reference: CrownFormRecord, quality?: UserCrownQuality, signal?: AbortSignal,
  ) => Promise<UserCrownForm | null>;
  readonly close: () => void;
};

function openDatabase(name: string, storage?: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!storage) {
      reject(new Error("Local crown library storage is unavailable in this browser."));
      return;
    }
    const request = storage.open(name, 1);
    let blocked = false;
    request.onupgradeneeded = () => {
      request.result.createObjectStore(LIBRARIES, { keyPath: "id" });
      request.result.createObjectStore(CROWNS, { keyPath: "id" });
      request.result.createObjectStore(ORIGINALS);
    };
    request.onblocked = () => {
      blocked = true;
      reject(new Error("Close the other Smile design tab to open local crown library storage."));
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      if (blocked) db.close();
      else resolve(db);
    };
  });
}

function libraryName(value: string): string {
  const name = value.trim();
  if (name.length === 0 || name.length > 120) throw new Error("Enter a library name of 1–120 characters.");
  return name;
}

function transact<T>(
  db: IDBDatabase,
  stores: string[],
  mode: IDBTransactionMode,
  run: (tx: IDBTransaction, complete: (value: T) => void, abort: (error: Error) => void) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    let result: T;
    let failure: Error | undefined;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure ?? tx.error ?? new Error("Local crown library storage was interrupted."));
    const abort = (error: Error) => {
      failure = error;
      tx.abort();
    };
    try {
      run(tx, (value) => { result = value; }, abort);
    } catch (error) {
      reject(error);
      tx.abort();
    }
  });
}

type StoredBytes = { readonly bytes: ArrayBuffer; readonly type: string };

async function blobToStored(blob: Blob): Promise<StoredBytes> {
  return { bytes: await blob.arrayBuffer(), type: blob.type };
}

function storedToBlob(value: unknown): Blob | undefined {
  if (value instanceof Blob) return value;
  if (value && typeof value === "object" && "bytes" in value) {
    const record = value as { bytes?: unknown; type?: unknown };
    if (record.bytes instanceof ArrayBuffer || ArrayBuffer.isView(record.bytes)) {
      const part = record.bytes instanceof ArrayBuffer
        ? record.bytes
        : new Uint8Array(record.bytes.buffer, record.bytes.byteOffset, record.bytes.byteLength).slice();
      return new Blob([part], { type: typeof record.type === "string" ? record.type : "" });
    }
  }
  return undefined;
}

function addOnce(store: IDBObjectStore, key: string, add: () => void) {
  const request = store.getKey(key);
  request.onsuccess = () => { if (request.result === undefined) add(); };
}

/** Original files and immutable tooth mappings survive edits to a library's active catalog. */
export async function openUserLibrary(
  databaseName = DATABASE,
  storage: IDBFactory | undefined = workStorage(),
): Promise<UserLibraryRepository> {
  const db = await openDatabase(databaseName, storage);

  async function save(name: string, crowns: readonly PreparedUserCrown[], replaceId?: string): Promise<UserLibrary> {
    if (replaceId !== undefined && !LIBRARY_ID.test(replaceId)) throw new Error("Invalid local library identifier.");
    const records = validatePreparedCrowns(crowns);
    const library: UserLibrary = {
      id: replaceId ?? `user-library-${randomId()}`,
      name: libraryName(name),
      updatedAt: Date.now(),
      crowns: records,
    };
    const serializedOriginals = new Map<string, StoredBytes>();
    for (let i = 0; i < records.length; i++) {
      const hash = records[i]!.sha256;
      if (!serializedOriginals.has(hash)) {
        serializedOriginals.set(hash, await blobToStored(crowns[i]!.original));
      }
    }
    return transact(db, [LIBRARIES, CROWNS, ORIGINALS], "readwrite", (tx, complete, abort) => {
      const libraries = tx.objectStore(LIBRARIES);
      const saveEntries = () => {
        const originals = tx.objectStore(ORIGINALS);
        const mappings = tx.objectStore(CROWNS);
        const seenHashes = new Set<string>();
        records.forEach((record) => {
          if (!seenHashes.has(record.sha256)) {
            seenHashes.add(record.sha256);
            const stored = serializedOriginals.get(record.sha256)!;
            addOnce(originals, record.sha256, () => originals.add(stored, record.sha256));
          }
          addOnce(mappings, record.id, () => mappings.add(record));
        });
        if (replaceId === undefined) libraries.add(library);
        else libraries.put(library);
        complete(library);
      };

      if (replaceId === undefined) {
        saveEntries();
      } else {
        const existing = libraries.getKey(replaceId);
        existing.onsuccess = () => {
          if (existing.result === undefined) abort(new Error("The local crown library could not be found."));
          else saveEntries();
        };
      }
    });
  }

  async function getCrown(id: string): Promise<StoredUserCrown | null> {
    if (!isUserCrownFormId(id)) return null;
    return transact(db, [CROWNS, ORIGINALS], "readonly", (tx, complete, abort) => {
      const found = tx.objectStore(CROWNS).get(id);
      found.onsuccess = () => {
        const record = found.result as UserCrownRecord | undefined;
        if (record === undefined) {
          complete(null);
          return;
        }
        if (record.id !== id || !SHA256.test(record.sha256)) {
          abort(new Error("The saved crown mapping is invalid."));
          return;
        }
        const raw = tx.objectStore(ORIGINALS).get(record.sha256);
        raw.onsuccess = () => {
          const original = storedToBlob(raw.result);
          if (!original) {
            abort(new Error("The original crown file is missing from local storage."));
            return;
          }
          complete({ record, original });
        };
      };
    });
  }

  return {
    list: () => transact(db, [LIBRARIES], "readonly", (tx, complete) => {
      const record = tx.objectStore(LIBRARIES).getAll();
      record.onsuccess = () => complete((record.result as UserLibrary[])
        .sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name)));
    }),
    get: (id) => LIBRARY_ID.test(id) ? transact(db, [LIBRARIES], "readonly", (tx, complete) => {
      const record = tx.objectStore(LIBRARIES).get(id);
      record.onsuccess = () => complete((record.result as UserLibrary | undefined) ?? null);
    }) : Promise.resolve(null),
    create: (name, crowns) => save(name, crowns),
    replace: (id, name, crowns) => save(name, crowns, id),
    remove: (id) => LIBRARY_ID.test(id)
      ? transact<void>(db, [LIBRARIES], "readwrite", (tx, complete) => {
        // Keep immutable crown mappings and originals intact so saved designs still reopen.
        tx.objectStore(LIBRARIES).delete(id);
        complete(undefined);
      })
      : Promise.resolve(),
    listCrownIds: () => transact(db, [CROWNS], "readonly", (tx, complete) => {
      const keys = tx.objectStore(CROWNS).getAllKeys();
      keys.onsuccess = () => complete(keys.result.filter(isUserCrownFormId));
    }),
    getCrown,
    resolveUserCrownForm: async (fdi, ref, quality = "preview", signal) => {
      if (ref.version !== 1) return null;
      signal?.throwIfAborted();
      const saved = await getCrown(ref.id);
      if (!saved || saved.record.fdi !== fdi) return null;
      const base = await readStoredUserCrown(saved, quality, signal);
      return applyUserCrownFormRecord(base, ref);
    },
    close: () => db.close(),
  };
}
