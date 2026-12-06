import { libraryCoverage, libraryCoverageLabel, toothFitReference } from "../library/coverage";
import { useEffect, useMemo, useState } from "react";
import type { ToothDesign, ViewPlan } from "../core/view";
import {
  isNaturalLibraryReady,
  loadNaturalLibrary,
  NATURAL_SETS,
  naturalCrownForm,
  type NaturalSetId,
  naturalLibraryCredit,
  openUserLibrary,
  type UserLibrary,
} from "../library";
import { renderCollectionThumbnail, renderNaturalCollectionThumbnail } from "../scene/crownThumbnails";
import {
  collectionClassScales,
  createCollectionCrownForm,
  CROWN_COLLECTIONS,
  collectionParameters,
  createCrownOutline,
  isCrownFdi,
  type CollectionStyle,
  type CrownCollection,
  type CrownFdi,
} from "../teeth";
import { Button, Tooltip } from "../ui/controls";
import { SCANS } from "./features";

import { outlineProfile, rankImportedLibraries, shapeRank, type ImportedOrder, type ShapeOrder } from "./libraryShapeRank";

type Filter = "all" | CollectionStyle;

/**
 * The starter sets offered beside the built-in ones: only those that read differently on a real photograph (the
 * others differed from these by less than a shade of form). A design made with another still opens with it.
 */
const OFFERED_COLLECTIONS: ReadonlySet<string> = new Set(["natural-soft"]);

const VARIANTS_HINT = "Show the other sets of crowns the design can be drawn from";
const CREDITS_HINT = "Show where the crown shapes come from and under which licence";

/**
 * The library's pictures made while nothing else happens, one per idle moment, so that opening Teeth finds them
 * ready (made on the press they cost the first opening half a second). Each is cached by the renderer; a picture
 * already made is a lookup. Returns a stop for the walk.
 */
export function warmLibraryPictures(): () => void {
  let stopped = false;
  // A picture takes tens of milliseconds to render: it waits for the hand to rest. Rendered in idle time with a
  // deadline, the pictures ran in the middle of a tooth's drag and held frames for 80 ms (3 December 2026).
  let lastInput = performance.now(), pressed = false;
  const input = () => { lastInput = performance.now(); };
  const down = () => { pressed = true; input(); };
  const up = () => { pressed = false; input(); };
  const events: [string, () => void][] = [["pointermove", input], ["wheel", input], ["keydown", input], ["pointerdown", down], ["pointerup", up], ["pointercancel", up]];
  for (const [name, fn] of events) window.addEventListener(name, fn, { passive: true, capture: true });
  const ric = (window as unknown as { requestIdleCallback?: (cb: () => void) => number }).requestIdleCallback
    ?? ((cb: () => void) => window.setTimeout(cb, 200));
  /** Runs `job` once the page is idle and the hand has rested for a moment. */
  const whenQuiet = (job: () => void) => ric(() => {
    if (stopped) return;
    if (pressed || performance.now() - lastInput < QUIET_MS) { window.setTimeout(() => whenQuiet(job), QUIET_MS); return; }
    job();
  });
  const jobs: (() => void)[] = [
    ...CROWN_COLLECTIONS.map((collection) => () => { renderCollectionThumbnail(collection); }),
    ...NATURAL_SETS.map((set) => async () => {
      const fdis = [...new Set([11, ...PREVIEW_TEETH.map((slot) => slot.fdi)])] as CrownFdi[];
      if (!isNaturalLibraryReady(fdis, set.id) && !(await loadNaturalLibrary(fdis, undefined, set.id))) return;
      if (!stopped) whenQuiet(() => renderNaturalCollectionThumbnail(set.id));
    }),
  ];
  const next = () => {
    const job = jobs.shift();
    if (!job || stopped) return;
    whenQuiet(() => { void job(); next(); });
  };
  whenQuiet(next);
  return () => {
    stopped = true;
    for (const [name, fn] of events) window.removeEventListener(name, fn, { capture: true });
  };
}

/** How long the hand rests before a library picture is rendered, ms. */
const QUIET_MS = 400;

const PREVIEW_TEETH: readonly { readonly fdi: CrownFdi; readonly apparentWidth: number; readonly zenithDrop: number; readonly tiltDeg: number }[] = [
  { fdi: 13, apparentWidth: 0.64, zenithDrop: 0.3, tiltDeg: -4 },
  { fdi: 12, apparentWidth: 0.74, zenithDrop: 0.8, tiltDeg: -3 },
  { fdi: 11, apparentWidth: 1.0, zenithDrop: 0, tiltDeg: -1.5 },
  { fdi: 21, apparentWidth: 1.0, zenithDrop: 0, tiltDeg: 1.5 },
  { fdi: 22, apparentWidth: 0.74, zenithDrop: 0.8, tiltDeg: 3 },
  { fdi: 23, apparentWidth: 0.64, zenithDrop: 0.3, tiltDeg: 4 },
];

function archPreviewPaths(collection: CrownCollection): { readonly fdi: CrownFdi; readonly d: string; readonly dim: number }[] {
  const gap = 0.25;
  const shapes = PREVIEW_TEETH.map((slot) => {
    const form = createCollectionCrownForm(slot.fdi, collection);
    const scales = collectionClassScales(collection, slot.fdi);
    const width = form.parameters.widthMm * slot.apparentWidth * scales.widthScale;
    const length = form.parameters.lengthMm * scales.lengthScale;
    return { slot, form, width, length };
  });
  const totalWidth = shapes.reduce((sum, item) => sum + item.width, 0) + gap * (shapes.length - 1);
  let cursor = -totalWidth / 2;
  return shapes.map(({ slot, form, width, length }) => {
    const cx = cursor + width / 2;
    cursor += width + gap;
    const rad = (slot.tiltDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const pts = form.outline.map(({ x, y }) => {
      const lx = (x / form.parameters.widthMm) * width;
      const ly = (y / form.parameters.lengthMm) * length;
      const rx = cx + lx * cos - ly * sin;
      const ry = slot.zenithDrop + lx * sin + ly * cos;
      return `${rx.toFixed(2)},${ry.toFixed(2)}`;
    });
    const dist = Math.abs((slot.fdi % 10) - 1);
    return { fdi: slot.fdi, d: `M${pts.join("L")}Z`, dim: dist * 0.08 };
  });
}

function naturalArchPreviewPaths(set: NaturalSetId): { readonly fdi: CrownFdi; readonly d: string; readonly dim: number }[] | null {
  const shapes = PREVIEW_TEETH.map((slot) => {
    const form = naturalCrownForm(slot.fdi, undefined, set);
    if (!form) return null;
    const width = form.parameters.widthMm * slot.apparentWidth;
    const length = form.parameters.lengthMm;
    return { slot, form, width, length };
  });
  if (shapes.some((item) => item === null)) return null;
  const valid = shapes.filter((item): item is NonNullable<typeof item> => item !== null);
  const gap = 0.25;
  const totalWidth = valid.reduce((sum, item) => sum + item.width, 0) + gap * (valid.length - 1);
  let cursor = -totalWidth / 2;
  return valid.map(({ slot, form, width, length }) => {
    const cx = cursor + width / 2;
    cursor += width + gap;
    const rad = (slot.tiltDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const pts = form.outline.map(({ x, y }) => {
      const lx = (x / form.parameters.widthMm) * width;
      const ly = (y / form.parameters.lengthMm) * length;
      const rx = cx + lx * cos - ly * sin;
      const ry = slot.zenithDrop + lx * sin + ly * cos;
      return `${rx.toFixed(2)},${ry.toFixed(2)}`;
    });
    const dist = Math.abs((slot.fdi % 10) - 1);
    return { fdi: slot.fdi, d: `M${pts.join("L")}Z`, dim: dist * 0.08 };
  });
}

type Props = {
  readonly plan?: ViewPlan;
  readonly hasPhoto: boolean;
  readonly referenceTooth?: ToothDesign;
  readonly isNaturalActive: boolean;
  /** The built-in set the design's natural crowns come from. */
  readonly activeNaturalSet: NaturalSetId | null;
  readonly activeCollectionId: string | undefined;
  readonly onSelectNatural: (set: NaturalSetId) => void;
  readonly onSelectCollection: (collection: CrownCollection) => void;
  readonly onPeekOriginal: (peeking: boolean) => void;
  readonly onApplyUserLibrary: (library: UserLibrary, signal: AbortSignal) => Promise<void>;
  readonly onOpenDeviceImport: () => void;
  /** Absent while the Teeth stage is on: the stage has its own Done. */
  readonly onDone?: () => void;
};

export function LibraryGallery({
  plan,
  hasPhoto,
  referenceTooth,
  isNaturalActive,
  activeNaturalSet,
  activeCollectionId,
  onSelectNatural,
  onSelectCollection,
  onPeekOriginal,
  onApplyUserLibrary,
  onOpenDeviceImport,
  onDone,
}: Props) {
  const [importedOrder, setImportedOrder] = useState<ImportedOrder>("catalog");
  // The catalogue's own order; ordering by outline measurements is not offered in the window.
  const order: ShapeOrder = "catalog";
  // Keep the front-view comparison fixed while different library forms are tried.
  const [startingTooth] = useState(referenceTooth);
  const referenceFdi = startingTooth && isCrownFdi(startingTooth.fdi) ? startingTooth.fdi : 11;
  const referenceProfile = useMemo(() => startingTooth && startingTooth.fdi === referenceFdi
    ? outlineProfile(startingTooth.outline) : null, [startingTooth, referenceFdi]);
  const filter: Filter = "all";
  const [userLibraries, setUserLibraries] = useState<readonly UserLibrary[]>([]);
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const previewFdis = useMemo(() => [...new Set([referenceFdi, ...PREVIEW_TEETH.map(slot => slot.fdi)])], [referenceFdi]);
  // every built-in set is shown, so every one is fetched once the gallery is open
  const [naturalReady, setNaturalReady] = useState<ReadonlySet<NaturalSetId>>(
    () => new Set(NATURAL_SETS.filter((set) => isNaturalLibraryReady(previewFdis, set.id)).map((set) => set.id)),
  );

  useEffect(() => {
    if (!hasPhoto) return;
    const controller = new AbortController();
    for (const set of NATURAL_SETS) {
      if (isNaturalLibraryReady(previewFdis, set.id)) continue;
      void loadNaturalLibrary(previewFdis, controller.signal, set.id).then((ready) => {
        if (ready && !controller.signal.aborted) setNaturalReady((value) => new Set(value).add(set.id));
      });
    }
    return () => controller.abort();
  }, [hasPhoto, previewFdis]);

  useEffect(() => {
    let live = true;
    void openUserLibrary().then(async (repository) => {
      try {
        const list = await repository.list();
        if (live) setUserLibraries(list);
      } finally {
        repository.close();
      }
    }).catch(() => {});
    return () => {
      live = false;
      onPeekOriginal(false);
    };
  }, [onPeekOriginal]);

  const naturalThumbs = useMemo(
    () => new Map(NATURAL_SETS.map((set) => [
      set.id,
      naturalReady.has(set.id)
        ? { image: renderNaturalCollectionThumbnail(set.id), paths: naturalArchPreviewPaths(set.id) }
        : { image: null, paths: null },
    ])),
    [naturalReady],
  );

  const studioThumbs = useMemo(
    () => new Map(CROWN_COLLECTIONS.map((collection) => [collection.id, renderCollectionThumbnail(collection)])),
    [],
  );

  const fallbackThumbnails = useMemo(
    () => new Map(CROWN_COLLECTIONS.map((collection) => [collection.id, archPreviewPaths(collection)])),
    [],
  );

  const showNatural = filter === "all" || filter === "natural";
  // The offered starter sets, and the design's own where it is another (it stays chosen, shown as it is).
  const visible = CROWN_COLLECTIONS.filter((collection) => (filter === "all" || collection.style === filter)
    && (OFFERED_COLLECTIONS.has(collection.id) || (!isNaturalActive && collection.id === activeCollectionId)));

  const profiles = useMemo(() => {
    const result = new Map<string, ReturnType<typeof outlineProfile>>();
    if (order === "catalog") return result;
    for (const collection of CROWN_COLLECTIONS) {
      const outline = createCrownOutline(referenceFdi, {
        family: collection.family,
        blend: collection.blend,
        parameters: collectionParameters(referenceFdi, collection),
      });
      const scale = collectionClassScales(collection, referenceFdi);
      const scaled = outline.map(point => ({ x: point.x * scale.widthScale, y: point.y * scale.lengthScale }));
      result.set(collection.id, outlineProfile(scaled));
    }
    for (const set of NATURAL_SETS) {
      const natural = naturalReady.has(set.id) ? naturalCrownForm(referenceFdi, undefined, set.id) : null;
      result.set(set.id, natural ? outlineProfile(natural.outline) : null);
    }
    return result;
  }, [order, referenceFdi, naturalReady]);
  // a built-in natural set or a starter collection; both carry an id and are ranked together
  type Card = CrownCollection | (typeof NATURAL_SETS)[number];
  const isNaturalCard = (item: Card): item is (typeof NATURAL_SETS)[number] => NATURAL_SETS.some((set) => set === item);
  const cards: Card[] = [...(showNatural ? NATURAL_SETS : []), ...visible];
  const profileOf = (item: Card) => profiles.get(item.id) ?? null;
  if (order !== "catalog") {
    const score = (item: Card) => shapeRank(profileOf(item), order, referenceProfile);
    cards.sort((a, b) => score(a) - score(b));
  }
  const applySavedLibrary = async (library: UserLibrary) => {
    setError(null);
    setApplyingId(library.id);
    const controller = new AbortController();
    try {
      await onApplyUserLibrary(library, controller.signal);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The library could not be applied.");
    } finally {
      setApplyingId(null);
    }
  };

  const renderCard = (collection: Card) => {
    if (isNaturalCard(collection)) {
      const set = collection;
      const naturalThumb3d = naturalThumbs.get(set.id)?.image ?? null;
      const naturalFallbackPaths = naturalThumbs.get(set.id)?.paths ?? null;
      return (
      <li key={set.id}>
        <Tooltip hint={`Draw the designed teeth from the ${set.title} set of natural crowns`} side="left">
        <button
          type="button"
          className="sd-collection-card"
          aria-pressed={isNaturalActive && activeNaturalSet === set.id}
          onClick={() => onSelectNatural(set.id)}
        >
          {naturalThumb3d ? (
            <img
              className="sd-collection-thumb sd-collection-thumb-3d"
              src={naturalThumb3d}
              alt=""
              aria-hidden="true"
            />
          ) : (
            <svg className="sd-collection-thumb" viewBox="-26 -2 52 16" aria-hidden="true">
              <defs>
                <linearGradient id={`sd-enamel-${set.id}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#d8cdb8" />
                  <stop offset="28%" stopColor="#f3eee2" />
                  <stop offset="76%" stopColor="#faf7ef" />
                  <stop offset="100%" stopColor="#d9dfe8" />
                </linearGradient>
              </defs>
              {(naturalFallbackPaths ?? fallbackThumbnails.get(CROWN_COLLECTIONS[0]!.id) ?? []).map(({ fdi, d, dim }) => (
                <path
                  key={fdi}
                  d={d}
                  fill={`url(#sd-enamel-${set.id})`}
                  fillOpacity={1 - dim}
                  stroke="rgba(36, 20, 28, 0.45)"
                  strokeWidth="0.35"
                />
              ))}
            </svg>
          )}
          <span className="sd-collection-name">{set.title}</span>
        </button>
        </Tooltip>
      </li>
      );
    }
    const selected = !isNaturalActive && activeCollectionId === collection.id;
    const thumb3d = studioThumbs.get(collection.id) ?? null;
    const paths = fallbackThumbnails.get(collection.id) ?? [];
    const gradId = `sd-enamel-${collection.id}`;
    return (
      <li key={collection.id}>
        <Tooltip hint={`Draw the designed teeth from the ${collection.name} crowns`} side="left">
        <button
          type="button"
          className="sd-collection-card"
          aria-pressed={selected}
          onClick={() => onSelectCollection(collection)}
        >
          {thumb3d ? (
            <img
              className="sd-collection-thumb sd-collection-thumb-3d"
              src={thumb3d}
              alt=""
              aria-hidden="true"
            />
          ) : (
            <svg className="sd-collection-thumb" viewBox="-26 -2 52 16" aria-hidden="true">
              <defs>
                <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#d8cdb8" />
                  <stop offset="28%" stopColor="#f3eee2" />
                  <stop offset="76%" stopColor="#faf7ef" />
                  <stop offset="100%" stopColor="#d9dfe8" />
                </linearGradient>
              </defs>
              {paths.map(({ fdi, d, dim }) => (
                <path
                  key={fdi}
                  d={d}
                  fill={`url(#${gradId})`}
                  fillOpacity={1 - dim}
                  stroke="rgba(36, 20, 28, 0.45)"
                  strokeWidth="0.35"
                />
              ))}
            </svg>
          )}
          <span className="sd-collection-name">{collection.name}</span>
        </button>
        </Tooltip>
      </li>
    );
  };
  const [first, ...variants] = cards;
  // The variants stand open while one of them is the design's.
  const variantChosen = !!first && !(isNaturalCard(first) && isNaturalActive && activeNaturalSet === first.id);

  return (
    <div className="sd-library-gallery">
      {hasPhoto && (
        <>
          {/* One library, its forms bent by Teeth › Form; the other sets stand as its variants. */}
          <ul className="sd-collection-grid sd-library-main" aria-label="Library">{first && renderCard(first)}</ul>
          <details className="sd-detailed sd-library-variants" open={variantChosen || undefined}>
            <summary className="sd-detailed-head" aria-description={VARIANTS_HINT}>
              <Tooltip hint={VARIANTS_HINT} side="top">
                <span className="sd-detailed-words">
                  <svg className="sd-detailed-sign" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7"
                    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 5l6 5-6 5" /></svg>
                  Variants
                </span>
              </Tooltip>
            </summary>
            <ul className="sd-collection-grid" aria-label="Library variants">{variants.map(renderCard)}</ul>
          </details>

        </>
      )}

      {SCANS && userLibraries.length > 0 && hasPhoto && (
        <section aria-label="Compare imported libraries" className="sd-imported-comparison">
          {plan && <p className="sd-library-credit">Fit reference · {referenceFdi} · {toothFitReference(plan, referenceFdi)}</p>}
          <label className="sd-library-order">
            Imported crowns · FDI {referenceFdi}
            <select aria-label="Order imported libraries" value={importedOrder} onChange={e => setImportedOrder(e.target.value as ImportedOrder)}>
              <option value="catalog">Catalogue order</option>
              <option value="ratio">Width / height · lowest first</option>
              <option value="widthMm">Width · smallest first</option>
              <option value="lengthMm">Height · smallest first</option>
              <option value="depthMm">Depth · smallest first</option>
            </select>
          </label>
          <ul className="sd-designs" aria-label="Imported device libraries">
            {rankImportedLibraries(userLibraries, referenceFdi, importedOrder).map(({ library, dimensions }) => (
              <li key={library.id}>
                <Tooltip hint="Draw the designed teeth from this imported library" side="left">
                <button
                  type="button"
                  className="sd-design-entry"
                  disabled={applyingId !== null || (!!plan && !libraryCoverage(plan, library).matched.length)}
                  onClick={() => void applySavedLibrary(library)}
                >
                  <span>{library.name}</span>
                  <small>{dimensions
                    ? `FDI ${referenceFdi} · W × H × D ${dimensions.widthMm.toFixed(1)} × ${dimensions.lengthMm.toFixed(1)} × ${dimensions.depthMm.toFixed(1)} mm`
                    : `FDI ${referenceFdi} unassigned`}</small>
                  <small>{applyingId === library.id ? "Applying…" : plan ? libraryCoverageLabel(plan, library) : `${library.crowns.length} teeth`}</small>
                </button>
                </Tooltip>
              </li>
            ))}
          </ul>
        </section>
      )}

      {error && <p className="sd-design-error" role="alert">{error}</p>}

      <details className="sd-credits"><summary aria-description={CREDITS_HINT}><Tooltip hint={CREDITS_HINT} side="top"><span>Credits</span></Tooltip></summary><p className="sd-library-credit">{naturalLibraryCredit()}</p></details>

      <div className="sd-library-footer">
        {/* Crown libraries of one's own come as meshes: with the scans, behind `?scans` (photographs only). */}
        {SCANS && <Button hint="Open the crown libraries imported from your own files" onPress={onOpenDeviceImport}>My libraries</Button>}
        {hasPhoto && onDone && <Button tone="accent" hint="Put the library away" onPress={onDone}>Done</Button>}
      </div>
    </div>
  );
}
