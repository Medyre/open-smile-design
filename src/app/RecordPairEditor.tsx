/**
 * The matching of two records by pairs of points: the program offers a match between two photographs (and goes on
 * by itself on the way to the design when it stands by it), the hand marks, moves and removes points with undo, and
 * the overlay shows the fit before it is saved. Apart from the screen because it is the work of the screen; the
 * screen only chooses the two records.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { MIN_ALIGNMENT_PAIRS } from "../alignment";
import { MATCH_FEATURES, type MatchFeature } from "../face/matchAnchors";
import type { PhotoBox } from "../face/matchPhotos";
import { oddLink } from "../face/pairPoints";
import { transformPoint2, type Point2 } from "../core/frames";
import { isCasePhoto, type CaseAsset } from "../project/caseWorkspace";
import type { PointPair } from "../project/recordAlignment";
import { projectScanWire } from "../scene/scanProjection";
import { MAX_WAXUP_REGISTRATION_PAIRS } from "../waxup/registration";
import {
  around,
  fitRecords,
  other,
  useMedium,
  type Mark,
  type Pair,
  type Pending,
  type RecordAlignmentProps,
  type Side,
} from "./recordMedium";
import { LaidPhoto } from "./RecordOverlay";
import { pane, type PinHandling } from "./RecordPhotoPane";
import { PairInstruction, PairTools, usePairKeys } from "./RecordPairControls";
import { usePhotoMatch } from "./usePhotoMatch";

export function PairEditor({
  record,
  repository,
  onChange,
  onClose,
  onAligned,
  autoContinue,
  onAlone,
  moving,
  reference,
  jaw,
  ask,
  opacity,
  onOpacity,
}: RecordAlignmentProps & {
  moving: CaseAsset;
  reference: CaseAsset;
  jaw: "upper" | "lower";
  ask: HTMLElement | null;
  opacity: number;
  onOpacity: (value: number) => void;
}) {
  const a = useMedium(repository, record.id, moving),
    b = useMedium(repository, record.id, reference);
  const last = record.registrations.find(
    (r) =>
      r.movingId === moving.id &&
      r.referenceId === reference.id &&
      (r.kind !== "photo" || (r.jaw ?? "upper") === jaw),
  );
  const [pairs, setPairs] = useState<readonly Pair[]>(() =>
    last?.kind === "projection"
      ? last.registration.pairs.map((p) => ({
          moving: p.source,
          reference: transformPoint2(last.referenceUprightFromRaw, p.photo),
        }))
      : (last?.pairs ?? []),
  );
  const [pending, setPending] = useState<Pending | null>(null);
  const [shared, setShared] = useState(last?.kind === "mesh" && last.method === "shared-frame");
  const [preview, setPreview] = useState(!!last);
  const [editIndex, setEditIndex] = useState<number | null>(null);
  const [hot, setHot] = useState<number | null>(null);
  /** The pair whose match the program has just put down: a press beside that match corrects it. */
  const [fresh, setFresh] = useState<{ index: number; side: Side } | null>(null);
  /** The place the person chose to mark next, and whether the marking is theirs by now. */
  const [wanted, setWanted] = useState<MatchFeature | null>(null);
  const [byHand, setByHand] = useState(false);
  /** What to bring near in each photograph when it opens. */
  const [focus, setFocus] = useState<{ moving?: PhotoBox; reference?: PhotoBox }>(() => ({
    moving: around(pairs.map((p) => p.moving)),
    reference: around(pairs.map((p) => p.reference)),
  }));
  const [saving, setSaving] = useState(false),
    [notice, setNotice] = useState("");
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const meshPair = !isCasePhoto(moving.role) && !isCasePhoto(reference.role);
  const antagonist =
    meshPair && moving.role !== "face-scan" && reference.role !== "face-scan" && moving.role !== reference.role;
  const min = !isCasePhoto(moving.role) && isCasePhoto(reference.role) ? MIN_ALIGNMENT_PAIRS : 3;
  /** Two photographs: the program names the places to mark and offers the match of each. */
  const guided = a.medium?.kind === "photo" && b.medium?.kind === "photo";
  const { autoState, manualPoints, matchOf } = usePhotoMatch({
    a: a.medium, b: b.medium, last, jaw, movingRole: moving.role, referenceRole: reference.role, setPairs, setFocus, setPreview,
  });
  // Whether the overlay shows by itself after a change of the points. Scans are checked as soon as they fit;
  // between two photographs it waits until every place is marked, so that it never lies over a place still to mark.
  const showAfter = (next: readonly Pair[], waiting: Pending | null) =>
    !waiting && next.length >= min && (!guided || preview || next.length >= MATCH_FEATURES.length);
  // Every change of the points can be taken back: ⌘Z / Ctrl+Z, and forward again.
  type Step = { pairs: readonly Pair[]; pending: Pending | null };
  const [past, setPast] = useState<readonly Step[]>([]);
  const [future, setFuture] = useState<readonly Step[]>([]);
  function remember() {
    setPast((steps) => [...steps.slice(-99), { pairs, pending }]);
    setFuture([]);
  }
  function restore(step: Step) {
    manualPoints();
    setPairs(step.pairs);
    setPending(step.pending);
    setEditIndex(null);
    setFresh(null);
    setWanted(null);
    setPreview(showAfter(step.pairs, step.pending));
    setNotice("");
  }
  function undo() {
    const step = past[past.length - 1];
    if (!step || saving) return;
    setPast(past.slice(0, -1));
    setFuture([{ pairs, pending }, ...future]);
    restore(step);
  }
  function redo() {
    const step = future[0];
    if (!step || saving) return;
    setFuture(future.slice(1));
    setPast([...past, { pairs, pending }]);
    restore(step);
  }
  function removeSelected() {
    if (editIndex === null || saving || shared) return;
    remember();
    manualPoints();
    setByHand(true);
    const next = pairs.filter((_, i) => i !== editIndex);
    setPairs(next);
    setEditIndex(null);
    setFresh(null);
    setPreview(showAfter(next, pending));
    setNotice("");
  }
  function cancelPending() {
    if (!pending) return;
    remember();
    setPending(null);
    setPreview(showAfter(pairs, null));
  }
  usePairKeys({ undo, redo, removeSelected, cancelPending, deselect: () => setEditIndex(null), pending, editIndex });
  const solved = useMemo(() => {
    if (!a.medium || !b.medium || (!shared && pairs.length < min)) return {};
    try {
      return { result: fitRecords(a.medium, b.medium, pairs, shared, moving.id, reference.id) };
    } catch (problem) {
      return { error: problem instanceof Error ? problem.message : "Check the selected points." };
    }
  }, [a.medium, b.medium, pairs, shared, min, moving.id, reference.id]);
  const result = solved.result;
  // The one pair the others contradict is drawn in the colour of an error, in both photographs.
  const odd = useMemo(
    () => (guided ? oddLink(pairs.map((p) => ({ from: p.moving, to: p.reference }))) : null),
    [guided, pairs],
  );
  const wire = useMemo(
    () =>
      preview && result?.kind === "projection" && a.medium?.kind === "mesh" && b.medium?.kind === "photo"
        ? projectScanWire(
            a.medium.scan.mesh,
            result.registration.result.camera,
            b.medium.photo.upright["upright<-photo"],
            b.medium.photo.widthPx,
            b.medium.photo.heightPx,
          )
        : null,
    [preview, result, a.medium, b.medium],
  );
  // A match the program stands by is saved by itself on the way to the design (hooks stand before any return).
  const autoDone = useRef(false);
  const doneRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!autoContinue || autoState !== "proposed" || saving || autoDone.current || !doneRef.current) return;
    autoDone.current = true;
    doneRef.current();
  });
  const error = a.error ?? b.error ?? notice;
  // While the two photographs are read the wait card stands in the middle, as every other wait does.
  if (!a.medium || !b.medium) return error ? <p className="sd-case-error" role="alert">{error}</p> : <p className="sd-case-status" role="status">Opening the photos…</p>;
  const overlay =
    preview && !pending && result?.kind === "photo" && a.medium.kind === "photo" ? (
      <LaidPhoto photo={a.medium.photo} matrix={result.uprightReferenceFromMoving} opacity={opacity} />
    ) : wire ? (
      <path d={wire} fill="none" stroke="white" strokeWidth={0.7} opacity={0.6} vectorEffect="non-scaling-stroke" />
    ) : null;
  const scanOverlay =
    preview && result?.kind === "mesh" && a.medium.kind === "mesh"
      ? { mesh: a.medium.scan.mesh, sourceFromMesh: result.referenceFromMoving }
      : undefined;
  const allowMark = !shared && !antagonist && !saving && pairs.length < MAX_WAXUP_REGISTRATION_PAIRS;
  const nextIndex = pairs.length;
  // The places not yet marked, and the one asked for now. A set the program offered, or one saved earlier, is
  // complete as it stands: the asking begins when there is too little, or once the person marks by hand.
  const marked = new Set(pairs.map((p) => p.feature).filter((f): f is MatchFeature => !!f));
  const open = MATCH_FEATURES.filter((f) => !marked.has(f));
  const asking =
    guided &&
    allowMark &&
    autoState !== "finding" &&
    pairs.length < MATCH_FEATURES.length &&
    open.length > 0 &&
    (byHand || !!pending || pairs.length < min);
  const asked = pending?.feature ?? (asking ? (wanted && open.includes(wanted) ? wanted : open[0]) : undefined);
  // A pin dragged to a new place: one step of history, the overlay follows.
  const movePin = (side: Side) => (index: number, p: Point2) => {
    if (saving || shared) return;
    remember();
    manualPoints();
    setFresh(null);
    if (pending && pending.side === side && index === pairs.length) setPending({ ...pending, point: p });
    else setPairs(pairs.map((pair, i) => (i === index ? { ...pair, [side]: p } : pair)));
    setNotice("");
  };
  // While a new point waits for its match nothing is chosen: the next press on the other record is that match.
  const choosePin = (index: number | null) => {
    setFresh(null);
    setEditIndex(!pending && index !== null && index < pairs.length ? index : null);
  };
  const prompt = pending
    ? `Mark point ${nextIndex + 1} on the reference.`
    : `Mark point ${nextIndex + 1} on the moving record, then its match.`;
  function complete(pair: Pair) {
    const next = [...pairs, pair];
    setPairs(next);
    setPending(null);
    setEditIndex(null);
    setWanted(null);
    setPreview(showAfter(next, null));
    setNotice("");
    return next;
  }
  function pick(side: Side, point: Mark) {
    if (!allowMark) return;
    if (!guided) {
      // A scan is marked first, then its match.
      if (side === "moving") {
        remember();
        manualPoints();
        setPending({ side, point });
        setPreview(false);
        setNotice("");
      } else if (pending) {
        remember();
        complete({ moving: pending.point, reference: point });
      }
      return;
    }
    if (pending) {
      remember();
      // A second press in the same photograph puts the waiting point there instead.
      if (pending.side === side) setPending({ ...pending, point });
      else complete({ ...({ [pending.side]: pending.point, [side]: point } as PointPair<Mark>), feature: pending.feature });
      setFresh(null);
      return;
    }
    if (fresh && fresh.side === side) {
      // Beside the match the program has just put down: that is where it belongs.
      const offered = pairs[fresh.index]?.[side];
      const others = pairs.filter((_, i) => i !== fresh.index).map((p) => p[side]);
      const room = Math.min(...others.map((p) => Math.hypot(p.x - (offered?.x ?? 0), p.y - (offered?.y ?? 0))));
      if (offered && Math.hypot(point.x - offered.x, point.y - offered.y) < 0.45 * room) {
        remember();
        setPairs(pairs.map((pair, i) => (i === fresh.index ? { ...pair, [side]: point } : pair)));
        setFresh(null);
        return;
      }
    }
    if (!asked) return;
    remember();
    manualPoints();
    setByHand(true);
    setNotice("");
    const match = matchOf(pairs, side, point);
    if (match) {
      complete({ ...({ [side]: point, [other(side)]: match } as PointPair<Mark>), feature: asked });
      setFresh({ index: pairs.length, side: other(side) });
    } else {
      setPending({ side, point, feature: asked });
      setFresh(null);
    }
  }
  const marksOf = (side: Side) =>
    pending?.side === side ? [...pairs.map((p) => p[side]), pending.point] : pairs.map((p) => p[side]);
  // Which presses mark: a scan pair goes moving first, then its match; between photographs either may come first.
  const takes = (side: Side) =>
    !allowMark
      ? false
      : !guided
        ? side === "moving" || !!pending
        : !!asked || fresh?.side === side;
  const pins = (side: Side): PinHandling => ({
    selected: editIndex,
    pendingIndex: pending?.side === side ? pairs.length : null,
    hot,
    fresh: fresh?.index ?? null,
    odd,
    numbered: !guided,
    focus: focus[side],
    onSelect: choosePin,
    onMove: movePin(side),
    onHover: setHot,
  });
  // Between two photographs a misfit is said in the terms of what is on the screen: the points, and the red one.
  const problem =
    notice ||
    (!solved.error || (guided && pending)
      ? ""
      : guided && solved.error.startsWith("Landmarks disagree")
        ? odd !== null
          ? "The red point does not fit the others."
          : "The points do not fit each other."
        : solved.error);
  const done = () => {
    if (!result) return;
    setSaving(true);
    setNotice("");
    void repository
      .saveAlignment(record.id, result.kind === "photo" ? { ...result, jaw } : result)
      .then((next) => {
        if (mounted.current) {
          onChange(next);
          if (onAligned) onAligned(next);
          else onClose();
        }
      })
      .catch((e) => {
        if (mounted.current) {
          setNotice(e instanceof Error ? e.message : "Could not save alignment.");
          setSaving(false);
        }
      });
  };
  // A match the program stands by goes on by itself: the screen is not shown, only the wait.
  const passing = !!autoContinue && guided && jaw === "upper" && (autoState === "idle" || autoState === "finding" || autoState === "proposed");
  doneRef.current = done;
  return (
    <>
      {passing && <>
        <div className="sd-record-veil" aria-hidden="true" />
        {!saving && <p className="sd-case-status" role="status">Matching the photos…</p>}
      </>}
      {meshPair && (
        <label className="sd-record-check">
          <input
            type="checkbox"
            checked={shared}
            onChange={(e) => {
              setShared(e.target.checked);
              setPending(null);
              setEditIndex(null);
              setPreview(e.target.checked);
              setNotice("");
            }}
          />{" "}
          Scans exported in the same coordinate frame
        </label>
      )}
      <PairInstruction guided={guided} ask={ask} autoState={autoState} jaw={jaw} asked={asked} marked={marked}
        onAsk={(feature) => {
          const at = pairs.findIndex((p) => p.feature === feature);
          setFresh(null);
          // A marked place is shown on the photographs; an open one is asked for next.
          if (at !== -1) setEditIndex(pending ? null : at);
          else if (!pending) {
            setEditIndex(null);
            setWanted(feature);
          }
        }}
        shared={shared} antagonist={antagonist} editIndex={editIndex} reviewing={preview && !!result} prompt={prompt} min={min} />
      <div className="sd-record-panes">
        <div
          className="sd-record-pane"
          aria-label="Moving view"
          data-awaited={guided && pending?.side === "reference" ? "" : undefined}
        >
          {pane(
            a.medium,
            "Moving record",
            marksOf("moving"),
            takes("moving") ? (p) => pick("moving", p) : undefined,
            pins("moving"),
          )}
        </div>
        <div
          className="sd-record-pane"
          aria-label="Reference view"
          data-awaited={guided && pending?.side === "moving" ? "" : undefined}
        >
          {pane(
            b.medium,
            "Reference record",
            marksOf("reference"),
            takes("reference") ? (p) => pick("reference", p) : undefined,
            pins("reference"),
            overlay,
            scanOverlay,
          )}
        </div>
      </div>
      <PairTools guided={guided} autoState={autoState} pairCount={pairs.length} asking={asking} pending={!!pending}
        saving={saving} shared={shared} editIndex={editIndex} canUndo={past.length > 0} canRedo={future.length > 0}
        result={result} preview={preview} onPreview={setPreview} opacity={opacity} onOpacity={onOpacity} problem={problem}
        onMarkByHand={() => {
          remember();
          manualPoints();
          setByHand(true);
          setPairs([]);
          setEditIndex(null);
          setPending(null);
          setFresh(null);
          setWanted(null);
          setPreview(false);
          setNotice("");
        }}
        onRemove={removeSelected} onUndo={undo} onRedo={redo} onAlone={onAlone} continues={!!onAligned} onDone={done} />
      {!guided && problem ? (
        <p className="sd-record-error" role="alert">
          {problem}
        </p>
      ) : null}
    </>
  );
}
