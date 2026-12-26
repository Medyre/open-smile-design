/**
 * What the photographs show, at the bottom of the editor: Before / Compare / After, the facial references, the
 * outlines of the designed teeth, their measures, the scene's layers and the view (black and white, mirrored). The Layers and View
 * windows open over the scene (`DisplayWindows`, placed in the scene by the editor); their buttons stand in the
 * bottom rail (`PhotoDisplayRail`). Which of the two windows is open is `useDisplayWindows`.
 */
import { useCallback, useState, type Dispatch, type SetStateAction } from "react";
import { ArrowsOut, CircleHalf, Eye, FlipHorizontal, ImageSquare, Stack } from "@phosphor-icons/react";
import type { Display } from "../core/view";
import { BottomChoice, BottomSwitch, RailGap, Tooltip, Window } from "../ui/controls";
import { DentalSymbol, FaceLinesIcon, ToothIcon } from "../ui/icons";

const SHOWN_OPTIONS = [
  { value: "before", word: "Before", hint: "Show the photographs as taken" },
  { value: "compare", word: "Compare", hint: "Show before and after on one photo, parted by a line you can drag" },
  { value: "after", word: "After", hint: "Show the photos with the designed teeth" },
] as const;

export type DisplayFlag = "lines" | "teeth" | "measures" | "monochrome" | "mirror";
export type DisplayLayer = "photo" | "teeth" | "gum";

/** Which of the two display windows is open: at most one. */
export function useDisplayWindows() {
  const [open, setOpen] = useState<"layers" | "view" | null>(null);
  const close = useCallback(() => setOpen(null), []);
  return {
    layers: open === "layers",
    view: open === "view",
    toggle: (which: "layers" | "view") => setOpen((now) => (now === which ? null : which)),
    close,
    /** The View window goes when it has nothing to offer. */
    closeView: useCallback(() => setOpen((now) => (now === "view" ? null : now)), []),
  };
}
export type DisplayWindowsState = ReturnType<typeof useDisplayWindows>;

/** A display switch turned over, and a layer switched on or off (all layers on is no `hidden` at all). */
export const flipDisplay = (key: DisplayFlag) => (d: Display): Display => ({ ...d, [key]: !d[key] });
export const flipLayer = (key: DisplayLayer) => (d: Display): Display => {
  const hidden = { ...d.hidden, [key]: !d.hidden?.[key] };
  return { ...d, hidden: hidden.photo || hidden.teeth || hidden.gum ? hidden : undefined };
};

/** The Layers and View windows, over the scene. */
export function DisplayWindows(props: {
  readonly onPreview?: () => void;
  readonly windows: DisplayWindowsState;
  readonly display: Display;
  readonly shown: Display;
  readonly setDisplay: Dispatch<SetStateAction<Display>>;
  /** The photographs are held as they are (a colour being picked, photographs being matched): nothing to switch. */
  readonly displayOff: boolean;
  readonly mirrorOff: boolean;
  /** The gum's layer is off as asked and not held on by the Gingiva stage. */
  readonly gumLayerOff: boolean;
  /** The Gingiva stage is open: it always shows the gum's layer. */
  readonly gingivaStage: boolean;
}) {
  const { windows, display, shown, setDisplay } = props;
  return <>
    {windows.layers && !props.displayOff && (
      // The scene's three layers, each drawn on its own: the photograph with its references, the designed teeth,
      // and the gum's adaptation to them.
      <Window label="Layers" title="Layers" className="sd-view-window sd-layers-window" onClose={windows.close}>
        <div className="sd-view-options">
          <BottomSwitch word="Photo" icon={<ImageSquare weight="regular" aria-hidden="true" />}
            hint={display.hidden?.photo ? "Show the photograph and its references" : "Hide the photograph and its references"}
            on={!display.hidden?.photo} onToggle={() => setDisplay(flipLayer("photo"))} />
          <BottomSwitch word="Teeth" icon={<ToothIcon />}
            hint={display.hidden?.teeth ? "Show the designed teeth" : "Hide the designed teeth"}
            on={!display.hidden?.teeth} onToggle={() => setDisplay(flipLayer("teeth"))} />
          <BottomSwitch word="Gum fit" icon={<DentalSymbol name="gingiva" />}
            hint={props.gingivaStage ? "Fit the gum to the designed teeth, always on while the gingiva is edited" : display.hidden?.gum ? "Fit the gum to the designed teeth" : "Show the teeth without fitting the gum to them"}
            on={!props.gumLayerOff} disabled={props.gingivaStage} onToggle={() => setDisplay(flipLayer("gum"))} />
        </div>
      </Window>
    )}
    {windows.view && (
      <Window label="View settings" title="View" className="sd-view-window" onClose={windows.close}>
        <div className="sd-view-options">
          {props.onPreview && (
            <Tooltip hint="See the design without guides and hold the picture to see the original" side="left">
              <button type="button" className="sd-switch sd-preview-open" aria-haspopup="dialog" onClick={props.onPreview}>
                <span className="sd-switch-icon"><ArrowsOut aria-hidden="true" /></span><span className="sd-switch-word">Smile preview</span>
              </button>
            </Tooltip>
          )}
          <BottomSwitch word="Black and white" icon={<CircleHalf weight="regular" aria-hidden="true" />}
            hint="Show the picture without colour to judge the lightness of the teeth" on={!!shown.monochrome} disabled={props.displayOff}
            onToggle={() => setDisplay(flipDisplay("monochrome"))} />
          <BottomSwitch word="Mirror photo" icon={<FlipHorizontal weight="regular" aria-hidden="true" />}
            hint="Flip the picture left to right to judge the balance of the smile with fresh eyes" on={!!shown.mirror} disabled={props.mirrorOff}
            onToggle={() => setDisplay(flipDisplay("mirror"))} />
        </div>
      </Window>
    )}
  </>;
}

/** The photographs' part of the bottom rail. */
export function PhotoDisplayRail(props: {
  readonly windows: DisplayWindowsState;
  readonly display: Display;
  readonly shown: Display;
  readonly setDisplay: Dispatch<SetStateAction<Display>>;
  readonly displayOff: boolean;
  readonly viewAvailable: boolean;
  /** The references are being edited (the Face stage): shown and not switched off meanwhile. */
  readonly referencesHeld: boolean;
  /** No facial references to show: the retracted photograph alone is on screen. */
  readonly referencesAbsent: boolean;
  /** What is shown is held as it is for a moment (a colour picked, photographs matched). */
  readonly held: boolean;
  readonly showWaxup: boolean;
  /** Before: the photographs as they were taken. */
  readonly bare: boolean;
}) {
  const { windows, display, shown, setDisplay } = props;
  return <>
    <BottomChoice
      label="Before and after"
      value={shown.split !== null ? "compare" : shown.after ? "after" : "before"}
      options={SHOWN_OPTIONS}
      disabled={props.displayOff}
      onChoose={(choice) => setDisplay((d) => choice === "compare"
        ? { ...d, split: d.split === null ? 0.5 : null }
        : { ...d, after: choice === "after", split: null })}
    />
    <RailGap />
    <BottomSwitch word="References" icon={<FaceLinesIcon />}
      hint={props.referencesHeld ? "Show the facial references, which stay on while they are edited"
        : props.referencesAbsent ? "Show the facial references, which are drawn on the portrait only"
        : shown.lines ? "Hide the facial references" : "Show the facial references"}
      on={!props.referencesAbsent && (shown.lines || (props.referencesHeld && !props.held))}
      disabled={props.displayOff || props.referencesHeld || props.referencesAbsent} onToggle={() => setDisplay(flipDisplay("lines"))} />
    <BottomSwitch word="Outline" icon={<DentalSymbol name="outline" />}
      hint={props.showWaxup ? "Show the outlines of the designed teeth, which are not drawn over the wax-up"
        : props.bare && !props.held ? "Show the outlines of the designed teeth, which Before leaves off"
        : shown.teeth ? "Hide the outlines of the designed teeth" : "Show the outlines of the designed teeth"}
      on={shown.teeth} disabled={props.displayOff || props.showWaxup || props.bare} onToggle={() => setDisplay(flipDisplay("teeth"))} />
    <BottomSwitch word="Measures" icon={<DentalSymbol name="measure" />}
      hint={props.showWaxup ? "Show the design's proportions on the photo, which are not drawn over the wax-up"
        : props.bare && !props.held ? "Show the design's proportions on the photo, which Before leaves off"
        : shown.measures ? "Hide the measures of the design" : "Show the proportions, zenith steps and tilts of the design on the photo"}
      on={!!shown.measures} disabled={props.displayOff || props.showWaxup || props.bare} onToggle={() => setDisplay(flipDisplay("measures"))} />
    <RailGap />
    <Tooltip hint="Show or hide the photo, the designed teeth and the gum fit one by one" side="top">
      <button type="button" className="sd-switch" aria-haspopup="dialog" aria-expanded={windows.layers && !props.displayOff}
        data-on={windows.layers || display.hidden ? "" : undefined}
        disabled={props.displayOff} onClick={() => windows.toggle("layers")}>
        <span className="sd-switch-icon"><Stack weight="regular" aria-hidden="true" /></span>
        <span className="sd-switch-word">Layers</span>
      </button>
    </Tooltip>
    <Tooltip hint="Look at the picture in black and white or mirrored" side="top">
      <button type="button" className="sd-switch" aria-haspopup="dialog" aria-expanded={windows.view && props.viewAvailable}
        data-on={windows.view || shown.monochrome || shown.mirror ? "" : undefined}
        disabled={!props.viewAvailable} onClick={() => windows.toggle("view")}>
        <span className="sd-switch-icon"><Eye weight="regular" aria-hidden="true" /></span>
        <span className="sd-switch-word">View</span>
      </button>
    </Tooltip>
  </>;
}
