/**
 * The left rail: the objects of the design. The photograph's thumbnail (in a project it frames the whole face or
 * the mouth, with the near framing marked; alone it chooses another photo), and behind `?scans` the scan, the
 * wax-up, and over the 3D view the chart and the list of teeth. Apart from the editor because it is one rail of the
 * page with its own few rules.
 */
import { CornersIn, CornersOut } from "@phosphor-icons/react";
import { useMemo, type Dispatch, type SetStateAction } from "react";
import type { Display, ViewPlan } from "../core/view";
import { IconButton, Rail, Tooltip } from "../ui/controls";
import { DentalSymbol, TeethRowIcon } from "../ui/icons";
import { SCANS } from "./features";
import { ToothList } from "./TeethStrip";
import type { ScanWork } from "./useScanWork";
import type { ScopeChart } from "./useScopeChart";
import type { Stages } from "./useStages";
import type { ToothSelection } from "./useToothSelection";

export function ObjectsRail({ dock, portraitShown, plan, inCase, alone, tools, scope, scans, selection, framing, setFraming, setDisplay, choosePhoto, backToRecords }: {
  readonly plan: ViewPlan;
  readonly dock: (node: HTMLDivElement | null) => void;
  readonly portraitShown: boolean;
  /** A design of a project: its records are changed among the project files. */
  readonly inCase: boolean;
  /** The design stands on a retracted photograph alone. */
  readonly alone: boolean;
  readonly tools: Stages;
  readonly scope: ScopeChart;
  readonly scans: ScanWork;
  readonly selection: ToothSelection;
  readonly framing: "face" | "mouth";
  readonly setFraming: (framing: "face" | "mouth") => void;
  readonly setDisplay: Dispatch<SetStateAction<Display>>;
  readonly choosePhoto: () => void;
  readonly backToRecords: () => Promise<void>;
}) {
  const { panel, setPanel, tool, finishTool, setArchReference, setIntroScope, placing } = tools;
  const { scan, waxup, scanInView, showWaxup, setShowWaxup, setShowScan, sourceFromWaxup, linkedCamera, registration, waxupReview } = scans;
  const hasPhoto = plan.photo !== null;
  // If the swap already shows the portrait, distinguish framing from switching photos.
  const useSymbol = !alone && !portraitShown;
  const Zoom = framing === "face" ? CornersIn : CornersOut;
  // Where the near framing lies on the photo, for the mark on its thumbnail.
  const nearFrame = useMemo(() => {
    const photo = plan.photo;
    const pts = [...plan.mouthOpening, ...plan.teeth.flatMap((t) => t.outline)];
    if (!photo || pts.length < 3) return null;
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    // The thumbnail is a centred square cut of the photo.
    const side = Math.min(photo.widthPx, photo.heightPx);
    const ox = (photo.widthPx - side) / 2, oy = (photo.heightPx - side) / 2;
    const pct = (v: number) => `${Math.max(0, Math.min(100, v * 100)).toFixed(1)}%`;
    return {
      left: pct((x0 - ox) / side), top: pct((y0 - oy) / side),
      right: pct(1 - (x1 - ox) / side), bottom: pct(1 - (y1 - oy) / side),
    };
  }, [plan.photo, plan.mouthOpening, plan.teeth]);

  return (
    <Rail side="left" label="Objects" className="sd-objects">
      {scanInView && (
        <IconButton label="Select teeth to design" caption="Select" hint="Choose which teeth the design makes new" icon={<TeethRowIcon />} side="right"
          active={panel === "scope"}
          onPress={() => {
            finishTool();
            setArchReference(null);
            scope.setScopeDraft(hasPhoto ? scope.requested : scope.newScope);
            setIntroScope(false);
            setPanel(panel === "scope" ? null : "scope");
          }}
        />
      )}
      {plan.photo && (inCase ? (
        <Tooltip label={alone ? "Whole photo" : "Whole face"} side="right"
          hint={framing === "face" ? "Go back to the close view of the mouth" : alone ? "Show the whole photograph" : "Show the whole face"}>
          <button type="button" className="sd-thumb" aria-label={alone ? "Whole photo" : "Whole face"} aria-pressed={framing === "face" || !!placing}
            disabled={scanInView || !!placing} onClick={() => setFraming(framing === "face" ? "mouth" : "face")}>
            {useSymbol ? <Zoom aria-hidden="true" /> : <img src={plan.photo.url} alt="" draggable={false} />}
            {!useSymbol && framing === "mouth" && !placing && nearFrame && <span className="sd-thumb-frame" style={nearFrame} />}
          </button>
        </Tooltip>
      ) : (
        <Tooltip label="Choose another photo" hint="Open another photograph from this computer to design on" side="right">
          <button type="button" className="sd-thumb" aria-label="Choose another photo" onClick={choosePhoto}>
            <img src={plan.photo.url} alt="" draggable={false} />
          </button>
        </Tooltip>
      ))}
      <div className="sd-photo-dock" ref={dock} />
      {(SCANS || scan) && (
        <IconButton
          label={scan ? "Choose another scan" : "Add scan"} caption="Scan"
          hint={inCase ? "Go to the project files to add or change the scans" : "Open a 3D scan of the teeth to design on"}
          icon={<DentalSymbol name="scan" />}
          side="right"
          active={panel === "scan"}
          onPress={() => {
            if (inCase) { void backToRecords(); return; }
            if (tool !== "none") finishTool();
            setPanel(panel === "scan" ? null : "scan");
          }}
        />
      )}
      {scan && (
        <IconButton
          label={waxup ? "Wax-up settings" : "Add wax-up"} caption="Wax-up"
          hint={waxup ? "Change how the wax-up is shown and aligned" : "Open a scan of a wax-up to compare with the design"}
          icon={<DentalSymbol name="waxup" />}
          side="right"
          active={panel === "waxup"}
          disabled={!!registration.draft || !!waxupReview.draft}
          onPress={() => { finishTool(); setPanel(panel === "waxup" ? null : "waxup"); }}
        />
      )}
      {waxup && (
        <IconButton
          label="Show wax-up" hint={showWaxup ? "Hide the wax-up" : "Show the wax-up in place of the designed teeth"} icon={<DentalSymbol name="waxup" />} side="right" active={showWaxup}
          disabled={!!registration.draft || !!waxupReview.draft}
          onPress={() => {
            finishTool();
            setShowWaxup(!showWaxup);
            if (!showWaxup) {
              if (!sourceFromWaxup || !linkedCamera) setShowScan(true);
              else setDisplay((current) => ({ ...current, after: true }));
            }
          }}
        />
      )}
      {scanInView && selection.teeth.length > 0 && !showWaxup && (
        <ToothList selection={selection} list />
      )}
    </Rail>
  );
}
