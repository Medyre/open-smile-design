import type { Fdi } from "../core/fdi";
import type { Matrix4 } from "../core/frames";
import type { ScanFormat } from "../scan";
import type { CrownForm } from "../teeth";

export const USER_CROWN_FILE_ACCEPT = ".stl,.ply,.obj,.eoff";
export const MAX_USER_CROWN_BYTES = 12 * 1024 * 1024;
export const MAX_USER_LIBRARY_BYTES = 96 * 1024 * 1024;
export const MAX_USER_LIBRARY_CROWNS = 64;
export const MAX_USER_CROWN_TRIANGLES = 200_000;
export const MAX_USER_CROWN_PREVIEW_TRIANGLES = 8_000;

export const SIGNED_AXES = ["+x", "-x", "+y", "-y", "+z", "-z"] as const;
export type SignedAxis = (typeof SIGNED_AXES)[number];

/** Directions in the unmodified input file and the conversion of its units to mm. */
export type UserCrownOrientation = {
  readonly incisal: SignedAxis;
  readonly palatal: SignedAxis;
  readonly mmPerUnit: number;
  readonly mirror?: boolean;
};

export const DEFAULT_USER_CROWN_ORIENTATION: UserCrownOrientation = Object.freeze({
  incisal: "+y",
  palatal: "+z",
  mmPerUnit: 1,
});

export type UserCrownDimensions = Pick<CrownForm["parameters"], "widthMm" | "lengthMm" | "depthMm">;

export type UserCrownRecord = {
  readonly id: string;
  readonly name: string;
  readonly sha256: string;
  readonly format: ScanFormat;
  readonly fdi: Fdi | null;
  readonly orientation: UserCrownOrientation;
  readonly unit: "mm";
  readonly triangleCount: number;
  readonly dimensions: UserCrownDimensions;
  /** Row-major source-to-tooth transform. X is patient left, Y incisal and Z palatal. */
  readonly "tooth<-source": Matrix4;
};

export type UserCrownForm = Omit<CrownForm, "family" | "blend" | "fdi"> & {
  readonly fdi: Fdi | null;
};

export type PreparedUserCrown = {
  readonly original: File;
  readonly record: UserCrownRecord;
  readonly form: UserCrownForm;
};

export type UserCrownOptions = {
  /** Omit for a filename suggestion or pass null to leave the tooth unassigned. */
  readonly fdi?: Fdi | null;
  readonly orientation?: UserCrownOrientation;
  readonly signal?: AbortSignal;
};

export type UserLibrary = {
  readonly id: string;
  readonly name: string;
  readonly updatedAt: number;
  readonly crowns: readonly UserCrownRecord[];
};

export type StoredUserCrown = { readonly record: UserCrownRecord; readonly original: Blob };
export type UserCrownQuality = "preview" | "full";
