/**
 * The files the editor takes in: a photograph (chosen, dropped or pasted: read, its face found, a first design
 * proposed, then the chart of teeth), a design file, and behind `?scans` the scan, the opposing arch and the wax-up.
 * A new file gives up the one still being read. Apart from the editor because it is one long path from a file to a
 * first design, with its waits and its failures.
 */
import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import type { ScanRecord } from "../core/plan";
import { isCaseArchiveFile } from "../export/caseFile";
import { prepareProjectPhoto, type ProjectPhoto } from "../project";
import { portraitProposal, type CaseDesign } from "./caseDesign";
import { current } from "./history";
import { PhotoError, carriesFiles, filesOf, pickFile, readPhoto, type ImportedPhoto } from "./photo";
import { setTreatmentScope, treatmentPositions } from "./treatmentScope";
import type { DesignHistory } from "./useDesignHistory";
import type { DesignSession } from "./useDesignSession";
import { isEditable } from "./useEditorKeys";
import type { ScanWork } from "./useScanWork";
import { NO_LANDMARKS, type ScopeChart } from "./useScopeChart";
import type { Stages } from "./useStages";

/** A photo that opens faster than this shows no card. */
const WAIT_CARD_AFTER_MS = 350;

export function useFileIntake({ persist, caseDesign, doc, tools, scans, scope, session, setError }: {
  readonly persist: boolean;
  readonly caseDesign: CaseDesign | undefined;
  readonly doc: DesignHistory;
  readonly tools: Stages;
  readonly scans: ScanWork;
  readonly scope: ScopeChart;
  readonly session: DesignSession;
  readonly setError: (message: string | null) => void;
}) {
  const { historyNow, dispatch, push } = doc;
  const { resetTools, toolEntry, setLinesFor, setTool, setPanel } = tools;
  const { records, setShowScan, setSection, setShowWaxup, setAcceptedRegistration, setShowOpposing3d } = scans;
  const { newScope, openIntro } = scope;
  const { designs, importNow, urls, setOpening, setActivePhoto, openCaseFile } = session;
  const { activateImportedPhoto, forkDraft, invalidatePendingOpen } = designs;
  const fileInput = useRef<HTMLInputElement>(null);

  const takeFiles = useCallback(
    async (files: readonly File[]) => {
      if (caseDesign) { setError("Add or replace records in the case workspace."); return; }
      const archive = files.find(isCaseArchiveFile);
      if (archive) {
        try {
          await openCaseFile(archive);
        } catch {
          // Error banner is set inside openCaseFile.
        }
        return;
      }
      const file = pickFile(files);
      if (!file) return;
      const existing = current(historyNow.current);
      const requested = existing.photo ? treatmentPositions(existing) : newScope;
      if (!requested.length) {
        setError("Choose at least one tooth before opening a photo.");
        return;
      }
      importNow.current?.abort();
      const controller = new AbortController();
      importNow.current = controller;
      invalidatePendingOpen();
      setOpening(null);
      setError(null);
      const wait = window.setTimeout(() => {
        if (!controller.signal.aborted) setOpening("Opening the photo");
      }, WAIT_CARD_AFTER_MS);
      let photo: ImportedPhoto | undefined;
      try {
        photo = await readPhoto(file);
        if (controller.signal.aborted) return;
        window.clearTimeout(wait);
        setOpening("Finding facial landmarks");
        const { plan: proposed, detected } = await portraitProposal(photo, file, controller.signal);
        if (controller.signal.aborted) return;
        const next = setTreatmentScope(proposed, requested, true);
        let projectPhoto: ProjectPhoto | null = null;
        try {
          projectPhoto = await prepareProjectPhoto(file, photo);
        } catch {
          if (persist && !controller.signal.aborted) {
            setError("This photo can be edited, but its draft could not be stored locally.");
          }
        }
        if (controller.signal.aborted) return;
        urls.current.add(photo.url);
        if (!detected && (!persist || projectPhoto)) {
          setError(NO_LANDMARKS);
        }
        resetTools();
        if (!detected && existing.photo) {
          toolEntry.current = { index: 0, plan: next };
          setLinesFor("face");
          setTool("lines");
        }
        setShowScan(false);
        if (historyNow.current.entries[historyNow.current.index]?.photo) {
          records.put();
          setSection(null);
          setShowWaxup(false);
          setAcceptedRegistration(null);
        }
        setActivePhoto(projectPhoto);
        activateImportedPhoto(persist ? projectPhoto : null);
        if (persist && projectPhoto) dispatch({ type: "open", history: { entries: [next], index: 0 } });
        else push(next);
        // A new case: the first teeth are already drawn; the chart of treatment teeth comes next.
        if (!existing.photo) {
          openIntro(requested, !detected);
        }
        photo = undefined; // The edit history now owns the URL.
      } catch (e) {
        if (!controller.signal.aborted) {
          setError(e instanceof PhotoError ? e.message : "This photo could not be opened. Drop a JPEG, PNG or WebP picture.");
        }
      } finally {
        if (photo) URL.revokeObjectURL(photo.url);
        window.clearTimeout(wait);
        if (importNow.current === controller) {
          importNow.current = null;
          if (!controller.signal.aborted) setOpening(null);
        }
      }
    },
    [activateImportedPhoto, caseDesign, invalidatePendingOpen, newScope, openCaseFile, openIntro, persist, push, resetTools],
  );

  const takeScan = (file: File, selectedJaw: ScanRecord["jaw"]) => records.openScan(file, selectedJaw, {
    // Another scan: the old draft keeps its source poses and scan; a new draft for the new record carries the
    // portrait's edits.
    replaced: () => {
      forkDraft();
      const previous = historyNow.current;
      const entries = previous.entries.map((entry) => ({
        ...entry,
        scan: undefined,
        teeth: entry.teeth.map((tooth) => ({ ...tooth, pose3d: undefined })),
        mmPerPx: entry.scaleApproximate ? entry.mmPerPx : null,
        scaleApproximate: true,
      }));
      dispatch({ type: "open", history: { ...previous, entries } });
      setAcceptedRegistration(null);
      setSection(null);
      setShowWaxup(false);
    },
    opened: () => { resetTools(); setShowScan(true); },
  });
  const takeOpposingScan = (file: File) => records.openOpposing(file, {
    changed: forkDraft,
    opened: () => { setShowOpposing3d(true); setShowScan(true); setPanel(null); },
  });
  const removeOpposingScan = () => records.removeOpposing(forkDraft);
  const takeWaxup = (file: File) => records.openWaxup(file, {
    changed: forkDraft,
    opened: () => { setShowWaxup(true); setShowScan(true); },
  });

  const choosePhoto = useCallback(() => fileInput.current?.click(), []);

  /* Paste a picture from the clipboard. */
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (isEditable(e.target)) return;
      const files = filesOf(e.clipboardData);
      if (!files.length) return;
      e.preventDefault();
      void takeFiles(files);
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [takeFiles]);

  /* Files dragged over the editor: the scene shows it takes them. */
  const [dropReady, setDropReady] = useState(false);
  const dragDepth = useRef(0);
  const dropHandlers = {
    onDragEnter: (e: DragEvent) => {
      if (!carriesFiles(e.dataTransfer)) return;
      e.preventDefault();
      dragDepth.current += 1;
      setDropReady(true);
    },
    onDragOver: (e: DragEvent) => {
      if (!carriesFiles(e.dataTransfer)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    },
    onDragLeave: () => {
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setDropReady(false);
    },
    onDrop: (e: DragEvent) => {
      if (!carriesFiles(e.dataTransfer)) return;
      e.preventDefault();
      dragDepth.current = 0;
      setDropReady(false);
      void takeFiles(filesOf(e.dataTransfer));
    },
  };

  return {
    fileInput, takeFiles, choosePhoto, dropReady, dropHandlers, takeScan, takeOpposingScan, removeOpposingScan, takeWaxup,
  };
}
