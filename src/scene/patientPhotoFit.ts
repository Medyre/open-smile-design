import { mapCrownOutline, outlineAnchors } from "./crownLandmarkFit";
import { measureRetractedDentition, retractedImageObservations, type RetractedObservations } from "../face/retractedObservations";
import { IDENTITY_3, invertMatrix3, multiplyMatrix3, transformPoint2, type Matrix3 } from "../core/frames";
import { inTreatmentScope, type Point, type ToothDesign, type ViewPlan } from "../core/view";
import { CROWN_MIN, CROWN_SIZE, PATCH_SIZE, measureToothEdges, type CrownEdges } from "../face/toothEdges";
import { isEditLocked } from "./editScope";
import { add, dot, mul, pointInPolygon, sub } from "./geometry";
import { counterpartOf, toothFrame, type ToothFrame } from "./teeth2d";

export type PhotoFitSource = "portrait" | "retracted";
type Landmark = NonNullable<ViewPlan["landmarks"]>[number];

function patchPoint(frame: ToothFrame, x: number, y: number): Point {
  return add(frame.zenith, add(
    mul(frame.v, frame.vMin + (x - CROWN_MIN) / CROWN_SIZE * frame.width),
    mul(frame.u, (y - CROWN_MIN) / CROWN_SIZE * frame.length),
  ));
}

export function fitToothAtEdges(tooth: ToothDesign, frame: ToothFrame, edges: CrownEdges, source: PhotoFitSource): { tooth: ToothDesign; marks: Landmark[] } {
  const low = CROWN_MIN, high = CROWN_MIN + CROWN_SIZE;
  // The smile photo may hide the cervical margin. Preserve the planned crown length in that case.
  const left = edges.left ?? low, right = edges.right ?? high;
  const top = edges.cervical ?? edges.incisal - CROWN_SIZE;
  const outline = tooth.outline.map(point => {
    const d = sub(point, frame.zenith);
    const transverse = (dot(d, frame.v) - frame.vMin) / frame.width;
    const axial = dot(d, frame.u) / frame.length;
    return patchPoint(frame, left + transverse * (right - left), top + axial * (edges.incisal - top));
  });
  const center = (left + right) / 2;
  const id = `observed-${source}-fdi-${tooth.fdi}-`;
  const mark = (name: string, x: number, y: number): Landmark =>
    ({ id: id + name, point: patchPoint(frame, x, y), origin: "detected" });
  const marks = [
    ...(edges.left !== undefined && edges.right !== undefined
      ? [mark("left", left, (low + high) / 2), mark("right", right, (low + high) / 2)] : []),
    mark("incisal", center, edges.incisal),
  ];
  if (edges.cervical !== undefined) marks.push(mark("cervical", center, edges.cervical));
  // Keep the inverse fit in upright-photo coordinates so removing a registration
  // can restore the prior placement even after the clinician switched libraries.
  const corners = [[low, low, left, top], [high, low, right, top], [low, high, left, edges.incisal]] as const;
  corners.forEach(([x0, y0, x1, y1], i) => {
    marks.push(mark("base-" + i, x0, y0), mark("fit-" + i, x1, y1));
  });
  return { tooth: { ...tooth, outline }, marks };
}

function frameMatrix(a: Point, b: Point, c: Point): Matrix3 {
  return [b.x - a.x, c.x - a.x, a.x, b.y - a.y, c.y - a.y, a.y, 0, 0, 1];
}

function measuredJaw(id:string): "upper"|"lower"|null {
  const fdi=/(?:-fdi-|-interdental-)(\d{2})-/.exec(id);
  if(fdi)return Number(fdi[1])<30?"upper":"lower";
  return id.includes("-upper-seam")?"upper":id.includes("-lower-seam")?"lower":null;
}

export function clearPatientPhotoFit(plan: ViewPlan, source: PhotoFitSource, jaw?: "upper" | "lower"): ViewPlan {
  const prefix = `observed-${source}-fdi-`;
  const applies=(id:string)=>id.startsWith("observed-"+source+"-") && !!measuredJaw(id) && (!jaw||measuredJaw(id)===jaw);
  const marks = new Map((plan.landmarks ?? []).filter(m => applies(m.id)).map(m => [m.id, m.point]));
  if (!marks.size) return plan;
  const teeth = plan.teeth.map(tooth => {
    if (tooth.origin === "hand" || tooth.pose3d || tooth.locked || plan.aestheticTargets) return tooth;
    function matrix(key: string) {
      const point = (i: number) => marks.get(prefix + tooth.fdi + "-" + key + "-" + i);
      const a = point(0), b = point(1), c = point(2);
      return a && b && c ? frameMatrix(a, b, c) : null;
    }
    const base = matrix("base"), fit = matrix("fit");
    if (!base || !fit) return tooth;
    const determinant = fit[0] * fit[4] - fit[1] * fit[3];
    if (Math.abs(determinant) < 1e-8) return tooth;
    const undoFit = multiplyMatrix3(base, invertMatrix3(fit));
    return { ...tooth, outline: tooth.outline.map(p => transformPoint2(undoFit, p)) };
  });
  return { ...plan, teeth, landmarks: plan.landmarks?.filter(m => !applies(m.id)) };
}

/** The lower teeth may be visible in a smile outside the selected treatment. Search within the
 * photographed inner lips, below the observed maxillary edge. Black matte is never a tissue edge. */
function measureSmileRows(plan:ViewPlan,image:HTMLImageElement):Landmark[] {
  const lip=plan.mouthOpening, edges=(plan.landmarks??[]).filter(m=>m.id.startsWith("observed-upper-incisal-"));
  const eyes=plan.lines.find(line=>line.key==="interpupillary")?.points;
  if(lip.length<3||!edges.length||!eyes||eyes.length<2)return [];
  const delta=sub(eyes[1]!,eyes[0]!),length=Math.hypot(delta.x,delta.y);
  if(length<8)return [];
  const u=mul(delta,1/length),v={x:-u.y,y:u.x},xs=lip.map(p=>dot(p,u)),ys=lip.map(p=>dot(p,v));
  const x0=Math.min(...xs)-2,y0=Math.min(...ys)-2,w=Math.max(...xs)-x0+2,h=Math.max(...ys)-y0+2;
  if(w<80||h<20)return [];
  const zoom=Math.min(1,700/w);
  const sx=zoom,sy=zoom;
  const canvas=document.createElement("canvas");canvas.width=Math.ceil(w*sx);canvas.height=Math.ceil(h*sy);
  const ctx=canvas.getContext("2d",{willReadFrequently:true});if(!ctx)return [];
  ctx.setTransform(u.x*sx,v.x*sy,u.y*sx,v.y*sy,-x0*sx,-y0*sy);
  ctx.beginPath();
  lip.forEach((p,i)=>{if(i)ctx.lineTo(p.x,p.y);else ctx.moveTo(p.x,p.y);});ctx.closePath();ctx.clip();
  ctx.drawImage(image,0,0);
  const ysEdge=edges.map(m=>(dot(m.point,v)-y0)*sy).sort((a,b)=>a-b);
  const result=measureRetractedDentition(ctx.getImageData(0,0,canvas.width,canvas.height).data,canvas.width,canvas.height,ysEdge[Math.floor(ysEdge.length/2)])
    .map(m=>({...m,point:add(mul(u,x0+(m.point.x+.5)/sx),mul(v,y0+(m.point.y+.5)/sy))}));
  canvas.width=canvas.height=0;
  return result;
}

/**
 * The crown stretched or shortened along its long axis so that its incisal
 * edge reaches a measured edge point; zenith and width stay. Null when the
 * change would be more than 40 % (a measurement of something else).
 */
export function reachIncisalEdge(tooth: ToothDesign, edge: Point): ToothDesign | null {
  const frame = toothFrame(tooth.outline);
  const length = dot(sub(edge, frame.zenith), frame.u);
  if (!(frame.length > 0) || !(length > 0.6 * frame.length && length < 1.4 * frame.length)) return null;
  const k = length / frame.length;
  return { ...tooth, outline: tooth.outline.map(p => {
    const d = sub(p, frame.zenith);
    return add(frame.zenith, add(mul(frame.v, dot(d, frame.v)), mul(frame.u, dot(d, frame.u) * k)));
  }) };
}

type VerticalReading = { readonly top: number; readonly incisal: number };

function isUndoMark(id: string): boolean {
  return /-(?:base|fit)-[012]$/.test(id);
}

/**
 * Apply raw per-tooth photo edge observations to proposed crowns without
 * breaking contralateral pair symmetry:
 * - Observation landmarks still record each tooth's own measured edges.
 * - For editable contralateral pairs (e.g. 11/21, 12/22, 13/23), vertical
 *   adjustments are averaged across the pair (or mirrored when only one side
 *   yielded a clean edge), and proposed symmetric widths stay intact so one
 *   narrow/shadowed tooth never shrinks its side or opens gaps.
 */
export function applySymmetricPhotoEdges(
  plan: ViewPlan,
  source: PhotoFitSource,
  patchObservations: ReadonlyMap<number, { readonly frame: ToothFrame; readonly edges: CrownEdges }>,
  nativeEdge: ReadonlyMap<number, Point>,
): { readonly teeth: ToothDesign[]; readonly marks: Landmark[] } {
  const editable = new Set<number>();
  const byFdi = new Map<number, ToothDesign>();
  for (const tooth of plan.teeth) {
    byFdi.set(tooth.fdi, tooth);
    if (!isEditLocked(tooth) && inTreatmentScope(plan, tooth.fdi) && tooth.origin !== "hand" && !tooth.pose3d && !plan.aestheticTargets) {
      editable.add(tooth.fdi);
    }
  }

  const rawMarks = new Map<string, Landmark>();
  const vertical = new Map<number, VerticalReading>();

  for (const [fdi, { frame, edges }] of patchObservations) {
    const tooth = byFdi.get(fdi);
    if (!tooth) continue;
    const fit = fitToothAtEdges(tooth, frame, edges, source);
    for (const mark of fit.marks) {
      if (!isUndoMark(mark.id)) rawMarks.set(mark.id, mark);
    }
    vertical.set(fdi, {
      top: edges.cervical ?? edges.incisal - CROWN_SIZE,
      incisal: edges.incisal,
    });
  }

  if (source === "portrait") {
    for (const tooth of plan.teeth) {
      if (vertical.has(tooth.fdi)) continue;
      const edge = nativeEdge.get(tooth.fdi);
      if (!edge) continue;
      const frame = toothFrame(tooth.outline);
      const length = dot(sub(edge, frame.zenith), frame.u);
      if (!(frame.length > 0) || !(length > 0.6 * frame.length && length < 1.4 * frame.length)) continue;
      vertical.set(tooth.fdi, {
        top: CROWN_MIN,
        incisal: CROWN_MIN + (length / frame.length) * CROWN_SIZE,
      });
    }
  }

  const updated = new Map<number, ToothDesign>();
  const undoMarks: Landmark[] = [];
  const visited = new Set<number>();

  for (const tooth of plan.teeth) {
    if (visited.has(tooth.fdi) || !editable.has(tooth.fdi)) continue;
    const twinFdi = counterpartOf(tooth.fdi);
    const twin = twinFdi !== null && editable.has(twinFdi) ? byFdi.get(twinFdi) : undefined;

    if (twin) {
      visited.add(tooth.fdi);
      visited.add(twin.fdi);
      const a = vertical.get(tooth.fdi);
      const b = vertical.get(twin.fdi);
      if (!a && !b) continue;
      const shared: VerticalReading = a && b
        ? { top: (a.top + b.top) / 2, incisal: (a.incisal + b.incisal) / 2 }
        : (a ?? b)!;
      for (const member of [tooth, twin]) {
        const frame = patchObservations.get(member.fdi)?.frame ?? toothFrame(member.outline);
        if (!(frame.width > 0 && frame.length > 0)) continue;
        const fit = fitToothAtEdges(member, frame, { incisal: shared.incisal, cervical: shared.top }, source);
        updated.set(member.fdi, fit.tooth);
        for (const mark of fit.marks) {
          if (isUndoMark(mark.id)) undoMarks.push(mark);
        }
      }
    } else {
      visited.add(tooth.fdi);
      const patch = patchObservations.get(tooth.fdi);
      if (patch) {
        const fit = fitToothAtEdges(tooth, patch.frame, patch.edges, source);
        updated.set(tooth.fdi, fit.tooth);
        for (const mark of fit.marks) {
          if (isUndoMark(mark.id)) undoMarks.push(mark);
        }
      } else {
        const edge = source === "portrait" ? nativeEdge.get(tooth.fdi) : undefined;
        const fitted = edge ? reachIncisalEdge(tooth, edge) : null;
        if (fitted) updated.set(tooth.fdi, fitted);
      }
    }
  }

  return {
    teeth: plan.teeth.map(tooth => updated.get(tooth.fdi) ?? tooth),
    marks: [...rawMarks.values(), ...undoMarks],
  };
}

/** Photograph samples are evaluated in tooth-local coordinates, bounded independently of native record size.
 * Input registration maps EXIF-upright photo pixels to EXIF-upright portrait pixels. */
export async function fitFromPatientPhoto(
  plan: ViewPlan, file: Blob, source: PhotoFitSource, portraitFromImage: Matrix3 = IDENTITY_3, signal?: AbortSignal, jaw?: "upper" | "lower",
  /** What the retracted photograph was already read to show (`detectRetractedObservations`): it is not read again. */
  read?: RetractedObservations["landmarks"],
): Promise<ViewPlan> {
  signal?.throwIfAborted();
  if (!plan.photo || !plan.teeth.length) return plan;
  plan = clearPatientPhotoFit(plan, source, jaw);
  const imageFromPortrait = invertMatrix3(portraitFromImage);
  const image = new Image();
  const url = URL.createObjectURL(file);
  try {
    image.src = url;
    await image.decode();
    signal?.throwIfAborted();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = PATCH_SIZE;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return plan;
    const sourceObservations = source === "retracted" ? read ?? retractedImageObservations(image).landmarks : measureSmileRows(plan,image);
    const native = sourceObservations.filter(m => {
      return !jaw || measuredJaw(m.id)===jaw;
    }).map(m=>({...m,point:transformPoint2(portraitFromImage,m.point)}));
    const patchObservations = new Map<number, { readonly frame: ToothFrame; readonly edges: CrownEdges }>();
    for (const tooth of plan.teeth) {
      if (jaw && (tooth.fdi < 30 ? "upper" : "lower") !== jaw) continue;

      const frame = toothFrame(tooth.outline);
      if (!(frame.width > 0 && frame.length > 0)) continue;
      const inPhoto = (x: number, y: number) => transformPoint2(imageFromPortrait, patchPoint(frame, x, y));
      const p = inPhoto(0, 0), x = sub(inPhoto(PATCH_SIZE, 0), p), y = sub(inPhoto(0, PATCH_SIZE), p);
      // A three-pixel-wide projected tooth has insufficient source detail even after upsampling.
      if (Math.hypot(x.x, x.y) * CROWN_SIZE / PATCH_SIZE < 10 || Math.hypot(y.x, y.y) * CROWN_SIZE / PATCH_SIZE < 12) continue;
      const patchFromImage = invertMatrix3([
        x.x / PATCH_SIZE, y.x / PATCH_SIZE, p.x, x.y / PATCH_SIZE, y.y / PATCH_SIZE, p.y, 0, 0, 1,
      ]);
      ctx.resetTransform();
      ctx.clearRect(0, 0, PATCH_SIZE, PATCH_SIZE);
      ctx.setTransform(patchFromImage[0], patchFromImage[3], patchFromImage[1], patchFromImage[4], patchFromImage[2], patchFromImage[5]);
      ctx.drawImage(image, 0, 0);
      const edges = measureToothEdges(ctx.getImageData(0, 0, PATCH_SIZE, PATCH_SIZE).data, source === "retracted");
      if (!edges) continue;
      const center = ((edges.left ?? CROWN_MIN) + (edges.right ?? CROWN_MIN + CROWN_SIZE)) / 2;
      // Exclude the photographed lip itself: both sides of a measured portrait edge belong inside the opening.
      if (source === "portrait" && plan.mouthOpening.length >= 3 &&
          ![edges.incisal - 2, edges.incisal + 2].every(y => pointInPolygon(patchPoint(frame, center, y), plan.mouthOpening))) continue;
      patchObservations.set(tooth.fdi, { frame, edges });
    }
    if (!patchObservations.size && !native.length) return plan;
    // Where the patch fit found no edge, the incisal edge measured across the
    // whole smile still is one: bring the crown pair's edge to it, keeping
    // contralateral widths and lengths symmetric.
    const nativeEdge = new Map(source === "portrait" ? native.filter(m => /-fdi-\d+-incisal$/.test(m.id))
      .map(m => [Number(/-fdi-(\d+)-incisal$/.exec(m.id)![1]), m.point] as const) : []);
    const applied = applySymmetricPhotoEdges(plan, source, patchObservations, nativeEdge);
    // Native segmentation sees both jaws and can supply observed teeth outside the treatment selection.
    const measurements = new Map(applied.marks.map(m => [m.id, m]));
    for (const mark of native) measurements.set(mark.id, mark);
    return {
      ...plan,
      teeth: applied.teeth,
      landmarks: [
        ...(plan.landmarks ?? []),
        ...measurements.values(),
      ],
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** A single-tooth observation, in upright patient photo coordinates. Preserve the selected crown's outline and form. */
export function confirmToothEdges(plan: ViewPlan, fdi: number, points: readonly Point[]): ViewPlan | null {
  const tooth = plan.teeth.find(t => t.fdi === fdi);
  if (!plan.photo || !tooth || isEditLocked(tooth) || !inTreatmentScope(plan, fdi) || points.length !== 4) return null;
  if (points.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y) || p.x < 0 || p.y < 0 ||
      p.x > plan.photo!.widthPx || p.y > plan.photo!.heightPx)) return null;
  const [neck, edge, first, second] = points as readonly [Point, Point, Point, Point];
  const outline = mapCrownOutline(tooth.outline, outlineAnchors(tooth), [neck, edge, first, second]);
  if (!outline) return null;
  const prefix = `confirmed-photo-fdi-${fdi}-`;
  const landmarks = points.map((point, i) => ({ id: prefix + ["cervical", "incisal", "contact-1", "contact-2"][i], point, origin: "hand" as const }));
  return {
    ...plan,
    teeth: plan.teeth.map(t => t === tooth ? { ...tooth, origin: "hand", outline } : t),
    landmarks: [...(plan.landmarks ?? []).filter(m => !m.id.startsWith(prefix)), ...landmarks],
  };
}
