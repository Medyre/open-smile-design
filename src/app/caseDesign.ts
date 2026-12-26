import { IDENTITY_3, IDENTITY_4 } from "../core/frames";
import { detectRetractedObservations, type RetractedObservations } from "../face/retractedObservations";
import { detectFace } from "../face/detect";
import { loadNaturalLibrary } from "../library";
import { prepareCrownPreviews } from "../library/runtimeCatalogue";
import { newProjectDraftId, openProjectRepository, openStoredProject, prepareProjectPhoto, projectDocument } from "../project";
import type { CaseAsset, CaseWorkspaceRepository, LocalCase } from "../project/caseWorkspace";
import { resolveCaseMeshTransform, resolveCasePhotoEvidence, resolveCaseScanRegistration, scanInReferenceFrame } from "../project/recordAlignment";
import { exportSourceStl } from "../scan";
import { proposeDemoPlan, proposeFromLandmarks } from "../scene";
import { firstCanines, placeCrownsOnScan, projectPlacedCrowns } from "../scene/designCrowns";
import { fitFromPatientPhoto, clearPatientPhotoFit } from "../scene/patientPhotoFit";
import { current } from "./history";
import { readPhoto, type ImportedPhoto } from "./photo";
import { DEFAULT_INCISOR_WIDTH_MM, withIncisorScale } from "./proportions";
import { SCANS } from "./features";
import { loadScanLocally } from "./scanLoader";
import { setTreatmentScope } from "./treatmentScope";
import { DEFAULT_TREATMENT_SCOPE } from "./TreatmentScopePicker";
import { fitPairedCrowns, clearPairedCrownFit } from "../scene/fitPairedCrowns";
import type { PairedPhoto } from "../scene/pairedDesign";
import { measurePortraitDetail } from "../scene/portraitDetail";
import { measurePortraitToothStretch, stretchedMatch } from "../scene/pairedStretch";
import { fitBentMatch } from "../scene/pairBend";
import type { ResumedDesign } from "./useDesigns";

export type CaseDesign = {
  readonly design: ResumedDesign;
  readonly caseId: string;
  readonly portraitId: string;
  readonly draftId: string;
  readonly evidenceKey: string;
  readonly first: boolean;
  readonly pairedPhoto?: PairedPhoto;
};

export async function portraitProposal(photo: ImportedPhoto, file: File, signal: AbortSignal) {
  const [guides] = await Promise.all([detectFace(photo, signal), loadNaturalLibrary(undefined, signal).catch(() => false)]);
  signal.throwIfAborted();
  const detected = guides && proposeFromLandmarks(photo, guides);
  const proposal = detected ? await fitFromPatientPhoto(detected, file, "portrait", undefined, signal) : proposeDemoPlan(photo);
  return { plan: withIncisorScale(proposal, DEFAULT_INCISOR_WIDTH_MM), detected: !!detected };
}

/**
 * The first plan of a project that has a retracted photograph and no portrait: there is no
 * face to read, so the row starts as a placeholder in the middle of the picture and is laid
 * at once from what the photograph itself shows (`fitPairedCrowns`, the photograph "matched"
 * to itself). It carries no mouth opening: the lips are held away.
 */
async function retractedProposal(photo: ImportedPhoto, signal: AbortSignal) {
  await loadNaturalLibrary(undefined, signal).catch(() => false);
  signal.throwIfAborted();
  const plan = withIncisorScale(proposeDemoPlan(photo), DEFAULT_INCISOR_WIDTH_MM);
  return { plan: { ...plan, mouthOpening: [], mouthOpeningOrigin: undefined } };
}

async function freshDesign(file: File, name: string, signal: AbortSignal, alone = false): Promise<ResumedDesign> {
  const photo = await readPhoto(file);
  try {
    const { plan } = alone ? await retractedProposal(photo, signal) : await portraitProposal(photo, file, signal);
    const projectPhoto = await prepareProjectPhoto(file, photo);
    return { designName: name, photo, projectPhoto, history: { entries: [setTreatmentScope(firstCanines(plan), DEFAULT_TREATMENT_SCOPE, true)], index: 0 },
      scan: null, opposingScan: null, waxup: null, waxupRegistration: null, registration: null };
  } catch (error) {
    URL.revokeObjectURL(photo.url);
    throw error;
  }
}

export async function loadCaseDesign(record: LocalCase, portrait: CaseAsset, store: CaseWorkspaceRepository, signal: AbortSignal, retractedId?: string): Promise<CaseDesign> {
  const repository = await openProjectRepository();
  let design: ResumedDesign | undefined;
  let pairedPhoto: PairedPhoto | undefined;
  // What the retracted photograph was read to show, once, off the page; the photo fit below takes it as it is.
  let retractedRead: RetractedObservations["landmarks"] | undefined;
  // A project whose only photograph is a retracted one is designed on that photograph alone.
  const alone = portrait.role === "retracted";
  try {
    const previousId = record.designs[portrait.id];
    const stored = previousId ? await repository.loadDesign(previousId) : null;
    if (previousId && !stored) throw new Error("The saved design is missing from this browser.");
    design = stored
      ? { ...await openStoredProject(stored, signal), designName: record.name,
        sessionView: await repository.loadSessionState(previousId!).catch(() => null) }
      : await freshDesign(await store.readFile(record.id, portrait.id), record.name, signal, alone);
    await prepareCrownPreviews(design.history.entries, signal);
    let photo = design.photo;
    // Without the scans switch a project is designed from its photographs alone.
    const scans = SCANS ? record.assets.filter(a => a.role === "upper-scan" || a.role === "lower-scan") : [];
    const connected = scans.map(asset => ({ asset, link: resolveCaseScanRegistration(record.registrations, asset.id, portrait.id, photo, asset.role === "lower-scan" ? "lower" : "upper") }));
    const primary = connected.find(item => item.link && item.asset.role === "upper-scan") ?? connected.find(item => item.link)
      ?? connected.find(item => item.asset.role === "upper-scan") ?? connected[0];
    const opposing = primary && connected.filter(item => item.asset.role !== primary.asset.role)
      .map(({ asset }) => ({ asset, matrix: resolveCaseMeshTransform(record.registrations, asset.id, primary.asset.id) })).find(item => item.matrix);
    const retracted = record.assets.filter(a => a.role === "retracted" && a.id !== portrait.id);
    const candidates = alone ? [{ asset: portrait, upper: IDENTITY_3, lower: IDENTITY_3 }] : retracted.map(asset => ({
      asset, upper: resolveCasePhotoEvidence(record.registrations, asset.id, portrait.id),
      lower: resolveCasePhotoEvidence(record.registrations, asset.id, portrait.id, "lower"),
    }));
    const secondary = candidates.find(item => item.asset.id === retractedId)
      ?? candidates.find(item => item.upper && item.lower) ?? candidates.find(item => item.upper)
      ?? candidates.find(item => item.lower) ?? candidates[0];
    const secondaryFile = secondary ? await store.readFile(record.id, secondary.asset.id) : undefined;
    if (secondary && secondaryFile) {
      pairedPhoto = { assetId: secondary.asset.id, photo: await readPhoto(secondaryFile), upper: secondary.upper, lower: secondary.lower,
        observations: [], manual: record.photoMarks?.[secondary.asset.id] ?? [] };
      const native = await detectRetractedObservations(secondaryFile, signal);
      retractedRead = native.landmarks;
      pairedPhoto = { ...pairedPhoto, observations: native.landmarks, gumLine: native.gumLine, ...(native.sideOcclusal ? { sideOcclusal: native.sideOcclusal } : {}), ...(native.ownCanines ? { ownCanines: native.ownCanines } : {}), ...(native.lowerRow ? { lowerRow: native.lowerRow } : {}), ...(alone ? { alone: true } : {}) };
      // A detail cut from this same portrait has its lips. Only a close
      // pixel match, before any tooth-specific bend or stretch, counts.
      if (!alone && secondary.upper) {
        const crease = await measurePortraitDetail(photo, pairedPhoto.photo, secondary.upper, current(design.history).mouthOpening, signal);
        if (crease !== null) pairedPhoto = { ...pairedPhoto, portraitFromDetail: secondary.upper, crease };
      }
      // The marked places also say how much more the row rises towards its ends in the portrait.
      const marked = record.registrations.find(r => r.kind === "photo" && (r.jaw ?? "upper") === "upper"
        && r.movingId === secondary.asset.id && r.referenceId === portrait.id);
      if (pairedPhoto.upper && marked?.kind === "photo") {
        const seam = native.landmarks.find(m => m.id === "observed-retracted-upper-seam")?.point;
        const bent = fitBentMatch(marked.pairs, pairedPhoto.upper, seam);
        pairedPhoto = { ...pairedPhoto, upper: bent.matrix, bend: bent.bend };
      }
      // The matching gives the width of the teeth; how tall they stand in the portrait is read from the portrait.
      if (pairedPhoto.upper && !alone) {
        const stretch = await measurePortraitToothStretch(await store.readFile(record.id, portrait.id), pairedPhoto.upper, native.landmarks, pairedPhoto.manual, signal)
          .catch((error) => { if (signal.aborted) throw error; return null; });
        if (stretch) pairedPhoto = { ...pairedPhoto, upper: stretchedMatch(pairedPhoto.upper, stretch) };
      }
      if (native.gingivalReference) {
        photo = { ...photo, gingivalReference: native.gingivalReference };
        design = {
          ...design, photo,
          history: { ...design.history, entries: design.history.entries.map(plan =>
            plan.photo ? { ...plan, photo } : plan) },
        };
      }
    }
    const evidenceKey = JSON.stringify([primary?.asset.id, primary?.link, opposing?.asset.id, opposing?.matrix, (secondary?.upper || secondary?.lower) ? secondary.asset.id : null, secondary?.upper, secondary?.lower, pairedPhoto && (pairedPhoto.upper || pairedPhoto.lower) ? "registered-crown-fit-v3" : null, ...(alone ? ["retracted-alone-v1"] : [])]);
    const unchanged = stored && record.designEvidence?.[portrait.id] === evidenceKey;
    let draftId = previousId ?? newProjectDraftId();
    if (!unchanged) {
      let plan = current(design.history);
      const scan = primary ? await loadScanLocally(await store.readFile(record.id, primary.asset.id), primary.asset.role === "upper-scan" ? "upper" : "lower", signal) : null;
      let opposingScan = null;
      if (opposing?.matrix && scan) {
        const jaw = scan.record.jaw === "upper" ? "lower" : "upper";
        const raw = await loadScanLocally(await store.readFile(record.id, opposing.asset.id), jaw, signal);
        opposingScan = raw;
        if (opposing.matrix.some((v, i) => v !== IDENTITY_4[i])) {
          // The legacy design/export format expects both meshes in the same frame. The case retains the untouched source file.
          const mesh = scanInReferenceFrame(raw, opposing.matrix).mesh;
          const bytes = exportSourceStl([mesh]);
          opposingScan = await loadScanLocally(new File([bytes], "registered-" + opposing.asset.name.replace(/\.[^.]+$/, "") + ".stl"), jaw, signal);
        }
      }
      const samePrimary = !!scan && scan.record.sha256 === design.scan?.record.sha256 && scan.record.jaw === design.scan.record.jaw;
      const sameOpposing = !!opposingScan && opposingScan.record.sha256 === design.opposingScan?.record.sha256;
      // A camera saved through the legacy editor may have no case-level counterpart.
      // Dropping a known case registration must also drop its derived camera.
      const oldEvidence = record.designEvidence?.[portrait.id];
      const hadCaseCamera = oldEvidence ? Boolean(JSON.parse(oldEvidence)[1]) : false;
      const registration = primary?.link ?? (samePrimary && !hadCaseCamera ? design.registration : null);
      if (stored) {
        draftId = newProjectDraftId(); // The earlier design keeps its complete history and its original scan.
        plan = { ...plan, teeth: plan.teeth.map(t => {
          const isPrimaryJaw = scan?.record.jaw === (t.fdi < 30 ? "upper" : "lower");
          const keepPose = registration && samePrimary && (isPrimaryJaw || sameOpposing) &&
            (t.pose3d?.origin === "hand" || t.origin === "hand" || t.locked);
          if (!t.pose3d || keepPose) return t;
          return { ...t, pose3d: undefined };
        }) };
        if (!samePrimary && plan.scan) plan = { ...plan, scan: undefined, mmPerPx: null, scaleApproximate: true };
        plan = clearPatientPhotoFit(clearPairedCrownFit(plan), "retracted");
      }
      if (secondary && secondaryFile) {
        for (const jaw of ["upper", "lower"] as const) {
          const matrix = pairedPhoto?.[jaw] ?? secondary[jaw];
          if (matrix) plan = await fitFromPatientPhoto(plan, secondaryFile, "retracted", matrix, signal, jaw, retractedRead);
        }
      }
      if (pairedPhoto) plan = fitPairedCrowns(plan, pairedPhoto);
      // On a retracted photograph alone the scale was taken from the placeholder row: millimetres are
      // an assumed central's width over the central as it now stands (a width bar read 58.8 mm).
      if (alone && !scan) plan = withIncisorScale(plan, DEFAULT_INCISOR_WIDTH_MM);
      if (registration && scan) {
        const projected = projectPlacedCrowns(plan, registration.result.camera);
        if (!projected) throw new Error("The registered camera cannot project the saved crowns. Review the scan alignment.");
        plan = placeCrownsOnScan(projected, scan, registration.result.camera, undefined, opposingScan).plan;
      }
      design = { ...design, history: { entries: [plan], index: 0 }, scan, registration, opposingScan,
        waxup: samePrimary ? design.waxup : null, waxupRegistration: samePrimary ? design.waxupRegistration : null };
      signal.throwIfAborted();
      await repository.saveDraft(projectDocument(design.history, design.projectPhoto, {
        scan: scan?.record, registration, opposingScan: opposingScan?.record, waxup: design.waxup?.record, waxupRegistration: design.waxupRegistration,
      }), design.projectPhoto, { id: draftId, name: record.name }, scan, design.waxup, opposingScan);
      await store.bindDesign(record.id, portrait.id, draftId, evidenceKey, previousId ?? null);
    }
    signal.throwIfAborted();
    // A matched pair opens on the design (After, outlines, references), the first time and every time after:
    // the case keeps no view of its own, so coming back from the files or from a saved file shows the same.
    if (pairedPhoto && (pairedPhoto.upper || pairedPhoto.lower) && !design.sessionView) {
      design = { ...design, sessionView: {display:{after:true,teeth:true,lines:true,split:null}} };
    }
    return { design, caseId: record.id, portraitId: portrait.id, first: !stored, evidenceKey, draftId, pairedPhoto };
  } catch (error) {
    if (design) URL.revokeObjectURL(design.photo.url);
    if (pairedPhoto) URL.revokeObjectURL(pairedPhoto.photo.url);
    throw error;
  } finally {
    repository.close();
  }
}
