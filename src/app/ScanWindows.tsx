/**
 * The windows of the unfinished scan part (shown only with `?scans`): adding the scans, exporting crowns as STL,
 * how well the photograph is aligned to the scan, and the bar under the 3D view.
 */
import { useRef } from "react";
import { Scissors } from "@phosphor-icons/react";
import type { ScanRecord } from "../core/plan";
import { SCAN_FILE_ACCEPT, type ScanBounds, type SectionAxis, type SectionPlane } from "../scan";
import type { ScanCameraPreset } from "../scene/scanCamera";
import { Button, Segmented, Tooltip, Window } from "../ui/controls";

type Jaw = ScanRecord["jaw"];

/** A file picker kept off the screen, opened by its button. */
function HiddenFile(props: { readonly input: React.RefObject<HTMLInputElement | null>; readonly label?: string; readonly onFile: (file: File) => void }) {
  return (
    <input ref={props.input} className="sd-visually-hidden" type="file" accept={SCAN_FILE_ACCEPT} tabIndex={-1} aria-hidden="true"
      aria-label={props.label}
      onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (file) props.onFile(file);
      }} />
  );
}

export function AddScanWindow(props: {
  readonly onClose: () => void;
  readonly jaw: Jaw;
  readonly onJaw: (jaw: Jaw) => void;
  readonly opening: boolean;
  readonly onScan: (file: File, jaw: Jaw) => void;
  /** The scan loaded, and the opposing arch's, if any. */
  readonly scan: { readonly jaw: Jaw; readonly name: string } | null;
  readonly opposing: { readonly jaw: Jaw; readonly name: string } | null;
  readonly opposingOpening: boolean;
  readonly onOpposing: (file: File) => void;
  readonly onRemoveOpposing: () => void;
  readonly error: string | null;
}) {
  const scanInput = useRef<HTMLInputElement>(null), opposingInput = useRef<HTMLInputElement>(null);
  const { scan, opposing } = props;
  const other = scan?.jaw === "upper" ? "lower" : "upper";
  return (
    <Window label="Add scan" onClose={props.onClose}>
      <div className="sd-settings">
        <Segmented label="Jaw" value={props.jaw} options={[
          { value: "upper", word: "Upper", hint: "Take the next scan as the upper arch" },
          { value: "lower", word: "Lower", hint: "Take the next scan as the lower arch" },
        ]} onChange={props.onJaw} />
        <Button tone="accent" hint="Open a 3D scan of the arch from this computer" onPress={() => scanInput.current?.click()} disabled={props.opening}>Choose STL, PLY or OBJ</Button>
        <HiddenFile input={scanInput} onFile={(file) => props.onScan(file, props.jaw)} />
        {scan && (
          <div className="sd-opposing-section">
            <p className="sd-design-note">
              {opposing ? `Opposing ${opposing.jaw} arch: ${opposing.name}` : `Opposing ${other} arch in shared scan coordinates`}
            </p>
            <div className="sd-opposing-actions">
              <Button hint="Open a scan of the opposing arch in the same coordinates" onPress={() => opposingInput.current?.click()} disabled={props.opposingOpening}>
                {opposing ? `Replace ${other} arch` : `Add ${other} arch`}
              </Button>
              {opposing && <Button hint="Take the opposing arch out of the project" onPress={props.onRemoveOpposing}>Remove</Button>}
            </div>
            <HiddenFile input={opposingInput} label="Opposing arch file" onFile={props.onOpposing} />
          </div>
        )}
        {props.error && <p className="sd-design-error" role="alert">{props.error}</p>}
      </div>
    </Window>
  );
}

export function StlWindow(props: { readonly onClose: () => void; readonly busy: boolean; readonly hasScan: boolean; readonly onDownload: (withScan: boolean) => void }) {
  return (
    <Window label="Export STL" onClose={props.onClose}>
      <div className="sd-settings">
        <Button tone="accent" hint="Save the designed crowns alone as STL files" onPress={() => props.onDownload(false)} disabled={props.busy}>Crowns only</Button>
        <Button hint="Save the scan and the designed crowns as STL files in the scan's coordinates" onPress={() => props.onDownload(true)} disabled={!props.hasScan || props.busy}>Scan and crowns</Button>
        {props.busy && <p className="sd-design-note" role="status">Preparing STL</p>}
        <p className="sd-design-note">Separate surfaces in the original scan coordinates.</p>
      </div>
    </Window>
  );
}

export function AlignmentWindow(props: {
  readonly onClose: () => void;
  readonly residualPx: number;
  readonly residualMm: number;
  readonly focalSource: string;
  /** The crowns can be placed on the scan and none is placed yet. */
  readonly onPlace?: () => void;
  readonly onEditPoints: () => void;
}) {
  return (
    <Window label="Scan alignment" onClose={props.onClose}>
      <div className="sd-settings">
        <dl className="sd-alignment-details">
          <div><dt>Point fit (RMS)</dt><dd>{props.residualPx.toFixed(1)} px</dd></div>
          <div><dt>At camera depth</dt><dd>{props.residualMm.toFixed(2)} mm</dd></div>
          <div><dt>Focal length</dt><dd>{props.focalSource}</dd></div>
        </dl>
        {props.onPlace && <Button tone="accent" hint="Stand the designed crowns on the 3D scan" onPress={props.onPlace}>Place crowns on scan</Button>}
        <Button hint="Move the points that match the photo to the scan" onPress={props.onEditPoints}>Edit matching points</Button>
        <Button tone={props.onPlace ? "quiet" : "accent"} hint="Put this window away" onPress={props.onClose}>Done</Button>
      </div>
    </Window>
  );
}

/** Under the 3D view of the scan: the four angles and a cross-section through the scans (its plane, place, side). */
export function ReviewBar(props: {
  readonly bounds: ScanBounds;
  readonly preset: ScanCameraPreset | undefined;
  readonly section: SectionPlane | null;
  readonly onPreset: (preset: ScanCameraPreset) => void;
  readonly onSection: (section: SectionPlane | null) => void;
}) {
  const { bounds, section, onSection } = props;
  return (
    <div className="sd-review-bar" role="toolbar" aria-label="3D review">
      <div className="sd-review-group" role="group" aria-label="3D view angles">
        {([
          { id: "front", word: "Front" },
          { id: "left", word: "Left" },
          { id: "right", word: "Right" },
          { id: "occlusal", word: "Occlusal" },
        ] as const).map((preset) => (
          <Tooltip key={preset.id} hint={`Look at the scan from the ${preset.id === "occlusal" ? "biting surface" : preset.id}`} side="top">
            <button
              type="button"
              className="sd-review-chip"
              aria-pressed={props.preset === preset.id}
              onClick={() => props.onPreset(preset.id)}
            >
              {preset.word}
            </button>
          </Tooltip>
        ))}
      </div>
      <Tooltip hint={section ? "Show the scans whole again" : "Cut through the scans to see them in section"} side="top">
        <button
          type="button"
          className="sd-review-chip"
          aria-pressed={section !== null}
          onClick={() => {
            if (section) onSection(null);
            else onSection({ axis: "x", offsetMm: Number(bounds.center.x.toFixed(1)), flip: false });
          }}
        >
          <Scissors weight="regular" aria-hidden="true" />
          Section
        </button>
      </Tooltip>
      {section && (
        <div className="sd-review-section" role="group" aria-label="Cross-section controls">
          <div className="sd-review-group">
            {([
              { axis: "x", word: "Sagittal" },
              { axis: "z", word: "Frontal" },
              { axis: "y", word: "Occlusal" },
            ] as const satisfies readonly { axis: SectionAxis; word: string }[]).map((item) => (
              <Tooltip key={item.axis} hint={`Cut the scans along a ${item.word.toLowerCase()} plane`} side="top">
                <button
                  type="button"
                  className="sd-review-chip"
                  aria-pressed={section.axis === item.axis}
                  onClick={() => onSection({
                    axis: item.axis,
                    offsetMm: Number(bounds.center[item.axis].toFixed(1)),
                    flip: section.flip,
                  })}
                >
                  {item.word}
                </button>
              </Tooltip>
            ))}
          </div>
          <input
            type="range"
            className="sd-review-slider"
            aria-label="Section position"
            min={Number(bounds.min[section.axis].toFixed(1))}
            max={Number(bounds.max[section.axis].toFixed(1))}
            step={0.2}
            value={section.offsetMm}
            onChange={(event) => onSection({ ...section, offsetMm: Number(event.target.value) })}
          />
          <span className="sd-review-mm">{section.offsetMm.toFixed(1)} mm</span>
          <Tooltip hint="Show the other side of the cut" side="top">
            <button
              type="button"
              className="sd-review-chip"
              aria-pressed={!!section.flip}
              onClick={() => onSection({ ...section, flip: !section.flip })}
            >
              Flip
            </button>
          </Tooltip>
        </div>
      )}
    </div>
  );
}
