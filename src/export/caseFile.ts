/**
 * Self-contained offline Lab Case File (.smilecase.zip) export and import.
 *
 * Packages the canonical `smile-plan.json`, untouched original photo/scan/wax-up
 * files, source-coordinate STL meshes, comparison PNG, patient presentation HTML,
 * and an offline lab technician sheet into one local ZIP archive that opens
 * without an account, server, or external tools.
 */
import { shadeName } from "../core/shade";
import type { History } from "../app/history";
import { transformPoint3, type Matrix4 } from "../core/frames";
import { loadSmilePlan, saveSmilePlan, type SmilePlan } from "../core/plan";
import { isUserCrownFormId } from "../library";
import { prepareCrownPreviews } from "../library/runtimeCatalogue";
import {
  openStoredProject,
  projectDocument,
  type ProjectPhoto,
  type ProjectRegistration,
  type ProjectWaxupRegistration,
} from "../project";
import { exportSourceStl, type LoadedScan } from "../scan";
import { exportableCrownMeshes } from "../scene/designCrowns";
import { crownCollectionByIndex } from "../teeth";
import type { WaxupLayer } from "../waxup/projection";
import { exportCrownReferences, importCrownReferences, isCaseCrown } from "./caseCrownReferences";
import { comparisonPng } from "./comparison";
import { createPatientPresentationHtml } from "./presentation";
import { createZip, readZip, type ZipWriteEntry } from "./zipArchive";
import { randomId } from "../core/uuid";

export const CASE_FILE_SCHEMA = "smile-case/1";
export const CASE_FILE_EXTENSION = ".smilecase.zip";
export const CASE_FILE_ACCEPT = ".zip,.smilecase.zip,application/zip";

export type CaseManifest = {
  readonly schema: typeof CASE_FILE_SCHEMA;
  readonly name: string;
  readonly exportedAt: string;
  readonly plan: string;
  readonly photo: string;
  readonly scan?: string;
  readonly opposingScan?: string;
  readonly waxup?: string;
  readonly exports: readonly string[];
};

export type LabCaseExportInput = {
  readonly name?: string;
  readonly history: History;
  readonly photo: ProjectPhoto;
  readonly theme: HTMLElement;
  readonly scan?: LoadedScan | null;
  readonly opposingScan?: LoadedScan | null;
  readonly registration?: ProjectRegistration | null;
  readonly waxup?: LoadedScan | null;
  readonly waxupRegistration?: ProjectWaxupRegistration | null;
  readonly waxupLayer?: WaxupLayer;
  readonly signal?: AbortSignal;
};

export type LabCaseBundleData = {
  readonly name?: string;
  readonly plan: SmilePlan;
  readonly photoOriginal: Uint8Array;
  readonly scanOriginal?: Uint8Array;
  readonly opposingScanOriginal?: Uint8Array;
  readonly waxupOriginal?: Uint8Array;
  readonly crownsStl?: Uint8Array;
  readonly scanAndCrownsStl?: Uint8Array;
  readonly alignedWaxupStl?: Uint8Array;
  readonly comparisonPngBytes?: Uint8Array;
  readonly presentationHtml?: string;
};

function sanitizeFilename(name: string, fallback: string): string {
  const base = name.split(/[\\/]/).pop()?.trim() || fallback;
  const cleaned = base.replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^\.+/, "");
  return cleaned.length > 0 && cleaned.length <= 120 ? cleaned : fallback;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatNum(value: number | undefined, decimals = 2): string {
  return typeof value === "number" && Number.isFinite(value) ? value.toFixed(decimals) : "—";
}

function formLabel(id: string | undefined, params: Readonly<Record<string, number>> | undefined): string {
  if (!id) return "2D outline";
  const raw: string = id;
  if (isCaseCrown(raw) || isUserCrownFormId(raw)) return "Imported crown";
  const col = crownCollectionByIndex(params?.collection);
  if (col) return col.name;
  return id.replace(/^crown\//, "");
}

/** Build a self-contained offline HTML technician sheet summarizing the case. */
export function buildLabSheetHtml(
  plan: SmilePlan,
  manifest: CaseManifest,
  comparisonDataUrl?: string,
): string {
  const title = escapeHtml(manifest.name || "Smile design");
  const scale = plan.frames.scale;
  const scaleText = scale
    ? `${scale.mmPerPx.toFixed(4)} mm/px (${scale.basis === "scan" ? "exact from scan" : "approximate"})`
    : "Uncalibrated";
  const camera = plan.frames["photo<-source"];
  const cameraText = camera
    ? `RMS ${camera.residual.px.toFixed(2)} px (${camera.residual.mm.toFixed(2)} mm)`
    : "Not aligned";
  const waxReg = plan.waxupRegistration;
  const waxText = !plan.records.waxup
    ? "None"
    : waxReg?.kind === "same-frame"
      ? "Shared scan coordinates (identity)"
      : waxReg?.kind === "rigid"
        ? `Rigid fit · RMS ${waxReg.residual.rmsMm.toFixed(2)} mm (max ${waxReg.residual.maxMm.toFixed(2)} mm)`
        : "Loaded (not aligned)";

  const toothEntries = Object.entries(plan.teeth)
    .map(([key, tooth]) => ({ fdi: Number(key), tooth }))
    .filter((entry): entry is { fdi: number; tooth: NonNullable<typeof entry.tooth> } => !!entry.tooth)
    .sort((a, b) => a.fdi - b.fdi);

  const toothRows = toothEntries.map(({ fdi, tooth }) => {
    const params = tooth.form?.params;
    return `<tr>
      <td><strong>${fdi}</strong></td>
      <td>${escapeHtml(tooth.state)}</td>
      <td>${escapeHtml(shadeName(tooth.shade))}</td>
      <td>${escapeHtml(formLabel(tooth.form?.id, params))}</td>
      <td class="num">${formatNum(params?.widthMm, 1)}</td>
      <td class="num">${formatNum(params?.lengthMm, 1)}</td>
      <td class="num">${formatNum(params?.depthMm, 1)}</td>
      <td>${tooth.pose3d ? "source (mm)" : "2D only"}</td>
    </tr>`;
  }).join("\n");

  const bundled = [
    manifest.plan,
    manifest.photo,
    ...(manifest.scan ? [manifest.scan] : []),
    ...(manifest.opposingScan ? [manifest.opposingScan] : []),
    ...(manifest.waxup ? [manifest.waxup] : []),
    ...manifest.exports,
  ];
  const fileItems = bundled.map((path) => `<li><code>${escapeHtml(path)}</code></li>`).join("");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title} — Design sheet</title>
<style>
  :root {
    --bg: #f8f6f7;
    --card: #ffffff;
    --ink: #22161d;
    --muted: #65525d;
    --line: #e2d8dd;
    --accent: #7a2944;
    --font: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: var(--bg);
    color: var(--ink);
    font-family: var(--font);
    line-height: 1.45;
  }
  .page {
    max-width: 1020px;
    margin: 0 auto;
    padding: 24px 20px 36px;
    display: grid;
    gap: 18px;
  }
  header {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 12px;
    border-bottom: 2px solid var(--accent);
    padding-bottom: 10px;
    flex-wrap: wrap;
  }
  header h1 { margin: 0; font-size: 1.35rem; letter-spacing: -0.015em; }
  header span { color: var(--muted); font-size: 0.88rem; }
  section {
    background: var(--card);
    border: 1px solid var(--line);
    border-radius: 10px;
    padding: 16px;
  }
  h2 {
    margin: 0 0 12px;
    font-size: 0.96rem;
    color: var(--accent);
    letter-spacing: -0.005em;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
    gap: 12px;
  }
  .kv dt { font-size: 0.78rem; color: var(--muted); }
  .kv dd { margin: 2px 0 0; font-size: 0.92rem; font-weight: 500; font-variant-numeric: tabular-nums; }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.88rem;
  }
  th, td {
    padding: 7px 8px;
    border-bottom: 1px solid var(--line);
    text-align: left;
  }
  th { color: var(--muted); font-weight: 600; font-size: 0.8rem; }
  td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
  .preview {
    width: 100%;
    height: auto;
    border-radius: 8px;
    display: block;
    background: #1b1117;
  }
  ul.files {
    margin: 0;
    padding-left: 18px;
    columns: 2;
    gap: 20px;
    font-size: 0.85rem;
  }
  ul.files li { margin: 4px 0; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.84em; }
  footer { color: var(--muted); font-size: 0.78rem; display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  @media print {
    body { background: #fff; }
    .page { padding: 0; }
    section { break-inside: avoid; border-color: #d5ccd0; }
  }
</style>
</head>
<body>
  <div class="page">
    <header>
      <h1>${title}</h1>
      <span>Smile design lab case · schema ${escapeHtml(plan.schema)}</span>
    </header>
    ${comparisonDataUrl ? `<section>
      <h2>Before and after preview</h2>
      <img class="preview" src="${escapeHtml(comparisonDataUrl)}" alt="Before and after comparison" />
    </section>` : ""}
    <section>
      <h2>Coordinate frames and calibration</h2>
      <dl class="grid kv">
        <div><dt>Original photo</dt><dd>${escapeHtml(plan.records.photo.name)} (${plan.records.photo.widthPx}&times;${plan.records.photo.heightPx} px)</dd></div>
        <div><dt>Scale</dt><dd>${escapeHtml(scaleText)}</dd></div>
        <div><dt>Intraoral scan</dt><dd>${plan.records.scan ? `${escapeHtml(plan.records.scan.name)} (${escapeHtml(plan.records.scan.jaw)}, mm)` : "None"}</dd></div>
        <div><dt>Opposing arch</dt><dd>${plan.records.opposingScan ? `${escapeHtml(plan.records.opposingScan.name)} (${escapeHtml(plan.records.opposingScan.jaw)}, mm)` : "None"}</dd></div>
        <div><dt>Photo–scan alignment</dt><dd>${escapeHtml(cameraText)}</dd></div>
        <div><dt>Wax-up mesh</dt><dd>${escapeHtml(waxText)}</dd></div>
        <div><dt>Exported coordinate frame</dt><dd><code>source</code> (original scan mm, unmoved)</dd></div>
      </dl>
    </section>
    <section>
      <h2>Tooth specification (FDI)</h2>
      <table>
        <thead>
          <tr>
            <th>FDI</th>
            <th>State</th>
            <th>Shade</th>
            <th>Form</th>
            <th class="num">W (mm)</th>
            <th class="num">L (mm)</th>
            <th class="num">D (mm)</th>
            <th>3D pose</th>
          </tr>
        </thead>
        <tbody>${toothRows || '<tr><td colspan="8">No teeth designed.</td></tr>'}</tbody>
      </table>
    </section>
    <section>
      <h2>Files in this design</h2>
      <ul class="files">${fileItems}</ul>
    </section>
    <footer>
      <span>Open this archive in Smile design to resume editing with full history.</span>
      <span>For learning and research in smile aesthetics, not for diagnosis or treatment.</span>
    </footer>
  </div>
</body>
</html>
`;
}

function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.byteLength; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.byteLength, i + chunk)));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

/** Pure archive packer used both by runtime export and unit tests. */
export async function buildLabCaseArchive(data: LabCaseBundleData, now = new Date()): Promise<Uint8Array<ArrayBuffer>> {
  const plan = await exportCrownReferences(data.plan);
  const planJson = saveSmilePlan(plan);
  const photoPath = `photo/${sanitizeFilename(plan.records.photo.name, "photo.png")}`;
  const scanPath = plan.records.scan && data.scanOriginal
    ? `scan/${sanitizeFilename(plan.records.scan.name, "scan.stl")}`
    : undefined;
  const opposingScanPath = plan.records.opposingScan && data.opposingScanOriginal
    ? `opposing/${sanitizeFilename(plan.records.opposingScan.name, "opposing.stl")}`
    : undefined;
  const waxupPath = plan.records.waxup && data.waxupOriginal
    ? `waxup/${sanitizeFilename(plan.records.waxup.name, "waxup.stl")}`
    : undefined;

  const exportsList: string[] = [];
  const entries: ZipWriteEntry[] = [
    { path: "smile-plan.json", data: planJson },
    { path: photoPath, data: data.photoOriginal },
  ];

  if (scanPath && data.scanOriginal) entries.push({ path: scanPath, data: data.scanOriginal });
  if (opposingScanPath && data.opposingScanOriginal) entries.push({ path: opposingScanPath, data: data.opposingScanOriginal });
  if (waxupPath && data.waxupOriginal) entries.push({ path: waxupPath, data: data.waxupOriginal });

  if (data.crownsStl) {
    exportsList.push("export/smile-crowns.stl");
    entries.push({ path: "export/smile-crowns.stl", data: data.crownsStl });
  }
  if (data.scanAndCrownsStl) {
    exportsList.push("export/scan-and-smile-crowns.stl");
    entries.push({ path: "export/scan-and-smile-crowns.stl", data: data.scanAndCrownsStl });
  }
  if (data.alignedWaxupStl) {
    exportsList.push("export/aligned-wax-up.stl");
    entries.push({ path: "export/aligned-wax-up.stl", data: data.alignedWaxupStl });
  }
  if (data.comparisonPngBytes) {
    exportsList.push("export/smile-comparison.png");
    entries.push({ path: "export/smile-comparison.png", data: data.comparisonPngBytes });
  }
  if (data.presentationHtml) {
    exportsList.push("presentation.html");
    entries.push({ path: "presentation.html", data: data.presentationHtml });
  }
  exportsList.push("design-sheet.html");

  const manifest: CaseManifest = {
    schema: CASE_FILE_SCHEMA,
    name: data.name?.trim() || plan.records.photo.name.replace(/\.[^.]+$/, "") || "Smile design",
    exportedAt: now.toISOString(),
    plan: "smile-plan.json",
    photo: photoPath,
    ...(scanPath ? { scan: scanPath } : {}),
    ...(opposingScanPath ? { opposingScan: opposingScanPath } : {}),
    ...(waxupPath ? { waxup: waxupPath } : {}),
    exports: exportsList,
  };

  const comparisonDataUrl = data.comparisonPngBytes
    ? bytesToDataUrl(data.comparisonPngBytes, "image/png")
    : undefined;
  const labSheetHtml = buildLabSheetHtml(plan, manifest, comparisonDataUrl);

  entries.push({ path: "design-sheet.html", data: labSheetHtml });
  entries.push({ path: "manifest.json", data: JSON.stringify(manifest, null, 2) + "\n" });

  return createZip(entries, now);
}

function transformedWaxupStl(waxup: LoadedScan, sourceFromWaxup: Matrix4): Uint8Array {
  const source = waxup.mesh;
  const positions = new Float64Array(source.positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const point = transformPoint3(sourceFromWaxup, {
      x: source.positions[i]!,
      y: source.positions[i + 1]!,
      z: source.positions[i + 2]!,
    });
    positions.set([point.x, point.y, point.z], i);
  }
  return new Uint8Array(exportSourceStl([{ frame: "source", positions, indices: source.indices }]));
}

/** Export the current live case into a self-contained `.smilecase.zip` Blob. */
export async function exportLabCaseBundle(input: LabCaseExportInput): Promise<Blob> {
  const { history, photo, theme, scan, opposingScan, registration, waxup, waxupRegistration, waxupLayer, signal } = input;
  signal?.throwIfAborted();
  const active = history.entries[history.index];
  if (!active || !active.photo) throw new Error("Open a photo first.");

  const plan = projectDocument(history, photo, {
    scan: scan?.record,
    opposingScan: opposingScan?.record,
    registration,
    waxup: waxup?.record,
    waxupRegistration,
  });

  const [photoBuf, scanBuf, opposingBuf, waxupBuf, comparisonBlob, presentationHtml, crowns] = await Promise.all([
    photo.original.arrayBuffer(),
    scan ? scan.original.arrayBuffer() : Promise.resolve(undefined),
    opposingScan ? opposingScan.original.arrayBuffer() : Promise.resolve(undefined),
    waxup ? waxup.original.arrayBuffer() : Promise.resolve(undefined),
    comparisonPng(active, theme, waxupLayer),
    createPatientPresentationHtml(active, theme, { title: input.name, waxup: waxupLayer }),
    exportableCrownMeshes(active, signal),
  ]);
  signal?.throwIfAborted();

  const comparisonPngBytes = new Uint8Array(await comparisonBlob.arrayBuffer());
  const crownsStl = crowns.length > 0 ? new Uint8Array(exportSourceStl(crowns)) : undefined;
  const scanAndCrownsStl = crowns.length > 0 && scan
    ? new Uint8Array(exportSourceStl([scan.mesh, ...crowns]))
    : undefined;
  const alignedWaxupStl = waxup && waxupRegistration?.alignment
    ? transformedWaxupStl(waxup, waxupRegistration.alignment["source<-waxup"])
    : undefined;

  const zipBytes = await buildLabCaseArchive({
    name: input.name,
    plan,
    photoOriginal: new Uint8Array(photoBuf),
    scanOriginal: scanBuf ? new Uint8Array(scanBuf) : undefined,
    opposingScanOriginal: opposingBuf ? new Uint8Array(opposingBuf) : undefined,
    waxupOriginal: waxupBuf ? new Uint8Array(waxupBuf) : undefined,
    crownsStl,
    scanAndCrownsStl,
    alignedWaxupStl,
    comparisonPngBytes,
    presentationHtml,
  });

  return new Blob([zipBytes], { type: "application/zip" });
}

export type ImportedLabCase = {
  readonly name: string;
  readonly design: Awaited<ReturnType<typeof openStoredProject>>;
};

function findEntry(files: Map<string, Uint8Array<ArrayBuffer>>, preferred: string | undefined, prefix: string): Uint8Array<ArrayBuffer> | undefined {
  if (preferred && files.has(preferred)) return files.get(preferred);
  for (const [path, data] of files.entries()) {
    if (path.startsWith(prefix)) return data;
  }
  return undefined;
}

/** Verify and open a `.smilecase.zip` archive directly back into the editor. */
export async function importLabCaseBundle(file: Blob | Uint8Array, signal?: AbortSignal): Promise<ImportedLabCase> {
  const files = await readZip(file, signal);
  const decoder = new TextDecoder("utf-8", { fatal: true });

  let manifest: Partial<CaseManifest> | null = null;
  const manifestBytes = files.get("manifest.json");
  if (manifestBytes) {
    try {
      const parsed = JSON.parse(decoder.decode(manifestBytes)) as Partial<CaseManifest>;
      if (parsed.schema && parsed.schema !== CASE_FILE_SCHEMA) {
        throw new Error(`Unsupported case bundle schema: ${parsed.schema}.`);
      }
      manifest = parsed;
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("Unsupported case bundle")) throw error;
      throw new Error("This design file is damaged: its manifest does not read.");
    }
  }

  const planPath = manifest?.plan || "smile-plan.json";
  const planBytes = files.get(planPath);
  if (!planBytes) {
    throw new Error("This design file holds no design (smile-plan.json).");
  }
  const plan = await importCrownReferences(loadSmilePlan(decoder.decode(planBytes)), signal);

  const photoBytes = findEntry(files, manifest?.photo, "photo/");
  if (!photoBytes) {
    throw new Error("This design file holds no photograph.");
  }
  const scanBytes = plan.records.scan ? findEntry(files, manifest?.scan, "scan/") : undefined;
  const opposingScanBytes = plan.records.opposingScan ? findEntry(files, manifest?.opposingScan, "opposing/") : undefined;
  const waxupBytes = plan.records.waxup ? findEntry(files, manifest?.waxup, "waxup/") : undefined;

  const caseName = (typeof manifest?.name === "string" && manifest.name.trim())
    || plan.records.photo.name.replace(/\.[^.]+$/, "")
    || "Imported design";

  const design = await openStoredProject({
    id: `import:${randomId()}`,
    kind: "design",
    name: caseName,
    photoName: plan.records.photo.name,
    updatedAt: Date.now(),
    plan,
    original: new Blob([photoBytes]),
    ...(scanBytes ? { originalScan: new Blob([scanBytes]) } : {}),
    ...(opposingScanBytes ? { originalOpposingScan: new Blob([opposingScanBytes]) } : {}),
    ...(waxupBytes ? { originalWaxup: new Blob([waxupBytes]) } : {}),
  }, signal);

  await prepareCrownPreviews(design.history.entries, signal);
  return { name: caseName, design };
}

export function isCaseArchiveFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  return lower.endsWith(CASE_FILE_EXTENSION) || lower.endsWith(".zip");
}
