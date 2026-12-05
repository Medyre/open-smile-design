/**
 * Which design is open and how it came: a design resumed (from the local designs, a project, a design file) brings
 * back its history, its scans and the view it was left in; the local designs are kept (`useDesigns`); going back to
 * the project files saves the draft first. The photographs' object URLs live here too, released once no step of the
 * history shows them. Apart from the editor because it is the editor's tie to what lies outside one design.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { importLabCaseBundle } from "../export/caseFile";
import type { ProjectPhoto } from "../project";
import { openCaseWorkspace } from "../project/caseWorkspace";
import type { CaseDesign } from "./caseDesign";
import { current } from "./history";
import { treatmentPositions } from "./treatmentScope";
import type { DesignHistory } from "./useDesignHistory";
import { useDesigns, type ResumedDesign } from "./useDesigns";
import type { EditorView } from "./useEditorView";
import type { ScanWork } from "./useScanWork";
import type { ScopeChart } from "./useScopeChart";
import type { Stages } from "./useStages";
import type { ToothSelection } from "./useToothSelection";

export function useDesignSession({ persist, caseDesign, onRecords, doc, view, tools, scans, selection, scope, setError }: {
  /** The designs are kept in the local store (the single-photo editor); a project's design keeps its own draft. */
  readonly persist: boolean;
  readonly caseDesign: CaseDesign | undefined;
  readonly onRecords: ((align?: boolean, jaw?: "upper" | "lower") => void) | undefined;
  readonly doc: DesignHistory;
  readonly view: EditorView;
  readonly tools: Stages;
  readonly scans: ScanWork;
  readonly selection: ToothSelection;
  readonly scope: ScopeChart;
  readonly setError: (message: string | null) => void;
}) {
  const { history, dispatch, gingivalBackupRef, plan } = doc;
  const { display, setDisplay } = view;
  const { resetTools } = tools;
  const { records, scan, opposingScan, waxup, waxupRegistration, acceptedRegistration, showScan, registration,
    setShowOpposing3d, setShowCrowns3d, setSection, setShowWaxup, setAcceptedRegistration, setShowScan } = scans;
  const { selectedTooth, setSelectedTooth, toothWay, setToothWay } = selection;
  const { openIntro } = scope;
  /** The photograph as the project keeps it (its file and pair), for the case file. */
  const [activePhoto, setActivePhoto] = useState<ProjectPhoto | null>(null);
  /** What is being opened, named on its wait card. */
  const [opening, setOpening] = useState<string | null>(null);
  /** The file being read; a new one gives it up. */
  const importNow = useRef<AbortController | null>(null);
  /** The photographs' object URLs held by this editor. */
  const urls = useRef(new Set<string>());

  const resumeDesign = useCallback((design: ResumedDesign) => {
    gingivalBackupRef.current = null;
    urls.current.add(design.photo.url);
    resetTools();
    records.put({ scan: design.scan, opposing: design.opposingScan ?? null, waxup: design.waxup, waxupRegistration: design.waxupRegistration });
    setShowOpposing3d(true);
    setShowCrowns3d(true);
    setSection(null);
    const reviewing = !!design.waxupRegistration?.alignment;
    setShowWaxup(reviewing);
    const saved = design.sessionView;
    if (saved?.display) {
      setDisplay({
        lines: !!saved.display.lines,
        teeth: !!saved.display.teeth,
        after: reviewing ? true : !!saved.display.after,
        split: typeof saved.display.split === "number" ? saved.display.split : null,
        monochrome: !!saved.display.monochrome,
        mirror: !!saved.display.mirror,
      });
    } else if (reviewing) {
      setDisplay((current) => ({ ...current, after: true }));
    }
    setAcceptedRegistration(design.registration);
    setActivePhoto(design.projectPhoto);
    setShowScan(Boolean(design.scan && saved?.showScan));
    setToothWay(saved?.toothWay === "points" ? "points" : "outline");
    const resumedPlan = current(design.history);
    if (typeof saved?.selectedTooth === "number" && resumedPlan.teeth.some((t) => t.fdi === saved.selectedTooth)) {
      setSelectedTooth(saved.selectedTooth);
    }
    setError(null);
    dispatch({ type: "open", history: design.history });
  }, [resetTools]);

  const sessionView = useMemo(() => ({
    display,
    showScan,
    selectedTooth,
    toothWay,
  }), [display, showScan, selectedTooth, toothWay]);

  const designs = useDesigns(
    persist,
    history,
    scan,
    acceptedRegistration,
    waxup,
    waxupRegistration,
    opposingScan,
    sessionView,
    resumeDesign,
    setError,
    !caseDesign,
  );
  const { activateImportedPhoto, flushDraft, invalidatePendingOpen, open, activeId, activeName } = designs;
  useEffect(() => {
    if (!caseDesign) return;
    const { design } = caseDesign;
    resumeDesign(design);
    activateImportedPhoto(design.projectPhoto, caseDesign.draftId);
    if (caseDesign.first) {
      // The proposal is what a new design shows: After (Before is the photographs bare).
      setDisplay((value) => ({ ...value, after: true, split: null }));
      // A photograph without a face has no references to set after the chart.
      openIntro(treatmentPositions(current(design.history)),
        !caseDesign.pairedPhoto?.alone && !current(design.history).lines.some(line => line.origin === "detected"));
    }
  }, [caseDesign, resumeDesign, activateImportedPhoto, openIntro]);
  const backToRecords = async (align = false, jaw: "upper" | "lower" = "upper") => {
    try {
      if (caseDesign) {
        await flushDraft();
        if (activeId && activeId !== caseDesign.draftId) {
          const db = await openCaseWorkspace();
          try { await db.bindDesign(caseDesign.caseId, caseDesign.portraitId, activeId, caseDesign.evidenceKey, caseDesign.draftId); }
          finally { db.close(); }
        }
      }
      onRecords?.(align, jaw);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save this design."); }
  };

  /** Matching the photograph to the scan: a project's design does it among the project files. */
  const startRegistration = () => {
    if (caseDesign) { void backToRecords(true); return; }
    resetTools();
    registration.start();
  };

  const openCaseFile = useCallback(async (file: File) => {
    importNow.current?.abort();
    const controller = new AbortController();
    importNow.current = controller;
    invalidatePendingOpen();
    setOpening("Opening the design file");
    setError(null);
    try {
      const imported = await importLabCaseBundle(file, controller.signal);
      if (controller.signal.aborted) {
        URL.revokeObjectURL(imported.design.photo.url);
        return;
      }
      resumeDesign({ ...imported.design, designName: imported.name });
      if (persist) activateImportedPhoto(imported.design.projectPhoto);
    } catch (e) {
      if (!controller.signal.aborted) {
        const message = e instanceof Error ? e.message : "This file holds no design to open.";
        setError(message);
        throw new Error(message);
      }
    } finally {
      if (importNow.current === controller) {
        importNow.current = null;
        if (!controller.signal.aborted) setOpening(null);
      }
    }
  }, [activateImportedPhoto, invalidatePendingOpen, persist, resumeDesign]);

  const openDesign = useCallback((id: string) => {
    importNow.current?.abort();
    setOpening(null);
    return open(id);
  }, [open]);

  /* Photos stay in memory while the page lives; released on unmount. */
  useEffect(() => {
    const held = urls.current;
    return () => {
      importNow.current?.abort();
      for (const u of held) URL.revokeObjectURL(u);
      held.clear();
    };
  }, []);

  // Drop object URLs from superseded cases and discarded redo branches.
  // A URL read by an import is owned separately until it reaches history.
  const referencedUrls = useRef(new Set<string>());
  useEffect(() => {
    const next = new Set(history.entries.flatMap(({ photo }) => photo ? [photo.url] : []));
    for (const url of referencedUrls.current) {
      if (next.has(url)) continue;
      URL.revokeObjectURL(url);
      urls.current.delete(url);
    }
    referencedUrls.current = next;
  }, [history]);

  /** What goes out is named after the project: nothing to type before it goes. */
  const projectTitle = caseDesign?.design.designName ?? (activeName || plan.photo?.name.replace(/\.[^.]+$/, "") || "Smile design");

  return {
    designs, activePhoto, setActivePhoto, opening, setOpening, importNow, urls, projectTitle,
    resumeDesign, backToRecords, startRegistration, openCaseFile, openDesign,
  };
}
export type DesignSession = ReturnType<typeof useDesignSession>;
