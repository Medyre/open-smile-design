/**
 * How the editor is looking at the design, as the hand set it: what is asked to be shown (Before / Compare / After,
 * the references, the layers, black and white, mirrored), which display window is open, the photograph's own gum
 * margin over the design, the framing of the photographs, whether the portrait is on screen, and the original
 * peeked at from the library. None of it is a step of the history. Apart from the editor because the stages, the
 * resumed design and the rails all set it; what is shown from it is `useShownDisplay`.
 */
import { useState } from "react";
import { DEFAULT_DISPLAY, type Display } from "../core/view";
import { useDisplayWindows } from "./DisplayControls";

export function useEditorView() {
  // A design shows its proposal: After. Before is the photographs bare (the design not drawn over them).
  const [display, setDisplay] = useState<Display>({ ...DEFAULT_DISPLAY, after: true });
  const displayWindows = useDisplayWindows();
  const [showPhotoMargin, setShowPhotoMargin] = useState(false);
  // The teeth are worked on close: the mouth is near unless the face is asked for. The picture stays where the person
  // left it: no stage, window or chart re-frames it (a moving picture is felt as jerking). Only the wheel, a drag, a
  // double press (fit) and the thumbnail move it.
  const [framing, setFraming] = useState<"face" | "mouth">("mouth");
  // Whether the portrait is on screen (a stage may give the room to the retracted photograph alone).
  const [portraitShown, setPortraitShown] = useState(true);
  const [peekingOriginal, setPeekingOriginal] = useState(false);
  return {
    display, setDisplay, displayWindows, showPhotoMargin, setShowPhotoMargin, framing, setFraming,
    portraitShown, setPortraitShown, peekingOriginal, setPeekingOriginal,
  };
}
export type EditorView = ReturnType<typeof useEditorView>;
