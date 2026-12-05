/**
 * What the matching of a project's records works on: a record opened as a photograph or a mesh (`useMedium`), the
 * pairs of points marked on two of them, and the fit those pairs give (`fitRecords`: two photographs, two scans, or a
 * scan to a photograph). Apart from the screen because every part of it reads the same records and pairs.
 */
import { useEffect, useState } from "react";
import { alignScanToPhoto } from "../alignment";
import type { MatchFeature } from "../face/matchAnchors";
import type { PhotoBox } from "../face/matchPhotos";
import { IDENTITY_4, transformPoint2, type Point2, type Point3 } from "../core/frames";
import { isCasePhoto, type CaseAsset, type CaseWorkspaceRepository, type LocalCase } from "../project/caseWorkspace";
import { fitPhotoSimilarity, type CaseRecordAlignment, type PointPair } from "../project/recordAlignment";
import type { LoadedScan } from "../scan";
import { registerWaxup } from "../waxup/registration";
import { readPhoto, type ImportedPhoto } from "./photo";
import { loadScanLocally } from "./scanLoader";

export type RecordAlignmentProps = {
  initialJaw?: "upper" | "lower";
  initialMovingId?: string;
  initialReferenceId?: string;
  record: LocalCase;
  repository: CaseWorkspaceRepository;
  onChange: (record: LocalCase) => void;
  onClose: () => void;
  /** Matching as a step on the way to the design: called with the saved record instead of going back. */
  onAligned?: (record: LocalCase) => void;
  /**
   * On the way to the design: a match the program stands by (its own verdict, `suggestUpperPhotoPairs`) is
   * saved without showing this screen, and the design opens. Align comes back here to check or correct it.
   */
  autoContinue?: boolean;
  /** Where no match is found: design on the retracted photograph alone, the portrait kept for later. */
  onAlone?: () => void;
};
export type Medium = { kind: "photo"; photo: ImportedPhoto } | { kind: "mesh"; scan: LoadedScan };
export type Mark = Point2 | Point3;
export type Side = "moving" | "reference";
/** A pair of matching points; between two photographs it also says which place of the teeth it marks. */
export type Pair = PointPair<Mark> & { readonly feature?: MatchFeature };
/** A point marked in one record that still waits for its match in the other. */
export type Pending = { readonly side: Side; readonly point: Mark; readonly feature?: MatchFeature };
export const is3D = (point: Mark): point is Point3 => "z" in point;
export const other = (side: Side): Side => (side === "moving" ? "reference" : "moving");
export const roleLabels: Record<CaseAsset["role"], string> = {
  portrait: "Portrait",
  retracted: "Retracted photo",
  photo: "Photo",
  "upper-scan": "Upper scan",
  "lower-scan": "Lower scan",
  "face-scan": "Face scan",
};

export function useMedium(repository: CaseWorkspaceRepository, caseId: string, asset: CaseAsset) {
  const [state, set] = useState<{ medium?: Medium; error?: string }>({});
  useEffect(() => {
    const controller = new AbortController();
    let photoUrl: string | undefined;
    set({});
    void (async () => {
      const file = await repository.readFile(caseId, asset.id);
      if (controller.signal.aborted) return;
      let medium: Medium;
      if (isCasePhoto(asset.role)) {
        const photo = await readPhoto(file);
        photoUrl = photo.url;
        if (controller.signal.aborted) {
          URL.revokeObjectURL(photo.url);
          return;
        }
        medium = { kind: "photo", photo };
      } else {
        medium = {
          kind: "mesh",
          scan: await loadScanLocally(file, asset.role === "lower-scan" ? "lower" : "upper", controller.signal),
        };
      }
      if (!controller.signal.aborted) set({ medium });
    })().catch((e) => {
      if (!controller.signal.aborted) set({ error: e instanceof Error ? e.message : "Cannot open the record." });
    });
    return () => {
      controller.abort();
      if (photoUrl) URL.revokeObjectURL(photoUrl);
    };
  }, [repository, caseId, asset.id, asset.role]);
  return state;
}

export function fitRecords(
  moving: Medium,
  reference: Medium,
  pairs: readonly Pair[],
  shared: boolean,
  movingId: string,
  referenceId: string,
): CaseRecordAlignment {
  const ids = { movingId, referenceId };
  if (moving.kind === "photo" && reference.kind === "photo") {
    return { ...ids, kind: "photo", pairs, ...fitPhotoSimilarity(pairs) };
  }
  if (moving.kind === "mesh" && reference.kind === "mesh") {
    if (shared)
      return {
        ...ids,
        kind: "mesh",
        method: "shared-frame",
        referenceFromMoving: IDENTITY_4,
        rmsMm: 0,
        maxMm: 0,
        pairs: [],
      };
    const matches = pairs.map((p) => {
      if (!is3D(p.moving) || !is3D(p.reference)) throw new Error("Mark the same surface on both scans.");
      return { moving: p.moving, reference: p.reference };
    });
    const fit = registerWaxup(matches.map((p) => ({ waxup: p.moving, source: p.reference })));
    if (!fit.ok)
      throw new Error(
        fit.residual
          ? `Check the scan landmarks. Maximum difference ${fit.residual.maxMm.toFixed(2)} mm.`
          : "Use distinct, non-collinear points on corresponding surfaces.",
      );
    return {
      ...ids,
      kind: "mesh",
      method: "landmarks",
      pairs: matches,
      referenceFromMoving: fit.alignment["source<-waxup"],
      ...fit.alignment.residual,
    };
  }
  if (moving.kind === "mesh" && reference.kind === "photo") {
    const photo = reference.photo;
    const matches = pairs.map((p) => {
      if (!is3D(p.moving)) throw new Error("Mark the scan surface first.");
      return { source: p.moving, photo: transformPoint2(photo.upright["photo<-upright"], p.reference) };
    });
    const result = alignScanToPhoto(matches, { widthPx: photo.source.widthPx, heightPx: photo.source.heightPx });
    if (!result.ok) throw new Error("Spread points across both sides and different heights of the scan.");
    return {
      ...ids,
      kind: "projection",
      registration: { pairs: matches, result },
      referenceUprightFromRaw: photo.upright["upright<-photo"],
    };
  }
  throw new Error("Choose the photo as the reference.");
}

/** The points and a little of what surrounds them. */
export function around(points: readonly Mark[]): PhotoBox | undefined {
  if (points.length < 3) return undefined;
  const xs = points.map((p) => p.x),
    ys = points.map((p) => p.y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}
