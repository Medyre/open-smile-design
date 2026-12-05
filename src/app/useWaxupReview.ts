import { useEffect, useMemo, useState } from "react";
import { IDENTITY_4, type Matrix4, type Point3 } from "../core/frames";
import type { ProjectWaxupRegistration } from "../project";
import { pickScan, type LoadedScan, type SourceRay } from "../scan";
import {
  MAX_WAXUP_REGISTRATION_PAIRS, MIN_WAXUP_REGISTRATION_PAIRS, registerWaxup, type WaxupPointPair,
} from "../waxup/registration";

type MatchDraft = { readonly pairs: readonly WaxupPointPair[]; readonly pending?: Point3 };
const EMPTY_PAIRS: readonly WaxupPointPair[] = [];

export function useWaxupReview(
  scan: LoadedScan | null,
  waxup: LoadedScan | null,
  registration: ProjectWaxupRegistration | null,
  onRegistration: (value: ProjectWaxupRegistration) => void,
  report: (message: string | null) => void,
) {
  const [draft, setDraft] = useState<MatchDraft | null>(null);
  const [showOriginal, setShowOriginal] = useState(true);

  useEffect(() => {
    setDraft(null);
    setShowOriginal(true);
  }, [scan?.record.sha256, waxup?.record.sha256]);

  const start = () => {
    if (!scan || !waxup) return;
    setDraft({ pairs: registration?.pairs ?? EMPTY_PAIRS });
    report(null);
  };

  const cancel = () => {
    setDraft(null);
    report(null);
  };

  const undoPoint = () => {
    if (!draft) return;
    setDraft({ pairs: draft.pending ? draft.pairs : draft.pairs.slice(0, -1) });
    report(null);
  };

  const pickWaxup = (ray: SourceRay) => {
    if (!waxup || !draft || draft.pending || draft.pairs.length >= MAX_WAXUP_REGISTRATION_PAIRS) return;
    const selected = pickScan(waxup.mesh, ray);
    if (!selected) {
      report("Choose a point on the wax-up surface.");
      return;
    }
    setDraft({ ...draft, pending: selected.point });
    report(null);
  };

  const pickOriginal = (ray: SourceRay) => {
    if (!scan || !draft?.pending) return;
    const selected = pickScan(scan.mesh, ray);
    if (!selected) {
      report("Choose a point on the original scan.");
      return;
    }
    setDraft({ pairs: [...draft.pairs, { waxup: draft.pending, source: selected.point }] });
    report(null);
  };

  const acceptSameFrame = () => {
    if (!scan || !waxup) return;
    onRegistration({ pairs: registration?.pairs ?? EMPTY_PAIRS, alignment: { kind: "same-frame", "source<-waxup": IDENTITY_4 } });
    setDraft(null);
    report(null);
  };

  const fit = () => {
    if (!draft || draft.pending || draft.pairs.length < MIN_WAXUP_REGISTRATION_PAIRS) return false;
    const result = registerWaxup(draft.pairs);
    if (!result.ok) {
      report(result.reason === "degenerate-points"
        ? "Choose points spread across the arch."
        : "The wax-up points did not fit the original scan. Check the corresponding landmarks.");
      return false;
    }
    onRegistration({ pairs: draft.pairs, alignment: result.alignment });
    setDraft(null);
    report(null);
    return true;
  };

  const marks = useMemo(() => {
    const pairs = draft?.pairs ?? EMPTY_PAIRS;
    const pending = draft?.pending;
    const original = pairs.map(({ source }, i) => ({ point: source, label: String(i + 1) }));
    const setup = pairs.map(({ waxup: point }, i) => ({ point, label: String(i + 1) }));
    if (pending) setup.push({ point: pending, label: String(pairs.length + 1) });
    return { original, setup };
  }, [draft]);

  return {
    draft, showOriginal, setShowOriginal, start, cancel, undoPoint, pickOriginal, pickWaxup, acceptSameFrame, fit, marks,
    sourceFromWaxup: registration?.alignment?.["source<-waxup"] as Matrix4 | undefined,
  };
}
