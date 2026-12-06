/**
 * The controls of the pair editor: what to mark next (`PairInstruction`), the row under the two records
 * (`PairTools`), and its keys (`usePairKeys`). Apart from the pair editor because they only show and take what the
 * editor decides; each press is the editor's.
 */
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { MatchFeature } from "../face/matchAnchors";
import type { CaseRecordAlignment } from "../project/recordAlignment";
import { Button, Tooltip } from "../ui/controls";
import { MatchGuide } from "./MatchGuide";
import { OverlayOpacity } from "./RecordOverlay";
import type { AutoState } from "./usePhotoMatch";

/**
 * What to mark next. Between two photographs the only words are what to mark next; they stand beside the title
 * (`ask`), not over the work. Between scans, or a scan and a photo, a line under the title.
 */
export function PairInstruction(props: {
  readonly guided: boolean;
  /** Where the words between two photographs stand: beside the title. */
  readonly ask: HTMLElement | null;
  readonly autoState: AutoState;
  readonly jaw: "upper" | "lower";
  /** The place asked for now, and those marked. */
  readonly asked: MatchFeature | undefined;
  readonly marked: ReadonlySet<MatchFeature>;
  readonly onAsk: (feature: MatchFeature) => void;
  readonly shared: boolean;
  /** Two scans of opposing jaws. */
  readonly antagonist: boolean;
  readonly editIndex: number | null;
  /** The overlay is shown over a fit. */
  readonly reviewing: boolean;
  readonly prompt: string;
  readonly min: number;
}) {
  const { guided, ask, autoState, asked, editIndex } = props;
  return guided ? (
    ask &&
    createPortal(
      <p className="sd-record-instruction" role="status" data-match={autoState}>
        {autoState === "finding" ? (
          "Matching…"
        ) : (
          asked && (
            <>
            {/* Without a match of its own the program asks for the places by hand; Retracted photo alone stands beside Continue. */}
            <MatchGuide jaw={props.jaw} asked={asked} done={props.marked} onAsk={props.onAsk} />
            </>
          )
        )}
      </p>,
      ask,
    )
  ) : (
    <p className="sd-record-instruction" role="status">
      {props.shared
        ? "Review the scans together in their original position."
        : props.antagonist
          ? "Opposing jaws need a shared bite coordinate frame. Otherwise align each jaw to the portrait."
          : editIndex !== null
            ? `Point ${editIndex + 1}: drag it or use the arrow keys. Delete removes it.`
            : props.reviewing
              ? "Review the overlay. Drag a point to adjust it."
              : `${props.prompt} Use at least ${props.min} matching landmarks.`}
    </p>
  );
}

/**
 * The keys of the pair editor: ⌘Z / Ctrl+Z takes a change of the points back and ⇧⌘Z or Ctrl+Y brings it again;
 * Escape lets go of a waiting point or the chosen one; Delete removes the chosen point. Read afresh on every render.
 */
export function usePairKeys(now: {
  readonly undo: () => void;
  readonly redo: () => void;
  readonly removeSelected: () => void;
  readonly cancelPending: () => void;
  readonly deselect: () => void;
  readonly pending: unknown;
  readonly editIndex: number | null;
}) {
  const keys = useRef(now);
  keys.current = now;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const field = event.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName);
      const now = keys.current;
      const z = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z";
      if (z || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "y")) {
        if (field && (event.target as HTMLInputElement).type === "text") return;
        event.preventDefault();
        if (z && !event.shiftKey) now.undo();
        else now.redo();
      } else if (field) return;
      else if (event.key === "Escape" && (now.pending || now.editIndex !== null)) {
        event.preventDefault();
        if (now.pending) now.cancelPending();
        else now.deselect();
      } else if ((event.key === "Delete" || event.key === "Backspace") && now.editIndex !== null) {
        event.preventDefault();
        now.removeSelected();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

/**
 * The row under the two records being matched: mark the set anew by hand, remove the chosen point, undo and redo
 * (scans), the overlay and how much of it shows, the fit's residual (scans), what does not fit, the retracted
 * photograph alone when no match is found, and Save or Continue.
 */

export function PairTools(props: {
  /** Two photographs: the program names the places and offers the match. */
  readonly guided: boolean;
  readonly autoState: AutoState;
  readonly pairCount: number;
  /** A place is asked for now; a point waits for its match. */
  readonly asking: boolean;
  readonly pending: boolean;
  readonly saving: boolean;
  /** Two scans in one coordinate frame: no points at all. */
  readonly shared: boolean;
  readonly editIndex: number | null;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly result: CaseRecordAlignment | undefined;
  readonly preview: boolean;
  readonly onPreview: (preview: boolean) => void;
  readonly opacity: number;
  readonly onOpacity: (value: number) => void;
  readonly problem: string;
  readonly onMarkByHand: () => void;
  readonly onRemove: () => void;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly onAlone: (() => void) | undefined;
  /** On the way to the design: Continue instead of Save. */
  readonly continues: boolean;
  readonly onDone: () => void;
}) {
  const { guided, autoState, pairCount, asking, pending, saving, shared, editIndex, result, preview, problem } = props;
  return (
    <div className="sd-record-tools">
      {guided && (autoState === "finding" || (pairCount > 0 && !asking && !pending)) && (
        // Beside a set that stands complete — offered, saved or marked — the way to mark it anew.
        <Button disabled={saving} hint="Clear these points and mark the same places on both photos yourself" onPress={props.onMarkByHand}>
          Mark by hand
        </Button>
      )}
      {!shared && editIndex !== null && (
        <Button disabled={saving} hint="Take the chosen point off both records" onPress={props.onRemove}>
          Remove point
        </Button>
      )}
      {!shared && !guided && (
        <>
          <Button disabled={saving || !props.canUndo} hint="Take back the last change to the points" onPress={props.onUndo}>
            Undo
          </Button>
          <Button disabled={saving || !props.canRedo} hint="Bring back the last change to the points Undo took away" onPress={props.onRedo}>
            Redo
          </Button>
        </>
      )}
      <Tooltip hint={preview ? "Show the two records side by side again" : "Lay one record over the other to check how well they match"} side="top">
        <button
          type="button"
          className="sd-button"
          disabled={!result || pending}
          aria-pressed={preview}
          onClick={() => props.onPreview(!preview)}
        >
          Overlay
        </button>
      </Tooltip>
      {guided && (
        // Beside the switch of the overlay: how much of the laid-over photograph shows. Moved while the
        // overlay is off, it puts the overlay on.
        <OverlayOpacity
          value={props.opacity}
          disabled={!result || pending}
          onChange={(value) => {
            props.onOpacity(value);
            props.onPreview(true);
          }}
        />
      )}
      {result && !shared && !guided && (
        <output>
          RMS{" "}
          {result.kind === "mesh"
            ? result.rmsMm.toFixed(2) + " mm"
            : (result.kind === "photo" ? result.rmsPx : result.registration.result.camera.residual.px).toFixed(
                1,
              ) + " px"}
        </output>
      )}
      {guided && problem && (
        // Said where the eye already is, in a row that is there anyway: the photographs keep their place.
        <span className="sd-record-error" role="alert">
          {problem}
        </span>
      )}
      {guided && props.onAlone && autoState === "unavailable" && (
        // No match of its own: the way on is the retracted photograph alone, as plain as Continue; the hand's
        // way (the places asked for on the photographs) stands beside it, and Align brings the matching back.
        <span className="sd-record-alone">
          <Button tone={pairCount < 3 ? "accent" : undefined} disabled={saving} hint="Design on the retracted photo without matching it to the portrait" onPress={props.onAlone}>
            Retracted photo alone
          </Button>
        </span>
      )}
      <Button tone="accent" disabled={!result || pending || saving} onPress={props.onDone}
        hint={props.continues ? "Keep this match and go on to choose the teeth to design" : "Keep this match between the records"}>
        {saving ? "Saving…" : props.continues ? "Continue" : "Save alignment"}
      </Button>
    </div>
  );
}
