/**
 * The program's part in matching two photographs: for the upper teeth of a retracted photograph on a portrait with
 * nothing saved, it offers a whole match at once (`autoState`); once three pairs are marked, it puts the match of
 * each point the hand marks on the same detail of the other photograph (`matchOf`). Apart from the pair editor
 * because it is the program's reading of the photographs, not the hand's marking.
 */
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { Point2 } from "../core/frames";
import { readPhotoLuma, suggestUpperPhotoPairs, type PhotoBox } from "../face/matchPhotos";
import { applySimilarity, fitSimilarity, refineMatch, type Luma } from "../face/pairPoints";
import type { CaseAsset } from "../project/caseWorkspace";
import type { CaseRecordAlignment } from "../project/recordAlignment";
import { around, other, type Medium, type Pair, type Side } from "./recordMedium";

export type AutoState = "idle" | "finding" | "proposed" | "unavailable" | "manual";

export function usePhotoMatch({ a, b, last, jaw, movingRole, referenceRole, setPairs, setFocus, setPreview }: {
  /** The two records as opened: the moving one and the reference. */
  readonly a: Medium | undefined;
  readonly b: Medium | undefined;
  /** The match saved earlier for these two records, if any: then nothing is offered. */
  readonly last: CaseRecordAlignment | undefined;
  readonly jaw: "upper" | "lower";
  readonly movingRole: CaseAsset["role"];
  readonly referenceRole: CaseAsset["role"];
  readonly setPairs: (pairs: readonly Pair[]) => void;
  readonly setFocus: Dispatch<SetStateAction<{ moving?: PhotoBox; reference?: PhotoBox }>>;
  readonly setPreview: (preview: boolean) => void;
}) {
  const [autoState, setAutoState] = useState<AutoState>("idle");
  const pendingMatch = useRef<AbortController | null>(null);
  useEffect(() => {
    if (
      jaw !== "upper" ||
      movingRole !== "retracted" ||
      referenceRole !== "portrait" ||
      last ||
      a?.kind !== "photo" ||
      b?.kind !== "photo"
    )
      return;
    const controller = new AbortController();
    pendingMatch.current = controller;
    setAutoState("finding");
    void suggestUpperPhotoPairs(a.photo, b.photo, controller.signal)
      .then((found) => {
        if (controller.signal.aborted) return;
        if (found.pairs?.length) {
          setPairs(found.pairs);
          setFocus({
            moving: around(found.pairs.map((p) => p.moving)),
            reference: around(found.pairs.map((p) => p.reference)),
          });
          // The points first, each on its own photograph, to be checked; the overlay is one press away (on at once,
          // the two rows of teeth over one another were the first thing seen of the match).
          setPreview(false);
          setAutoState("proposed");
        } else {
          // Nothing to offer: the mouth is at least brought near for the hand.
          setFocus((now) => ({ ...now, reference: found.referenceTeeth }));
          setAutoState("unavailable");
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setAutoState("unavailable");
      });
    return () => controller.abort();
  }, [a, b, last, jaw, movingRole, referenceRole]);
  // The brightness of both photographs, to put the match of a marked point on the same detail of the other.
  const lumas = useRef<{ moving?: Luma; reference?: Luma }>({});
  useEffect(() => {
    if (a?.kind !== "photo" || b?.kind !== "photo") return;
    const controller = new AbortController();
    lumas.current = {};
    for (const [side, photo] of [
      ["moving", a.photo],
      ["reference", b.photo],
    ] as const)
      void readPhotoLuma(photo, controller.signal)
        .then((luma) => {
          if (!controller.signal.aborted) lumas.current[side] = luma;
        })
        .catch(() => undefined);
    return () => controller.abort();
  }, [a, b]);

  /** The hand takes over: a match still being found is given up. */
  function manualPoints() {
    pendingMatch.current?.abort();
    setAutoState("manual");
  }

  /** Where a point of one photograph lies in the other, once three pairs tell how the photographs relate. */
  function matchOf(pairs: readonly Pair[], side: Side, point: Point2): Point2 | null {
    const to = other(side);
    const target = to === "moving" ? a : b;
    if (a?.kind !== "photo" || b?.kind !== "photo" || target?.kind !== "photo") return null;
    // Two pairs give the size; where a third place lies beyond them depends on a turn they barely show.
    if (pairs.length < 3) return null;
    const links = pairs.map((pair) => ({ from: pair[side], to: pair[to] }));
    const fit = fitSimilarity(links);
    if (!fit) return null;
    let match = applySimilarity(fit, point);
    const from = lumas.current[side],
      onto = lumas.current[to];
    if (from && onto) {
      let span = 0;
      for (const p of links) for (const q of links) span = Math.max(span, Math.hypot(p.to.x - q.to.x, p.to.y - q.to.y));
      match = refineMatch(from, onto, fit, point, 0.085 * span, 0.06 * span)?.point ?? match;
    }
    const { widthPx, heightPx } = target.photo;
    return match.x >= 0 && match.y >= 0 && match.x <= widthPx && match.y <= heightPx ? match : null;
  }

  return { autoState, manualPoints, matchOf };
}
