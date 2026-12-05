import { useEffect, useMemo, useState } from "react";
import { alignScanToPhoto, type AlignmentPair } from "../alignment";
import { transformPoint2, type Point3 } from "../core/frames";
import type { Photo, PhotoRegistration, Point } from "../core/view";
import type { ProjectRegistration } from "../project";
import { pickScan, type LoadedScan, type SourceRay } from "../scan";
import { projectScanWire } from "../scene/scanProjection";
import type { ImportedPhoto } from "./photo";

type Draft = { readonly pairs: readonly AlignmentPair[]; readonly pending?: Point3 };
function importedPhoto(photo: Photo | null): ImportedPhoto | null {
  return photo && "upright" in photo && "source" in photo ? photo as ImportedPhoto : null;
}

export function useRegistration(
  photo: Photo | null,
  scan: LoadedScan | null,
  accepted: ProjectRegistration | null,
  setAccepted: (registration: ProjectRegistration) => boolean,
  showScan: (visible: boolean) => void,
  reportError: (message: string | null) => void,
) {
  const image = importedPhoto(photo);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [overlay, setOverlay] = useState(false);

  useEffect(() => {
    setDraft(null);
    setOverlay(Boolean(accepted));
  }, [photo?.url, scan, accepted]);

  const start = () => {
    if (!image || !scan) return;
    reportError(null);
    setDraft({ pairs: accepted?.pairs ?? [] });
    showScan(true);
  };

  const cancel = () => {
    setDraft(null);
    reportError(null);
    showScan(false);
  };

  const undoPair = () => {
    if (!draft) return;
    setDraft({ pairs: draft.pending ? draft.pairs : draft.pairs.slice(0, -1) });
    reportError(null);
    showScan(true);
  };

  const pickSource = (ray: SourceRay) => {
    if (!draft || draft.pending || !scan || draft.pairs.length >= 24) return;
    const hit = pickScan(scan.mesh, ray);
    if (!hit) {
      reportError("Choose a point on the scan surface.");
      return;
    }
    setDraft({ ...draft, pending: hit.point });
    reportError(null);
    showScan(false);
  };

  const pickPhoto = (point: Point) => {
    if (!draft?.pending || !image) return;
    const raw = transformPoint2(image.upright["photo<-upright"], point);
    setDraft({ pairs: [...draft.pairs, { source: draft.pending, photo: raw }] });
    reportError(null);
    showScan(true);
  };

  const solve = () => {
    if (!draft || !image) return false;
    const result = alignScanToPhoto(draft.pairs, {
      widthPx: image.source.widthPx,
      heightPx: image.source.heightPx,
    });
    if (!result.ok) {
      reportError(result.reason === "degenerate-points"
        ? "Spread the matching points across both sides of the arch."
        : "The alignment could not be fitted. Check the matching points.");
      return false;
    }
    if (!setAccepted({ pairs: draft.pairs, result })) {
      reportError("This camera cannot show all saved crown positions. Check the matching points.");
      return false;
    }
    setDraft(null);
    setOverlay(true);
    showScan(false);
    reportError(null);
    return true;
  };

  const wire = useMemo(() => {
    return image && accepted && scan
      ? projectScanWire(scan.mesh, accepted.result.camera, image.upright["upright<-photo"], image.widthPx, image.heightPx)
      : undefined;
  }, [image, accepted, scan]);

  const pairs = draft?.pairs ?? accepted?.pairs ?? [];
  const marks = pairs.map((pair, index) => ({ point: pair.source, label: String(index + 1) }));
  if (draft?.pending) marks.push({ point: draft.pending, label: String(pairs.length + 1) });

  const registration: PhotoRegistration | undefined = image && (draft || (overlay && accepted)) ? {
    onPick: draft?.pending ? pickPhoto : undefined,
    marks: pairs.map((pair, index) => ({
      point: transformPoint2(image.upright["upright<-photo"], pair.photo),
      label: String(index + 1),
    })),
    wire: draft ? undefined : wire,
  } : undefined;

  return {
    draft, accepted, overlay, setOverlay, start, cancel, undoPair, pickSource, solve, marks, registration,
  };
}
