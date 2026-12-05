import { useRef } from "react";
import type { ProjectWaxupRegistration } from "../project";
import { SCAN_FILE_ACCEPT, type LoadedScan } from "../scan";
import type { SharedFrameEvidence } from "../waxup/sharedFrame";
import { Button } from "../ui/controls";

type Props = {
  readonly waxup: LoadedScan | null;
  readonly registration: ProjectWaxupRegistration | null;
  readonly opening: boolean;
  readonly sharedFrame: { readonly checking: boolean; readonly evidence: SharedFrameEvidence | null };
  readonly error: string | null;
  readonly onFile: (file: File) => void;
  readonly sameFrame: () => void;
  readonly mark: () => void;
  readonly exportAligned: () => void;
};

export function WaxupOptions({ waxup, registration, opening, sharedFrame, error, onFile, sameFrame, mark, exportAligned }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const alignment = registration?.alignment;
  return (
    <div className="sd-settings">
      <Button disabled={opening} onPress={() => input.current?.click()}>{waxup ? "Replace wax-up" : "Choose STL, PLY or OBJ"}</Button>
      <input
        ref={input}
        className="sd-visually-hidden"
        type="file"
        accept={SCAN_FILE_ACCEPT}
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onFile(file);
        }}
      />
      {waxup && (
        <>
          {alignment?.kind === "rigid" && (
            <dl className="sd-alignment-details">
              <div><dt>Landmark fit (RMS)</dt><dd>{alignment.residual.rmsMm.toFixed(2)} mm</dd></div>
              <div><dt>Largest residual</dt><dd>{alignment.residual.maxMm.toFixed(2)} mm</dd></div>
            </dl>
          )}
          {alignment?.kind === "same-frame" && <p className="sd-design-note">Using the scan's original coordinates.</p>}
          {!alignment && sharedFrame.checking && <p role="status" className="sd-design-note">Checking shared coordinates</p>}
          {!alignment && sharedFrame.evidence && (
            <p role="status" className="sd-design-note">Matching surface points suggest shared coordinates.</p>
          )}
          {alignment?.kind !== "same-frame" && (
            <Button disabled={opening} onPress={sameFrame}>Use the scan's coordinates</Button>
          )}
          <Button tone="accent" disabled={opening} onPress={mark}>{registration?.pairs.length ? "Edit matching points" : "Mark matching points"}</Button>
          {alignment && <Button disabled={opening} onPress={exportAligned}>Download aligned wax-up</Button>}
        </>
      )}
      {error && <p role="alert" className="sd-design-error">{error}</p>}
    </div>
  );
}
