import { ArrowLeft } from "@phosphor-icons/react";
import { Tooltip, Window } from "../ui/controls";
import { SilkHaze } from "./SilkHaze";
import { TreatmentScopePicker } from "./TreatmentScopePicker";
import "./teethToDesignPage.css";

type Props = {
  /** The module's own bar is drawn (not on a host page that lays its header over the module). */
  readonly bar: boolean;
  /** The chart is asked; otherwise only the room stands (the frames before the chart opens). */
  readonly open: boolean;
  /** The teeth are chosen and the page is going, chart and all: the editor shows through, and takes the hand. */
  readonly leaving: boolean;
  readonly value: readonly number[];
  readonly onChange: (fdis: number[]) => void;
  readonly onDone: () => void;
  /** Escape: the teeth proposed stay. */
  readonly onClose: () => void;
  readonly onBack?: () => void;
};

const STAY = () => {};

/**
 * The teeth to design of a project's new design: a page of its own in the room of the home screen and the project
 * files, over the whole editor. The design does not exist yet, so nothing of the editor shows behind the question —
 * the photograph does not come up under the chart; it is there, placed, when the page leaves.
 */
export function TeethToDesignPage({ bar, open, leaving, value, onChange, onDone, onClose, onBack }: Props) {
  return (
    <div className="sd-studio sd-intro-room" data-bare={bar ? undefined : true} data-leaving={leaving ? "" : undefined} inert={leaving}>
      {bar && <header className="sd-studio-bar"><div className="sd-studio-brand"><span>Open Smile Design</span></div></header>}
      <SilkHaze />
      {(open || leaving) && (
        // While the page leaves, a press belongs to the editor under it and closes nothing here.
        <Window label="Teeth to design" className="sd-case-workspace sd-case-records sd-scope-intro" onClose={leaving ? STAY : onClose}>
          <div className="sd-case-records-content">
            {onBack && (
              <Tooltip hint="Go back to the photographs and designs of this project" side="bottom">
                <button type="button" className="sd-case-link sd-case-back" onClick={onBack}><ArrowLeft aria-hidden="true" />Project files</button>
              </Tooltip>
            )}
            <div className="sd-case-heading">
              <div className="sd-case-title"><h1>Teeth to design</h1></div>
              <Tooltip hint="Design the chosen teeth and leave the others as in the photo" side="bottom">
                <button type="button" className="sd-case-primary" disabled={!value.length} onClick={onDone}>Done</button>
              </Tooltip>
            </div>
            <TreatmentScopePicker value={value} onChange={onChange} />
          </div>
        </Window>
      )}
    </div>
  );
}
