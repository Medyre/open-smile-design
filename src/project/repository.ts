import { loadSmilePlan, saveSmilePlan, type SmilePlan } from "../core/plan";
import { asViewOnly, workStorage } from "./workSession";
import { checkProjectDocument, restoreProjectHistory, restoreProjectRegistration, restoreProjectWaxupRegistration } from "./document";
import { checkOriginalSize, decodeProjectPhoto, type ProjectPhoto } from "./photo";
import { checkMatchBounds, checkScanSize, decodeProjectScan, type ProjectScan } from "./scan";
import { randomId } from "../core/uuid";

const DATABASE = "smile-design-projects";
const LIST = "projects";
const PLANS = "plans";
const PHOTOS = "photos";
const SCANS = "scans";
const WAXUPS = "waxups";
const SETTINGS = "settings";
const PROJECT_STORES = [LIST, PLANS, PHOTOS, SCANS, WAXUPS, SETTINGS];
const ACTIVE = "active-draft";
const SESSION_STATE = "session-state";
const MAX_PLAN_LENGTH = 24 * 1024 * 1024;
const MAX_NAME_LENGTH = 120;
const DRAFT_ID = /^draft:[a-z0-9-]{1,64}$/;
const SHA256 = /^[a-f0-9]{64}$/;

export type SessionViewState = {
  readonly display?: {
    readonly lines: boolean;
    readonly teeth: boolean;
    readonly after: boolean;
    readonly split: number | null;
    readonly monochrome?: boolean;
    readonly mirror?: boolean;
  };
  readonly showScan?: boolean;
  readonly selectedTooth?: number | null;
  /** How a tooth is shaped by hand in the Teeth stage. */
  readonly toothWay?: "outline" | "points";
};

export type ProjectSummary = {
  readonly id: string;
  readonly kind: "design" | "draft";
  readonly name: string;
  readonly photoName: string;
  readonly updatedAt: number;
};

export type StoredProject = ProjectSummary & {
  readonly plan: SmilePlan;
  readonly original: Blob;
  readonly originalScan?: Blob;
  readonly originalOpposingScan?: Blob;
  readonly originalWaxup?: Blob;
};

type ProjectRow = ProjectSummary & {
  readonly photoHash: string;
  readonly scanHash?: string;
  readonly opposingScanHash?: string;
  readonly waxupHash?: string;
};
type DraftSlot = { readonly id?: string; readonly name?: string };

export type ProjectRepository = {
  readonly listDesigns: () => Promise<readonly ProjectSummary[]>;
  readonly loadDesign: (id: string) => Promise<StoredProject | null>;
  readonly loadDraft: () => Promise<StoredProject | null>;
  readonly saveDraft: (
    plan: SmilePlan, photo: ProjectPhoto, draft?: DraftSlot, scan?: ProjectScan | null, waxup?: ProjectScan | null, opposingScan?: ProjectScan | null,
  ) => Promise<ProjectSummary>;
  readonly saveDesign: (
    name: string, plan: SmilePlan, photo: ProjectPhoto, scan?: ProjectScan | null, waxup?: ProjectScan | null, opposingScan?: ProjectScan | null,
  ) => Promise<ProjectSummary>;
  readonly duplicateDesign: (id: string, name: string) => Promise<ProjectSummary>;
  readonly renameDesign: (id: string, name: string) => Promise<ProjectSummary>;
  readonly deleteDesign: (id: string) => Promise<void>;
  /** The way the work was looked at; with a draft id, that design's own (a project's design), otherwise the last one. */
  readonly saveSessionState: (state: SessionViewState, draftId?: string) => Promise<void>;
  readonly loadSessionState: (draftId?: string) => Promise<SessionViewState | null>;
  readonly close: () => void;
};

export const newProjectDraftId = (): string => `draft:${randomId()}`;

function projectName(value: string): string {
  const name = value.trim();
  if (name.length === 0 || name.length > MAX_NAME_LENGTH) throw new Error("Enter a project name of 1 to 120 characters.");
  return name;
}

function toSummary({ id, kind, name, photoName, updatedAt }: ProjectRow): ProjectSummary {
  return { id, kind, name, photoName, updatedAt };
}

/** Resolve after the transaction has committed, including quota and abort errors. */
function transact<T>(
  db: IDBDatabase,
  stores: readonly string[],
  mode: IDBTransactionMode,
  run: (tx: IDBTransaction, setResult: (value: T) => void) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores as string[], mode);
    let result: T;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error ?? new Error("Local project storage was interrupted."));
    try {
      run(tx, (value) => { result = value; });
    } catch (error) {
      reject(error);
      tx.abort();
    }
  });
}

function openDatabase(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = workStorage().open(name, 3);
    let blocked = false;
    request.onupgradeneeded = ({ oldVersion }) => {
      const db = request.result;
      if (oldVersion === 0) {
        db.createObjectStore(LIST, { keyPath: "id" });
        db.createObjectStore(PLANS);
        db.createObjectStore(PHOTOS);
        db.createObjectStore(SETTINGS);
      }
      if (oldVersion < 2) db.createObjectStore(SCANS);
      db.createObjectStore(WAXUPS);
    };
    request.onblocked = () => {
      blocked = true;
      reject(new Error("Close the other Smile design tab to open local project storage."));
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

type ReadResult = {
  readonly row: ProjectRow;
  readonly json?: unknown;
  readonly original?: unknown;
  readonly originalScan?: unknown;
  readonly originalOpposingScan?: unknown;
  readonly originalWaxup?: unknown;
};

type StoredBytes = {
  readonly bytes: ArrayBuffer;
  readonly type: string;
};

async function blobToStored(blob: Blob): Promise<StoredBytes> {
  return { bytes: await blob.arrayBuffer(), type: blob.type };
}

function storedToBlob(value: unknown): Blob | null {
  if (value instanceof Blob) return value;
  if (value instanceof ArrayBuffer) return new Blob([value]);
  if (value && typeof value === "object" && "bytes" in value) {
    const record = value as { bytes: unknown; type?: unknown };
    if (record.bytes instanceof ArrayBuffer) {
      const type = typeof record.type === "string" ? record.type : "";
      return new Blob([record.bytes], { type });
    }
  }
  return null;
}

function putOriginal(store: IDBObjectStore, hash: string, original: StoredBytes): void {
  const existing = store.getKey(hash);
  existing.onsuccess = () => {
    if (existing.result === undefined) store.put(original, hash);
  };
}

/** Documents, original bytes and the active pointer are committed together. */
export async function openProjectRepository(databaseName = DATABASE): Promise<ProjectRepository> {
  const db = await openDatabase(databaseName);

  async function load(id?: string): Promise<StoredProject | null> {
    const stored = await transact<ReadResult | null>(db, PROJECT_STORES, "readonly", (tx, result) => {
      result(null);
      const readProject = (key: string) => {
        const record = tx.objectStore(LIST).get(key);
        record.onsuccess = () => {
          const row = record.result as ProjectRow | undefined;
          if (!row) return;
          // Missing payloads and malformed references are errors, even if the
          // active pointer exists and the summary still appears in the list.
          result({ row });
          if (typeof row.photoHash !== "string" || !SHA256.test(row.photoHash)) return;
          if (row.scanHash !== undefined && (typeof row.scanHash !== "string" || !SHA256.test(row.scanHash))) return;
          if (row.opposingScanHash !== undefined && (typeof row.opposingScanHash !== "string" || !SHA256.test(row.opposingScanHash))) return;
          if (row.waxupHash !== undefined && (typeof row.waxupHash !== "string" || !SHA256.test(row.waxupHash))) return;
          const document = tx.objectStore(PLANS).get(key);
          const photo = tx.objectStore(PHOTOS).get(row.photoHash);
          const scan = row.scanHash === undefined ? undefined : tx.objectStore(SCANS).get(row.scanHash);
          const opposing = row.opposingScanHash === undefined ? undefined : tx.objectStore(SCANS).get(row.opposingScanHash);
          const waxup = row.waxupHash === undefined ? undefined : tx.objectStore(WAXUPS).get(row.waxupHash);
          // Requests on one transaction finish in submission order.
          (waxup ?? opposing ?? scan ?? photo).onsuccess = () => result({
            row,
            json: document.result,
            original: photo.result,
            originalScan: scan?.result,
            originalOpposingScan: opposing?.result,
            originalWaxup: waxup?.result,
          });
        };
      };
      if (id !== undefined) {
        readProject(id);
      } else {
        const active = tx.objectStore(SETTINGS).get(ACTIVE);
        active.onsuccess = () => { if (typeof active.result === "string") readProject(active.result); };
      }
    });
    if (!stored) return null;
    const { row, json } = stored;
    const original = storedToBlob(stored.original);
    const originalScan = storedToBlob(stored.originalScan);
    const originalOpposingScan = storedToBlob(stored.originalOpposingScan);
    const originalWaxup = storedToBlob(stored.originalWaxup);
    if (typeof json !== "string" || json.length > MAX_PLAN_LENGTH || !original) {
      throw new Error("A saved project document or original photo could not be read.");
    }
    checkOriginalSize(original);
    const plan = loadSmilePlan(json);
    if (plan.records.photo.sha256 !== row.photoHash) throw new Error("The saved project points to a different original photo.");
    if (plan.records.scan?.sha256 !== row.scanHash || (row.scanHash !== undefined && !originalScan)) {
      throw new Error("A saved original scan could not be read.");
    }
    if (plan.records.opposingScan?.sha256 !== row.opposingScanHash || (row.opposingScanHash !== undefined && !originalOpposingScan)) {
      throw new Error("A saved opposing arch scan could not be read.");
    }
    if (plan.records.waxup?.sha256 !== row.waxupHash || (row.waxupHash !== undefined && !originalWaxup)) {
      throw new Error("A saved original wax-up could not be read.");
    }
    if (originalScan) checkScanSize(originalScan);
    if (originalOpposingScan) checkScanSize(originalOpposingScan, "opposing scan");
    if (originalWaxup) checkScanSize(originalWaxup, "wax-up");
    checkProjectDocument(plan, plan.records.photo, plan.records.scan, plan.records.waxup, plan.records.opposingScan);
    return {
      ...toSummary(row), plan, original,
      ...(originalScan ? { originalScan } : {}),
      ...(originalOpposingScan ? { originalOpposingScan } : {}),
      ...(originalWaxup ? { originalWaxup } : {}),
    };
  }

  async function save(
    id: string,
    kind: ProjectSummary["kind"],
    name: string,
    plan: SmilePlan,
    original: Blob,
    scan?: ProjectScan | null,
    waxup?: ProjectScan | null,
    opposingScan?: ProjectScan | null,
  ): Promise<ProjectSummary> {
    checkOriginalSize(original);
    if (scan) checkScanSize(scan.original);
    if (opposingScan) checkScanSize(opposingScan.original, "opposing scan");
    if (waxup) checkScanSize(waxup.original, "wax-up");
    const photo = plan.records.photo;
    const json = saveSmilePlan(plan);
    if (json.length > MAX_PLAN_LENGTH) throw new Error("This project exceeds the supported document size.");
    const sources = [{ store: PHOTOS, hash: photo.sha256, original }];
    if (scan) sources.push({ store: SCANS, hash: scan.record.sha256, original: scan.original });
    if (opposingScan) sources.push({ store: SCANS, hash: opposingScan.record.sha256, original: opposingScan.original });
    if (waxup) sources.push({ store: WAXUPS, hash: waxup.record.sha256, original: waxup.original });
    // Most draft writes change only a few coordinates. Check compact keys before
    // reading immutable source bytes; a complete arch can be tens of megabytes.
    const missing = await transact<typeof sources>(db, [PHOTOS, SCANS, WAXUPS], "readonly", (tx, result) => {
      const absent: typeof sources = [];
      result(absent);
      for (const source of sources) {
        const key = tx.objectStore(source.store).getKey(source.hash);
        key.onsuccess = () => { if (key.result === undefined) absent.push(source); };
      }
    });
    const newOriginals = await Promise.all(missing.map(async source => ({
      store: source.store, hash: source.hash, bytes: await blobToStored(source.original),
    })));
    const row: ProjectRow = {
      id, kind, name, photoName: photo.name, updatedAt: Date.now(), photoHash: photo.sha256,
      ...(scan ? { scanHash: scan.record.sha256 } : {}),
      ...(opposingScan ? { opposingScanHash: opposingScan.record.sha256 } : {}),
      ...(waxup ? { waxupHash: waxup.record.sha256 } : {}),
    };
    return transact(db, PROJECT_STORES, "readwrite", (tx, result) => {
      for (const source of newOriginals) putOriginal(tx.objectStore(source.store), source.hash, source.bytes);
      const list = tx.objectStore(LIST);
      const plans = tx.objectStore(PLANS);
      if (kind === "draft") {
        list.put(row);
        plans.put(json, id);
        tx.objectStore(SETTINGS).put(id, ACTIVE);
      } else {
        list.add(row);
        plans.add(json, id);
      }
      result(toSummary(row));
    });
  }

  return {
    listDesigns: async () => {
      const rows = await transact<ProjectRow[]>(db, [LIST], "readonly", (tx, result) => {
        const records = tx.objectStore(LIST).getAll();
        records.onsuccess = () => result(records.result as ProjectRow[]);
      });
      return rows.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id)).map(toSummary);
    },
    loadDesign: (id) => load(id),
    loadDraft: () => load(),
    saveDraft: async (plan, photo, draft, scan, waxup, opposingScan) => {
      checkProjectDocument(plan, photo.record, scan?.record, waxup?.record, opposingScan?.record);
      const id = draft?.id ?? `draft:${photo.record.sha256}`;
      if (!DRAFT_ID.test(id)) throw new Error("Invalid local draft identifier.");
      const name = draft?.name === undefined ? photo.record.name : projectName(draft.name);
      return save(id, "draft", name, plan, photo.original, scan, waxup, opposingScan);
    },
    saveDesign: async (name, plan, photo, scan, waxup, opposingScan) => {
      checkProjectDocument(plan, photo.record, scan?.record, waxup?.record, opposingScan?.record);
      return save(`design:${randomId()}`, "design", projectName(name), plan, photo.original, scan, waxup, opposingScan);
    },
    duplicateDesign: async (id, name) => {
      const title = projectName(name);
      const saved = await load(id);
      if (!saved) throw new Error("The project could not be found.");
      const record = saved.plan.records.scan;
      const scan = record && saved.originalScan ? { record, original: saved.originalScan } : undefined;
      const opposingRecord = saved.plan.records.opposingScan;
      const opposing = opposingRecord && saved.originalOpposingScan ? { record: opposingRecord, original: saved.originalOpposingScan } : undefined;
      const waxupRecord = saved.plan.records.waxup;
      const waxup = waxupRecord && saved.originalWaxup ? { record: waxupRecord, original: saved.originalWaxup } : undefined;
      return save(`design:${randomId()}`, "design", title, saved.plan, saved.original, scan, waxup, opposing);
    },
    renameDesign: async (id, name) => {
      const title = projectName(name);
      return transact<ProjectSummary>(db, [LIST], "readwrite", (tx, result) => {
        const list = tx.objectStore(LIST);
        const existing = list.get(id);
        existing.onsuccess = () => {
          const row = existing.result as ProjectRow | undefined;
          if (!row) {
            tx.abort();
            return;
          }
          const updated: ProjectRow = { ...row, name: title, updatedAt: Date.now() };
          list.put(updated);
          result(toSummary(updated));
        };
      });
    },
    deleteDesign: async (id) => {
      await transact<void>(db, [LIST, PLANS, SETTINGS], "readwrite", (tx, result) => {
        tx.objectStore(LIST).delete(id);
        tx.objectStore(PLANS).delete(id);
        const settings = tx.objectStore(SETTINGS);
        const active = settings.get(ACTIVE);
        active.onsuccess = () => {
          if (active.result === id) settings.delete(ACTIVE);
          result(undefined);
        };
      });
    },
    saveSessionState: async (state, draftId) => {
      await asViewOnly(() => transact<void>(db, [SETTINGS], "readwrite", (tx, result) => {
        tx.objectStore(SETTINGS).put(state, draftId ? `${SESSION_STATE}:${draftId}` : SESSION_STATE);
        result(undefined);
      }));
    },
    loadSessionState: async (draftId) => {
      return transact<SessionViewState | null>(db, [SETTINGS], "readonly", (tx, result) => {
        result(null);
        const req = tx.objectStore(SETTINGS).get(draftId ? `${SESSION_STATE}:${draftId}` : SESSION_STATE);
        req.onsuccess = () => {
          const value = req.result;
          if (value && typeof value === "object") result(value as SessionViewState);
        };
      });
    },
    close: () => db.close(),
  };
}

/** Verify the original and rebuild the scene without changing the stored project. */
export async function openStoredProject(
  { plan, original, originalScan, originalOpposingScan, originalWaxup }: StoredProject,
  signal = new AbortController().signal,
) {
  signal.throwIfAborted();
  const { photo, projectPhoto } = await decodeProjectPhoto(original, plan.records.photo);
  try {
    signal.throwIfAborted();
    const history = restoreProjectHistory(plan, photo);
    const scanRecord = plan.records.scan;
    if ((scanRecord && !originalScan) || (originalScan && !scanRecord)) {
      throw new Error("The project is missing its saved scan record or original scan.");
    }
    const opposingRecord = plan.records.opposingScan;
    if ((opposingRecord && !originalOpposingScan) || (originalOpposingScan && !opposingRecord)) {
      throw new Error("The project is missing its saved opposing arch record or scan.");
    }
    const waxupRecord = plan.records.waxup;
    if ((waxupRecord && !originalWaxup) || (originalWaxup && !waxupRecord)) {
      throw new Error("The project is missing its saved wax-up record or original wax-up.");
    }
    const registration = restoreProjectRegistration(plan);
    const scan = scanRecord && originalScan
      ? await decodeProjectScan(originalScan, scanRecord, signal)
      : null;
    const opposingScan = opposingRecord && originalOpposingScan
      ? await decodeProjectScan(originalOpposingScan, opposingRecord, signal, "opposing scan")
      : null;
    const waxup = waxupRecord && originalWaxup
      ? await decodeProjectScan(originalWaxup, waxupRecord, signal, "wax-up")
      : null;
    signal.throwIfAborted();
    if (registration && scan) {
      for (const { source } of registration.pairs) checkMatchBounds(source, scan.mesh.bounds);
    }
    const waxupRegistration = restoreProjectWaxupRegistration(plan);
    if (waxupRegistration && scan && waxup) {
      for (const pair of waxupRegistration.pairs) {
        checkMatchBounds(pair.source, scan.mesh.bounds);
        checkMatchBounds(pair.waxup, waxup.mesh.bounds, "wax-up");
      }
    }
    return { history, photo, projectPhoto, scan, opposingScan, registration, waxup, waxupRegistration };
  } catch (error) {
    URL.revokeObjectURL(photo.url);
    throw error;
  }
}
