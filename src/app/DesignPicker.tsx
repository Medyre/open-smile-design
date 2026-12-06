import { Copy, PencilSimple, Trash } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { CASE_FILE_ACCEPT } from "../export/caseFile";
import type { ProjectSummary } from "../project";
import { Button, Tooltip } from "../ui/controls";
import { describeRevision, type History } from "./history";

type Props = {
  readonly list: () => Promise<readonly ProjectSummary[]>;
  readonly open: (id: string) => Promise<void>;
  readonly saveCopy: (name: string) => Promise<unknown>;
  readonly rename: (id: string, name: string) => Promise<unknown>;
  readonly duplicate: (id: string, name: string) => Promise<unknown>;
  readonly remove: (id: string) => Promise<void>;
  readonly activeId: string | null;
  readonly canSave: boolean;
  readonly history: History;
  readonly onJumpHistory: (index: number) => void;
  readonly onImportCase?: (file: File) => Promise<void>;
};

export function DesignPicker({
  list,
  open,
  saveCopy,
  rename,
  duplicate,
  remove,
  activeId,
  canSave,
  history,
  onJumpHistory,
  onImportCase,
}: Props) {
  const caseInput = useRef<HTMLInputElement>(null);
  const [entries, setEntries] = useState<readonly ProjectSummary[] | null>(null);
  const [name, setName] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [busy, setBusy] = useState<"open" | "save" | "import" | "update" | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    void list().then(
      (items) => { if (current) setEntries(items); },
      () => { if (current) setError("Local designs could not be listed."); },
    );
    return () => { current = false; };
  }, [list]);

  const openDesign = async (id: string) => {
    setBusy("open");
    setError(null);
    try {
      await open(id);
    } catch {
      setError("This design could not be opened.");
    } finally {
      setBusy(null);
    }
  };

  const storeDesign = async () => {
    const label = name.trim();
    if (!label || busy) return;
    setBusy("save");
    setError(null);
    try {
      await saveCopy(label);
      setEntries(await list());
      setName("");
    } catch {
      setError("This design could not be saved.");
    } finally {
      setBusy(null);
    }
  };

  const commitRename = async () => {
    const targetId = renamingId;
    const label = renameValue.trim();
    if (!targetId || !label || busy) return;
    setBusy("update");
    setError(null);
    try {
      await rename(targetId, label);
      setEntries(await list());
      setRenamingId(null);
      setRenameValue("");
    } catch {
      setError("This design could not be renamed.");
    } finally {
      setBusy(null);
    }
  };

  const duplicateEntry = async (entry: ProjectSummary) => {
    if (busy) return;
    setBusy("update");
    setError(null);
    try {
      await duplicate(entry.id, `${entry.name} copy`);
      setEntries(await list());
    } catch {
      setError("This design could not be duplicated.");
    } finally {
      setBusy(null);
    }
  };

  const removeEntry = async (entry: ProjectSummary) => {
    if (busy) return;
    setBusy("update");
    setError(null);
    try {
      await remove(entry.id);
      setEntries(await list());
      if (renamingId === entry.id) setRenamingId(null);
    } catch {
      setError("This design could not be deleted.");
    } finally {
      setBusy(null);
    }
  };

  const importCase = async (file: File) => {
    if (!onImportCase || busy) return;
    setBusy("import");
    setError(null);
    try {
      await onImportCase(file);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The project file could not be opened.");
    } finally {
      setBusy(null);
    }
  };

  const showHistory = history.entries.length > 1 && history.entries.some((entry) => entry.photo !== null);

  return (
    <div className="sd-design-picker">
      {canSave && (
        <form className="sd-settings" onSubmit={(event) => { event.preventDefault(); void storeDesign(); }}>
          <label className="sd-field sd-name-field">
            <span className="sd-field-label">Design name</span>
            <span className="sd-field-box">
              <input
                className="sd-field-input sd-design-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={80}
                autoComplete="off"
              />
            </span>
          </label>
          <Tooltip hint="Keep a copy of the design under this name on this computer" side="top">
            <button type="submit" className="sd-button" data-tone="accent" disabled={!!busy || !name.trim()}>
              Save a copy
            </button>
          </Tooltip>
        </form>
      )}

      {entries && entries.length > 0 && (
        <ul className="sd-designs" aria-label="Saved designs">
          {entries.map((entry) => {
            const isRenaming = renamingId === entry.id;
            const isCurrent = activeId === entry.id;
            return (
              <li key={entry.id} className="sd-design-row" data-current={isCurrent ? "" : undefined}>
                {isRenaming ? (
                  <form
                    className="sd-design-rename"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void commitRename();
                    }}
                  >
                    <input
                      className="sd-field-input sd-design-name"
                      aria-label={`New name for ${entry.name}`}
                      value={renameValue}
                      onChange={(event) => setRenameValue(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") {
                          event.stopPropagation();
                          setRenamingId(null);
                        }
                      }}
                      maxLength={80}
                      autoFocus
                    />
                    <Tooltip hint="Give the design the name typed" side="top">
                      <button type="submit" className="sd-step-chip" disabled={!!busy || !renameValue.trim()}>
                        Save
                      </button>
                    </Tooltip>
                    <Tooltip hint="Keep the design's old name" side="top">
                      <button
                        type="button"
                        className="sd-step-chip"
                        onClick={() => setRenamingId(null)}
                      >
                        Cancel
                      </button>
                    </Tooltip>
                  </form>
                ) : (
                  <>
                    <Tooltip hint="Open this design in place of the one on screen" side="left">
                      <button
                        className="sd-design-entry"
                        type="button"
                        disabled={!!busy}
                        onClick={() => void openDesign(entry.id)}
                      >
                        <span>{entry.name}</span>
                        {entry.kind === "draft" && <small>Draft</small>}
                      </button>
                    </Tooltip>
                    <div className="sd-design-actions">
                      <Tooltip label="Rename" hint="Give this design another name" side="top">
                        <button
                          type="button"
                          className="sd-design-icon-btn"
                          aria-label={`Rename ${entry.name}`}
                          disabled={!!busy}
                          onClick={() => {
                            setRenamingId(entry.id);
                            setRenameValue(entry.name);
                          }}
                        >
                          <PencilSimple weight="regular" aria-hidden="true" />
                        </button>
                      </Tooltip>
                      <Tooltip label="Duplicate" hint="Keep a second copy of this design" side="top">
                        <button
                          type="button"
                          className="sd-design-icon-btn"
                          aria-label={`Duplicate ${entry.name}`}
                          disabled={!!busy}
                          onClick={() => void duplicateEntry(entry)}
                        >
                          <Copy weight="regular" aria-hidden="true" />
                        </button>
                      </Tooltip>
                      <Tooltip label="Delete" hint="Take this design off this computer" side="top">
                        <button
                          type="button"
                          className="sd-design-icon-btn sd-design-icon-danger"
                          aria-label={`Delete ${entry.name}`}
                          disabled={!!busy}
                          onClick={() => void removeEntry(entry)}
                        >
                          <Trash weight="regular" aria-hidden="true" />
                        </button>
                      </Tooltip>
                    </div>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {entries?.length === 0 && <p className="sd-design-note">No saved designs yet.</p>}

      {showHistory && (
        <div className="sd-history-block">
          <div className="sd-history-header">
            <span>Revision history</span>
            <small>{history.index + 1} / {history.entries.length}</small>
          </div>
          <ol className="sd-history-list" aria-label="Revision history">
            {history.entries.map((_, idx) => {
              const stepIdx = history.entries.length - 1 - idx;
              const label = describeRevision(history.entries, stepIdx);
              const isCurrent = stepIdx === history.index;
              const isFuture = stepIdx > history.index;
              return (
                <li key={stepIdx}>
                  <Tooltip hint="Bring the design back to this step" side="left">
                    <button
                      type="button"
                      className="sd-history-item"
                      aria-current={isCurrent ? "step" : undefined}
                      data-future={isFuture ? "" : undefined}
                      onClick={() => onJumpHistory(stepIdx)}
                    >
                      <span className="sd-history-num">#{stepIdx + 1}</span>
                      <span>{label}</span>
                    </button>
                  </Tooltip>
                </li>
              );
            })}
          </ol>
        </div>
      )}

      {onImportCase && (
        <>
          <Button disabled={!!busy} hint="Open a design saved as a project file on this computer" onPress={() => caseInput.current?.click()}>
            Open a project file
          </Button>
          <input
            ref={caseInput}
            className="sd-visually-hidden"
            type="file"
            accept={CASE_FILE_ACCEPT}
            tabIndex={-1}
            aria-hidden="true"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void importCase(file);
            }}
          />
        </>
      )}
      {!entries && !error && <p className="sd-design-note" role="status">Opening local designs</p>}
      {busy && (
        <p className="sd-design-note" role="status">
          {busy === "open" ? "Opening design" : busy === "import" ? "Opening the project file" : busy === "update" ? "Updating designs" : "Saving design"}
        </p>
      )}
      {error && <p className="sd-design-error" role="alert">{error}</p>}
    </div>
  );
}
