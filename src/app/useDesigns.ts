import { useCallback, useEffect, useRef, useState } from "react";
import {
  newProjectDraftId,
  openProjectRepository,
  openStoredProject,
  projectDocument,
  type ProjectPhoto,
  type ProjectRegistration,
  type ProjectRepository,
  type ProjectScan,
  type ProjectWaxupRegistration,
  type SessionViewState,
  type StoredProject,
} from "../project";
import { prepareCrownPreviews } from "../library/runtimeCatalogue";
import type { History } from "./history";

export type ResumedDesign = Awaited<ReturnType<typeof openStoredProject>> & {
  readonly designName: string;
  readonly sessionView?: SessionViewState | null;
};

type OpenProject = {
  readonly photo: ProjectPhoto;
  readonly id: string;
  readonly name?: string;
};

export function useDesigns(
  enabled: boolean,
  history: History,
  scan: ProjectScan | null,
  registration: ProjectRegistration | null,
  waxup: ProjectScan | null,
  waxupRegistration: ProjectWaxupRegistration | null,
  opposingScan: ProjectScan | null,
  sessionView: SessionViewState,
  onOpen: (design: ResumedDesign) => void,
  onStorageError: (message: string) => void,
  restoreLastDraft = true,
) {
  const [active, setActive] = useState<OpenProject | null>(null);
  const [latestLabel, setLatestLabel] = useState<string | null>(null);
  const repo = useRef<Promise<ProjectRepository> | null>(null);
  const writes = useRef(Promise.resolve());
  const latestDraftWrite = useRef<Promise<unknown>>(Promise.resolve());
  const opening = useRef(0);
  const currentRestore = useRef<AbortController | null>(null);
  const onOpenRef = useRef(onOpen);
  const onStorageErrorRef = useRef(onStorageError);
  onOpenRef.current = onOpen;
  onStorageErrorRef.current = onStorageError;

  const invalidatePendingOpen = useCallback(() => {
    currentRestore.current?.abort();
    opening.current += 1;
  }, []);

  const restore = useCallback(async (
    stored: StoredProject,
    operation: number,
    restoredSession?: SessionViewState | null,
  ) => {
    currentRestore.current?.abort();
    const controller = new AbortController();
    currentRestore.current = controller;
    let resumed: Awaited<ReturnType<typeof openStoredProject>> | undefined;
    try {
      resumed = await openStoredProject(stored, controller.signal);
      await prepareCrownPreviews(resumed.history.entries, controller.signal);
      if (opening.current !== operation) return;
      setActive({
        photo: resumed.projectPhoto,
        id: stored.kind === "draft" ? stored.id : newProjectDraftId(),
        name: stored.kind === "draft" ? stored.name : undefined,
      });
      setLatestLabel(stored.name);
      onOpenRef.current({
        ...resumed,
        designName: stored.name,
        sessionView: restoredSession ?? null,
      });
      resumed = undefined;
    } finally {
      if (resumed) URL.revokeObjectURL(resumed.photo.url);
      if (currentRestore.current === controller) currentRestore.current = null;
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const connection = openProjectRepository();
    repo.current = connection;
    const operation = ++opening.current;
    const pending = connection.then(async (repository) => {
      if (!restoreLastDraft) return;
      const [stored, savedSession] = await Promise.all([
        repository.loadDraft(),
        repository.loadSessionState().catch(() => null),
      ]);
      if (stored && opening.current === operation) await restore(stored, operation, savedSession);
    });
    void pending.catch(() => {
      if (opening.current === operation) onStorageErrorRef.current("Local designs could not be reopened.");
    });
    return () => {
      invalidatePendingOpen();
      if (repo.current === connection) repo.current = null;
      const pendingWrites = writes.current;
      void pendingWrites.then(() => connection).then((repository) => repository.close(), () => {});
    };
  }, [enabled, invalidatePendingOpen, restore, restoreLastDraft]);

  const queued = useCallback(<T,>(run: (repository: ProjectRepository) => Promise<T>): Promise<T> => {
    const connection = repo.current;
    if (!connection) return Promise.reject(new Error("Local designs are unavailable."));
    const result = writes.current.then(() => connection).then(run);
    writes.current = result.then(() => {}, () => {});
    return result;
  }, []);

  useEffect(() => {
    if (!enabled || !active) return;
    let current = true;
    const documentOptions = {
      scan: scan?.record,
      opposingScan: opposingScan?.record,
      registration,
      waxup: waxup?.record,
      waxupRegistration,
    };
    const saved = queued((repository) => repository.saveDraft(
      projectDocument(history, active.photo, documentOptions),
      active.photo,
      active,
      scan ?? undefined,
      waxup ?? undefined,
      opposingScan ?? undefined,
    ));
    latestDraftWrite.current = saved;
    void saved.catch(() => {
      if (current) onStorageErrorRef.current("This design could not be saved locally. Your current edits are still open.");
    });
    return () => { current = false; };
  }, [enabled, history, active, queued, scan, opposingScan, registration, waxup, waxupRegistration]);

  useEffect(() => {
    if (!enabled || !active) return;
    // A project's design keeps its own view (Before / After, the switches, Value, Mirror); the older single-photo
    // designs keep the last one.
    const draftId = restoreLastDraft ? undefined : active.id;
    void queued((repository) => repository.saveSessionState(sessionView, draftId)).catch(() => {});
  }, [enabled, active, queued, sessionView, restoreLastDraft]);

  const activateImportedPhoto = useCallback((photo: ProjectPhoto | null, preferredId?: string) => {
    const id = photo ? (preferredId ?? newProjectDraftId()) : null;
    setActive(photo && id ? { photo, id } : null);
    setLatestLabel(null);
    return id;
  }, []);

  const forkDraft = useCallback(() => {
    setActive((current) => current && { ...current, id: newProjectDraftId() });
  }, []);

  const list = useCallback(() => queued((repository) => repository.listDesigns()), [queued]);
  const flushDraft = useCallback(async () => {
    await writes.current;
    // The queue continues after a failed write. Navigation still needs to know if
    // the active revision failed to commit before dismissing the editor.
    await latestDraftWrite.current;
  }, []);

  const open = useCallback(async (id: string) => {
    invalidatePendingOpen();
    const operation = opening.current;
    const stored = await queued((repository) => repository.loadDesign(id));
    if (!stored) throw new Error("This design is unavailable.");
    if (opening.current === operation) await restore(stored, operation, null);
  }, [invalidatePendingOpen, queued, restore]);

  const saveCopy = useCallback(async (name: string) => {
    if (!active) return Promise.reject(new Error("Open a photo to save a design."));
    const documentOptions = {
      scan: scan?.record,
      opposingScan: opposingScan?.record,
      registration,
      waxup: waxup?.record,
      waxupRegistration,
    };
    const saved = await queued((repository) => repository.saveDesign(
      name,
      projectDocument(history, active.photo, documentOptions),
      active.photo,
      scan ?? undefined,
      waxup ?? undefined,
      opposingScan ?? undefined,
    ));
    setLatestLabel(saved.name);
    return saved;
  }, [active, history, queued, scan, opposingScan, registration, waxup, waxupRegistration]);

  const rename = useCallback(async (id: string, name: string) => {
    const updated = await queued((repository) => repository.renameDesign(id, name));
    setActive((current) => (current && current.id === id ? { ...current, name: updated.name } : current));
    setLatestLabel(updated.name);
    return updated;
  }, [queued]);

  const duplicate = useCallback((id: string, name: string) => {
    return queued((repository) => repository.duplicateDesign(id, name));
  }, [queued]);

  const remove = useCallback(async (id: string) => {
    await queued((repository) => repository.deleteDesign(id));
  }, [queued]);

  return {
    activateImportedPhoto,
    forkDraft,
    invalidatePendingOpen,
    flushDraft,
    list,
    open,
    saveCopy,
    rename,
    duplicate,
    remove,
    activeId: active?.id ?? null,
    activeName: latestLabel ?? active?.name ?? null,
    canSave: active !== null,
  };
}
