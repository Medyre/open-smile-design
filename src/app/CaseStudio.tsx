import { useEffect, useRef, useState } from "react";
import { App } from "./App";
import type { ViewPlan } from "../core/view";
import { CaseWorkspace } from "./CaseWorkspace";
import { WorkSession } from "./WorkSession";
import { loadCaseDesign, type CaseDesign } from "./caseDesign";
import type { CaseAsset, CaseWorkspaceRepository, LocalCase } from "../project/caseWorkspace";
import { Tooltip } from "../ui/controls";
import "./caseStudio.css";
import "./recordsAppearance.css";
import "./signalStyle.css";

/** The site this page is part of: its first page, where the page's name stands on the home screen. */
const SITE_URL = "https://medyre.com/";

function currentCaseId() {
  const id = location.hash.match(/^#case\/([a-z\d-]+)$/i)?.[1];
  return id ?? null;
}

type StudioProps = {
  /** Draw the module's own bar with its name; a host page with its own header leaves it off. */
  readonly bar?: boolean;
  /** Called after every change of the open design's plan. */
  readonly onChange?: (plan: ViewPlan) => void;
};

/** The case studio inside one work session: everything is kept in memory and saved as a file. */
export function CaseStudio(props: StudioProps) {
  return <WorkSession><Studio {...props} /></WorkSession>;
}

function Studio({ bar = true, onChange }: StudioProps) {
  const [startAlignment, setStartAlignment] = useState(false);
  const [alignJaw, setAlignJaw] = useState<"upper" | "lower">("upper");
  const [session, setSession] = useState<CaseDesign | null>(null);
  const [legacy, setLegacy] = useState(location.hash === "#designs" || location.hash === "#editor");
  const [recordsForDesign, setRecordsForDesign] = useState<{portraitId:string; retractedId?:string}>();
  const [recordId, setRecordId] = useState<string | null>(currentCaseId);
  const pairedUrl = session?.pairedPhoto?.photo.url;
  useEffect(() => () => { if (pairedUrl) URL.revokeObjectURL(pairedUrl); }, [pairedUrl]);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  // A file let go outside a place that takes files must not replace the page: the browser would open the file in
  // this tab, and the work — kept nowhere but in the page — would go with it.
  useEffect(() => {
    const carriesFiles = (event: DragEvent) => !!event.dataTransfer?.types.includes("Files");
    const over = (event: DragEvent) => {
      if (!carriesFiles(event) || event.defaultPrevented) return;
      event.preventDefault();
      event.dataTransfer!.dropEffect = "none";
    };
    const drop = (event: DragEvent) => { if (carriesFiles(event) && !event.defaultPrevented) event.preventDefault(); };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => { window.removeEventListener("dragover", over); window.removeEventListener("drop", drop); };
  }, []);
  function select(record: LocalCase | null) {
    setRecordId(record?.id ?? null);
    const url = new URL(location.href);
    url.hash = record ? "case/" + record.id : "";
    history.replaceState(null, "", url);
  }
  async function open(record: LocalCase, portrait: CaseAsset, repo: CaseWorkspaceRepository, retractedId?: string) {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const opened = await loadCaseDesign(record, portrait, repo, controller.signal, retractedId);
    if (controller.signal.aborted) { URL.revokeObjectURL(opened.design.photo.url); if (opened.pairedPhoto) URL.revokeObjectURL(opened.pairedPhoto.photo.url); return; }
    setRecordsForDesign({portraitId:portrait.id, retractedId:opened.pairedPhoto?.assetId});
    setSession(opened);
  }
  if (session || legacy) return <App key={session?.draftId ?? "designs"} bar={bar} persist onChange={onChange} caseDesign={session ?? undefined}
    startInDesigns={legacy && location.hash !== "#editor"} onRecords={(align, jaw) => {
      setAlignJaw(jaw ?? "upper");
      setStartAlignment(!!align);
      setSession(null); setLegacy(false);
      if (legacy) select(null);
    }} />;
  return <div className="sd-studio" data-bare={bar ? undefined : true}>
    {bar && <header className="sd-studio-bar">
      {/* On the home screen this place is the way back to the site; past it, where leaving would lose the work,
          it holds the page's name (`caseStudio.css` shows one of the two). */}
      <div className="sd-studio-brand">
        <Tooltip hint="Back to medyre.com" side="bottom"><a className="sd-studio-site" href={SITE_URL}>Medyre</a></Tooltip>
        <span className="sd-studio-name">Open Smile Design</span>
      </div>
    </header>}
    <CaseWorkspace hosted={!bar} initialCaseId={recordId} initialPhotos={recordsForDesign} initialAlignment={startAlignment} initialJaw={alignJaw} onSelectCase={select} onDesign={open}
      onOpenLegacyDesigns={() => { history.replaceState(null, "", "#designs"); setLegacy(true); }} />
  </div>;
}
