import { readPhoto, type ImportedPhoto } from "../app/photo";
import { getExifTransform, type ExifTransform } from "../core/frames";
import type { PhotoRecord } from "../core/plan";
import { readPhotoSource } from "../face/photo-source";
import { sha256Hex } from "../core/sha256";

const MAX_PHOTO_BYTES = 64 * 1024 * 1024;

export type ProjectPhoto = {
  readonly original: Blob;
  readonly record: PhotoRecord;
  readonly upright: ExifTransform;
  /** Identifies the editor photo that this record belongs to during this mount. */
  readonly url: string;
};

export function checkOriginalSize(original: Blob): void {
  if (!original.size || original.size > MAX_PHOTO_BYTES) {
    throw new Error("Local projects support photos up to 64 MB.");
  }
}

export function checkUprightSize(photo: ImportedPhoto, upright: ExifTransform): void {
  if (photo.widthPx !== upright.widthPx || photo.heightPx !== upright.heightPx) {
    throw new Error("The decoded photo dimensions differ from its original orientation.");
  }
}

export function samePhotoRecord(a: PhotoRecord, b: PhotoRecord): boolean {
  return a.sha256 === b.sha256 && a.name === b.name && a.widthPx === b.widthPx &&
    a.heightPx === b.heightPx && a.exifOrientation === b.exifOrientation;
}

/** Verify the encoded metadata and hash the original bytes once, before saving. */
export async function prepareProjectPhoto(original: Blob, photo: ImportedPhoto): Promise<ProjectPhoto> {
  checkOriginalSize(original);
  const source = await readPhotoSource(original);
  if (!source || source.mediaType !== photo.source.mediaType || source.exifOrientation !== photo.source.exifOrientation ||
      source.widthPx !== photo.source.widthPx || source.heightPx !== photo.source.heightPx) {
    throw new Error("The original photo does not match the imported photo metadata.");
  }
  const { widthPx, heightPx, exifOrientation } = source;
  const upright = getExifTransform(exifOrientation, widthPx, heightPx);
  checkUprightSize(photo, upright);
  const sha256 = await sha256Hex(await original.arrayBuffer());
  const record = { name: photo.name, sha256, widthPx, heightPx, exifOrientation };
  return { original, record, upright, url: photo.url };
}

/** Create a new browser URL only for a successful load. The caller releases it. */
export async function decodeProjectPhoto(original: Blob, record: PhotoRecord): Promise<{
  readonly photo: ImportedPhoto;
  readonly projectPhoto: ProjectPhoto;
}> {
  checkOriginalSize(original);
  const photo = await readPhoto(new File([original], record.name, { type: original.type }));
  try {
    const projectPhoto = await prepareProjectPhoto(original, photo);
    if (!samePhotoRecord(projectPhoto.record, record)) throw new Error("The saved original photo failed verification.");
    return { photo, projectPhoto };
  } catch (error) {
    URL.revokeObjectURL(photo.url);
    throw error;
  }
}
