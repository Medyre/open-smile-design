/**
 * The bottom rail: what is shown. Over the photographs, the photo's switches (`PhotoDisplayRail`) and the scan's
 * outline once aligned; over the 3D view, the original scan, the opposing arch, the crowns and the wax-up; and the
 * switch between the photographs and the 3D view. Apart from the editor because it is one rail of the page.
 */
import { Stack } from "@phosphor-icons/react";
import type { Dispatch, SetStateAction } from "react";
import type { Display } from "../core/view";
import { BottomSwitch, Rail } from "../ui/controls";
import { DentalSymbol, ToothIcon } from "../ui/icons";
import { PhotoDisplayRail, type DisplayWindowsState } from "./DisplayControls";
import type { ScanWork } from "./useScanWork";
import type { ShownDisplay } from "./useShownDisplay";

export function DisplayRail({ display, setDisplay, displayWindows, shown, scans, resetTools }: {
  readonly display: Display;
  readonly setDisplay: Dispatch<SetStateAction<Display>>;
  readonly displayWindows: DisplayWindowsState;
  readonly shown: ShownDisplay;
  readonly scans: ScanWork;
  readonly resetTools: () => void;
}) {
  const { scan, opposingScan, scanInView, originalInView, setShowScan, showWaxup, setShowWaxup, showOpposing3d,
    setShowOpposing3d, showCrowns3d, setShowCrowns3d, crownOverlay, alignedWaxupOverlay, registration, waxupReview } = scans;
  return (
    <Rail side="bottom" label="Display" className="sd-display">
      {!originalInView ? (
        <>
          <PhotoDisplayRail windows={displayWindows} display={display} shown={shown.shownDisplay} setDisplay={setDisplay}
            displayOff={shown.displayOff} viewAvailable={shown.haveViewOptions} referencesHeld={shown.referencesHeld}
            referencesAbsent={shown.referencesAbsent} held={shown.heldDisplay !== null} showWaxup={showWaxup} bare={shown.bare} />
          {registration.accepted && !scanInView && !registration.draft && (
            <BottomSwitch word="Overlay" hint="Lay the aligned scan's outline over the photo" icon={<DentalSymbol name="align" />} on={registration.overlay} onToggle={() => registration.setOverlay(!registration.overlay)} />
          )}
        </>
      ) : (
        !registration.draft && !waxupReview.draft && (
          <>
            {(opposingScan || crownOverlay || alignedWaxupOverlay) && (
              <BottomSwitch
                word="Original"
                hint="Show the scan as taken, without the design"
                icon={<DentalSymbol name="scan" />}
                on={waxupReview.showOriginal}
                onToggle={() => waxupReview.setShowOriginal(!waxupReview.showOriginal)}
              />
            )}
            {opposingScan && (
              <BottomSwitch
                word="Opposing"
                hint="Show the opposing arch in the 3D view"
                icon={<Stack weight="regular" />}
                on={showOpposing3d}
                onToggle={() => setShowOpposing3d(!showOpposing3d)}
              />
            )}
            {crownOverlay && (
              <BottomSwitch
                word="Crowns"
                hint="Show the designed crowns in the 3D view"
                icon={<ToothIcon />}
                on={showCrowns3d}
                onToggle={() => setShowCrowns3d(!showCrowns3d)}
              />
            )}
            {alignedWaxupOverlay && (
              <BottomSwitch
                word="Wax-up"
                hint="Show the wax-up in the 3D view"
                icon={<DentalSymbol name="waxup" />}
                on={showWaxup}
                onToggle={() => setShowWaxup(!showWaxup)}
              />
            )}
          </>
        )
      )}
      {scan && (
        <BottomSwitch word="Scan" hint={scanInView ? "Go back from the 3D scan to the photographs" : "Show the 3D scan instead of the photographs"} icon={<DentalSymbol name="scan" />} on={scanInView} disabled={!!registration.draft || !!waxupReview.draft} onToggle={() => {
          resetTools();
          setShowScan(!scanInView);
        }} />
      )}
    </Rail>
  );
}
