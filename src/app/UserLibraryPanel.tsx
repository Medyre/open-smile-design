import { ImportCrownPreview } from "./ImportCrownPreview";
import "./importCrownPreview.css";
import type { ViewPlan } from "../core/view";
import { libraryCoverage, libraryCoverageLabel } from "../library/coverage";
import { useEffect, useRef, useState } from "react";
import { isFdi, mirrorFdi, type Fdi } from "../core/fdi";
import {
  openUserLibrary, prepareUserCrown, suggestUserCrownFdi, validateUserCrownFiles, MAX_USER_LIBRARY_CROWNS,
  type SignedAxis, type UserCrownOrientation, type UserLibrary,
} from "../library";
import {
  archiveMasterFdi, companionXmlPath, crownLibraryVariants, masterFolder,
  preferredVariantIndex, type LibraryVariant,
} from "../library/archiveLayout";
import { parseToothBowXml } from "../library/toothBowXml";
import {
  extractLibraryZipEntries, extractLibraryZipText, listLibraryZipEntries, listLibraryZipMetadata,
} from "../library/zip";
import { Button, Tooltip } from "../ui/controls";

const AXES = ["+x", "-x", "+y", "-y", "+z", "-z"] as const;
const ACCEPT = ".zip,.rar,.stl,.ply,.obj,.eoff";
const DEFAULT_ORIENTATION: UserCrownOrientation = { incisal: "+y", palatal: "+z", mmPerUnit: 1 };
const MASTER_ORIENTATION: UserCrownOrientation = { incisal: "+z", palatal: "-y", mmPerUnit: 1 };
const PERMANENT_TEETH = Array.from({ length: 32 }, (_, index) =>
  (Math.floor(index / 8) + 1) * 10 + index % 8 + 1,
).filter(isFdi);

type DraftFile = { readonly file: File; readonly path: string; readonly fdi: Fdi | "skip" | null };
type Source = {
  readonly variants: readonly LibraryVariant[];
  readonly metadataPaths: readonly string[];
} & (
  | { readonly archive: File }
  | { readonly files: readonly { readonly path: string; readonly file: File }[] }
);
type Props = {
  readonly plan?: ViewPlan;
  readonly onApply: (library: UserLibrary, signal: AbortSignal) => Promise<void>;
  readonly canApply: boolean;
  readonly onLibrariesChange?: (libraries: readonly UserLibrary[]) => void;
};

export function UserLibraryPanel({ onApply, canApply, onLibrariesChange, plan }: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const current = useRef<AbortController | null>(null);
  const [libraries, setLibraries] = useState<readonly UserLibrary[]>([]);
  const [draft, setDraft] = useState<readonly DraftFile[]>([]);
  const [source, setSource] = useState<Source | null>(null);
  const [variantIndex, setVariantIndex] = useState(0);
  const [mirror, setMirror] = useState(true);
  const [masterSide, setMasterSide] = useState<"right" | "left" | "">("");
  const [name, setName] = useState("");
  const [orientation, setOrientation] = useState<UserCrownOrientation>(DEFAULT_ORIENTATION);
  const [previewPath, setPreviewPath] = useState("");
  const [lowerAxes, setLowerAxes] = useState<Pick<UserCrownOrientation, "incisal" | "palatal"> | null>(null);
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const publishLibraries = (next: readonly UserLibrary[]) => {
    setLibraries(next);
    onLibrariesChange?.(next);
  };

  useEffect(() => {
    let live = true;
    void openUserLibrary().then(async (repository) => {
      try {
        const result = await repository.list();
        if (live) publishLibraries(result);
      } finally {
        repository.close();
      }
    }).catch(() => { if (live) setError("User libraries could not be listed."); });
    return () => {
      live = false;
      current.current?.abort();
    };
  }, []);

  const run = async (label: string, effect: (signal: AbortSignal) => Promise<void>) => {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    setError(null);
    setStep(label);
    try {
      await effect(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "The library could not be imported.");
    } finally {
      if (current.current === controller) {
        current.current = null;
        if (!controller.signal.aborted) setStep(null);
      }
    }
  };

  const readCompanionXml = async (source: Source, variant: LibraryVariant, signal: AbortSignal) => {
    const xmlPath = companionXmlPath(variant, source.metadataPaths);
    if (!xmlPath) return null;
    try {
      const xmlText = "archive" in source
        ? await extractLibraryZipText(source.archive, xmlPath, signal)
        : await source.files.find(({ path }) => path === xmlPath)?.file.text() ?? null;
      return xmlText ? parseToothBowXml(xmlText) : null;
    } catch {
      return null;
    }
  };

  const stageVariant = async (source: Source, variant: LibraryVariant, signal: AbortSignal) => {
    if (variant.paths.length > MAX_USER_LIBRARY_CROWNS) throw new Error("Choose one library variant at a time, with up to 64 files.");
    const matches = new Set(variant.paths);
    const selected = "archive" in source
      ? await extractLibraryZipEntries(source.archive, { paths: variant.paths, signal })
      : source.files.filter(({ path }) => matches.has(path));
    signal.throwIfAborted();

    const isMasterLibrary = selected.some(({ path }) => masterFolder(path)?.position);
    const metadata = isMasterLibrary ? await readCompanionXml(source, variant, signal) : null;
    signal.throwIfAborted();

    const autoSide: "right" | "left" | "" = isMasterLibrary ? (metadata?.suggestedSide ?? "right") : "";
    setDraft(selected.map(({ file, path }) => ({
      path,
      file,
      fdi: (autoSide ? archiveMasterFdi(path, autoSide) : null) ?? suggestUserCrownFdi(file.name),
    })));
    setName(variant.name === "Individual teeth" && "archive" in source
      ? source.archive.name.replace(/\.[^.]+$/, "")
      : variant.name === "Individual teeth" ? "" : variant.name);
    setMasterSide(autoSide);
    setPreviewPath("");
    setLowerAxes(null);
    setMirror(metadata ? metadata.bilateral : true);
    setOrientation(metadata?.suggestedOrientation
      ?? (isMasterLibrary ? MASTER_ORIENTATION : DEFAULT_ORIENTATION));
  };

  const selectFiles = (files: readonly File[]) => {
    if (!files.length) return;
    setSource(null);
    setDraft([]);
    void run("Reading library files", async (signal) => {
      const archive = files.length === 1 && files[0]!;
      if (archive && /\.rar$/i.test(archive.name)) {
        throw new Error("Open the RAR archive in your archive utility and choose the extracted folder.");
      }
      let found: Source;
      if (archive && /\.zip$/i.test(archive.name)) {
        const [entries, metadataEntries] = await Promise.all([
          listLibraryZipEntries(archive, signal),
          listLibraryZipMetadata(archive, signal),
        ]);
        found = {
          archive,
          variants: crownLibraryVariants(entries.map(({ path }) => path)),
          metadataPaths: metadataEntries.map(({ path }) => path),
        };
      } else {
        const picked = files.map((file) => ({ file, path: file.webkitRelativePath || file.name }));
        found = {
          files: picked,
          variants: crownLibraryVariants(picked.map(({ path }) => path)),
          metadataPaths: picked.filter(({ path }) => /\.xml$/i.test(path)).map(({ path }) => path),
        };
      }
      if (!found.variants.length) throw new Error("Choose individual teeth in STL, PLY, OBJ or supported EOFF.");
      const treatment = plan?.treatmentFdis ?? plan?.teeth.filter(t => t.state !== "kept").map(t => t.fdi);
      const jaw = treatment?.length && treatment.every(fdi => fdi >= 30) ? "lower" : "upper";
      const best = preferredVariantIndex(found.variants, jaw);
      setSource(found);
      setVariantIndex(best);
      // A lower-only design opens a lower variant when the archive has one.
      const preferred = found.variants[best];
      if (preferred) await stageVariant(found, preferred, signal);
    });
  };

  const chosen = draft.filter((item): item is DraftFile & { readonly fdi: Fdi } => isFdi(item.fdi));
  const mixedJaws = chosen.some(c => c.fdi < 30) && chosen.some(c => c.fdi >= 30);
  const axesFor = (fdi: number): UserCrownOrientation => mixedJaws && fdi >= 30 && lowerAxes ? { ...orientation, ...lowerAxes } : orientation;
  const preview = chosen.find(entry => entry.path === previewPath) ?? chosen[0];
  const duplicated = new Set(chosen.map(({ fdi }) => fdi)).size !== chosen.length;
  const canSave = !!name.trim() && chosen.length > 0 && !duplicated &&
    (!mixedJaws || !lowerAxes || lowerAxes.incisal.slice(1) !== lowerAxes.palatal.slice(1)) &&
    draft.every((item) => item.fdi !== null) && orientation.incisal.slice(1) !== orientation.palatal.slice(1);

  const saveLibrary = () => {
    if (!canSave) return;
    void run("Preparing tooth models", async (signal) => {
      const seen = new Set(chosen.map(({ fdi }) => fdi));
      const mirrored = mirror ? chosen.flatMap((entry) => {
        const twin = mirrorFdi(entry.fdi);
        if (!masterFolder(entry.path)?.position || seen.has(twin)) return [];
        seen.add(twin);
        return [{ ...entry, fdi: twin }];
      }) : [];
      validateUserCrownFiles([...chosen, ...mirrored].map(({ file }) => file));
      const prepared = [];
      for (const entry of chosen) {
        signal.throwIfAborted();
        prepared.push(await prepareUserCrown(entry.file, { fdi: entry.fdi, orientation: axesFor(entry.fdi), signal }));
      }
      for (const entry of mirrored) {
        signal.throwIfAborted();
        prepared.push(await prepareUserCrown(entry.file, {
          fdi: entry.fdi, orientation: { ...axesFor(entry.fdi), mirror: true }, signal,
        }));
      }
      const repository = await openUserLibrary();
      try {
        signal.throwIfAborted();
        const library = await repository.create(name.trim(), prepared);
        signal.throwIfAborted();
        publishLibraries([library, ...libraries]);
        setDraft([]);
        setName("");
      } finally {
        repository.close();
      }
    });
  };

  const removeLibrary = (id: string) => {
    void run("Removing library", async () => {
      const repository = await openUserLibrary();
      try {
        await repository.remove(id);
        publishLibraries(libraries.filter((item) => item.id !== id));
      } finally {
        repository.close();
      }
    });
  };

  const setFdi = (index: number, value: string) => {
    const number = Number(value);
    const fdi = value === "skip" ? "skip" : isFdi(number) ? number : null;
    setDraft((files) => files.map((file, i) => i === index ? { ...file, fdi } : file));
  };

  const filesChanged = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    selectFiles(files);
  };

  return (
    <div className="sd-user-library">
      <div className="sd-video-actions">
        <Button hint="Choose crown meshes, one per tooth, or a ZIP of them from this computer" onPress={() => fileInput.current?.click()} disabled={!!step}>Choose files or ZIP</Button>
        <Button hint="Choose a folder of crown meshes from this computer" onPress={() => folderInput.current?.click()} disabled={!!step}>Choose folder</Button>
      </div>
      <input ref={fileInput} type="file" multiple accept={ACCEPT} className="sd-visually-hidden"
        aria-hidden="true" tabIndex={-1} onChange={filesChanged} />
      <input ref={folderInput} type="file" multiple {...{ webkitdirectory: "" }} className="sd-visually-hidden"
        aria-hidden="true" tabIndex={-1} onChange={filesChanged} />

      {source && source.variants.length > 1 && (
        <div className="sd-settings">
          <label className="sd-field">Library variant
            <select
              value={variantIndex}
              disabled={!!step}
              onChange={(event) => {
                const next = Number(event.target.value);
                setVariantIndex(next);
                const variant = source.variants[next];
                if (variant) void run("Opening library variant", (signal) => stageVariant(source, variant, signal));
              }}
            >
              {source.variants.map((variant, index) => <option key={variant.name} value={index}>{variant.name}</option>)}
            </select>
          </label>
        </div>
      )}

      {draft.length > 0 && (
        <form className="sd-settings" onSubmit={(event) => { event.preventDefault(); saveLibrary(); }}>
          <label className="sd-field sd-name-field">
            <span className="sd-field-label">Library name</span>
            <span className="sd-field-box">
              <input className="sd-field-input sd-design-name" value={name} maxLength={80}
                autoComplete="off" onChange={(event) => setName(event.target.value)} />
            </span>
          </label>
          <div className="sd-library-axes">
            <label className="sd-field">Incisal direction
              <select value={orientation.incisal} onChange={(event) =>
                setOrientation((from) => ({ ...from, incisal: event.target.value as SignedAxis }))}>
                {AXES.map((axis) => <option key={axis}>{axis}</option>)}
              </select>
            </label>
            <label className="sd-field">Palatal direction
              <select value={orientation.palatal} onChange={(event) =>
                setOrientation((from) => ({ ...from, palatal: event.target.value as SignedAxis }))}>
                {AXES.map((axis) => <option key={axis}>{axis}</option>)}
              </select>
            </label>
            <label className="sd-field">File units
              <select value={orientation.mmPerUnit} onChange={(event) =>
                setOrientation((from) => ({ ...from, mmPerUnit: Number(event.target.value) }))}>
                <option value={1}>mm</option>
                <option value={10}>cm</option>
                <option value={25.4}>inches</option>
              </select>
            </label>
          </div>
          {mixedJaws && <>
            <label className="sd-library-check">
              <input type="checkbox" checked={!!lowerAxes} onChange={e => setLowerAxes(e.target.checked
                ? { incisal: (orientation.incisal.startsWith("+") ? "-" : "+") + orientation.incisal.slice(1) as SignedAxis, palatal: orientation.palatal } : null)} />
              Different axes for the lower arch
            </label>
            {lowerAxes && <div className="sd-library-axes">
              {(["incisal", "palatal"] as const).map(field => <label key={field} className="sd-field">Lower {field} direction
                <select value={lowerAxes[field]} onChange={e => setLowerAxes({ ...lowerAxes, [field]: e.target.value as SignedAxis })}>
                  {AXES.map(axis => <option key={axis}>{axis}</option>)}
                </select>
              </label>)}
            </div>}
          </>}
          {preview && <>
            <label className="sd-field">Preview tooth
              <select value={preview.path} onChange={e => setPreviewPath(e.target.value)}>
                {chosen.map((entry, i) => <option key={entry.path + i} value={entry.path}>FDI {entry.fdi} · {entry.file.name}</option>)}
              </select>
            </label>
            <ImportCrownPreview file={preview.file} fdi={preview.fdi} orientation={axesFor(preview.fdi)} />
          </>}
          {draft.some(({ path }) => masterFolder(path)?.position) && (
            <div className="sd-settings">
              <label className="sd-field">Side of archive masters
                <select value={masterSide} onChange={(event) => {
                  const side = event.target.value as typeof masterSide;
                  setMasterSide(side);
                  if (side) setDraft((items) => items.map((item) => ({
                    ...item, fdi: archiveMasterFdi(item.path, side) ?? item.fdi,
                  })));
                }}>
                  <option value="">Assign individually</option>
                  <option value="right">Person's right</option>
                  <option value="left">Person's left</option>
                </select>
              </label>
              <label className="sd-library-check">
                <input type="checkbox" checked={mirror} onChange={(event) => setMirror(event.target.checked)} />
                Mirror masters to the other side
              </label>
            </div>
          )}
          <ul className="sd-library-mapping" aria-label="Tooth mapping">
            {draft.map((entry, index) => (
              <li key={`${index}-${entry.path}`}>
                <label className="sd-library-map-row">
                  <span title={entry.path}>{entry.file.name}</span>
                  <select value={entry.fdi ?? ""} onChange={(event) => setFdi(index, event.target.value)}>
                    <option value="">Assign FDI</option>
                    <option value="skip">Skip file</option>
                    {PERMANENT_TEETH.map((number) => <option key={number} value={number}>{number}</option>)}
                  </select>
                </label>
              </li>
            ))}
          </ul>
          {duplicated && <p className="sd-design-error" role="alert">Assign one file per tooth in a library.</p>}
          {orientation.incisal.slice(1) === orientation.palatal.slice(1) &&
            <p className="sd-design-error" role="alert">Choose perpendicular incisal and palatal directions.</p>}
          <Tooltip hint="Keep these crowns as a library of your own on this computer" side="top">
            <button type="submit" className="sd-button" data-tone="accent" disabled={!canSave || !!step}>Save library</button>
          </Tooltip>
        </form>
      )}

      {libraries.length > 0 && (
        <ul className="sd-designs" aria-label="My crown libraries">
          {libraries.map((library) => (
            <li key={library.id} className="sd-user-lib-item">
              <Tooltip hint="Draw the designed teeth from this library" side="left">
                <button className="sd-design-entry" type="button" disabled={!canApply || !!step || (!!plan && !libraryCoverage(plan, library).matched.length)}
                  onClick={() => void run("Applying library", (signal) => onApply(library, signal))}>
                  <span>{library.name}</span>
                  <small>{plan ? libraryCoverageLabel(plan, library) : `${library.crowns.length} teeth`}</small>
                </button>
              </Tooltip>
              <Tooltip label={`Remove ${library.name}`} hint="Take this library off this computer" side="left">
                <button className="sd-user-lib-remove" type="button" disabled={!!step}
                  aria-label="Remove library" onClick={() => removeLibrary(library.id)}>
                  ×
                </button>
              </Tooltip>
            </li>
          ))}
        </ul>
      )}
      {step && <p className="sd-design-note" role="status">{step}</p>}
      {error && <p className="sd-design-error" role="alert">{error}</p>}
    </div>
  );
}
