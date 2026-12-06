/**
 * The bars over the scene while the hand marks something on a photograph, each saying what the next press is and
 * offering Cancel: the arch reference (or the offer of it, when teeth to design have no crown yet), the row's three
 * places with their guide, the two sides of the person's 11, the incisal target, a colour from the photo. Apart from
 * the editor because they are the words of `usePhotoPicks` on the screen.
 */
import { ArrowUUpLeft } from "@phosphor-icons/react";
import { describeFdi, isFdi } from "../core/fdi";
import { Button, IconButton } from "../ui/controls";
import { RowGuide, type RowPlace } from "./RowGuide";
import { UNDO_KEYS } from "./TopBar";
import type { PhotoPicks } from "./usePhotoPicks";
import type { ScanWork } from "./useScanWork";
import type { Stages } from "./useStages";

export function PhotoPickBars({ hasPhoto, tools, scans, pending, picks }: {
  readonly hasPhoto: boolean;
  readonly tools: Stages;
  readonly scans: ScanWork;
  /** The teeth to design with no crown yet: an arch reference proposes them. */
  readonly pending: readonly number[];
  readonly picks: PhotoPicks;
}) {
  const { panel, placing, placingFor, pickingJunction, shadePick, archReference, setArchReference } = tools;
  const { scanInView, registration } = scans;
  const { beginArchReference, backPlacing, cancelPlacing, cancelJunction, finishShadePick } = picks;
  return (
    <>
      {hasPhoto && !scanInView && !registration.draft && !panel && !pickingJunction && !shadePick && (archReference || pending.length > 0) && (
        <div className="sd-reference-actions" role="group" aria-label="Arch reference">
          {archReference ? <>
            <span>{archReference.jaw === "upper" ? "Upper" : "Lower"} · {[
              "Mark the person's right cusp of " + ((archReference.jaw === "upper" ? 10 : 40) + archReference.extent),
              "Mark the person's left cusp of " + ((archReference.jaw === "upper" ? 20 : 30) + archReference.extent),
              "Mark the central incisal midpoint",
            ][archReference.points.length]}</span>
            <Button hint="Stop marking the arch and keep the design as it is" onPress={() => setArchReference(null)}>Cancel</Button>
          </> : (["upper", "lower"] as const).map(jaw => pending.some(id => isFdi(id) && describeFdi(id).jaw === jaw)
            ? <Button key={jaw} hint={`Press two cusps and the middle of the ${jaw} front teeth on the photo to give the new teeth their place`}
              onPress={() => beginArchReference(jaw)}>Mark {jaw} arch</Button> : null)}
        </div>
      )}

      {placing && placingFor === "incisor" && (
        <div className="sd-reference-actions sd-place-row" role="group" aria-label="Sides of 11">
          <span role="status">{!placing.length ? "Press one side of 11 at its widest" : "Press the other side of 11"}</span>
          <div className="sd-place-row-buttons">
            <IconButton label="Undo point" keys={UNDO_KEYS} hint="Take back the last point pressed on the photo" side="top" icon={<ArrowUUpLeft />} onPress={backPlacing} disabled={!placing.length} />
            <Button hint="Stop marking the sides of 11 and leave the photo unchanged" onPress={cancelPlacing}>Cancel</Button>
          </div>
        </div>
      )}
      {placing && placingFor === "row" && (() => {
        const [mid, first, last] = placing;
        const pressed: RowPlace[] = last ? ["midline", "right", "left"] : !mid ? [] : !first ? ["midline"] : ["midline", first.x < mid.x ? "right" : "left"];
        const asked: RowPlace[] = last ? [] : !mid ? ["midline"] : !first ? ["right", "left"] : [first.x < mid.x ? "left" : "right"];
        return <div className="sd-reference-actions sd-place-row" role="group" aria-label="Place the row">
          <RowGuide asked={asked} done={pressed} />
          <span role="status">{last ? "Placing the row" : !mid ? "Press the contact of the central incisors at their edge" : !first ? "Press the tip of a canine" : "Press the tip of the other canine"}</span>
          <div className="sd-place-row-buttons">
            <IconButton label="Undo point" keys={UNDO_KEYS} hint="Take back the last point pressed on the photo" side="top" icon={<ArrowUUpLeft />} onPress={backPlacing} disabled={!mid} />
            <Button hint="Stop placing the row and leave it in its place" onPress={cancelPlacing}>Cancel</Button>
          </div>
        </div>;
      })()}
      {pickingJunction && !panel && (
        <div className="sd-reference-actions" role="group" aria-label="Incisal target">
          <span>Mark where 11 and 21 should meet at the incisal edge</span>
          <Button hint="Stop marking and leave the incisal target in its place" onPress={cancelJunction}>Cancel</Button>
        </div>
      )}
      {shadePick && !panel && (
        <div className="sd-reference-actions" role="group" aria-label="Sample enamel colour">
          <span>Colour from the photo · {shadePick.fdi === null ? "all teeth" : `tooth ${shadePick.fdi}`}</span>
          <Button hint="Stop picking and keep the colour the teeth have" onPress={finishShadePick}>Cancel</Button>
        </div>
      )}
    </>
  );
}
