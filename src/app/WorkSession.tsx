import { Fragment, createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  WORK_FILE_ACCEPT, hasUnsavedWork, onWorkChange, openWork, saveWork, workGeneration,
} from "../project/workSession";

type Work = {
  readonly unsaved: boolean;
  readonly save: () => void;
  readonly open: () => void;
};

const WorkContext = createContext<Work | null>(null);
/** Save and open of the whole work; null outside a work session. */
export function useWork() { return useContext(WorkContext); }

type OpenPicker = (options: { types: { description: string; accept: Record<string, string[]> }[] }) => Promise<FileSystemFileHandle[]>;

/**
 * Holds the work of this sitting: ⌘S saves it as one file, ⌘O opens one, and
 * leaving the page with unsaved work asks first. Its children are mounted
 * afresh on the stores of each opened file.
 */
export function WorkSession({ children }: { children: ReactNode }) {
  const generation = useSyncExternalStore(onWorkChange, workGeneration);
  const unsaved = useSyncExternalStore(onWorkChange, hasUnsavedWork);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const busy = useRef(false);

  async function act(run: () => Promise<unknown>) {
    if (busy.current) return;
    busy.current = true;
    setError("");
    try { await run(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "The file could not be read."); }
    finally { busy.current = false; }
  }
  const save = () => void act(saveWork);
  async function load(file: File, handle: FileSystemFileHandle | null) {
    if (hasUnsavedWork() && !confirm("Open this file instead of the work you have not saved?")) return;
    await openWork(file, handle);
  }
  function open() {
    const picker = (globalThis as { showOpenFilePicker?: OpenPicker }).showOpenFilePicker;
    if (!picker) { input.current?.click(); return; }
    void act(async () => {
      let handle: FileSystemFileHandle | undefined;
      try { [handle] = await picker({ types: [{ description: "Open Smile Design", accept: { "application/zip": [".smiledesign", ".zip"] } }] }); }
      catch (cause) { if (cause instanceof DOMException && cause.name === "AbortError") return; throw cause; }
      if (handle) await load(await handle.getFile(), handle);
    });
  }

  const latest = useRef({ save, open });
  latest.current = { save, open };
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      const key = event.key.toLowerCase();
      if (key === "s") { event.preventDefault(); latest.current.save(); }
      if (key === "o") { event.preventDefault(); latest.current.open(); }
    };
    const leaving = (event: BeforeUnloadEvent) => {
      if (!hasUnsavedWork()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    addEventListener("keydown", keys, true);
    addEventListener("beforeunload", leaving);
    return () => { removeEventListener("keydown", keys, true); removeEventListener("beforeunload", leaving); };
  }, []);

  return <WorkContext.Provider value={{ unsaved, save, open }}>
    <Fragment key={generation}>{children}</Fragment>
    <input ref={input} type="file" hidden accept={WORK_FILE_ACCEPT} aria-label="Open a saved file" onChange={event => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (file) void act(() => load(file, null));
    }} />
    {error && <p className="sd-work-error" role="alert" onClick={() => setError("")}>{error}</p>}
  </WorkContext.Provider>;
}
