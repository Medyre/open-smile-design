/**
 * The matching of a project's records (photographs and scans) on one screen: choose the moving record and the
 * reference, mark pairs of points (`RecordPairEditor`), or look at everything aligned to one photograph
 * (`RecordAssembly`). Reached from the project files, and as a step on the way to the design.
 */
import { useState } from "react";
import { isCasePhoto, type CaseAsset } from "../project/caseWorkspace";
import { Button, Tooltip } from "../ui/controls";
import "./recordAlignment.css";
import { Assembly } from "./RecordAssembly";
import { PairEditor } from "./RecordPairEditor";
import { OVERLAY_OPACITY } from "./RecordOverlay";
import { roleLabels, type RecordAlignmentProps } from "./recordMedium";

export function RecordAlignment(props: RecordAlignmentProps) {
  const { record, onClose } = props;
  // Two photographs on the way to the design: nothing to choose, only to check and go on.
  const step = !!props.onAligned;
  const [combined, setCombined] = useState(false);
  /** Where the pair being matched says what it asks for: beside the title. */
  const [ask, setAsk] = useState<HTMLElement | null>(null);
  const [jaw, setJaw] = useState<"upper" | "lower">(props.initialJaw ?? "upper");
  const [assemblyId, setAssemblyId] = useState("");
  /** How much of a laid-over photograph shows; it holds while the matching is open, whatever happens to the points. */
  const [opacity, setOpacity] = useState(OVERLAY_OPACITY);
  const photos = record.assets.filter((a) => isCasePhoto(a.role));
  const assemblyRef =
    photos.find((a) => a.id === assemblyId) ?? photos.find((a) => a.role === "portrait") ?? photos[0];
  const allowed = (a: CaseAsset, b: CaseAsset) => a.id !== b.id && (!isCasePhoto(a.role) || isCasePhoto(b.role));
  const movingOptions = record.assets.filter((a) => record.assets.some((b) => allowed(a, b)));
  const [selected, setSelected] = useState(props.initialMovingId ?? "");
  const moving =
    movingOptions.find((a) => a.id === selected) ??
    movingOptions.find((a) => a.role === "retracted") ??
    movingOptions.find((a) => !isCasePhoto(a.role)) ??
    movingOptions[0];
  const references = record.assets.filter((a) => moving && allowed(moving, a));
  const [referenceId, setReferenceId] = useState(props.initialReferenceId ?? "");
  const reference =
    references.find((a) => a.id === referenceId) ?? references.find((a) => a.role === "portrait") ?? references[0];
  const choices = (assets: readonly CaseAsset[]) =>
    assets.map((a) => (
      <option key={a.id} value={a.id}>
        {roleLabels[a.role]} · {a.name}
      </option>
    ));
  return (
    <section className="sd-record-align" aria-label="Align records" data-step={step ? "" : undefined}>
      <div className="sd-record-heading">
        <h2>{step ? "Match the photos" : "Align records"}</h2>
        <div className="sd-record-ask" ref={setAsk} />
        <Button hint={step ? "Go back to the project files without matching the photos" : "Go back to the project files"} side="bottom"
          onPress={onClose}>{step ? "Back" : "Back to records"}</Button>
      </div>
      {!step && assemblyRef && record.registrations.length > 0 && (
        <div className="sd-record-tools">
          <Tooltip hint="Mark the same points on two records to lay one on the other" side="bottom">
            <button type="button" className="sd-button" aria-pressed={!combined} onClick={() => setCombined(false)}>
              Match points
            </button>
          </Tooltip>
          <Tooltip hint="See all the matched records laid over one reference photo" side="bottom">
            <button type="button" className="sd-button" aria-pressed={combined} onClick={() => setCombined(true)}>
              Combined view
            </button>
          </Tooltip>
        </div>
      )}
      {combined && assemblyRef ? (
        <>
          <label className="sd-record-selector">
            Reference photo
            <select value={assemblyRef.id} onChange={(e) => setAssemblyId(e.target.value)}>
              {choices(photos)}
            </select>
          </label>
          <Assembly
            key={assemblyRef.id}
            record={record}
            repository={props.repository}
            reference={assemblyRef}
            opacity={opacity}
            onOpacity={setOpacity}
          />
        </>
      ) : moving && reference ? (
        <>
          {!step && <div className="sd-record-selectors">
            <label>
              Moving record
              <select
                value={moving.id}
                onChange={(e) => {
                  setSelected(e.target.value);
                  setReferenceId("");
                }}
              >
                {choices(movingOptions)}
              </select>
            </label>
            <label>
              Reference record
              <select value={reference.id} onChange={(e) => setReferenceId(e.target.value)}>
                {choices(references)}
              </select>
            </label>
          </div>}
          {!step && isCasePhoto(moving.role) && isCasePhoto(reference.role) && (
            <label className="sd-record-selector">
              Match landmarks on
              <select
                aria-label="Jaw for photo alignment"
                value={jaw}
                onChange={(e) => setJaw(e.target.value === "lower" ? "lower" : "upper")}
              >
                <option value="upper">Upper teeth</option>
                <option value="lower">Lower teeth</option>
              </select>
            </label>
          )}
          <PairEditor
            key={moving.id + "/" + reference.id + "/" + jaw}
            {...props}
            moving={moving}
            reference={reference}
            jaw={jaw}
            ask={ask}
            opacity={opacity}
            onOpacity={setOpacity}
          />
        </>
      ) : (
        <p>Add a second record to align this project.</p>
      )}
    </section>
  );
}
