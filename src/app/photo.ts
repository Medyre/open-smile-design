/**
 * A photo from the person's own computer: dropped, chosen or pasted. It is
 * read here, in the browser, and sent nowhere.
 */
import { getExifTransform } from "../core/frames";
import type { Photo } from "../core/view";
import { PHOTO_TYPES, readPhotoSource, type PhotoSource } from "../face/photo-source";

export const PHOTO_ACCEPT = PHOTO_TYPES.join(",");

const BY_EXTENSION: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

export class PhotoError extends Error {}

export type ImportedPhoto = Photo & {
  readonly source: PhotoSource;
  readonly upright: ReturnType<typeof getExifTransform>;
};

function typeOf(file: File): string {
  if (file.type && file.type !== "application/octet-stream") return file.type;
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return BY_EXTENSION[ext] ?? "";
}

/** The first file worth trying: a supported photo, else any picture, else the first. */
export function pickFile(files: readonly File[]): File | null {
  return (
    files.find((f) => (PHOTO_TYPES as readonly string[]).includes(typeOf(f))) ??
    files.find((f) => typeOf(f).startsWith("image/")) ??
    files[0] ??
    null
  );
}

const SUPPORTED = new Set(["image/jpeg", "image/png", "image/webp"]);
const DAMAGED = "This photo is damaged and cannot be read. Open it in a photo program, save it again and drop it here.";

/** Keeps the browser's intrinsic size for the scene and the encoded size for saved coordinates. */
export async function readPhoto(file: File): Promise<ImportedPhoto> {
  let url: string | undefined;
  try {
    const source = await readPhotoSource(file);
    if (!source) {
      // A file named as a kind this page opens, which still cannot be read, is damaged: saving it as that same kind
      // again is the remedy, not another format (a broken .png was told to be saved as JPEG or PNG).
      const message = SUPPORTED.has(typeOf(file)) ? DAMAGED
        : typeOf(file).startsWith("image/")
        ? "This kind of picture cannot be opened here. Save it as JPEG or PNG and drop it again."
        : "This file is not a photo. Drop a JPEG, PNG or WebP picture of the smile.";
      throw new PhotoError(message);
    }
    const upright = getExifTransform(source.exifOrientation, source.widthPx, source.heightPx);
    const image = file.type === source.mediaType ? file : file.slice(0, file.size, source.mediaType);
    url = URL.createObjectURL(image);
    const img = new Image();
    img.src = url;
    await img.decode();
    if (!img.naturalWidth || !img.naturalHeight) throw new Error("empty");
    return { url, name: file.name, widthPx: img.naturalWidth, heightPx: img.naturalHeight, source, upright };
  } catch (error) {
    if (url) URL.revokeObjectURL(url);
    if (error instanceof PhotoError) throw error;
    throw new PhotoError(SUPPORTED.has(typeOf(file)) ? DAMAGED : "This photo could not be read. Save it again as JPEG or PNG and drop it again.");
  }
}

/** Files carried by a drop or a paste. */
export function filesOf(data: DataTransfer | null): File[] {
  if (!data) return [];
  if (data.files.length) return Array.from(data.files);
  const out: File[] = [];
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind !== "file") continue;
    const f = item.getAsFile();
    if (f) out.push(f);
  }
  return out;
}

export function carriesFiles(data: DataTransfer | null): boolean {
  return !!data && Array.from(data.types).includes("Files");
}
