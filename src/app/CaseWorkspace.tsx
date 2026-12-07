import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ArrowsLeftRight, BookOpen, FloppyDisk, DotsThree, PencilSimple, Plus, Trash, UploadSimple, X } from "@phosphor-icons/react";
import { isCasePhoto, openCaseWorkspace, type CaseAsset, type CaseAssetRole, type CaseWorkspaceRepository, type LocalCase } from "../project/caseWorkspace";
import { Tooltip } from "../ui/controls";
import { DentalSymbol } from "../ui/icons";
import { SCAN_FILE_ACCEPT } from "../scan";
import { PHOTO_ACCEPT, readPhoto } from "./photo";
import { RecordAlignment } from "./RecordAlignment";
import { SilkHaze } from "./SilkHaze";
import { GlassArch } from "./GlassArch";
import { HomeFooter } from "./HomeFooter";
import { useWork } from "./WorkSession";
import { photoRole } from "../project/photoRole";
import { takeOpenedFile } from "../project/workSession";
import { SCANS } from "./features";
import "./caseWorkspace.css";

const records = [
  // The retracted photograph alone is a whole design and where most people start: its slot comes first.
  { role: "retracted", label: "Retracted photo", icon: "retracted", hint: "Choose a photo of the teeth held apart by cheek retractors from this computer" },
  { role: "portrait", label: "Face photo", icon: "portrait", hint: "Choose a photo of the smiling face from this computer" },
  { role: "photo", label: "Previously saved photos", icon: "portrait", hint: "Choose another photo for this project from this computer" },
  { role: "face-scan", label: "Face scan", icon: "face-scan", hint: "Choose a 3D scan of the face from this computer" },
  { role: "upper-scan", label: "Upper dental scan", icon: "scan", hint: "Choose a 3D scan of the upper arch from this computer" },
  { role: "lower-scan", label: "Lower dental scan", icon: "scan", hint: "Choose a 3D scan of the lower arch from this computer" },
] as const;

/** What the menu of a file in the project holds. */
const FILE_ACTIONS_HINT = "Replace this file, move it to the other photo slot or remove it";

type Props = {
  initialCaseId?: string | null;
  initialAlignment?: boolean;
  initialPhotos?: {portraitId:string; retractedId?:string};
  initialJaw?: "upper" | "lower";
  onSelectCase?: (record: LocalCase | null) => void;
  onDesign: (record: LocalCase, portrait: CaseAsset, repository: CaseWorkspaceRepository, retractedId?:string) => Promise<void> | void;
  onOpenLegacyDesigns?: () => void;
  /** Inside the Medyre site: its pages are linked relative to it. */
  hosted?: boolean;
};

/** A temporary window in the centre (DESIGN rule 5): Escape, its close button or a press beside it put it away. */
function CaptureGuide({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const dialog = ref.current; if (dialog && !dialog.open) dialog.showModal(); }, []);
  return <dialog ref={ref} className="sd-capture-guide" aria-label="Capture guide" onClose={onClose}
    onClick={event => { if (event.target === event.currentTarget) ref.current?.close(); }}>
    <div className="sd-capture-guide-body">
      {children}
      <Tooltip label="Close" hint="Put the capture guide away" side="left">
        <button type="button" className="sd-case-icon-button sd-capture-close" aria-label="Close the capture guide" onClick={() => ref.current?.close()}><X aria-hidden="true" /></button>
      </Tooltip>
    </div>
  </dialog>;
}

/** The two slots, each with the photograph in it: the press on one puts the photograph there (Escape: retracted). */
function WhichPhoto({ asset, onPick }: { asset: CaseAsset; onPick: (role: "portrait" | "retracted") => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const dialog = ref.current; if (dialog && !dialog.open) dialog.showModal(); }, []);
  const slot = (role: "retracted" | "portrait", label: string) =>
    <Tooltip hint={`Put this photograph in the ${label.toLowerCase()} slot`} side="bottom">
      <button type="button" className="sd-which-slot" data-role={role} onClick={() => { ref.current?.close(); onPick(role); }}>
        <span className="sd-photo-frame">{asset.thumbnail ? <img src={asset.thumbnail} alt="" /> : null}</span>
        <span className="sd-photo-caption"><strong>{label}</strong></span>
      </button>
    </Tooltip>;
  return <dialog ref={ref} className="sd-which-photo" aria-label={`Which photo is ${asset.name}`}
    onCancel={event => { event.preventDefault(); ref.current?.close(); onPick("retracted"); }}>
    <div className="sd-which-photo-body">{slot("retracted", "Retracted photo")}{slot("portrait", "Face photo")}</div>
  </dialog>;
}

/** The photo of a record at its own sharpness: the small stored picture first, the original as soon as it is read. */
function RecordPhoto({ repository, caseId, asset }: { repository: CaseWorkspaceRepository; caseId: string; asset: CaseAsset }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    let made: string | undefined;
    void repository.readFile(caseId, asset.id).then(readPhoto).then(photo => {
      if (!live) { URL.revokeObjectURL(photo.url); return; }
      made = photo.url;
      setUrl(photo.url);
    }).catch(() => { /* the stored picture stays */ });
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [repository, caseId, asset.id, asset.size, asset.lastModified]);
  return <img src={url ?? asset.thumbnail} alt="" draggable={false} />;
}

export function CaseWorkspace({ hosted = false, initialCaseId, initialAlignment = false, initialPhotos, initialJaw = "upper", onSelectCase, onDesign }: Props) {
  const work = useWork();
  const [repository, setRepository] = useState<CaseWorkspaceRepository | null>(null);
  const [cases, setCases] = useState<readonly LocalCase[]>([]);
  const [active, setActive] = useState<LocalCase | null>(null);
  const [align, setAlign] = useState(initialAlignment);
  const [alignThenDesign, setAlignThenDesign] = useState(false);
  const [working, setWorking] = useState("");
  const [dropRole, setDropRole] = useState<CaseAssetRole | null>(null);
  const [error, setError] = useState("");
  const [editingName, setEditingName] = useState(false);
  const [name, setName] = useState("");
  const [preferredPhoto, setPreferredPhoto] = useState<string | null>(initialPhotos?.portraitId ?? null);
  const [preferredRetracted, setPreferredRetracted] = useState(initialPhotos?.retractedId);
  const [removeId, setRemoveId] = useState<string | null>(null);
  const [guide, setGuide] = useState(false);
  const [replacing, setReplacing] = useState<CaseAsset | null>(null);
  /** Photos came with the press that started the project (or a saved file was opened): go on to the design by itself. */
  const [go, setGo] = useState(false);
  /** A photograph the program could not place (no face, no teeth): shown in both slots for the person to choose. */
  const [unsure, setUnsure] = useState<{ assetId: string; thenDesign: boolean } | null>(null);
  const [screenDrop, setScreenDrop] = useState(false);
  const [homeDrop, setHomeDrop] = useState(false);
  /** Photographs dropped on the home screen before the page's store was open: taken as soon as it is. */
  const [early, setEarly] = useState<readonly File[] | null>(null);
  const replacementInput = useRef<HTMLInputElement>(null);
  const live = useRef(true);
  const busy = useRef(false);
  const adding = useRef<Promise<void>>(Promise.resolve());
  const selectCallback = useRef(onSelectCase);
  selectCallback.current = onSelectCase;

  function update(record: LocalCase) {
    if (!live.current) return;
    setCases(all => [record, ...all.filter(item => item.id !== record.id)]);
    setActive(record);
    selectCallback.current?.(record);
  }
  function enter(record: LocalCase | null) {
    setError("");
    setEditingName(false);
    setRemoveId(null);
    setReplacing(null);
    setAlign(false);
    setPreferredPhoto(null);
    setPreferredRetracted(undefined);
    setActive(record);
    selectCallback.current?.(record);
  }
  useEffect(() => {
    live.current = true;
    let cancelled = false;
    let connection: CaseWorkspaceRepository | null = null;
    void openCaseWorkspace().then(async db => {
      if (cancelled) { db.close(); return; }
      connection = db;
      const list = await db.list();
      if (cancelled) return;
      setCases(list);
      setRepository(db);
      const record = initialCaseId ? list.find(item => item.id === initialCaseId) ?? null : null;
      setActive(record);
      selectCallback.current?.(record);
      // A saved file opens on the design that was saved in it, not on its files.
      if (takeOpenedFile() && record && Object.keys(record.designs).length) setGo(true);
    }).catch(err => { if (!cancelled) setError(err instanceof Error ? err.message : "The projects could not be opened."); });
    return () => { cancelled = true; live.current = false; connection?.close(); };
    // initialCaseId selects the screen only on arrival from the editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function run(label: string, action: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setError("");
    setWorking(label);
    try { await action(); }
    catch (err) {
      if (!live.current) return;
      setGo(false);
      setError(err instanceof Error ? err.message : "The project could not be changed.");
      if (repository && active) {
        const refreshed = await repository.get(active.id).catch(() => null);
        if (refreshed) update(refreshed);
      }
    } finally {
      busy.current = false;
      if (live.current) setWorking("");
    }
  }

  const photos = active?.assets.filter(item => isCasePhoto(item.role)) ?? [];
  const portraits = photos.filter(item => item.role === "portrait");
  const basePhotos = portraits.length ? portraits : photos;
  const designPhoto = basePhotos.find(item => item.id === preferredPhoto) ?? basePhotos[0];
  const retractors = photos.filter(item => item.role === "retracted" && item.id !== designPhoto?.id);
  const selectedSecond = retractors.find(item => item.id === preferredRetracted) ??
    retractors.find(item => active?.registrations.some(r => r.kind === "photo" && r.jaw !== "lower"
      && ((r.movingId === item.id && r.referenceId === designPhoto?.id) || (r.referenceId === item.id && r.movingId === designPhoto?.id)))) ?? retractors[0];
  // The design is made on the teeth of a retracted photograph; a face photo alone does not open one, and the
  // retracted photo's slot is shown as the next step.
  const hasRetracted = photos.some(item => item.role === "retracted");
  const status = <>{working && <p className="sd-case-status" role="status">{working}</p>}{error && <p className="sd-case-error" role="alert">{error}</p>}</>;
  // Beside a portrait, a retracted photo is of use only once it is matched to it: the design does not open before
  // that. A retracted photo alone is the design photo itself (`basePhotos`) and needs no matching.
  const matched = !!selectedSecond && !!designPhoto && !!active?.registrations.some(r => r.kind === "photo" && r.jaw !== "lower"
    && ((r.movingId === selectedSecond.id && r.referenceId === designPhoto.id) || (r.referenceId === selectedSecond.id && r.movingId === designPhoto.id)));
  const design = (record: LocalCase) => run("Opening design…", async () => { await onDesign(record, designPhoto!, repository!, selectedSecond?.id); });
  // Design smile: an unmatched pair is matched first, anything else opens the design.
  function designSmile() {
    if (!active) return;
    if (selectedSecond && !matched) { setError(""); setAlignThenDesign(true); setAlign(true); }
    else void design(active);
  }
  // Photos given with the press that started the project go on by themselves when they are one photograph or a
  // portrait with one retracted photograph; more than that stays on the files, where the person chooses.
  useEffect(() => {
    if (!go || working || !active || align || unsure) return;
    setGo(false);
    const retracted = photos.filter(item => item.role === "retracted").length;
    if (designPhoto && retracted && (photos.length === 1 || (photos.length === 2 && portraits.length === 1 && retracted === 1))) designSmile();
  });

  // Files given while another is still being read wait their turn; none is dropped. Photos go where the picture
  // says they belong (`photoRole`), wherever they were dropped: a retracted photograph put on the face slot is
  // still the retracted photograph.
  // `photos`: given without a slot (the chooser of New project, a drop on the home or the files screen).
  function intake(caseId: string, role: CaseAssetRole | "photos", files: readonly File[], thenDesign = false) {
    if (!files.length || !repository) return;
    adding.current = adding.current.then(async () => {
      while (busy.current && live.current) await new Promise(resolve => setTimeout(resolve, 60));
      if (live.current) await run(role === "photos" || isCasePhoto(role) ? "Reading the photos…" : "Reading the scan…", async () => {
        let record: LocalCase | undefined;
        let asked: string | undefined;
        if (role === "photos" || role === "portrait" || role === "retracted") {
          const given = role === "photos" ? null : role;
          const roles: string[] = [];
          for (const file of files) roles.push(await photoRole(file, given));
          for (const sorted of ["portrait", "retracted"] as const) {
            const group = files.filter((_, i) => roles[i] === sorted);
            if (!group.length) continue;
            record = await repository.addFiles(caseId, sorted, group);
            // The photograph given last is the one worked with in its slot (a second retracted photo put on the
            // first stood listed beside it while the first stayed the one matched and designed on).
            const newest = record.assets.filter(asset => asset.role === sorted).at(-1)?.id;
            if (newest && sorted === "portrait") setPreferredPhoto(newest);
            if (newest && sorted === "retracted") {
              setPreferredRetracted(newest);
              if (!record.assets.some(asset => asset.role === "portrait")) setPreferredPhoto(newest);
            }
          }
          // One the program cannot place waits in the retracted slot until the person says which it is.
          for (const file of files.filter((_, i) => roles[i] === "unsure")) {
            record = await repository.addFiles(caseId, "retracted", [file]);
            asked = record.assets[record.assets.length - 1]?.id;
          }
        } else record = await repository.addFiles(caseId, role, files);
        if (record) {
          update(record);
          if (asked) setUnsure({ assetId: asked, thenDesign });
          else if (thenDesign) setGo(true);
        }
      });
    });
  }
  // The person's answer: the photograph goes to the slot pressed, and the way on resumes where it stopped.
  function place(role: "portrait" | "retracted") {
    if (!unsure || !active || !repository) return;
    const { assetId, thenDesign } = unsure;
    setUnsure(null);
    void run("Moving the photo…", async () => {
      if (role === "portrait") update(await repository.setPhotoRole(active.id, assetId, "portrait"));
      if (thenDesign) setGo(true);
    });
  }
  // New project: the empty project opens, and nothing else does: the chooser opens only when a slot is pressed (a
  // folder opening by itself is not wanted). Photographs dropped on the home screen come in with it.
  function startProject(files?: readonly File[]) {
    void run("Creating project…", async () => {
      const created = await repository!.create();
      if (!live.current) return;
      enter(created);
      setCases(all => [created, ...all]);
      if (files?.length) intake(created.id, "photos", files, true);
    });
  }

  useEffect(() => {
    if (!early || !repository) return;
    setEarly(null);
    if (!active && !working) startProject(early);
  }, [early, repository]); // eslint-disable-line react-hooks/exhaustive-deps

  if (active && align && repository) return (
    <div className="sd-case-workspace"><RecordAlignment initialMovingId={selectedSecond?.id} initialReferenceId={designPhoto?.id} initialJaw={initialJaw} record={active} repository={repository} onChange={update}
      onClose={() => { setAlign(false); setAlignThenDesign(false); }}
      // Continue stays on the matched photographs, with the wait card, until the design is there.
      onAligned={alignThenDesign ? record => void run("Opening design…", async () => {
        try { await onDesign(record, designPhoto!, repository, selectedSecond?.id); }
        catch (cause) { if (live.current) { setAlign(false); setAlignThenDesign(false); } throw cause; }
      }) : undefined}
      // On the way to the design a match the program stands by goes on by itself; Align shows it to check.
      autoContinue={alignThenDesign}
      // No match: the retracted photograph is designed alone, and the portrait stays in the project for later.
      onAlone={alignThenDesign && selectedSecond ? () => void run("Opening design…", async () => {
        try { await onDesign(active, selectedSecond, repository); }
        catch (cause) { if (live.current) { setAlign(false); setAlignThenDesign(false); } throw cause; }
      }) : undefined} />{status}</div>
  );
  if (!active) return (
    <section className="sd-case-workspace sd-case-home" aria-label="Projects" data-drop={homeDrop || undefined}
      onDragOver={event => {
        if (!event.dataTransfer.types.includes("Files") || working) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        setHomeDrop(true);
      }}
      onDragLeave={event => { if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setHomeDrop(false); }}
      onDrop={event => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setHomeDrop(false);
        const files = Array.from(event.dataTransfer.files);
        // In the page's first moments its store is not open yet: the photographs wait for it instead of being lost.
        if (files.length && !working) { if (repository) startProject(files); else setEarly(files); }
      }}>
      <div className="sd-home-stage">
        <SilkHaze />
        <GlassArch />
        <div className="sd-case-home-content">
          <div className="sd-case-heading">
            <h1>Open Smile Design</h1>
            <div className="sd-home-actions">
              <Tooltip hint="Start a project with the photographs of one smile" side="bottom">
                <button type="button" className="sd-case-primary" disabled={!repository || !!working} onClick={() => startProject()}>
                  New project</button>
              </Tooltip>
              {work && <Tooltip hint="Open a project saved as a file on this computer" side="bottom">
                <button type="button" className="sd-case-link" onClick={work.open}>Open a saved file</button>
              </Tooltip>}
            </div>
          </div>
          {cases.length > 0 && <ul className="sd-case-list" aria-label="Saved projects">{cases.map(record => {
            const cover = record.assets.find(item => item.role === "portrait" && item.thumbnail) ?? record.assets.find(item => item.thumbnail);
            return <li key={record.id}><Tooltip hint="Open this project's photographs and designs" side="right">
              <button type="button" disabled={!!working} className="sd-case-card" onClick={() => enter(record)}>
                <span className="sd-case-cover">{cover?.thumbnail ? <img src={cover.thumbnail} alt="" /> : <DentalSymbol name="case" />}</span>
                <span className="sd-case-card-text"><strong>{record.name}</strong><small>{record.assets.length} {record.assets.length === 1 ? "file" : "files"}</small></span>
                <ArrowRight aria-hidden="true" />
              </button>
            </Tooltip></li>;
          })}</ul>}
          {status}
        </div>
        <HomeFooter hosted={hosted} />
      </div>
    </section>
  );

  const add = (role: CaseAssetRole, files: readonly File[]) => intake(active.id, role, files);
  // The whole slot takes a dropped file; a press anywhere on it opens the chooser.
  const dropOn = (role: CaseAssetRole) => ({
    "data-drop": dropRole === role || undefined,
    onDragOver: (event: React.DragEvent) => {
      if (!event.dataTransfer.types.includes("Files") || role === "photo") return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      setDropRole(role);
    },
    onDragLeave: (event: React.DragEvent) => {
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
      setDropRole(current => current === role ? null : current);
    },
    onDrop: (event: React.DragEvent) => {
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      setDropRole(null);
      if (role !== "photo") add(role, Array.from(event.dataTransfer.files));
    },
  });
  const chooser = (role: CaseAssetRole, label: string, hint: string) =>
    <input type="file" aria-label={`Add ${label.toLowerCase()}`} aria-description={hint} multiple accept={isCasePhoto(role) ? PHOTO_ACCEPT : SCAN_FILE_ACCEPT} onChange={event => {
      add(role, Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = "";
    }} />;
  function fileRow(asset: CaseAsset, thumbnail: boolean) {
    return <li key={asset.id} className="sd-case-file">
      {thumbnail && asset.thumbnail && <img src={asset.thumbnail} alt="" />}
      <span className="sd-case-filename" title={asset.name}>{asset.name}</span>
      {removeId === asset.id ? <span className="sd-case-remove">
        <Tooltip hint="Take this file out of the project, where it can still be restored" side="top">
          <button type="button" disabled={!!working} onClick={() => void run("Removing the file…", async () => {
            update(await repository!.removeAsset(active!.id, asset.id)); setRemoveId(null);
          })}>Remove file</button>
        </Tooltip>
        <Tooltip hint="Keep the file in the project" side="top">
          <button type="button" onClick={() => setRemoveId(null)}>Cancel</button>
        </Tooltip>
      </span> : <details className="sd-case-file-actions">
        <summary aria-label={`Actions for ${asset.name}`} aria-description={FILE_ACTIONS_HINT}>
          <Tooltip hint={FILE_ACTIONS_HINT} side="top"><DotsThree weight="bold" aria-hidden="true" /></Tooltip>
        </summary>
        <div><Tooltip hint="Put another file in place of this one" side="right"><button type="button" disabled={!!working} onClick={event => {
          event.currentTarget.closest("details")?.removeAttribute("open");
          setReplacing(asset);
          if (replacementInput.current) {
            replacementInput.current.accept = isCasePhoto(asset.role) ? PHOTO_ACCEPT : SCAN_FILE_ACCEPT;
            replacementInput.current.click();
          }
        }}><UploadSimple aria-hidden="true" />Replace</button></Tooltip>
        {/* The program tells the two photographs apart itself; where it was wrong, the photograph is moved here. */}
        {(asset.role === "portrait" || asset.role === "retracted") && <Tooltip side="right"
          hint={asset.role === "portrait" ? "Move this photograph to the retracted photo slot" : "Move this photograph to the face photo slot"}>
          <button type="button" disabled={!!working} onClick={event => {
            event.currentTarget.closest("details")?.removeAttribute("open");
            void run("Moving the photo…", async () => update(await repository!.setPhotoRole(active!.id, asset.id, asset.role === "portrait" ? "retracted" : "portrait")));
          }}><ArrowsLeftRight aria-hidden="true" />{asset.role === "portrait" ? "Use as retracted photo" : "Use as face photo"}</button>
        </Tooltip>}
        <Tooltip hint="Take this file out of the project" side="right">
          <button type="button" disabled={!!working} onClick={() => setRemoveId(asset.id)}><Trash aria-hidden="true" />Remove</button>
        </Tooltip></div>
      </details>}
    </li>;
  }
  // A photo slot: empty it says what belongs in it, filled it shows the photo itself under its name.
  function photoSlot(item: typeof records[number]) {
    const { role, label, hint } = item;
    const attached = active!.assets.filter(asset => asset.role === role);
    if (role === "photo" && !attached.length) return null;
    const chosen = role === "retracted" ? selectedSecond : designPhoto;
    const shown = attached.find(asset => asset.id === chosen?.id) ?? attached[0];
    // An empty slot says in words which photograph belongs in it, each slot in its own colour.
    const picture = shown ? <RecordPhoto key={shown.id} repository={repository!} caseId={active!.id} asset={shown} />
      : <span className="sd-photo-ask"><strong>{label}</strong><span>{role === "portrait" ? "Optional" : "Both arches, cheek retractors"}</span></span>;
    const next = role === "retracted" && !attached.length && photos.length > 0;
    return <div className="sd-case-slot sd-photo-slot" key={role} data-role={role} data-filled={shown ? "" : undefined}
      data-next={next ? "" : undefined} {...dropOn(role)}>
      {role === "photo" ? <div className="sd-photo-frame">{picture}</div>
        : <Tooltip label={`Add ${label.toLowerCase()}`} hint={hint} side="bottom">
          <label className="sd-photo-frame">
            {picture}
            {chooser(role, label, hint)}
          </label>
        </Tooltip>}
      {shown && <div className="sd-photo-caption"><strong>{label}</strong></div>}
      {attached.length > 0 && <ul className="sd-case-files">{attached.map(asset => fileRow(asset, asset.id !== shown?.id))}</ul>}
    </div>;
  }
  function scanSlot(item: typeof records[number]) {
    const { role, label, icon, hint } = item;
    const attached = active!.assets.filter(asset => asset.role === role);
    return <div className="sd-case-slot sd-scan-slot" key={role} data-role={role} data-filled={attached.length ? "" : undefined} {...dropOn(role)}>
      <Tooltip hint={hint} side="bottom">
        <label className="sd-scan-add">
          <span className="sd-case-role-icon"><DentalSymbol name={icon} /></span>
          <span className="sd-scan-role">{label}</span>
          <Plus aria-hidden="true" />
          {chooser(role, label, hint)}
        </label>
      </Tooltip>
      {attached.length > 0 && <ul className="sd-case-files">{attached.map(asset => fileRow(asset, false))}</ul>}
    </div>;
  }

  return (<>
    {/* The haze of the first screen stays behind the files: one room. It lies under the section, so it does not scroll. */}
    <SilkHaze />
    <section className="sd-case-workspace sd-case-records" aria-label="Project files" data-drop={screenDrop || undefined}
      // Photographs dropped anywhere on the files, not only on a slot, are taken and sorted.
      onDragOver={event => {
        if (!event.defaultPrevented && event.dataTransfer.types.includes("Files")) {
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
          setScreenDrop(true);
        }
      }}
      onDragLeave={event => { if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setScreenDrop(false); }}
      onDrop={event => {
        setScreenDrop(false);
        if (!event.dataTransfer.types.includes("Files") || event.defaultPrevented) return;
        event.preventDefault();
        intake(active.id, "photos", Array.from(event.dataTransfer.files));
      }}>
      <div className="sd-case-records-content">
        <Tooltip hint="Go back to the list of projects" side="bottom">
          <button type="button" className="sd-case-link sd-case-back" disabled={!!working} onClick={() => enter(null)}><ArrowLeft aria-hidden="true" />Projects</button>
        </Tooltip>
        <div className="sd-case-heading">
          {editingName ? <form className="sd-case-rename" onSubmit={event => {
            event.preventDefault();
            void run("Renaming the project…", async () => { update(await repository!.rename(active.id, name)); setEditingName(false); });
          }}>
            <input autoFocus aria-label="Project name" value={name} maxLength={120} required onChange={event => setName(event.target.value)} />
            <Tooltip hint="Give the project the name typed" side="bottom">
              <button type="submit" className="sd-case-secondary" disabled={!!working || !name.trim()}>Save</button>
            </Tooltip>
            <Tooltip hint="Keep the project's old name" side="bottom">
              <button type="button" className="sd-case-link" onClick={() => setEditingName(false)}>Cancel</button>
            </Tooltip>
          </form> : <div className="sd-case-title"><h1>{active.name}</h1><Tooltip label="Rename project" hint="Give this project another name" side="right">
            <button type="button" aria-label="Rename project" className="sd-case-icon-button" onClick={() => { setName(active.name); setEditingName(true); }}><PencilSimple aria-hidden="true" /></button>
          </Tooltip></div>}
          {/* Saving is offered once there is something to keep: a photograph. */}
          {work && photos.length > 0 && <Tooltip hint="Write the project with its photographs into a file on this computer" side="bottom">
            <button type="button" className="sd-case-link sd-case-save" disabled={!!working} onClick={work.save}><FloppyDisk aria-hidden="true" />Save to file</button>
          </Tooltip>}
          <Tooltip hint={hasRetracted ? "Open the editor, where a first design is proposed on these photographs" : "Open the editor once a retracted photo is added"} side="bottom">
            <button type="button" className="sd-case-primary" disabled={!designPhoto || !hasRetracted || !!working} onClick={designSmile}>Design smile</button>
          </Tooltip>
        </div>
        {status}
        <div className="sd-case-groups" data-photos-only={SCANS ? undefined : ""}>
          <section className="sd-case-record-group sd-photos-group">
            <header>
              <span className="sd-photos-actions">
                {active.assets.length >= 2 && <Tooltip hint="Match the photographs of this project to one another" side="bottom">
                  <button type="button" className="sd-case-link sd-capture-toggle" aria-label="Align records" disabled={!!working}
                    onClick={() => { setAlignThenDesign(false); setAlign(true); setError(""); }}><DentalSymbol name="align" />Align</button>
                </Tooltip>}
                <Tooltip hint="Read how to take photographs that work well here" side="bottom">
                  <button type="button" className="sd-case-link sd-capture-toggle" aria-haspopup="dialog" aria-expanded={guide} onClick={() => setGuide(true)}><BookOpen aria-hidden="true" />Capture guide</button>
                </Tooltip>
              </span>
            </header>
            {/* The longer instructions are a window over the files, put away by Escape or a press beside it: the photographs keep their place. */}
            {guide && <CaptureGuide onClose={() => setGuide(false)}>
              <div>
                <strong>Retracted photo</strong>
                <p>Straight on, at the height of the front teeth, with cheek retractors. Keep the edges of the front teeth, the canines and the gum line sharp.</p>
                <p>A dark background behind the upper front teeth makes their edges easier to see.</p>
              </div>
              <div>
                <strong>Face photo</strong>
                <p>Optional: it adds the face and the lips to the study. At face height, the head upright and the gaze level, with a broad smile; the whole face and the teeth in the frame.</p>
                <p>A broad smile, not a posed one or the lips at rest.</p>
              </div>
              {/* Sources are cited as sources, not as the voice of the advice. */}
              <div className="sd-capture-sources">
                <strong>Sources</strong>
                <cite>J.-F. Lasserre, Fusion: Art &amp; Nature in Ceramic Restorations, Fundamentals, ch. 3, pp. 60–61, fig. 3-8a,b.</cite>
                <cite>M. A. Calamita, Esthetics in Function, ch. 2, fig. 2-04A–C.</cite>
              </div>
            </CaptureGuide>}
            {/* A photograph the program cannot place: it stands in both slots, and a press says which it is. */}
            {unsure && (() => {
              const asset = active.assets.find(item => item.id === unsure.assetId);
              return asset ? <WhichPhoto asset={asset} onPick={place} /> : null;
            })()}
            <div className="sd-photo-slots">{records.filter(item => isCasePhoto(item.role)).map(photoSlot)}</div>
            {basePhotos.length > 1 && <label className="sd-case-design-photo">Design photo<select value={designPhoto?.id ?? ""} onChange={event => setPreferredPhoto(event.target.value)}>
              {basePhotos.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
            </select></label>}
            {retractors.length > 1 && <label className="sd-case-design-photo">Retracted reference<select value={selectedSecond?.id ?? ""} onChange={e => setPreferredRetracted(e.target.value)}>
              {retractors.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
            </select></label>}
          </section>
          {SCANS && <section className="sd-case-record-group sd-scans-group">
            <header>
              <h2>Scans</h2>
              <p>Optional · STL, PLY or OBJ</p>
            </header>
            <div className="sd-scan-slots">{records.filter(item => !isCasePhoto(item.role)).map(scanSlot)}</div>
          </section>}
        </div>
        {!!active.removed?.length && <details className="sd-case-removed">
          <summary aria-description="Show the files taken out of this project"><Tooltip hint="Show the files taken out of this project" side="top"><span>Removed files ({active.removed.length})</span></Tooltip></summary>
          <ul className="sd-case-files">{active.removed.map(({ asset }) => <li className="sd-case-file" key={asset.id}>
            <span className="sd-case-filename">{asset.name}</span>
            <Tooltip hint="Put this file back into the project" side="left">
              <button type="button" className="sd-case-link" aria-label={`Restore ${asset.name}`} disabled={!!working} onClick={() => void run("Restoring the file…", async () => {
                update(await repository!.restoreAsset(active.id, asset.id));
              })}>Restore</button>
            </Tooltip>
          </li>)}</ul>
        </details>}
        <input hidden ref={replacementInput} type="file" aria-label="Replacement file" onChange={event => {
          const file = event.currentTarget.files?.[0]; event.currentTarget.value = "";
          if (file && replacing) void run("Replacing the file…", async () => { update(await repository!.replaceFile(active.id, replacing.id, file)); setReplacing(null); });
        }} />
      </div>
    </section>
  </>);
}
