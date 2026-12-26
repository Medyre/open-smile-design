/**
 * The editor's keys: Enter finishes the chart that follows new photographs, Escape puts away the first thing open
 * (a pick, a preview, a pairing of points, a short tool, the tooth's window), ⌘Z and ⇧⌘Z (Ctrl+Z, Ctrl+Y elsewhere)
 * walk the history, or take back a press while the row is placed. Apart from the editor because it reads everything
 * that can be open, in the order Escape takes it.
 */
import { useEffect, useRef, type RefObject } from "react";
import { IS_MAC } from "./TopBar";
import type { DesignHistory } from "./useDesignHistory";
import type { PhotoPicks } from "./usePhotoPicks";
import type { ScanWork } from "./useScanWork";
import type { ScopeChart } from "./useScopeChart";
import type { Stages } from "./useStages";

/** A key or a paste in a field belongs to the field. */
export function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT";
}

export function useEditorKeys({ root, doc, tools, scans, scope, picks }: {
  readonly root: RefObject<HTMLElement | null>;
  readonly doc: DesignHistory;
  readonly tools: Stages;
  readonly scans: ScanWork;
  readonly scope: ScopeChart;
  readonly picks: PhotoPicks;
}) {
  const { setGingivalPreview, undo, redo } = doc;
  const { panel, setPanel, tool, cancelTool, introScope, shadePick, gumPreview, placing, pickingJunction, setPickingJunction,
    archReference, setArchReference, anchoringTooth, setAnchoringTooth } = tools;
  const { waxupReview, registration } = scans;
  const { scopeDraft, applyTreatmentSelection } = scope;
  const { finishShadePick, cancelPlacing, backPlacing } = picks;

  // Read afresh on every render: the listener stays, what it reads is always the screen as it is.
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    const el = root.current;
    const inside = !!el && (e.target === document.body || (e.target instanceof Node && el.contains(e.target)));
    if (!inside) return;
    // Enter finishes the chart that follows new photographs (a tooth's own button still takes its Enter);
    // Escape there leaves the teeth proposed.
    if (e.key === "Enter" && panel === "scope" && introScope && scopeDraft.length
      && !(e.target instanceof Element && e.target.closest("button, input, select, textarea, a"))) {
      e.preventDefault();
      void applyTreatmentSelection();
      return;
    }
    // Escape puts away the first of these that is open.
    const escapes: readonly (readonly [unknown, () => void])[] = [
      [shadePick, finishShadePick],
      [gumPreview, () => setGingivalPreview(null)],
      [placing, cancelPlacing],
      [pickingJunction, () => setPickingJunction(false)],
      [archReference, () => setArchReference(null)],
      [waxupReview.draft, waxupReview.cancel],
      [anchoringTooth !== null, () => setAnchoringTooth(null)],
      [registration.draft, registration.cancel],
      // A short correction on the photo (the references, the lips) is taken back. The Teeth stage is long work:
      // there Escape only puts a window away, and taking the stage back is its Cancel.
      [tool === "lines" || tool === "mouth", () => { cancelTool(); if (panel === "proportions") setPanel(null); }],
      // Switching between Gingiva and Colour keeps their shared window mounted.
      // Escape must work even when focus is now on the rail or the photo.
      [panel === "proportions", () => { doc.setMorphPreview(null); setPanel(null); }],
      [panel === "tooth", () => setPanel(null)],
    ];
    const open = e.key === "Escape" && escapes.find(([shown]) => shown);
    if (open) {
      e.preventDefault();
      open[1]();
      return;
    }
    const mod = IS_MAC ? e.metaKey : e.ctrlKey;
    if (!mod || e.altKey || isEditable(e.target)) return;
    const key = e.key.toLowerCase();
    if (key === "z") {
      e.preventDefault();
      if (placing) { if (!e.shiftKey) backPlacing(); }
      else if (e.shiftKey) redo();
      else undo();
    } else if (key === "y" && !IS_MAC) {
      e.preventDefault();
      if (!placing) redo();
    }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keys.current(e);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
}
