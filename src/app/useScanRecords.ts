/**
 * The scans of a design (behind `?scans`): the arch scan, the opposing arch, the wax-up and how the wax-up is aligned,
 * with the opening of each file. Opening one file while another of its kind is still being read gives up the first.
 * What a new file means for the design (a new draft, the views to show) is the editor's: it is told through
 * `onReplaced` and `onOpened`.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { ScanRecord } from "../core/plan";
import type { ProjectWaxupRegistration } from "../project";
import { ScanFormatError, type LoadedScan } from "../scan";
import { loadScanLocally } from "./scanLoader";

export type ScanRecords = {
  readonly scan: LoadedScan | null;
  readonly opposing: LoadedScan | null;
  readonly waxup: LoadedScan | null;
  readonly waxupRegistration: ProjectWaxupRegistration | null;
};
const NONE: ScanRecords = { scan: null, opposing: null, waxup: null, waxupRegistration: null };

export function useScanRecords(onError: (message: string | null) => void) {
  const [scan, setScan] = useState<LoadedScan | null>(null);
  const [opposing, setOpposing] = useState<LoadedScan | null>(null);
  const [waxup, setWaxup] = useState<LoadedScan | null>(null);
  const [waxupRegistration, setWaxupRegistration] = useState<ProjectWaxupRegistration | null>(null);
  const [scanOpening, setScanOpening] = useState(false);
  const [opposingOpening, setOpposingOpening] = useState(false);
  const [waxupOpening, setWaxupOpening] = useState(false);
  const scanImport = useRef<AbortController | null>(null);
  const opposingImport = useRef<AbortController | null>(null);
  const waxupImport = useRef<AbortController | null>(null);

  const abortAll = useCallback(() => {
    for (const ref of [scanImport, opposingImport, waxupImport]) ref.current?.abort();
    setScanOpening(false); setOpposingOpening(false); setWaxupOpening(false);
  }, []);
  useEffect(() => () => { for (const ref of [scanImport, opposingImport, waxupImport]) ref.current?.abort(); }, []);

  /** All of them at once: a design opened (its saved scans), or a new photograph (none). */
  const put = useCallback((records: Partial<ScanRecords> = NONE) => {
    abortAll();
    setScan(records.scan ?? null);
    setOpposing(records.opposing ?? null);
    setWaxup(records.waxup ?? null);
    setWaxupRegistration(records.waxupRegistration ?? null);
  }, [abortAll]);

  /** Reads one file of a kind; a file of the same kind opened meanwhile wins. */
  async function open(file: File, jaw: ScanRecord["jaw"], slot: typeof scanImport, opening: (on: boolean) => void, failed: string) {
    slot.current?.abort();
    const controller = new AbortController();
    slot.current = controller;
    opening(true);
    onError(null);
    try {
      const imported = await loadScanLocally(file, jaw, controller.signal);
      return controller.signal.aborted ? null : imported;
    } catch (error) {
      if (!controller.signal.aborted) onError(error instanceof ScanFormatError ? error.message : failed);
      return null;
    } finally {
      if (slot.current === controller) { slot.current = null; opening(false); }
    }
  }

  return {
    scan, opposing, waxup, waxupRegistration, setWaxupRegistration,
    scanOpening, opposingOpening, waxupOpening,
    put,
    /** The arch scan. Another scan in its place drops the opposing arch and the wax-up made against the first. */
    async openScan(file: File, jaw: ScanRecord["jaw"], on: { readonly replaced: () => void; readonly opened: () => void }) {
      const imported = await open(file, jaw, scanImport, setScanOpening, "The scan could not be opened.");
      if (!imported) return;
      if (scan && (scan.record.sha256 !== imported.record.sha256 || scan.record.name !== imported.record.name || scan.record.jaw !== imported.record.jaw)) {
        opposingImport.current?.abort(); setOpposingOpening(false); setOpposing(null);
        waxupImport.current?.abort(); setWaxupOpening(false); setWaxup(null); setWaxupRegistration(null);
        on.replaced();
      }
      setScan(imported);
      on.opened();
    },
    /** The other arch, in the scan's coordinates. `changed`: a different one replaces it. */
    async openOpposing(file: File, on: { readonly changed: () => void; readonly opened: () => void }) {
      if (!scan) return;
      const imported = await open(file, scan.record.jaw === "upper" ? "lower" : "upper", opposingImport, setOpposingOpening, "The opposing arch scan could not be opened.");
      if (!imported) return;
      if (opposing && opposing.record.sha256 !== imported.record.sha256) on.changed();
      setOpposing(imported);
      on.opened();
    },
    removeOpposing(changed: () => void) {
      if (opposing) changed();
      opposingImport.current?.abort();
      setOpposingOpening(false);
      setOpposing(null);
    },
    /** A wax-up of the scan's jaw. A different one loses the alignment of the one before. */
    async openWaxup(file: File, on: { readonly changed: () => void; readonly opened: () => void }) {
      if (!scan) return;
      const imported = await open(file, scan.record.jaw, waxupImport, setWaxupOpening, "The wax-up could not be opened.");
      if (!imported) return;
      if (waxup && waxup.record.sha256 !== imported.record.sha256) on.changed();
      if (!waxup || waxup.record.sha256 !== imported.record.sha256) setWaxupRegistration(null);
      setWaxup(imported);
      on.opened();
    },
  };
}
