import type { Fdi } from "../core/fdi";
import {
  IDENTITY_3,
  multiplyMatrix4,
  projectSourceToPhoto,
  transformPoint2,
  transformPoint3,
  type Matrix3,
  type PhotoCamera,
  type Point2,
  type Point3,
} from "../core/frames";
import {
  isNaturalCrownFormId,
  isUserCrownFormId,
  naturalCrownForm,
  projectUserCrownSilhouette,
  toNaturalCrownFormRecord,
} from "../library";
import { userCrownPreview } from "../library/runtimeCatalogue";
import type { PlanTooth } from "../core/plan";
import { placeMeshInSource, type SourceTriangleMesh } from "../scan";
import { dist, polygonCentroid, sub } from "../scene/geometry";
import {
  CROWN_PARAMETER_RANGES,
  createCrownForm,
  createCrownFormFromRecord,
  isCrownFdi,
  toCrownFormRecord,
  type CrownFamily,
  type CrownParameters,
} from "../teeth";
import { fitCrownSection, type DepthObservation, type PlacementInput } from "./fit";
import { applyPoseEdit, rigidMatrix, ZERO, type CrownPose, type SourcePoseValues } from "./pose";
import { projectedSilhouette } from "./silhouette";

export { readCrownPose, type CrownPose, type SourcePoseValues } from "./pose";

export type CrownPlacement = {
  readonly form: NonNullable<PlanTooth["form"]>;
  readonly pose3d: CrownPose;
};

export type CrownPlacementDiagnostic = DepthObservation & {
  readonly provisional: true;
  readonly inferredSizeMm: { readonly width: number; readonly length: number };
  readonly limitedDimensions: readonly ("widthMm" | "lengthMm")[];
};

export type CrownPlacementResult = (CrownPlacement & {
  readonly status: "placed";
  readonly diagnostic: CrownPlacementDiagnostic;
}) | {
  readonly status: "unplaced";
  readonly reason: "unsupported-tooth" | "invalid-form" | "invalid-outline" | "invalid-camera" | "invalid-anchor" | "no-scan-depth";
};

export type CrownPlacementInput = PlacementInput & {
  readonly fdi: Fdi;
  readonly family?: CrownFamily;
  readonly form?: CrownPlacement["form"];
  readonly archTangent?: Point3;
};

const fittedDimensions = ["widthMm", "lengthMm"] as const;

export function proposeCrownPlacement(input: CrownPlacementInput): CrownPlacementResult {
  const { fdi, family, form } = input;
  if (!isCrownFdi(fdi)) return { status: "unplaced", reason: "unsupported-tooth" };
  const fit = fitCrownSection(input);
  if (fit.status === "unplaced") return fit;
  const local = !!form && isUserCrownFormId(form.id);
  const natural = form ? isNaturalCrownFormId(form.id) : (!family && !!naturalCrownForm(fdi));
  const naturalSeed = natural ? naturalCrownForm(fdi, form && isNaturalCrownFormId(form.id) ? form : undefined) : null;
  const builtin = naturalSeed || local
    ? null
    : !form ? createCrownForm(fdi, { family }) : createCrownFormFromRecord(fdi, form);
  const seed = naturalSeed ?? builtin ?? (form ? userCrownPreview(fdi, form) : null);
  if (!seed) return { status: "unplaced", reason: "invalid-form" };

  const limitedDimensions: ("widthMm" | "lengthMm")[] = [];
  const parameters = { ...seed.parameters };
  for (const dimension of fittedDimensions) {
    // A molar's narrow frontal projection is an apparent width. Retain the
    // selected crown's true mesiodistal dimension in the source-space design.
    if (dimension === "widthMm" && fdi % 10 >= 6) continue;
    const [min, max] = CROWN_PARAMETER_RANGES[dimension];
    const inferred = fit[dimension];
    parameters[dimension] = Math.max(min, Math.min(max, inferred));
    if (parameters[dimension] !== inferred) limitedDimensions.push(dimension);
  }
  const fitted = naturalSeed
    ? {
        ...(form && isNaturalCrownFormId(form.id) ? form : toNaturalCrownFormRecord(naturalSeed)),
        params: {
          ...(form && isNaturalCrownFormId(form.id) ? form.params : toNaturalCrownFormRecord(naturalSeed).params),
          widthMm: Number(parameters.widthMm.toFixed(3)),
          lengthMm: Number(parameters.lengthMm.toFixed(3)),
          depthMm: Number(parameters.depthMm.toFixed(3)),
        },
      }
    : builtin
      ? toCrownFormRecord(createCrownForm(fdi, {
          family: builtin.family, blend: builtin.blend, parameters,
        }))
      : { ...form!, params: { ...form!.params, ...parameters } };
  return {
    status: "placed",
    form: fitted,
    pose3d: input.archTangent ? orientPosterior(fit.pose3d, input.archTangent) : fit.pose3d,
    diagnostic: {
      ...fit.observation,
      provisional: true,
      inferredSizeMm: { width: fit.widthMm, length: fit.lengthMm },
      limitedDimensions,
    },
  };
}

function orientPosterior(pose: CrownPose, tangent: Point3): CrownPose {
  const m=pose["source<-tooth"];
  // Project the observed tangent into the crown's transverse plane, preserving
  // the clinician's photographic long axis and the depth of the cervical point.
  const tx=tangent.x*m[0]+tangent.y*m[4]+tangent.z*m[8];
  const tz=tangent.x*m[2]+tangent.y*m[6]+tangent.z*m[10];
  const magnitude=Math.hypot(tx,tz);
  if (!(magnitude>1e-8)) return pose;
  const sign=tx<0?-1:1, c=sign*tx/magnitude, s=-sign*tz/magnitude;
  return {...pose, "source<-tooth":multiplyMatrix4(m,rigidMatrix([c,0,s,0,1,0,-s,0,c],ZERO))};
}

export type CrownPlacementEdit = {
  readonly parameters?: Partial<CrownParameters>;
  readonly family?: CrownFamily;
  /** An absolute source pose. Omitted components retain their existing values. */
  readonly sourcePose?: Partial<SourcePoseValues>;
  /** Relative to the supplied placement, in source axes. */
  readonly translationMm?: Point3;
  /** Relative to the supplied placement, about source axes through the gingival zenith. */
  readonly rotationDeg?: Point3;
};

/** Edits the immutable placement, from which both the mesh and portrait are regenerated. */
export function editCrownPlacement(fdi: Fdi, placement: CrownPlacement, edit: CrownPlacementEdit): CrownPlacement {
  const { parameters, family, sourcePose, translationMm, rotationDeg } = edit;
  const pose3d = applyPoseEdit(placement.pose3d, sourcePose, translationMm, rotationDeg);
  if (!parameters && !family) return { form: placement.form, pose3d };
  if (!isCrownFdi(fdi)) throw new RangeError("The crown form is unavailable for this tooth");
  const local = isUserCrownFormId(placement.form.id);
  const natural = isNaturalCrownFormId(placement.form.id);
  const builtin = local || natural ? null : createCrownFormFromRecord(fdi, placement.form);
  const seed = natural
    ? naturalCrownForm(fdi, placement.form)
    : builtin ?? userCrownPreview(fdi, placement.form);
  if (!seed) throw new RangeError("The crown form is unavailable for this tooth");
  if ((local || natural) && !family) {
    const form = { ...placement.form, params: { ...placement.form.params, ...parameters } };
    const valid = natural ? naturalCrownForm(fdi, form) : userCrownPreview(fdi, form);
    if (!valid) throw new RangeError("The crown dimensions are invalid.");
    return { form, pose3d: { ...pose3d, origin: "hand" } };
  }
  const oldFamily = builtin?.family;
  const changeFamily = family && family !== oldFamily;
  const fit = (key: "widthMm" | "lengthMm" | "depthMm") => {
    const [min, max] = CROWN_PARAMETER_RANGES[key];
    return Math.min(max, Math.max(min, seed.parameters[key]));
  };
  const dimensions = { widthMm: fit("widthMm"), lengthMm: fit("lengthMm"), depthMm: fit("depthMm") };
  const crown = createCrownForm(fdi, {
    family: family ?? oldFamily,
    blend: changeFamily ? undefined : builtin?.blend,
    parameters: { ...(changeFamily ? dimensions : seed.parameters), ...parameters },
  });
  const record = toCrownFormRecord(crown);
  return {
    form: record.id === placement.form.id ? { ...record, params: { ...placement.form.params, ...record.params } } : record,
    pose3d: { ...pose3d, origin: "hand" },
  };
}

export type PlacedCrownRender = {
  readonly mesh: SourceTriangleMesh;
  /** Straight-sided boundary loops in the requested photo frame. Largest first. */
  readonly silhouette: readonly (readonly Point2[])[];
  readonly projection: "projected" | "outside-camera" | "invalid-contour";
};

/** Creates the same source-coordinate mesh used for portrait projection. */
export function createPlacedCrownMesh(fdi: Fdi, placement: CrownPlacement): SourceTriangleMesh | null {
  if (!isCrownFdi(fdi)) return null;
  const crown = isNaturalCrownFormId(placement.form.id)
    ? naturalCrownForm(fdi, placement.form)
    : isUserCrownFormId(placement.form.id)
      ? userCrownPreview(fdi, placement.form)
      : createCrownFormFromRecord(fdi, placement.form);
  return crown && placeMeshInSource(crown, placement.pose3d["source<-tooth"]);
}

/**
 * Regenerate the source mesh from the persisted form and pose. Its projected
 * triangle union supplies the portrait silhouette, including oblique views.
 */
export function renderCrownPlacement(
  fdi: Fdi,
  placement: CrownPlacement,
  camera: PhotoCamera,
  outputFromPhoto: Matrix3 = IDENTITY_3,
): PlacedCrownRender | null {
  const mesh = createPlacedCrownMesh(fdi, placement);
  if (!mesh) return null;
  const matrix = placement.pose3d["source<-tooth"];
  const points: Point2[] = [];
  const project = (point: Point3) => transformPoint2(outputFromPhoto, projectSourceToPhoto(camera, point));
  let zenith: Point2;
  try {
    for (let i = 0; i < mesh.positions.length; i += 3) {
      points.push(project({ x: mesh.positions[i]!, y: mesh.positions[i + 1]!, z: mesh.positions[i + 2]! }));
    }
    zenith = project(transformPoint3(matrix, { x: 0, y: 0, z: 0 }));
  } catch {
    return { mesh, silhouette: [], projection: "outside-camera" };
  }
  const area = (loop: readonly Point2[]) => Math.abs(polygonCentroid(loop.map((point) => sub(point, loop[0]!))).area);
  const meshSilhouette = isNaturalCrownFormId(placement.form.id) || isUserCrownFormId(placement.form.id);
  const boundary = meshSilhouette
    ? projectUserCrownSilhouette(points, mesh.indices) : projectedSilhouette(points, mesh.indices);
  const loops = [...boundary].sort((a, b) => area(b) - area(a));
  const silhouette = loops.map((loop) => {
    let start = 0;
    loop.forEach((point, index) => {
      if (dist(point, zenith) < dist(loop[start]!, zenith)) start = index;
    });
    return [...loop.slice(start), ...loop.slice(0, start)];
  });
  return { mesh, silhouette, projection: silhouette.length ? "projected" : "invalid-contour" };
}
