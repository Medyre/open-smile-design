/**
 * Export, from the top bar: what can go out of the page, one press each that gives the file. The video from a clip
 * asks for the clip first; the STL opens its own window (with the scans).
 */
import { useRef } from "react";
import { DownloadSimple, Export, FilmStrip, VideoCamera } from "@phosphor-icons/react";
import { VIDEO_ACCEPT } from "../export/video";
import { Tooltip, Window } from "../ui/controls";
import { DentalSymbol } from "../ui/icons";

export function ExportWindow(props: {
  readonly onClose: () => void;
  /** A press is being worked on: the picture or a packed file. */
  readonly busy: boolean;
  /** A picture of before and after (the photographs, not the 3D view). */
  readonly onComparison?: () => void;
  /** The presentation page: one HTML file named after the project (it prints itself). */
  readonly onPresentation?: () => void;
  /** A video moves the face: a retracted photograph alone has none to move. */
  readonly onVideo?: () => void;
  /** The design over a frontal clip of the same smile, once the clip is chosen. */
  readonly onClip?: (file: File) => void;
  readonly onStl?: () => void;
  /** The one-design bundle with its plan and crowns (with the scans, and the bare editor); the work itself is ⌘S. */
  readonly onCaseFile?: () => void;
}) {
  const clip = useRef<HTMLInputElement>(null);
  return (
    <Window label="Export" className="sd-export-window" onClose={props.onClose}>
      <div className="sd-export-list">
        {props.onComparison && (
          <Tooltip hint="Save one picture of the photos before and after the design" side="right">
            <button type="button" aria-label="Download before and after" disabled={props.busy} onClick={props.onComparison}>
              <DownloadSimple weight="regular" aria-hidden="true" /><span>Before and after</span><small>PNG</small>
            </button>
          </Tooltip>
        )}
        {props.onPresentation && (
          <Tooltip hint="Save a page that shows the design's views and prints itself" side="right">
            <button type="button" aria-label="Download presentation" disabled={props.busy} onClick={props.onPresentation}>
              <Export weight="regular" aria-hidden="true" /><span>Presentation</span><small>HTML</small>
            </button>
          </Tooltip>
        )}
        {props.onVideo && (
          <Tooltip hint="Save a short video of the portrait going from before to after" side="right">
            <button type="button" aria-label="Download video" disabled={props.busy} onClick={props.onVideo}>
              <VideoCamera weight="regular" aria-hidden="true" /><span>Video</span><small>before and after</small>
            </button>
          </Tooltip>
        )}
        {props.onClip && (
          <>
            <Tooltip hint="Choose a frontal clip of the same smile and save it with the design laid over it" side="right">
              <button type="button" aria-label="Video from a clip" disabled={props.busy} onClick={() => clip.current?.click()}>
                <FilmStrip weight="regular" aria-hidden="true" /><span>Video</span><small>from a clip</small>
              </button>
            </Tooltip>
            <input ref={clip} className="sd-visually-hidden" type="file" tabIndex={-1} aria-hidden="true" accept={VIDEO_ACCEPT}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) props.onClip?.(file);
              }} />
          </>
        )}
        {props.onStl && (
          <Tooltip hint="Save the designed crowns as a 3D file" side="right">
            <button type="button" aria-label="Export STL" onClick={props.onStl}>
              <DentalSymbol name="shape" /><span>STL</span><small>crowns</small>
            </button>
          </Tooltip>
        )}
        {props.onCaseFile && (
          <Tooltip hint="Save the design with its photographs and scans in one ZIP file" side="right">
            <button type="button" aria-label="Download project ZIP" disabled={props.busy} onClick={props.onCaseFile}>
              <DownloadSimple weight="regular" aria-hidden="true" /><span>Project</span><small>ZIP</small>
            </button>
          </Tooltip>
        )}
      </div>
    </Window>
  );
}
