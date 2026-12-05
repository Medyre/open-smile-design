import { measureAlignment, type AlignmentPair, type AlignmentResult } from "../alignment";
import type { History } from "../app/history";
import type { ImportedPhoto } from "../app/photo";
import { describeFdi, isFdi, parseFdi } from "../core/fdi";
import {
  createFaceFromUprightPhoto,
  getExifTransform,
  invertMatrix3,
  multiplyMatrix3,
  transformPoint2,
  type Matrix4,
} from "../core/frames";
import {
  SMILE_PLAN_VERSION,
  validateSmilePlan,
  type PhotoRecord,
  type PlanLine,
  type PlanScale,
  type PlanSnapshot,
  type PlanTooth,
  type PlanWaxupRegistration,
  type ScanRecord,
  type SmilePlan,
} from "../core/plan";
import { EMPTY_PLAN, isToothShade, type FaceLine, type LineKey, type Point, type ToothDesign, type ViewPlan } from "../core/view";
import { checkUprightSize, samePhotoRecord, type ProjectPhoto } from "./photo";
import { sameScanRecord } from "./scan";

// The editor renders browser-oriented pixels. The plan uses raw pixels for
// annotations and a calibrated facial frame for every tooth outline.
const LINE_KEYS: readonly LineKey[] = ["midline", "interpupillary", "commissural", "smileCurve", "upperLip", "gingival"];

export type ProjectRegistration = {
  readonly pairs: readonly AlignmentPair[];
  readonly result: Extract<AlignmentResult, { ok: true }>;
};

export type ProjectWaxupAlignment = { readonly "source<-waxup": Matrix4 } & (
  | { readonly kind: "rigid"; readonly residual: NonNullable<PlanWaxupRegistration["residual"]> }
  | { readonly kind: "same-frame" }
);

export type ProjectWaxupRegistration = {
  readonly pairs: PlanWaxupRegistration["pairs"];
  readonly alignment?: ProjectWaxupAlignment | null;
};

type CaseAssets = {
  readonly scan?: ScanRecord | null;
  readonly opposingScan?: ScanRecord | null;
  readonly registration?: ProjectRegistration | null;
  readonly waxup?: ScanRecord | null;
  readonly waxupRegistration?: ProjectWaxupRegistration | null;
};

export const MAX_PROJECT_HISTORY = 200;

function segment(plan: ViewPlan, key: LineKey): { from: Point; direction: Point } | null {
  const points = plan.lines.find((line) => line.key === key)?.points;
  const from = points?.[0];
  const to = points?.at(-1);
  if (!from || !to || (from.x === to.x && from.y === to.y)) return null;
  return { from, direction: { x: to.x - from.x, y: to.y - from.y } };
}

function faceFromUpright(plan: ViewPlan, photo: ProjectPhoto) {
  const eyes = segment(plan, "interpupillary");
  const midline = segment(plan, "midline");
  const lip = plan.lines.find((line) => line.key === "upperLip")?.points;
  const lipCenter = lip?.[Math.floor(lip.length / 2)];
  const faceCenter = lipCenter ?? { x: photo.upright.widthPx / 2, y: photo.upright.heightPx / 2 };
  const across = eyes?.direction ?? (midline ? { x: midline.direction.y, y: -midline.direction.x } : { x: 1, y: 0 });
  const left = across.x >= 0 ? across : { x: -across.x, y: -across.y };
  // Put the origin on the facial midline at lip level. Project along the
  // interpolated eye axis so the stored origin follows facial cant.
  const cross = left.x * (midline?.direction.y ?? 0) - left.y * (midline?.direction.x ?? 0);
  let origin = faceCenter;
  if (midline && Math.abs(cross) > 1e-8) {
    const t = ((midline.from.x - faceCenter.x) * midline.direction.y -
      (midline.from.y - faceCenter.y) * midline.direction.x) / cross;
    origin = { x: faceCenter.x + t * left.x, y: faceCenter.y + t * left.y };
  }
  return createFaceFromUprightPhoto(origin, left, plan.mmPerPx);
}

function snapshot(plan: ViewPlan, photo: ProjectPhoto, caseScan?: ScanRecord): PlanSnapshot {
  if (!plan.photo || plan.photo.url !== photo.url || plan.photo.name !== photo.record.name ||
      plan.photo.widthPx !== photo.upright.widthPx || plan.photo.heightPx !== photo.upright.heightPx) {
    throw new Error("This edit history belongs to a different original photo.");
  }
  const scale: PlanScale | null = plan.mmPerPx === null ? null : plan.scaleApproximate
    ? { mmPerPx: plan.mmPerPx, basis: "entered", approximate: true, ...(plan.scaleCalibrated ? { calibrated: true } : {}) }
    : { mmPerPx: plan.mmPerPx, basis: "scan", approximate: false };
  const hasSourceIntent = scale?.basis === "scan" || plan.teeth.some((tooth) => tooth.pose3d !== undefined);
  const scan = hasSourceIntent ? plan.scan : undefined;
  if (hasSourceIntent && (!scan || !caseScan || !sameScanRecord(scan, caseScan))) {
    throw new Error("A scan-space edit belongs to a different or missing original scan.");
  }

  const toRaw = (point: Point) => transformPoint2(photo.upright["photo<-upright"], point);
  const facialMatrix = faceFromUpright(plan, photo);
  const toFace = (point: Point) => transformPoint2(facialMatrix, point);
  const lines: Partial<Record<LineKey, PlanLine>> = {};
  for (const line of plan.lines) {
    if (Object.hasOwn(lines, line.key)) throw new Error("The project has a duplicate facial guide.");
    lines[line.key] = { frame: "photo", points: line.points.map(toRaw), origin: line.origin ?? "proposed" };
  }
  const teeth: Partial<Record<number, PlanTooth>> = {};
  for (const tooth of plan.teeth) {
    if (!isFdi(tooth.fdi) || Object.hasOwn(teeth, tooth.fdi)) throw new Error("The project has an invalid or duplicated tooth number.");
    teeth[tooth.fdi] = {
      state: tooth.state ?? "designed",
      outline2d: { frame: "face", points: tooth.outline.map(toFace) },
      shade: tooth.shade ?? null,
      origin: tooth.origin,
      ...(tooth.locked === undefined ? {} : { locked: tooth.locked }),
      ...(tooth.form ? { form: tooth.form } : {}),
      ...(tooth.pose3d ? { pose3d: tooth.pose3d } : {}),
    };
  }
  return {
    records: { photo: photo.record, ...(scan ? { scan } : {}) },
    frames: {
      "upright<-photo": photo.upright["upright<-photo"],
      "face<-photo": multiplyMatrix3(facialMatrix, photo.upright["upright<-photo"]),
      scale,
    },
    face: {
      ...(plan.headYawRad === undefined ? {} : { headYawRad: plan.headYawRad }),
      landmarks: (plan.landmarks ?? []).map((landmark) => ({ ...landmark, frame: "photo", point: toRaw(landmark.point) })),
      lines,
      mouthOpening: plan.mouthOpening.length === 0 ? null : {
        frame: "photo",
        points: plan.mouthOpening.map(toRaw),
        origin: plan.mouthOpeningOrigin ?? "proposed",
      },
    },
    teeth,
    ...(plan.aestheticTargets ? { aestheticTargets: plan.aestheticTargets } : {}),
    ...(plan.treatmentFdis ? { treatmentFdis: plan.treatmentFdis } : {}),
    ...(plan.functionalParameters ? { functionalParameters: plan.functionalParameters } : {}),
    ...(plan.crownFamily ? { crownFamily: plan.crownFamily } : {}),
  };
}

/** Convert the edit history and case's attached records into the versioned plan. */
export function projectDocument(history: History, photo: ProjectPhoto, assets: CaseAssets = {}): SmilePlan {
  const active = history.entries[history.index];
  if (!active || history.entries.length > MAX_PROJECT_HISTORY) throw new Error("This project has an invalid edit history.");
  const first = history.entries[0] === EMPTY_PLAN ? 1 : 0;
  const scan = assets.scan ?? undefined;
  const opposingScan = assets.opposingScan ?? undefined;
  const accepted = assets.registration;
  const waxup = assets.waxup;
  const waxupRegistration = assets.waxupRegistration;
  const waxupAlignment = waxupRegistration?.alignment;
  const revision = snapshot(active, photo, scan);
  const document = validateSmilePlan({
    schema: SMILE_PLAN_VERSION,
    ...revision,
    records: {
      photo: photo.record,
      ...(scan ? { scan } : {}),
      ...(opposingScan ? { opposingScan } : {}),
      ...(waxup ? { waxup } : {}),
    },
    frames: {
      ...revision.frames,
      ...(accepted ? { "photo<-source": accepted.result.camera } : {}),
      ...(waxupAlignment ? { "source<-waxup": waxupAlignment["source<-waxup"] } : {}),
    },
    ...(accepted ? {
      registration: { pairs: accepted.pairs, focalSource: accepted.result.diagnostics.focalSource },
    } : {}),
    ...(waxupRegistration ? {
      waxupRegistration: {
        pairs: waxupRegistration.pairs,
        ...(waxupAlignment ? { kind: waxupAlignment.kind } : {}),
        ...(waxupAlignment?.kind === "rigid" ? { residual: waxupAlignment.residual } : {}),
      },
    } : {}),
    history: {
      past: history.entries.slice(first, history.index).map((entry) => snapshot(entry, photo, scan)),
      future: history.entries.slice(history.index + 1).map((entry) => snapshot(entry, photo, scan)),
    },
  });
  restoreProjectRegistration(document);
  return document;
}

export function restoreProjectRegistration(plan: SmilePlan): ProjectRegistration | null {
  const camera = plan.frames["photo<-source"];
  const registration = plan.registration;
  if (!camera && !registration) return null;
  if (!camera || !registration) throw new Error("The saved alignment is missing its camera or matched points.");
  const { pairs, focalSource } = registration;
  const result = measureAlignment(camera, pairs, focalSource);
  const close = (a: number, b: number) => Math.abs(a - b) <= 1e-7 * Math.max(1, a, b);
  if (!result.ok || !close(result.camera.residual.px, camera.residual.px) ||
      !close(result.camera.residual.mm, camera.residual.mm)) {
    throw new Error("The saved camera does not match its alignment diagnostics.");
  }
  return { pairs, result: { ...result, camera } };
}

export function restoreProjectWaxupRegistration(plan: SmilePlan) {
  const registration = plan.waxupRegistration;
  if (!registration) return null;
  const transform = plan.frames["source<-waxup"];
  let alignment: ProjectWaxupAlignment | null = null;
  if (transform && registration.kind) {
    alignment = registration.kind === "rigid"
      ? { kind: "rigid", "source<-waxup": transform, residual: registration.residual }
      : { kind: "same-frame", "source<-waxup": transform };
  }
  return { pairs: registration.pairs, alignment };
}

export function checkProjectDocument(
  plan: SmilePlan,
  record: PhotoRecord,
  scan?: ScanRecord,
  waxup?: ScanRecord,
  opposingScan?: ScanRecord,
): void {
  if (plan.history.past.length + plan.history.future.length >= MAX_PROJECT_HISTORY) {
    throw new Error("This project exceeds the supported edit history size.");
  }
  const caseScan = plan.records.scan;
  if ((caseScan || scan) && (!caseScan || !scan || !sameScanRecord(caseScan, scan))) {
    throw new Error("The saved project points to a different or missing original scan.");
  }
  const caseOpposing = plan.records.opposingScan;
  if ((caseOpposing || opposingScan) && (!caseOpposing || !opposingScan || !sameScanRecord(caseOpposing, opposingScan))) {
    throw new Error("The saved project points to a different or missing opposing arch scan.");
  }
  const caseWaxup = plan.records.waxup;
  if ((caseWaxup || waxup) && (!caseWaxup || !waxup || !sameScanRecord(caseWaxup, waxup))) {
    throw new Error("The saved project points to a different or missing original wax-up.");
  }
  for (const snapshot of [plan, ...plan.history.past, ...plan.history.future]) {
    if (!samePhotoRecord(snapshot.records.photo, record)) throw new Error("An edit revision references a different original photo.");
    const revisionScan = snapshot.records.scan;
    if (revisionScan && (!caseScan || !sameScanRecord(revisionScan, caseScan))) {
      throw new Error("An edit revision references a different original scan.");
    }
    if (snapshot !== plan && (snapshot.registration || snapshot.frames["photo<-source"])) {
      throw new Error("A project keeps one scan alignment.");
    }
    if (snapshot !== plan && (snapshot.records.waxup || snapshot.waxupRegistration || snapshot.frames["source<-waxup"])) {
      throw new Error("A project keeps the wax-up with its files.");
    }
    if (snapshot !== plan && snapshot.records.opposingScan) {
      throw new Error("A project keeps the opposing arch with its files.");
    }
  }
  restoreProjectRegistration(plan);
}

function toothOrder(fdi: number): number {
  if (!isFdi(fdi)) throw new Error("Invalid saved tooth number.");
  const { jaw, side, position } = describeFdi(fdi);
  return (jaw === "upper" ? 0 : 20) + (side === "right" ? 10 - position : 10 + position);
}

function viewOf(snapshot: PlanSnapshot, photo: ImportedPhoto): ViewPlan {
  const { face, frames } = snapshot;
  const toUpright = (point: Point) => transformPoint2(frames["upright<-photo"], point);
  const fromFace = frames["face<-photo"];
  const uprightFromFace = fromFace && multiplyMatrix3(frames["upright<-photo"], invertMatrix3(fromFace));
  const teeth: ToothDesign[] = [];
  for (const [key, tooth] of Object.entries(snapshot.teeth)) {
    const fdi = parseFdi(key);
    const shade = tooth.shade;
    if (!fdi || tooth.state === "missing" || !uprightFromFace || !tooth.outline2d ||
        (shade !== null && !isToothShade(shade))) {
      throw new Error("This project uses a tooth design that the 2D editor cannot open.");
    }
    teeth.push({
      fdi,
      outline: tooth.outline2d.points.map((point) => transformPoint2(uprightFromFace, point)),
      origin: tooth.origin,
      state: tooth.state,
      ...(shade === null ? {} : { shade }),
      ...(tooth.locked === undefined ? {} : { locked: tooth.locked }),
      ...(tooth.form ? { form: tooth.form } : {}),
      ...(tooth.pose3d ? { pose3d: tooth.pose3d } : {}),
    });
  }
  teeth.sort((a, b) => toothOrder(a.fdi) - toothOrder(b.fdi));
  return {
    photo,
    lines: LINE_KEYS.flatMap((key): FaceLine[] => {
      const line = face.lines[key];
      return line ? [{ key, points: line.points.map(toUpright), origin: line.origin }] : [];
    }),
    landmarks: face.landmarks.map(({ id, point, origin }) => ({ id, point: toUpright(point), origin })),
    mouthOpening: face.mouthOpening?.points.map(toUpright) ?? [],
    mouthOpeningOrigin: face.mouthOpening?.origin,
    teeth,
    ...(snapshot.aestheticTargets ? { aestheticTargets: snapshot.aestheticTargets } : {}),
    ...(snapshot.treatmentFdis ? { treatmentFdis: snapshot.treatmentFdis } : {}),
    ...(face.headYawRad === undefined ? {} : { headYawRad: face.headYawRad }),
    ...(snapshot.functionalParameters ? { functionalParameters: snapshot.functionalParameters } : {}),
    ...(snapshot.crownFamily ? { crownFamily: snapshot.crownFamily } : {}),
    ...(snapshot.records.scan && (frames.scale?.basis === "scan" || teeth.some((tooth) => tooth.pose3d))
      ? { scan: snapshot.records.scan }
      : {}),
    mmPerPx: frames.scale?.mmPerPx ?? null,
    scaleApproximate: frames.scale?.approximate ?? true,
    ...(frames.scale?.basis === "entered" && frames.scale.calibrated ? { scaleCalibrated: true } : {}),
  };
}

/** Rebuild the editor from persisted coordinates without running a proposal. */
export function restoreProjectHistory(plan: SmilePlan, photo: ImportedPhoto): History {
  validateSmilePlan(plan);
  const record = plan.records.photo;
  checkProjectDocument(plan, record, plan.records.scan, plan.records.waxup, plan.records.opposingScan);
  const { exifOrientation, widthPx, heightPx } = record;
  if (record.name !== photo.name || exifOrientation !== photo.source.exifOrientation ||
      widthPx !== photo.source.widthPx || heightPx !== photo.source.heightPx) {
    throw new Error("The saved original photo metadata differs from the decoded photo.");
  }
  checkUprightSize(photo, getExifTransform(exifOrientation, widthPx, heightPx));
  const { past, future } = plan.history;
  return { entries: [...past, plan, ...future].map((revision) => viewOf(revision, photo)), index: past.length };
}
