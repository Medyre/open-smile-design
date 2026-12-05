/**
 * The combined view: every record aligned to one photograph laid over it at once (photographs faded in, scans as
 * their outline), each switched on or off. Apart from the screen because it is a view of its own beside the matching.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { isCasePhoto, type CaseAsset } from "../project/caseWorkspace";
import { resolveCasePhotoEvidence, resolveCaseScanRegistration } from "../project/recordAlignment";
import { projectScanWire } from "../scene/scanProjection";
import type { ImportedPhoto } from "./photo";
import { useMedium, type RecordAlignmentProps } from "./recordMedium";
import { LaidPhoto, OverlayOpacity } from "./RecordOverlay";
import { PhotoPane } from "./RecordPhotoPane";

type Layer = {
  asset: CaseAsset;
  photoMatrix?: ReturnType<typeof resolveCasePhotoEvidence>;
  projection?: ReturnType<typeof resolveCaseScanRegistration>;
};

function AssemblyLayer({
  record,
  repository,
  layer,
  photo,
  opacity,
  onError,
}: Pick<RecordAlignmentProps, "record" | "repository"> & {
  layer: Layer;
  photo: ImportedPhoto;
  opacity: number;
  onError: (name: string, message?: string) => void;
}) {
  const { medium, error } = useMedium(repository, record.id, layer.asset);
  useEffect(() => {
    onError(layer.asset.name, error);
  }, [error, layer.asset.name, onError]);
  const wire = useMemo(
    () =>
      medium?.kind === "mesh" && layer.projection
        ? projectScanWire(
            medium.scan.mesh,
            layer.projection.result.camera,
            photo.upright["upright<-photo"],
            photo.widthPx,
            photo.heightPx,
          )
        : null,
    [medium, layer.projection, photo],
  );
  if (medium?.kind === "photo" && layer.photoMatrix) {
    const matrix = layer.photoMatrix;
    return (
      <LaidPhoto photo={medium.photo} matrix={matrix} opacity={opacity} />
    );
  }
  return wire ? (
    <path d={wire} className={"sd-record-wire sd-wire-" + layer.asset.role} vectorEffect="non-scaling-stroke" />
  ) : null;
}

export function Assembly({
  record,
  repository,
  reference,
  opacity,
  onOpacity,
}: Pick<RecordAlignmentProps, "record" | "repository"> & {
  reference: CaseAsset;
  opacity: number;
  onOpacity: (value: number) => void;
}) {
  const source = useMedium(repository, record.id, reference);
  const photo = source.medium?.kind === "photo" ? source.medium.photo : null;
  const layers = useMemo(() => {
    const linked: Layer[] = [];
    if (photo)
      for (const asset of record.assets) {
        if (asset.id === reference.id) continue;
        if (isCasePhoto(asset.role)) {
          const photoMatrix = resolveCasePhotoEvidence(record.registrations, asset.id, reference.id);
          if (photoMatrix) linked.push({ asset, photoMatrix });
        } else {
          const projection = resolveCaseScanRegistration(record.registrations, asset.id, reference.id, photo, asset.role === "lower-scan" ? "lower" : "upper");
          if (projection) linked.push({ asset, projection });
        }
      }
    return linked.sort((a, b) => Number(isCasePhoto(b.asset.role)) - Number(isCasePhoto(a.asset.role)));
  }, [record.assets, record.registrations, photo, reference.id]);
  const [hidden, setHidden] = useState<readonly string[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const reportError = useCallback((name: string, message?: string) => {
    setErrors((current) => {
      if (current[name] === message) return current;
      const next = { ...current };
      if (message) next[name] = message;
      else delete next[name];
      return next;
    });
  }, []);
  if (!photo) return <p role="status">{source.error || "Opening reference photo…"}</p>;
  return (
    <>
      <div className="sd-record-layers" role="group" aria-label="Registered layers">
        {layers.map(({ asset }) => (
          <label key={asset.id}>
            <input
              type="checkbox"
              checked={!hidden.includes(asset.id)}
              onChange={(e) =>
                setHidden(e.target.checked ? hidden.filter((id) => id !== asset.id) : [...hidden, asset.id])
              }
            />
            <span className={"sd-record-key sd-wire-" + asset.role} />
            {asset.name}
          </label>
        ))}
        {!layers.length && <p>No records are aligned to this photo yet.</p>}
        {layers.some((l) => l.photoMatrix && !hidden.includes(l.asset.id)) && (
          <OverlayOpacity value={opacity} onChange={onOpacity} />
        )}
      </div>
      <div className="sd-record-pane sd-record-assembly">
        <PhotoPane
          label="Combined records"
          photo={photo}
          marks={[]}
          overlay={layers
            .filter((l) => !hidden.includes(l.asset.id))
            .map((layer) => (
              <AssemblyLayer
                key={layer.asset.id}
                record={record}
                repository={repository}
                layer={layer}
                photo={photo}
                opacity={opacity}
                onError={reportError}
              />
            ))}
        />
      </div>
      {Object.entries(errors).map(([name, msg]) => (
        <p key={name} role="alert">
          {name}: {msg}
        </p>
      ))}
    </>
  );
}
