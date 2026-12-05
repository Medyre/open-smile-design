import { loadScanLocally } from "../app/scanLoader";
import { workStorage } from "./workSession";
import { readPhoto } from "../app/photo";
import type { CaseRecordAlignment } from "./recordAlignment";
import { checkOriginalSize } from "./photo";
import { randomId } from "../core/uuid";

export type CaseAssetRole = "portrait" | "retracted" | "photo" | "face-scan" | "upper-scan" | "lower-scan";
export type CaseAsset = {
  readonly id: string;
  readonly role: CaseAssetRole;
  readonly name: string;
  readonly type: string;
  readonly size: number;
  readonly addedAt: number;
  readonly lastModified: number;
  readonly thumbnail?: string;
};
type RemovedCaseAsset = {
  readonly asset: CaseAsset;
  readonly designId?: string;
  readonly designEvidence?: string;
  readonly registrations: readonly CaseRecordAlignment[];
};

export type CasePhotoMarks = NonNullable<import("../core/view").ViewPlan["landmarks"]>;
export type LocalCase = {
  readonly photoMarks?: Readonly<Record<string, CasePhotoMarks>>;
  readonly id: string;
  readonly name: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly assets: readonly CaseAsset[];
  readonly designs: Readonly<Record<string, string>>;
  readonly removed?: readonly RemovedCaseAsset[];
  readonly registrations: readonly CaseRecordAlignment[];
  readonly designEvidence?: Readonly<Record<string, string>>;
};

export function isCasePhoto(role: CaseAssetRole) {
  return role === "portrait" || role === "retracted" || role === "photo";
}

export type CaseWorkspaceRepository = {
  list(): Promise<LocalCase[]>;
  get(id: string): Promise<LocalCase | null>;
  create(name?: string): Promise<LocalCase>;
  rename(id: string, name: string): Promise<LocalCase>;
  addFiles(id: string, role: CaseAssetRole, files: readonly File[]): Promise<LocalCase>;
  removeAsset(id: string, assetId: string): Promise<LocalCase>;
  /** A photograph the program put in the wrong slot, moved by hand; what was made from it in its old role goes. */
  setPhotoRole(id: string, assetId: string, role: "portrait" | "retracted"): Promise<LocalCase>;
  replaceFile(id: string, assetId: string, file: File): Promise<LocalCase>;
  restoreAsset(id: string, assetId: string): Promise<LocalCase>;
  readFile(id: string, assetId: string): Promise<File>;
  bindDesign(id: string, assetId: string, draftId: string, evidenceKey?: string, expectedDraftId?: string | null): Promise<LocalCase>;
  savePhotoMarks(id: string, assetId: string, marks: CasePhotoMarks): Promise<LocalCase>;
  saveAlignment(id: string, alignment: CaseRecordAlignment): Promise<LocalCase>;
  close(): void;
};

const CASES = "cases";
const ORIGINALS = "originals";

function storedName(value: string) {
  const name = value.trim();
  if (!name || name.length > 120) throw new Error("Enter a project name of 1 to 120 characters.");
  return name;
}

async function prepareAsset(role: CaseAssetRole, file: File): Promise<CaseAsset> {
  let thumbnail: string | undefined;
  let type = file.type;
  if (isCasePhoto(role)) {
    checkOriginalSize(file);
    const photo = await readPhoto(file);
    try {
      const image = new Image();
      image.src = photo.url;
      await image.decode();
      const scale = Math.min(1, 224 / Math.max(photo.widthPx, photo.heightPx));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(photo.widthPx * scale));
      canvas.height = Math.max(1, Math.round(photo.heightPx * scale));
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        thumbnail = canvas.toDataURL("image/webp", 0.75);
      }
      type = photo.source.mediaType;
    } finally {
      URL.revokeObjectURL(photo.url);
    }
  } else {
    // The worker checks the same geometry and size limits as the scan viewer.
    // Its jaw field applies to dental scenes only; a face remains a face record here.
    await loadScanLocally(file, role === "lower-scan" ? "lower" : "upper", new AbortController().signal);
  }
  return { id: randomId(), role, name: file.name, type, size: file.size, lastModified: file.lastModified, addedAt: Date.now(), thumbnail };
}

function requireAsset(record: LocalCase, assetId: string) {
  const asset = record.assets.find(item => item.id === assetId);
  if (!asset) throw new Error("This file is no longer in the project.");
  return asset;
}

function detach(record: LocalCase, asset: CaseAsset): LocalCase {
  const designs = { ...record.designs };
  delete designs[asset.id];
  const designEvidence = { ...record.designEvidence };
  delete designEvidence[asset.id];
  const archived = { asset, designId: record.designs[asset.id], designEvidence: record.designEvidence?.[asset.id],
    registrations: record.registrations.filter(item => item.referenceId === asset.id || item.movingId === asset.id) };
  return {
    ...record, designs, designEvidence, removed: [...(record.removed ?? []), archived],
    assets: record.assets.filter(item => item.id !== asset.id),
    registrations: record.registrations.filter(item => item.referenceId !== asset.id && item.movingId !== asset.id),
  };
}

export async function openCaseWorkspace(databaseName = "smile-design-cases"): Promise<CaseWorkspaceRepository> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = workStorage().open(databaseName, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(CASES, { keyPath: "id" });
      req.result.createObjectStore(ORIGINALS);
    };
    let blocked = false;
    req.onblocked = () => { blocked = true; reject(new Error("Close the other Open Smile Design tab to open the projects.")); };
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      if (blocked) { req.result.close(); return; }
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
  });

  function transaction<T>(stores: string[], mode: IDBTransactionMode, run: (tx: IDBTransaction, done: (value: T) => void, fail: (error: unknown) => void) => void) {
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      let value: T;
      let error: unknown;
      tx.oncomplete = () => resolve(value);
      tx.onabort = () => {
        const cause = error ?? tx.error;
        reject(cause instanceof DOMException && cause.name === "QuotaExceededError"
          ? new Error("Browser storage is full. Free space and add the file again.") : cause);
      };
      const fail = (cause: unknown) => { error = cause; tx.abort(); };
      try { run(tx, result => { value = result; }, fail); } catch (cause) { fail(cause); }
    });
  }

  function change(id: string, edit: (record: LocalCase, tx: IDBTransaction) => LocalCase, originals = false) {
    return transaction<LocalCase>(originals ? [CASES, ORIGINALS] : [CASES], "readwrite", (tx, done, fail) => {
      const store = tx.objectStore(CASES);
      const request = store.get(id);
      request.onsuccess = () => {
        try {
          if (!request.result) throw new Error("This project is no longer open.");
          const next = { ...edit(request.result, tx), updatedAt: Date.now() };
          store.put(next);
          done(next);
        } catch (cause) { fail(cause); }
      };
    });
  }

  const get = (id: string) => transaction<LocalCase | null>([CASES], "readonly", (tx, done) => {
    const req = tx.objectStore(CASES).get(id);
    req.onsuccess = () => done(req.result ?? null);
  });

  async function storeAsset(id: string, role: CaseAssetRole, file: File, replaceId?: string) {
    const asset = await prepareAsset(role, file);
    // ArrayBuffers also round-trip in WebKit profiles that cannot persist file-backed Blobs.
    const bytes = await file.arrayBuffer();
    return change(id, (record, tx) => {
      const originals = tx.objectStore(ORIGINALS);
      const replacing = replaceId ? requireAsset(record, replaceId) : null;
      const next = replacing ? detach(record, replacing) : record;
      originals.add(bytes, asset.id);
      return { ...next, assets: [...next.assets, asset] };
    }, true);
  }

  return {
    list: () => transaction<LocalCase[]>([CASES], "readonly", (tx, done) => {
      const req = tx.objectStore(CASES).getAll();
      req.onsuccess = () => done((req.result as LocalCase[]).sort((a, b) => b.updatedAt - a.updatedAt));
    }),
    get,
    create: (name?: string) => transaction<LocalCase>([CASES], "readwrite", (tx, done, fail) => {
      const store = tx.objectStore(CASES);
      const request = store.count();
      request.onsuccess = () => {
        try {
          const now = Date.now();
          const record: LocalCase = { id: randomId(), name: storedName(name ?? `Project ${request.result + 1}`), assets: [], designs: {}, registrations: [], createdAt: now, updatedAt: now };
          store.add(record);
          done(record);
        } catch (cause) { fail(cause); }
      };
    }),
    rename: (id, name) => change(id, record => ({ ...record, name: storedName(name) })),
    async addFiles(id, role, files) {
      // Commit one validated original at a time to bound memory for multi-file intake.
      // A bad later file cannot roll back an earlier successfully imported record.
      let result = await get(id);
      if (!result) throw new Error("This project is no longer open.");
      for (const file of files) {
        try { result = await storeAsset(id, role, file); }
        catch (cause) {
          const message = cause instanceof Error ? cause.message : "This file could not be added.";
          throw new Error(`${file.name}: ${message}`);
        }
      }
      return result;
    },
    removeAsset: (id, assetId) => change(id, record => detach(record, requireAsset(record, assetId))),
    setPhotoRole: (id, assetId, role) => change(id, record => {
      const asset = requireAsset(record, assetId);
      if (asset.role !== "portrait" && asset.role !== "retracted") throw new Error("Only a face or retracted photo can change its place.");
      if (asset.role === role) return record;
      const designs = { ...record.designs };
      delete designs[assetId];
      const designEvidence = { ...record.designEvidence };
      delete designEvidence[assetId];
      return {
        ...record, designs, designEvidence,
        assets: record.assets.map(item => item.id === assetId ? { ...item, role } : item),
        registrations: record.registrations.filter(item => item.referenceId !== assetId && item.movingId !== assetId),
      };
    }),
    restoreAsset: (id, assetId) => change(id, record => {
      const removed = record.removed ?? [];
      const item = removed.find(row => row.asset.id === assetId);
      if (!item) throw new Error("The removed file is no longer there.");
      const assets = [...record.assets, item.asset];
      const ids = new Set(assets.map(asset => asset.id));
      // Recover landmarks only once both original records are present again.
      const registrations = item.registrations.filter(pair => ids.has(pair.movingId) && ids.has(pair.referenceId));
      const retained = removed.filter(row => row !== item).map(row => {
        const parked = item.registrations.filter(pair => row.asset.id === pair.referenceId || row.asset.id === pair.movingId);
        return parked.length ? { ...row, registrations: [...row.registrations, ...parked] } : row;
      });
      return {
        ...record, assets, removed: retained, registrations: [...record.registrations, ...registrations],
        designs: item.designId ? { ...record.designs, [assetId]: item.designId } : record.designs,
        designEvidence: item.designEvidence ? { ...record.designEvidence, [assetId]: item.designEvidence } : record.designEvidence,
      };
    }),
    async replaceFile(id, assetId, file) {
      const record = await get(id);
      if (!record) throw new Error("This project is no longer open.");
      return storeAsset(id, requireAsset(record, assetId).role, file, assetId);
    },
    readFile: (id, assetId) => transaction<File>([CASES, ORIGINALS], "readonly", (tx, done, fail) => {
      const req = tx.objectStore(CASES).get(id);
      req.onsuccess = () => {
        try {
          if (!req.result) throw new Error("This project is no longer open.");
          const asset = requireAsset(req.result, assetId);
          const bytes = tx.objectStore(ORIGINALS).get(assetId);
          bytes.onsuccess = () => {
            if (!(bytes.result instanceof ArrayBuffer) || bytes.result.byteLength !== asset.size) {
              fail(new Error("The original file could not be read from this browser.")); return;
            }
            done(new File([bytes.result], asset.name, { type: asset.type, lastModified: asset.lastModified }));
          };
        } catch (cause) { fail(cause); }
      };
    }),
    bindDesign: (id, assetId, draftId, evidenceKey, expectedDraftId) => change(id, record => {
      if (!isCasePhoto(requireAsset(record, assetId).role)) throw new Error("Choose a photo for this design.");
      if (expectedDraftId !== undefined && (record.designs[assetId] ?? null) !== expectedDraftId) {
        throw new Error("A newer design was saved for this photo. Open the project files again.");
      }
      const designEvidence = { ...record.designEvidence };
      if (evidenceKey !== undefined) designEvidence[assetId] = evidenceKey;
      else delete designEvidence[assetId];
      return { ...record, designs: { ...record.designs, [assetId]: draftId }, designEvidence };
    }),
    savePhotoMarks: (id, assetId, marks) => change(id, record => {
      if (!isCasePhoto(requireAsset(record, assetId).role)) throw new Error("Select a photo for these observations.");
      if (marks.some(m => m.origin !== "hand" || !Number.isFinite(m.point.x) || !Number.isFinite(m.point.y))) {
        throw new Error("The photo observations contain an invalid point.");
      }
      return { ...record, photoMarks: { ...record.photoMarks, [assetId]: marks } };
    }),
    saveAlignment: (id, alignment) => change(id, record => {
      if (alignment.referenceId === alignment.movingId) throw new Error("Choose two different photos.");
      requireAsset(record, alignment.referenceId);
      requireAsset(record, alignment.movingId);
      const pair = new Set([alignment.referenceId, alignment.movingId]);
      return { ...record, registrations: [...record.registrations.filter(item => !pair.has(item.movingId) || !pair.has(item.referenceId)
        || (item.kind === "photo" && alignment.kind === "photo" && (item.jaw ?? "upper") !== (alignment.jaw ?? "upper"))), alignment] };
    }),
    close: () => db.close(),
  };
}
