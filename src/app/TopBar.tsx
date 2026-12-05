/**
 * The thin bar over the editor: back to the project's files, the design's name, and Export, Save, Undo and Redo.
 */
import { ArrowUUpLeft, ArrowUUpRight, Export, FloppyDisk, FolderOpen } from "@phosphor-icons/react";
import { IconButton } from "../ui/controls";
import { DentalSymbol } from "../ui/icons";

export const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const UNDO_HINT = IS_MAC ? "⌘Z" : "Ctrl+Z";
const SAVE_HINT = IS_MAC ? "⌘S" : "Ctrl+S";
const REDO_HINT = IS_MAC ? "⇧⌘Z" : "Ctrl+Shift+Z";

export function TopBar(props: {
  readonly name: string;
  /** Back to the project's files (in a project), or to the projects. */
  readonly back?: { readonly word: string; readonly onPress: () => void };
  /** The designs kept on this computer (the bare editor). */
  readonly designs?: { readonly open: boolean; readonly onPress: () => void };
  /** Export: `active` while one of its windows is open. */
  readonly exports?: { readonly open: boolean; readonly active: boolean; readonly onPress: () => void };
  /** Save to the work file; a dot on the disk while there is work it does not hold yet. */
  readonly save?: { readonly unsaved: boolean; readonly onPress: () => void };
  readonly onUndo: (() => void) | undefined;
  readonly onRedo: (() => void) | undefined;
}) {
  const { back, designs, exports, save } = props;
  return (
    <header className="sd-bar">
      <div className="sd-design-heading">
        {back && <button type="button" className="sd-records-return" onClick={back.onPress}>
          <DentalSymbol name="case" size={18} />{back.word}
        </button>}
        <span className="sd-name">{props.name}</span>
      </div>
      <div className="sd-bar-actions">
        {designs && (
          <IconButton label="Local designs" icon={<FolderOpen weight="regular" />} size="sm" side="bottom"
            active={designs.open} onPress={designs.onPress} />
        )}
        {exports && (
          <button type="button" className="sd-bar-export" aria-haspopup="dialog" aria-expanded={exports.open}
            data-active={exports.active ? "" : undefined} onClick={exports.onPress}>
            <Export weight="regular" aria-hidden="true" />Export
          </button>
        )}
        {save && <span className="sd-save" data-unsaved={save.unsaved ? "" : undefined}>
          <IconButton label="Save to file" hint={save.unsaved ? `Not saved yet · ${SAVE_HINT}` : SAVE_HINT} side="bottom" size="sm"
            icon={<FloppyDisk weight="regular" />} onPress={save.onPress} />
        </span>}
        <IconButton label="Undo" hint={UNDO_HINT} side="bottom" size="sm" icon={<ArrowUUpLeft weight="regular" />}
          onPress={() => props.onUndo?.()} disabled={!props.onUndo} />
        <IconButton label="Redo" hint={REDO_HINT} side="bottom" size="sm" icon={<ArrowUUpRight weight="regular" />}
          onPress={() => props.onRedo?.()} disabled={!props.onRedo} />
      </div>
    </header>
  );
}
