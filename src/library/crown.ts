import { isFdi } from "../core/fdi";
import { checkCrownSize, decodeCrown } from "./crownCodec";
export { sha256 } from "./crownCodec";
import type { CrownDecodeReply, CrownDecodeRequest } from "./crownDecode.worker";
import type { CrownFormRecord } from "../teeth";
import { resizeUserCrownForm } from "./geometry";
import { userCrownName } from "./names";
import {
  MAX_USER_LIBRARY_BYTES,
  MAX_USER_LIBRARY_CROWNS,
  type PreparedUserCrown,
  type StoredUserCrown,
  type UserCrownForm,
  type UserCrownOptions,
  type UserCrownQuality,
  type UserCrownRecord,
} from "./types";

const USER_CROWN_ID = /^user-crown-[a-f0-9]{64}$/;
const preparedRecords = new WeakMap<PreparedUserCrown, UserCrownRecord>();

export function isUserCrownFormId(id: unknown): id is string {
  return typeof id === "string" && USER_CROWN_ID.test(id);
}

function checkBatchSize(files: readonly Blob[]): void {
  if (files.length === 0 || files.length > MAX_USER_LIBRARY_CROWNS) throw new Error("Choose 1–64 crown files.");
  if (files.reduce((sum, original) => sum + original.size, 0) > MAX_USER_LIBRARY_BYTES) {
    throw new Error("A library can contain at most 96 MiB of crown files.");
  }
  files.forEach(checkCrownSize);
}

export function validateUserCrownFiles(files: readonly File[]): void {
  checkBatchSize(files);
  files.forEach((file) => userCrownName(file.name));
}

/** Large imported meshes can take several frames to normalize and decimate. */
function readLocalCrown(original: Blob, name: string, options: UserCrownOptions, quality: UserCrownQuality, expectedHash?: string) {
  const { signal, ...axes } = options;
  signal?.throwIfAborted();
  if (original.size < 96 * 1024 || typeof Worker === "undefined") return decodeCrown(original, name, options, quality, expectedHash);
  return new Promise<Awaited<ReturnType<typeof decodeCrown>>>((resolve, reject) => {
    const worker = new Worker(new URL("./crownDecode.worker.ts", import.meta.url), { type: "module" });
    const close = () => { worker.terminate(); signal?.removeEventListener("abort", cancel); };
    const cancel = () => { close(); reject(signal?.reason); };
    signal?.addEventListener("abort", cancel, { once: true });
    worker.onmessage = ({ data }: MessageEvent<CrownDecodeReply>) => {
      close();
      if (!data.ok) { reject(new Error(data.message)); return; }
      const { record } = data.value;
      Object.freeze(record.orientation);
      Object.freeze(record.dimensions);
      Object.freeze(record["tooth<-source"]);
      Object.freeze(record);
      resolve(data.value);
    };
    worker.onerror = worker.onmessageerror = () => { close(); reject(new Error("The local crown reader stopped.")); };
    try { worker.postMessage({ original, name, options: axes, quality, expectedHash } satisfies CrownDecodeRequest); }
    catch (error) { close(); reject(error); }
  });
}

/** Parses a local file and builds a bounded preview. The original is kept byte for byte. */
export async function prepareUserCrown(file: File, options: UserCrownOptions = {}): Promise<PreparedUserCrown> {
  const { record, form } = await readLocalCrown(file, file.name, options, "preview");
  const prepared = Object.freeze({ original: file, record, form });
  preparedRecords.set(prepared, record);
  return prepared;
}

export function reorientUserCrown(crown: PreparedUserCrown, options: UserCrownOptions): Promise<PreparedUserCrown> {
  return prepareUserCrown(crown.original, {
    fdi: options.fdi === undefined ? crown.record.fdi : options.fdi,
    orientation: options.orientation ?? crown.record.orientation,
    signal: options.signal,
  });
}

export function validatePreparedCrowns(crowns: readonly PreparedUserCrown[]): readonly UserCrownRecord[] {
  checkBatchSize(crowns.map(({ original }) => original));
  const assigned = new Set<number>();
  return crowns.map((crown) => {
    const record = preparedRecords.get(crown);
    if (!record) throw new Error("Prepare the original crown file before saving it.");
    if (record.fdi === null) throw new Error("Assign an FDI number to every crown before saving.");
    if (assigned.has(record.fdi)) throw new Error(`The library assigns more than one crown to FDI ${record.fdi}.`);
    assigned.add(record.fdi);
    return record;
  });
}

/** Loads exactly the saved mapping and verifies the source bytes before regenerating geometry. */
export async function readStoredUserCrown(
  { record, original }: StoredUserCrown,
  quality: UserCrownQuality = "preview",
  signal?: AbortSignal,
): Promise<UserCrownForm> {
  if (!isUserCrownFormId(record.id) || !isFdi(record.fdi) || !/^[a-f0-9]{64}$/.test(record.sha256)) {
    throw new Error("The saved crown record is invalid.");
  }
  const regenerated = await readLocalCrown(
    original, record.name, { fdi: record.fdi, orientation: record.orientation, signal }, quality, record.sha256,
  );
  if (regenerated.record.id !== record.id) throw new Error("The saved crown mapping is invalid.");
  return regenerated.form;
}

export function toUserCrownFormRecord(form: UserCrownForm | UserCrownRecord): CrownFormRecord {
  const { widthMm, lengthMm, depthMm } = "parameters" in form ? form.parameters : form.dimensions;
  return { id: form.id, version: 1, params: { widthMm, lengthMm, depthMm } };
}

export function applyUserCrownFormRecord(form: UserCrownForm, ref: CrownFormRecord): UserCrownForm | null {
  if (ref.id !== form.id || ref.version !== form.version) return null;
  const { widthMm, lengthMm, depthMm } = ref.params;
  if (![widthMm, lengthMm, depthMm].every((value) => typeof value === "number" && value >= 0.1 && value <= 60)) return null;
  return resizeUserCrownForm(form, { widthMm, lengthMm, depthMm });
}
