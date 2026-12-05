import { isFdi } from "../core/fdi";
import { parseScan } from "../scan";
import { normalizeUserCrown, previewUserCrown, userCrownForm } from "./geometry";
import { parsePlainEoff } from "./plainEoff";
import { suggestUserCrownFdi, userCrownName } from "./names";
import { DEFAULT_USER_CROWN_ORIENTATION, MAX_USER_CROWN_BYTES, type UserCrownForm, type UserCrownOptions,
  type UserCrownQuality, type UserCrownRecord } from "./types";
import { sha256Hex } from "../core/sha256";

const encoder = new TextEncoder();
export const sha256 = (bytes: BufferSource): Promise<string> => sha256Hex(bytes);

export function checkCrownSize(original: Blob): void {
  if (original.size <= 0) throw new Error("The crown file is empty.");
  if (original.size > MAX_USER_CROWN_BYTES) throw new Error("A crown file can be at most 12 MiB.");
}

export async function decodeCrown(
  original: Blob,
  name: string,
  { fdi, orientation = DEFAULT_USER_CROWN_ORIENTATION, signal }: UserCrownOptions,
  quality: UserCrownQuality,
  expectedHash?: string,
): Promise<{ record: UserCrownRecord; form: UserCrownForm }> {
  signal?.throwIfAborted();
  userCrownName(name);
  checkCrownSize(original);
  const assignment = fdi === undefined ? suggestUserCrownFdi(name) : fdi;
  if (assignment !== null && !isFdi(assignment)) throw new Error("Choose a valid FDI tooth number.");
  const { incisal, palatal, mmPerUnit, mirror } = orientation;
  const fixedOrientation = Object.freeze({ incisal, palatal, mmPerUnit, ...(mirror ? { mirror: true } : {}) });
  const bytes = await original.arrayBuffer();
  signal?.throwIfAborted();
  const sourceHash = await sha256(bytes);
  signal?.throwIfAborted();
  if (expectedHash && sourceHash !== expectedHash) throw new Error("The stored crown does not match its original file hash.");

  // Keep parsing at the file boundary. The local-frame and preview steps
  // depend only on triangle geometry, independently of the original format.
  const source = /\.eoff$/i.test(name) ? parsePlainEoff(bytes) : parseScan(bytes, name);
  const mesh = normalizeUserCrown(source, fixedOrientation);
  const identity = [1, name, sourceHash, source.format, assignment, incisal, palatal, mmPerUnit, ...(mirror ? [true] : [])];
  const id = `user-crown-${await sha256(encoder.encode(JSON.stringify(identity)))}`;
  signal?.throwIfAborted();
  const preview = previewUserCrown(mesh);
  const form = userCrownForm(id, assignment, mesh.dimensions, quality === "full" ? mesh : preview, preview);
  return {
    record: Object.freeze({
      id,
      name,
      sha256: sourceHash,
      format: source.format,
      fdi: assignment,
      orientation: fixedOrientation,
      unit: "mm",
      triangleCount: mesh.triangles.length,
      dimensions: Object.freeze(mesh.dimensions),
      "tooth<-source": Object.freeze(mesh.toothFromSource),
    }),
    form,
  };
}
