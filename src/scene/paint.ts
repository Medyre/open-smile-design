/**
 * The canvas half of the scene: the photo, sharp at any zoom and pixel ratio,
 * and the "after" picture — the designed teeth composited optically into the
 * patient's mouth opening with feathered inner-lip masking, preserved lower
 * dentition and gingiva, camera-matched softness and sensor grain.
 */
import { inTreatmentScope } from "../core/view";
import { contiguousCrownRows } from "./archRows";
import { quantiseLikePhoto, readJpegQuantisation, type JpegQuantisation } from "./jpegTables";
import type { Matrix3 } from "../core/frames";
import { paintWaxupLayer, type WaxupLayer } from "../waxup/projection";
import type { Point, ViewPlan } from "../core/view";
import type { Camera } from "./camera";
import { tokenOklch, type Oklch } from "./colors";
import { archDepthOf } from "./crownShape";
import { add, curveThrough, mul } from "./geometry";
import {
  addPhotoGrain,
  applyRetractedCervicalAdaptation,
  type CervicalToothSpan,
} from "./photoComposite";
import { estimatePhotoLighting, NEUTRAL_LIGHTING, portraitSheenShare, withGingivalReference, type EyeNeutralAnchors, type PhotoLighting } from "./photoLight";
import { crownBodiesForRetractedPhoto, crownsForRetractedPhoto, onPhotograph } from "./pairedDesign";

import { preservedToothAreas } from "./selective";
import { inDrawingOrder } from "./targets";
import { toothFrame } from "./teeth2d";
import { applyFeatheredMouthMask } from "./mouthMask";
import { bezierPath, toothOutlinePath } from "./outlinePath";
import { archAxes, contactDepthBetween, paintAfter, paintTooth2d, shadeEnamel } from "./paintAfter";
import { CROWN_HUE_MARGIN, closeRetractedContacts, coverOwnLowerTeeth, holdCrownHue, ownUpperEdge, photoHueOf, shadeRetractedEnds } from "./retractedPasses";

function eyeNeutralAnchors(plan: ViewPlan): EyeNeutralAnchors | undefined {
  const lm = plan.landmarks;
  const find = (id: string) => lm?.find((m) => m.id === id)?.point;
  let rightPupil = find("right-pupil");
  let leftPupil = find("left-pupil");
  if (!rightPupil || !leftPupil) {
    const eyes = plan.lines.find((line) => line.key === "interpupillary")?.points;
    if (eyes && eyes.length >= 2) {
      rightPupil = eyes[0]!.x <= eyes[eyes.length - 1]!.x ? eyes[0]! : eyes[eyes.length - 1]!;
      leftPupil = eyes[0]!.x <= eyes[eyes.length - 1]!.x ? eyes[eyes.length - 1]! : eyes[0]!;
    }
  }
  if (!rightPupil || !leftPupil) return undefined;
  const rightInnerCanthus = find("observed-portrait-right-inner-canthus");
  const leftInnerCanthus = find("observed-portrait-left-inner-canthus");
  return {
    rightPupil,
    leftPupil,
    ...(rightInnerCanthus ? { rightInnerCanthus } : {}),
    ...(leftInnerCanthus ? { leftInnerCanthus } : {}),
  };
}

export type Drawable = HTMLImageElement | HTMLCanvasElement | HTMLVideoElement | ImageBitmap;

export function estimateDesignPhotoLighting(
  image: Drawable | undefined,
  plan: ViewPlan,
  exposedExtent?: readonly Point[],
  /**
   * On a retracted photograph: the designed teeth, whose upper centrals and laterals are laid over the person's own
   * enamel. A design of lower teeth alone reads the same light as one with the upper front teeth in it would: under
   * the plan's own upper front teeth, which stand on the photograph's (kept as they are), and across them and its
   * crowns together; where the plan has none on the photograph, under its lower incisors.
   */
  exposedTeeth?: readonly { readonly fdi: number; readonly outline: readonly Point[] }[],
): PhotoLighting {
  const front = (teeth: readonly { readonly fdi: number; readonly outline: readonly Point[] }[]) =>
    teeth.filter((t) => t.fdi % 10 <= 2 && t.outline.length >= 3);
  let enamel = front(exposedTeeth ?? []).filter((t) => t.fdi < 30).map((t) => t.outline);
  if (exposedExtent && exposedTeeth?.length && !exposedTeeth.some((t) => t.fdi < 30)) {
    const own = onPhotograph(plan.photo, plan.teeth.filter((t) => t.fdi < 30 && t.fdi % 10 <= 3 && t.outline.length >= 3));
    enamel = front(own).map((t) => t.outline);
    if (enamel.length) exposedExtent = [...exposedExtent, ...own.flatMap((t) => t.outline)];
    else enamel = front(exposedTeeth).map((t) => t.outline);
  }
  // A designed canine takes the literature's colour step from the central (`restorationOptics.ts`, `CLASS_STEP`), as its
  // lateral does: nothing is read under the person's own canine.
  return exposedExtent
    ? estimatePhotoLighting(image, convexHullPoints(exposedExtent), undefined, enamel.length ? enamel : undefined,
      undefined, !!plan.exposedAlone)
    : withPortraitSheen(withGingivalReference(estimatePhotoLighting(image, plan.mouthOpening, eyeNeutralAnchors(plan)),
      plan.photo?.gingivalReference), image, plan);
}

/** On a portrait: the light's image on the drawn crowns as large as on the person's own centrals (`portraitSheenShare`). */
function withPortraitSheen(lighting: PhotoLighting, image: Drawable | undefined, plan: ViewPlan): PhotoLighting {
  if (!image || lighting === NEUTRAL_LIGHTING) return lighting;
  const centrals = plan.teeth.filter((t) => (t.fdi === 11 || t.fdi === 21) && t.outline.length >= 3).map((t) => t.outline);
  // Read once per image and place of the centrals (a paint is many frames).
  const key = centrals.map((o) => o.map((q) => `${q.x.toFixed(0)},${q.y.toFixed(0)}`).join(" ")).join("|");
  const known = sheenRead.get(image);
  const share = known?.key === key ? known.share : portraitSheenShare(image, centrals);
  if (known?.key !== key) sheenRead.set(image, { key, share });
  return share === null ? lighting : Object.freeze({ ...lighting, highlightShare: share });
}
const sheenRead = new WeakMap<object, { key: string; share: number | null }>();

/** The photo and its halvings, so a big photo shown small is filtered well. */
export type PhotoImage = {
  readonly w: number;
  readonly h: number;
  readonly levels: readonly Drawable[];
  /** The file's JPEG quantisation, when it is a JPEG: a drawn crown is given the same (`quantiseLikePhoto`). */
  readonly jpeg?: JpegQuantisation;
};

export async function loadPhoto(url: string, buildLevels = true): Promise<PhotoImage> {
  const img = new Image();
  img.decoding = "async";
  img.src = url;
  // The file's own bytes (a local blob or data URL), for its JPEG tables; nothing is fetched from elsewhere.
  const bytes = /^(blob:|data:)/.test(url) ? fetch(url).then((r) => r.arrayBuffer()).catch(() => null) : Promise.resolve(null);
  await img.decode();
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const raw = await bytes;
  const jpeg = raw ? readJpegQuantisation(new Uint8Array(raw)) ?? undefined : undefined;
  const levels: Drawable[] = [img];
  let src: Drawable = img;
  let lw = w;
  let lh = h;
  while (buildLevels && lw > 768 && lh > 768) {
    lw = Math.round(lw / 2);
    lh = Math.round(lh / 2);
    const c = document.createElement("canvas");
    c.width = lw;
    c.height = lh;
    const g = c.getContext("2d");
    if (!g) break;
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = "high";
    g.drawImage(src, 0, 0, lw, lh);
    levels.push(c);
    src = c;
  }
  return { w, h, levels, jpeg };
}

function widthOf(d: Drawable): number {
  if (d instanceof HTMLImageElement) return d.naturalWidth;
  if (d instanceof HTMLVideoElement) return d.videoWidth;
  return d.width;
}

/** The smallest level not smaller than the photo's size on the device. */
export function pickLevel(image: PhotoImage, devicePxPerPhotoPx: number): Drawable {
  const need = image.w * devicePxPerPhotoPx;
  let best = image.levels[0]!;
  for (const l of image.levels) if (widthOf(l) >= need) best = l;
  return best;
}

export type Palette = {
  readonly enamel: Oklch;
  readonly mouth: Oklch;
};

export function scenePalette(element: HTMLElement): Palette {
  const style = getComputedStyle(element);
  return {
    enamel: tokenOklch(style.getPropertyValue("--sd-tooth-fill"), { l: 0.96, c: 0.02, h: 95, a: 1 }),
    mouth: tokenOklch(style.getPropertyValue("--sd-photo-black"), { l: 0.09, c: 0.01, h: 334, a: 1 }),
  };
}

export type PaintInput = {
  readonly contourPreview?: boolean;
  readonly exposedDentition?: boolean;
  readonly ctx: CanvasRenderingContext2D;
  readonly layer: HTMLCanvasElement;
  readonly dpr: number;
  readonly view: { readonly w: number; readonly h: number };
  readonly cam: Camera;
  readonly image: PhotoImage | null;
  readonly plan: ViewPlan;
  readonly after: boolean;
  readonly split: number | null;
  readonly palette: Palette;
  readonly waxup?: { readonly layer: WaxupLayer; readonly outputFromUpright?: Matrix3 } | null;
  /** Layers switched off (`Display.hidden`). The gum's layer is off when the plan carries no gum line. */
  readonly hidden?: { readonly photo?: boolean; readonly teeth?: boolean };
};

/**
 * The scene in its layers: the photograph, the designed teeth over it (with the gum's adaptation, which needs the
 * photograph's own gum to be painted). With the photograph switched off, only what the design drew is kept: the
 * crowns, on the scene's own ground.
 */
export function paintScene(p: PaintInput): void {
  paintLayers(p);
  if (!p.hidden?.photo) return;
  const { ctx, dpr, cam, plan } = p;
  const W = Math.round(p.view.w * dpr), H = Math.round(p.view.h * dpr);
  const teeth = p.hidden.teeth || !(p.split !== null || p.after) ? []
    : p.exposedDentition || plan.exposed ? crownsForRetractedPhoto(plan)
    : plan.teeth.filter((tooth) => tooth.state !== "kept" && inTreatmentScope(plan, tooth.fdi));
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = "destination-in";
  const mask = new Path2D();
  const m = new DOMMatrix([dpr * cam.s, 0, 0, dpr * cam.s, dpr * cam.x, dpr * cam.y]);
  for (const tooth of teeth) mask.addPath(toothOutlinePath(tooth), m);
  ctx.fillStyle = "#fff";
  if (teeth.length) ctx.fill(mask);
  else ctx.clearRect(0, 0, W, H);
  ctx.restore();
}

function paintLayers(p: PaintInput): void {
  const { ctx, dpr, view, cam, image } = p;
  // A detail made from the portrait is viewed through the same lips. Keep
  // the projected crowns and their editable outlines, but use the portrait's
  // optical pass on the pixels of this photograph.
  const detail = p.plan.detailOpening;
  const plan = detail ? { ...p.plan, mouthOpening: detail, teeth: crownsForRetractedPhoto(p.plan) } : p.plan;
  const W = Math.round(view.w * dpr);
  const H = Math.round(view.h * dpr);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, W, H);
  if (!image) return;

  const level = pickLevel(image, cam.s * dpr);
  const k = image.w / widthOf(level);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.setTransform(dpr * cam.s * k, 0, 0, dpr * cam.s * k, dpr * cam.x, dpr * cam.y);
  ctx.drawImage(level, 0, 0);

  const showAfter = (p.split !== null || p.after) && !p.hidden?.teeth;
  if (!showAfter) return;
  if (!detail && (p.exposedDentition || plan.exposed)) {
    const teeth = crownsForRetractedPhoto(plan);
    if (!teeth.length) return;
    const extent = teeth.flatMap(t => t.outline);
    // Use the clean convex hull around all exposed teeth so point-in-polygon
    // lighting estimation samples real enamel, gingiva, and exposure instead of
    // failing on a self-intersecting multi-tooth vertex list.
    const lighting = estimateDesignPhotoLighting(image.levels[0], plan, extent, teeth);
    if (p.contourPreview) {
      ctx.save();
      ctx.setTransform(dpr * cam.s, 0, 0, dpr * cam.s, dpr * cam.x, dpr * cam.y);
      if (p.split !== null && plan.photo) {
        const x = p.split * plan.photo.widthPx;
        ctx.beginPath(); ctx.rect(x, 0, plan.photo.widthPx - x, plan.photo.heightPx); ctx.clip();
      }
      // A crown the photograph's edge cuts ends at the edge.
      if (plan.photo) { ctx.beginPath(); ctx.rect(0, 0, plan.photo.widthPx, plan.photo.heightPx); ctx.clip(); }
      const mask = new Path2D();
      for (const tooth of teeth) mask.addPath(toothOutlinePath(tooth));
      ctx.clip(mask);
      for (const tooth of inDrawingOrder(teeth)) paintTooth2d(ctx, tooth, shadeEnamel(p.palette.enamel, tooth.shade), lighting, plan.crownFamily ?? "ovoid");
      ctx.restore();
      return;
    }
    const layer = p.layer;
    if (layer.width !== W || layer.height !== H) {
      layer.width = W;
      layer.height = H;
    }
    const g = layer.getContext("2d", { willReadFrequently: true });
    if (!g) return;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, W, H);
    g.setTransform(dpr * cam.s, 0, 0, dpr * cam.s, dpr * cam.x, dpr * cam.y);
    // Painted as bodies that run under the gum, then cut to the crowns as they are seen.
    paintAfter(g, { ...plan, teeth: crownBodiesForRetractedPhoto(plan) }, p.palette, lighting, dpr * cam.s, extent, image.levels[0]);

    // Cleanly clip to the union of designed crown outlines (filled per tooth on
    // an offscreen mask so overlapping rotated canines/premolars never cancel
    // winding), then apply pixel-level cervical gingiva adaptation.
    const retMaskCanvas = document.createElement("canvas");
    retMaskCanvas.width = W;
    retMaskCanvas.height = H;
    const rmg = retMaskCanvas.getContext("2d");
    if (rmg) {
      rmg.setTransform(dpr * cam.s, 0, 0, dpr * cam.s, dpr * cam.x, dpr * cam.y);
      rmg.fillStyle = "#fff";
      // A crown the photograph's edge cuts ends at the edge: nothing is painted past the photograph.
      if (plan.photo) { rmg.beginPath(); rmg.rect(0, 0, plan.photo.widthPx, plan.photo.heightPx); rmg.clip(); }
      // A lower crown ends where the person's own upper teeth stand over it (`upperCover`): it is behind them.
      const behind = upperCoverPath(plan);
      const lower = behind ? teeth.filter((tooth) => tooth.fdi > 30) : [];
      for (const tooth of teeth) if (!behind || tooth.fdi < 30) rmg.fill(toothOutlinePath(tooth));
      if (behind && lower.length) {
        const lowerMask = document.createElement("canvas");
        lowerMask.width = W;
        lowerMask.height = H;
        const lg = lowerMask.getContext("2d");
        if (lg) {
          lg.setTransform(dpr * cam.s, 0, 0, dpr * cam.s, dpr * cam.x, dpr * cam.y);
          lg.fillStyle = "#fff";
          for (const tooth of lower) lg.fill(toothOutlinePath(tooth));
          lg.globalCompositeOperation = "destination-out";
          lg.fill(behind);
          rmg.save();
          rmg.setTransform(1, 0, 0, 1, 0, 0);
          rmg.drawImage(lowerMask, 0, 0);
          rmg.restore();
        }
      }
      g.save();
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = "destination-in";
      g.drawImage(retMaskCanvas, 0, 0);
      g.restore();
    }

    const scale = dpr * cam.s;
    const tx = dpr * cam.x;
    const ty = dpr * cam.y;
    let rMinX = Infinity, rMinY = Infinity, rMaxX = -Infinity, rMaxY = -Infinity;
    const spans: CervicalToothSpan[] = [];
    const shadows = new Map<number, Point[]>();
    for (const mark of plan.landmarks ?? []) {
      const match = /^observed-retracted-fdi-(\d+)-gingival-shadow-\d+$/.exec(mark.id);
      if (!match) continue;
      const fdi = Number(match[1]);
      const point = { x: mark.point.x * scale + tx, y: mark.point.y * scale + ty };
      const known = shadows.get(fdi);
      if (known) known.push(point);
      else shadows.set(fdi, [point]);
    }
    for (const tooth of teeth) {
      let tMinX = Infinity, tMinY = Infinity, tMaxX = -Infinity, tMaxY = -Infinity;
      for (const q of tooth.outline) {
        const px = q.x * scale + tx;
        const py = q.y * scale + ty;
        if (px < tMinX) tMinX = px;
        if (px > tMaxX) tMaxX = px;
        if (py < tMinY) tMinY = py;
        if (py > tMaxY) tMaxY = py;
      }
      if (tMinX < rMinX) rMinX = tMinX;
      if (tMinY < rMinY) rMinY = tMinY;
      if (tMaxX > rMaxX) rMaxX = tMaxX;
      if (tMaxY > rMaxY) rMaxY = tMaxY;
      spans.push({
        x0: tMinX,
        x1: tMaxX,
        y0: tMinY,
        y1: tMaxY,
        upper: tooth.fdi < 30,
        shadow: shadows.get(tooth.fdi),
        ...(tooth.fdi % 10 >= 4 ? { carry: false } : {}),
      });
    }
    const pad = Math.max(12, Math.ceil(8 * scale));
    // Up to the gum line read over the row as well: the designed gum over an old neck reaches up to it, and a region
    // that ended below it cut that gum flat — a pale block with a straight top in the gum over a canine (no pasted
    // piece with a sharp edge).
    let gumTop = rMinY;
    for (const q of plan.gumLine ?? []) {
      const px = q.x * scale + tx, py = q.y * scale + ty;
      if (px >= rMinX - pad && px <= rMaxX + pad && py < gumTop) gumTop = py;
    }
    const rx0 = Math.max(0, Math.floor(rMinX) - pad);
    // And above that the strip of gum the designed gum is woven from (`carryGumDown`, a third of a crown's length over
    // its top): cut by the window's top, the weaving repeated its first row and drew flat squares in the gum.
    const ry0 = Math.max(0, Math.floor(Math.min(rMinY - 0.25 * (rMaxY - rMinY), Math.max(gumTop, rMinY - 0.6 * (rMaxY - rMinY))) - 0.35 * (rMaxY - rMinY)) - pad);
    const rx1 = Math.min(W, Math.ceil(rMaxX) + pad);
    const ry1 = Math.min(H, Math.ceil(rMaxY) + pad);
    const rw = rx1 - rx0;
    const rh = ry1 - ry0;
    if (rw > 12 && rh > 12) {
      const origImg = ctx.getImageData(rx0, ry0, rw, rh).data;
      const layerImg = g.getImageData(rx0, ry0, rw, rh);
      const localSpans: CervicalToothSpan[] = spans.map((sp) => ({
        x0: sp.x0 - rx0,
        x1: sp.x1 - rx0,
        y0: sp.y0 - ry0,
        y1: sp.y1 - ry0,
        upper: sp.upper,
        shadow: sp.shadow?.map((point) => ({ x: point.x - rx0, y: point.y - ry0 })),
      }));
      // The light and relief of the old teeth are carried onto the crowns only where the crowns stand on them
      // (a retracted photograph alone, designed on its own teeth). Beside a portrait the design comes from the
      // portrait and lies over the old teeth only roughly: their darker parts came out as grey ovals in the
      // middle of laterals and canines, and a grey band at the centrals' edges.
      applyRetractedCervicalAdaptation(origImg, layerImg.data, rw, rh, localSpans,
        lighting.hasToothSample && plan.exposedAlone ? lighting.toothRgb : undefined, scale);
      const behindCanines = teeth.filter((tooth) => tooth.fdi % 10 >= 4);
      if (lighting.hasToothSample && rmg && behindCanines.length) {
        // Only the teeth behind the canines go into the corridor's shade: a canine is darker than an incisor by its own colour, not by the light.
        const reach = document.createElement("canvas");
        reach.width = rw;
        reach.height = rh;
        const reachG = reach.getContext("2d");
        if (reachG) {
          reachG.setTransform(scale, 0, 0, scale, tx - rx0, ty - ry0);
          reachG.fillStyle = "#fff";
          for (const tooth of behindCanines) reachG.fill(toothOutlinePath(tooth));
          // A tooth behind the canine passes behind it: where the canine (or any tooth in front of the
          // corridor) covers it, what is seen is that tooth, and it keeps its own light. Shaded there by the
          // premolar's column, the canine showed a straight dark cut down its distal side.
          reachG.globalCompositeOperation = "destination-out";
          for (const tooth of teeth) if (tooth.fdi % 10 < 4) reachG.fill(toothOutlinePath(tooth));
          reachG.globalCompositeOperation = "source-over";
          // The depth of each column's frontmost designed tooth that the arch placed (`archDepthOf`).
          const depth = new Float32Array(rw).fill(NaN);
          for (const tooth of teeth) {
            const d = archDepthOf(tooth);
            if (d === null || tooth.fdi > 30) continue;
            const xs = tooth.outline.map((q) => q.x * scale + tx - rx0);
            for (let x = Math.max(0, Math.floor(Math.min(...xs))); x <= Math.min(rw - 1, Math.ceil(Math.max(...xs))); x++) {
              if (!(depth[x]! <= d)) depth[x] = d;
            }
          }
          // The depth steps where one tooth's columns end and the next one's begin, and a shade laid by
          // column would step there too, in a straight line down a rounded crown: it is eased over about a
          // quarter of a premolar's width.
          const widths = behindCanines.map((tooth) => { const xs = tooth.outline.map((q) => q.x * scale); return Math.max(...xs) - Math.min(...xs); }).sort((a, b) => a - b);
          const ease = Math.max(2, Math.round(0.25 * widths[widths.length >> 1]!));
          const eased = new Float32Array(rw).fill(NaN);
          for (let x = 0; x < rw; x++) {
            if (Number.isNaN(depth[x]!)) continue;
            let sum = 0, n = 0;
            for (let k = Math.max(0, x - ease); k <= Math.min(rw - 1, x + ease); k++) if (!Number.isNaN(depth[k]!)) { sum += depth[k]!; n++; }
            eased[x] = sum / n;
          }
          shadeRetractedEnds(origImg, layerImg.data, rmg.getImageData(rx0, ry0, rw, rh).data,
            reachG.getImageData(0, 0, rw, rh).data, rw, rh, lighting, eased);
        }
      }
      // The crowns are never redder than the person's own teeth in this photograph's light (`holdCrownHue`).
      if (lighting.hasToothSample && rmg) holdCrownHue(layerImg.data, rmg.getImageData(rx0, ry0, rw, rh).data, rw, rh, photoHueOf(lighting.toothRgb) - CROWN_HUE_MARGIN);
      // Nothing is filled from the mouth's background (no third party's method). The design covers the old teeth with
      // its own geometry: crowns laid over them, the designed gum (the papillae between them, the margins) where the gum
      // layer brings it, and in the embrasures under the contacts the old enamel's own pixels darkened to the mouth's
      // shade (`shadeEmbrasures`). What still shows beyond them is left as the photograph has it.
      // Last of the crown passes: the slit is the crowns' edges as they finally are (shaded into the corridor,
      // adapted at the neck); filled earlier, it kept their earlier colour and stood out as a pale block.
      closeRetractedContacts(layerImg.data, origImg, teeth, plan.gumLine, rw, rh, scale, tx - rx0, ty - ry0, ownUpperEdge(plan.landmarks));
      addPhotoGrain(layerImg.data, rw, rh, lighting.noiseSigma, scale, tx - rx0, ty - ry0);
      if (image.jpeg) quantiseLikePhoto(layerImg.data, origImg, rw, rh, image.jpeg, scale, tx - rx0, ty - ry0);
      g.putImageData(layerImg, rx0, ry0);
    }
    // The person's own lower teeth round the designed lower crowns (`coverOwnLowerTeeth`), in a window of its own:
    // the lower crowns, and under their necks the strip of the lower gum that is continued over an old neck.
    const lowerTeeth = plan.lowerGum ? teeth.filter((tooth) => tooth.fdi > 30) : [];
    if (plan.lowerGum && lowerTeeth.length >= 2) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const tooth of lowerTeeth) for (const q of tooth.outline) {
        const px = q.x * scale + tx, py = q.y * scale + ty;
        if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py;
      }
      let gumBottom = y1;
      for (const q of plan.lowerGum) {
        const px = q.x * scale + tx, py = q.y * scale + ty;
        if (px >= x0 - pad && px <= x1 + pad && py > gumBottom) gumBottom = py;
      }
      const length = y1 - y0;
      const wx0 = Math.max(0, Math.floor(x0) - pad), wx1 = Math.min(W, Math.ceil(x1) + pad);
      const wy0 = Math.max(0, Math.floor(y0) - pad);
      const wy1 = Math.min(H, Math.ceil(Math.max(y1 + 0.25 * length, Math.min(gumBottom, y1 + 0.6 * length)) + 0.35 * length) + pad);
      const ww = wx1 - wx0, wh = wy1 - wy0;
      if (ww > 12 && wh > 12) {
        const orig = ctx.getImageData(wx0, wy0, ww, wh).data;
        const layer = g.getImageData(wx0, wy0, ww, wh);
        // What stays whatever is laid: the upper crowns, and all that stands behind the upper teeth's edge.
        const keepCanvas = document.createElement("canvas");
        keepCanvas.width = ww; keepCanvas.height = wh;
        const kg = keepCanvas.getContext("2d");
        let keep: Uint8Array | undefined;
        if (kg) {
          kg.setTransform(scale, 0, 0, scale, tx - wx0, ty - wy0);
          kg.fillStyle = "#fff";
          for (const tooth of teeth) if (tooth.fdi < 30) kg.fill(toothOutlinePath(tooth));
          const behind = upperCoverPath(plan);
          if (behind) kg.fill(behind);
          const k = kg.getImageData(0, 0, ww, wh).data;
          keep = new Uint8Array(ww * wh);
          for (let i = 0; i < ww * wh; i++) if (k[4 * i + 3]! > 0) keep[i] = 1;
        }
        coverOwnLowerTeeth(layer.data, orig, lowerTeeth, plan.lowerGum, plan.lowerEdge, ww, wh, scale, tx - wx0, ty - wy0, keep);
        g.putImageData(layer, wx0, wy0);
      }
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.save();
    if (p.split !== null && plan.photo) {
      const sx = (cam.x + p.split * plan.photo.widthPx * cam.s) * dpr;
      ctx.beginPath();
      ctx.rect(sx, 0, W - sx, H);
      ctx.clip();
    }
    ctx.drawImage(layer, 0, 0);
    ctx.restore();
    return;
  }
  if (plan.mouthOpening.length < 3) return;

  if (p.waxup !== undefined) {
    if (!p.waxup) return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (p.split !== null && plan.photo) {
      const left = (cam.x + p.split * plan.photo.widthPx * cam.s) * dpr;
      ctx.beginPath();
      ctx.rect(left, 0, W - left, H);
      ctx.clip();
    }
    ctx.setTransform(dpr * cam.s, 0, 0, dpr * cam.s, dpr * cam.x, dpr * cam.y);
    paintWaxupLayer(ctx, p.waxup.layer, plan.mouthOpening, p.waxup.outputFromUpright);
    ctx.restore();
    return;
  }
  if (!plan.teeth.some((tooth) => tooth.state !== "kept")) return;

  // The live outline edit uses the same projected contours with the lightweight
  // enamel shader. On release the normal optical render and lip matte run once.
  if (p.contourPreview) {
    const lighting = estimateDesignPhotoLighting(image.levels[0], plan);
    ctx.save();
    ctx.setTransform(dpr * cam.s, 0, 0, dpr * cam.s, dpr * cam.x, dpr * cam.y);
    if (p.split !== null && plan.photo) {
      const x = p.split * plan.photo.widthPx;
      ctx.beginPath();
      ctx.rect(x, 0, plan.photo.widthPx - x, plan.photo.heightPx);
      ctx.clip();
    }
    ctx.clip(bezierPath(curveThrough(plan.mouthOpening, true), true));
    for (const tooth of inDrawingOrder(plan.teeth)) {
      if (tooth.state !== "kept" && inTreatmentScope(plan, tooth.fdi)) {
        paintTooth2d(ctx, tooth, shadeEnamel(p.palette.enamel, tooth.shade), lighting, plan.crownFamily ?? "ovoid");
      }
    }
    ctx.restore();
    return;
  }

  const layer = p.layer;
  if (layer.width !== W || layer.height !== H) {
    layer.width = W;
    layer.height = H;
  }
  const g = layer.getContext("2d", { willReadFrequently: true });
  if (!g) return;
  // A close-up still uses its own measured shade. The aperture controls
  // visibility only, not the colour reference.
  const lighting = detail
    ? estimateDesignPhotoLighting(image.levels[0], plan, plan.teeth.flatMap(t => t.outline), plan.teeth)
    : estimateDesignPhotoLighting(image.levels[0], plan);
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, W, H);
  g.setTransform(dpr * cam.s, 0, 0, dpr * cam.s, dpr * cam.x, dpr * cam.y);
  paintAfter(g, plan, p.palette, lighting, dpr * cam.s, undefined, image.levels[0]);

  // Softly feather the inner-lip matte so the simulation blends optically under
  // the wet inner lip margin with zero harsh vector cutout seam.
  applyFeatheredMouthMask(g, ctx, plan, cam, dpr, W, H, lighting, image.jpeg);

  // Keep the simulation strictly inside the chosen treatment scope while preserving
  // the scalloped pink papillae and recessed contact bridges *between* adjacent
  // treated crowns (never touching kept/untreated teeth or distant gaps).
  // Draw each polygon separately onto an offscreen mask canvas so opposite
  // crown windings (Q1 clockwise vs Q2 counter-clockwise) never cancel out.
  if (plan.treatmentFdis) {
    const designed = plan.teeth.filter(
      (tooth) => tooth.state !== "kept" && inTreatmentScope(plan, tooth.fdi),
    );
    maskCanvas ??= document.createElement("canvas");
    if (maskCanvas.width !== W || maskCanvas.height !== H) {
      maskCanvas.width = W;
      maskCanvas.height = H;
    }
    const m = maskCanvas.getContext("2d");
    if (m) {
      const maskScale = dpr * cam.s;
      const maskFeather = Math.max(0.65, Math.min(1.45, lighting.blurPx * maskScale * 0.42));
      m.setTransform(1, 0, 0, 1, 0, 0);
      m.clearRect(0, 0, W, H);
      m.save();
      if ("filter" in m) m.filter = `blur(${maskFeather.toFixed(2)}px)`;
      m.setTransform(maskScale, 0, 0, maskScale, dpr * cam.x, dpr * cam.y);
      m.fillStyle = "#fff";
      m.strokeStyle = "#fff";
      m.lineJoin = "round";
      m.lineCap = "round";
      // Softly pad by ~0.8 px in screen space before blurring so destination-in
      // preserves the 3D crowns' optically blurred contours and overjet shadow
      // without scissor-chopping crown edges, while leaving untreated teeth untouched.
      m.lineWidth = Math.min(2.2, maskFeather * 1.1) / Math.max(0.25, maskScale);
      for (const tooth of designed) {
        const outline = toothOutlinePath(tooth);
        m.fill(outline);
        m.stroke(outline);
      }
      for (const row of contiguousCrownRows(designed)) {
        const items = row.map((tooth) => ({ tooth, frame: toothFrame(tooth.outline) }));
        if (!items.length) continue;
        const { right } = archAxes(items.map((x) => x.frame));
        items.sort(
          (a, b) =>
            (a.frame.zenith.x * right.x + a.frame.zenith.y * right.y) -
            (b.frame.zenith.x * right.x + b.frame.zenith.y * right.y),
        );
        // Apical gingival collar strictly over each treated tooth (hides old yellow necks up to lip)
        for (const { frame } of items) {
          const halfW = frame.width * 0.46;
          const ap = frame.length * 0.50;
          const p0 = add(add(frame.zenith, mul(frame.v, -halfW)), mul(frame.u, -ap));
          const p1 = add(add(frame.zenith, mul(frame.v, halfW)), mul(frame.u, -ap));
          const p2 = add(add(frame.zenith, mul(frame.v, halfW)), mul(frame.u, frame.length * 0.32));
          const p3 = add(add(frame.zenith, mul(frame.v, -halfW)), mul(frame.u, frame.length * 0.32));
          m.beginPath();
          m.moveTo(p0.x, p0.y);
          m.lineTo(p1.x, p1.y);
          m.lineTo(p2.x, p2.y);
          m.lineTo(p3.x, p3.y);
          m.closePath();
          m.fill();
        }
        // Interdental papilla & contact bridge strictly between adjacent treated crowns
        for (let i = 1; i < items.length; i++) {
          const a = items[i - 1]!;
          const b = items[i]!;
          const contactDepth = contactDepthBetween(a.tooth.fdi, b.tooth.fdi);
          const botFrac = Math.max(0.45, contactDepth - 0.04);
          const apA = a.frame.length * 0.50;
          const apB = b.frame.length * 0.50;
          const topA = add(a.frame.zenith, mul(a.frame.u, -apA));
          const topB = add(b.frame.zenith, mul(b.frame.u, -apB));
          const botB = add(b.frame.zenith, mul(b.frame.u, b.frame.length * botFrac));
          const botA = add(a.frame.zenith, mul(a.frame.u, a.frame.length * botFrac));
          m.beginPath();
          m.moveTo(topA.x, topA.y);
          m.lineTo(topB.x, topB.y);
          m.lineTo(botB.x, botB.y);
          m.lineTo(botA.x, botA.y);
          m.closePath();
          m.fill();
        }
      }
      m.restore();
      g.save();
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalCompositeOperation = "destination-in";
      g.drawImage(maskCanvas, 0, 0);
      g.restore();
    }
  }
  const preserved = plan.treatmentFdis ? [] : preservedToothAreas(plan);
  if (preserved.length > 0) {
    g.save();
    g.setTransform(dpr * cam.s, 0, 0, dpr * cam.s, dpr * cam.x, dpr * cam.y);
    g.globalCompositeOperation = "destination-out";
    g.fillStyle = "#000";
    for (const [first, ...rest] of preserved) {
      if (!first) continue;
      g.beginPath();
      g.moveTo(first.x, first.y);
      for (const point of rest) g.lineTo(point.x, point.y);
      g.closePath();
      g.fill();
    }
    g.restore();
  }

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.save();
  if (p.split !== null && plan.photo) {
    const sx = (cam.x + p.split * plan.photo.widthPx * cam.s) * dpr;
    ctx.beginPath();
    ctx.rect(sx, 0, W - sx, H);
    ctx.clip();
  }
  ctx.drawImage(layer, 0, 0);
  ctx.restore();
}

let maskCanvas: HTMLCanvasElement | null = null;
/**
 * What the person's own upper teeth hide of the lower row on a retracted photograph: everything above their edge
 * (`ViewPlan.upperCover`, one line across the photograph), in the photograph's pixels. Null where no such edge was
 * read (an open mouth).
 */
export function upperCoverPath(plan: Pick<ViewPlan, "upperCover">): Path2D | null {
  const line = plan.upperCover;
  if (!line || line.length < 2) return null;
  const path = new Path2D();
  path.moveTo(line[0]!.x, -1e6);
  for (const p of line) path.lineTo(p.x, p.y);
  path.lineTo(line[line.length - 1]!.x, -1e6);
  path.closePath();
  return path;
}

/** Andrew's monotone chain 2D convex hull for clean exposed-dentition lighting sampling. */
function convexHullPoints(points: readonly Point[]): Point[] {
  if (points.length <= 3) return [...points];
  const sorted = [...points].sort((a, b) => (a.x !== b.x ? a.x - b.x : a.y - b.y));
  const cross2 = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Point[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross2(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Point[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i]!;
    while (upper.length >= 2 && cross2(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}
