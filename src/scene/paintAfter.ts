/**
 * The "after" teeth on the photograph: each designed crown drawn in the photo's light (3D where it can be,
 * `crownRender.ts`, in 2D otherwise), the dark of the mouth behind the upper row, the designed gum between the
 * crowns, and the default shade the crowns open in. Called by `paintLayers` (`paint.ts`).
 */
import { inTreatmentScope } from "../core/view";
import { contiguousCrownRows } from "./archRows";
import { isShade, lchToSrgb, shadeLch, srgbToLch, stepNearestLightness, type Lch } from "../core/shade";
import { resolveFacialHorizon } from "../proportions";
import type { CrownFamily, Point, ToothDesign, ToothShade, ViewPlan } from "../core/view";
import { css, mixOklch, oklchToRgb, srgbToOklch, type Oklch } from "./colors";
import { renderCrowns3d, resolveCrownColors, resolveToothSurface } from "./crownRender";
import { add, curveThrough, mul, sampleCurve } from "./geometry";
import {
  degradeLikePhoto,
} from "./photoComposite";
import { NEUTRAL_LIGHTING, neutralizePhotoShade, type PhotoLighting } from "./photoLight";
import { papillaTipBetween } from "./papilla";

import { inDrawingOrder } from "./targets";
import { lighterThanOwn } from "./shadeStep";
import { toothClassOf, toothFrame, type ToothClass } from "./teeth2d";
import { RAMP, ramp } from "./ramps";
import { type Drawable, type Palette } from "./paint";
import { bezierPath, toothOutlinePath } from "./outlinePath";

export let crownLayer: HTMLCanvasElement | null = null;

export function sizedContext(canvas: HTMLCanvasElement, width: number, height: number): CanvasRenderingContext2D | null {
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context?.setTransform(1, 0, 0, 1, 0, 0);
  context?.clearRect(0, 0, width, height);
  return context;
}

/** How much darker and warmer each class is than the centrals (distance from the light, natural chroma). */
export const CLASS_DIM: Readonly<Record<ToothClass, number>> = {
  central: 0,
  lateral: 0.03,
  canine: 0.08,
  premolar1: 0.12,
  premolar2: 0.16,
  molar1: .20, molar2: .22,
};

export const ok = (l: number, c: number, h: number, a = 1): Oklch => ({ l, c, h, a });

export function mouthDarkCss(lighting: PhotoLighting, alpha = 1): string {
  const r = Math.round(lighting.mouthDark[0] * 255);
  const g = Math.round(lighting.mouthDark[1] * 255);
  const b = Math.round(lighting.mouthDark[2] * 255);
  return `rgb(${r} ${g} ${b} / ${alpha})`;
}

/**
 * Anatomical contact-point depth (as a fraction of crown length from the zenith)
 * between two neighbouring maxillary teeth: incisal third for incisors, middle
 * third for canines and premolars.
 */
export function contactDepthBetween(fdiA: number, fdiB: number): number {
  const a = fdiA % 10;
  const b = fdiB % 10;
  const maxIdx = Math.max(a, b);
  if (a === 1 && b === 1) return 0.82; // 11-21 incisal third
  if (maxIdx <= 2) return 0.76;        // 11-12, 21-22 incisal third
  if (maxIdx === 3) return 0.70;       // 12-13, 22-23 middle/incisal junction
  if (maxIdx === 4) return 0.64;       // 13-14, 23-24 middle third
  return 0.60;                         // 14-15, 24-25 middle third
}

export function archAxes(frames: readonly ReturnType<typeof toothFrame>[]): {
  readonly right: Point;
  readonly down: Point;
} {
  let ux = 0;
  let uy = 0;
  for (const f of frames) {
    ux += f.u.x;
    uy += f.u.y;
  }
  const uLen = Math.hypot(ux, uy) || 1;
  const down = { x: ux / uLen, y: uy / uLen };
  const right = { x: down.y, y: -down.x };
  return { right, down };
}

/**
 * Subtle contour overjet shadow behind designed crowns plus a recessed
 * designed-shade contact bridge strictly above the incisal embrasure (never
 * filling the V-embrasure and never leaking the patient's old tooth color).
 */
export function paintUpperOralBacking(
  g: CanvasRenderingContext2D,
  designed: readonly ToothDesign[],
  palette: Palette,
  mh: number,
  lighting: PhotoLighting,
  pxPerPhotoPx: number,
): void {
  const items = designed.map((t) => ({ tooth: t, frame: toothFrame(t.outline) }));
  if (items.length === 0) return;
  const { right } = archAxes(items.map((x) => x.frame));
  items.sort((a, b) =>
    (a.frame.zenith.x * right.x + a.frame.zenith.y * right.y)
    - (b.frame.zenith.x * right.x + b.frame.zenith.y * right.y),
  );

  // Subtle drop shadow directly from each tooth contour
  g.save();
  if ("filter" in g) g.filter = `blur(${Math.max(0.5, Math.min(2.6, mh * 0.028 * pxPerPhotoPx))}px)`;
  g.fillStyle = mouthDarkCss(lighting, lighting.hasToothSample ? 0.11 : 0.17);
  for (const { frame, tooth } of items) {
    g.save();
    g.translate(frame.u.x * frame.length * 0.02, frame.u.y * frame.length * 0.02);
    g.fill(toothOutlinePath(tooth));
    g.restore();
  }
  g.restore();

  // Recessed palatal contact fill strictly in the middle third above the incisal
  // V-embrasure, tinted to the designed crown shade (never the patient's old tooth).
  const white = Math.max(0.3, lighting.highlightCeiling) / 0.96;
  const [tr, tg, tb] = lighting.tint.map((t) => Math.max(0.75, Math.min(1.25, t ** (1 / 2.2)))) as [number, number, number];
  for (let i = 1; i < items.length; i++) {
    const a = items[i - 1]!;
    const b = items[i]!;
    const at = (f: typeof a.frame, t: number) => add(f.zenith, mul(f.u, f.length * t));
    const midA = at(a.frame, 0.55);
    const midB = at(b.frame, 0.55);
    const width = Math.min(a.frame.width, b.frame.width);
    const separation = (midB.x - midA.x) * right.x + (midB.y - midA.y) * right.y;
    const maxGap = a.tooth.origin === "hand" || b.tooth.origin === "hand" ? width * 0.08 : width * 0.14;
    if (separation - a.frame.vMax + b.frame.vMin > maxGap) continue;

    const contactDepth = contactDepthBetween(a.tooth.fdi, b.tooth.fdi);
    const bottomFrac = Math.max(0.45, contactDepth - 0.04);
    const topA = at(a.frame, 0.26);
    const topB = at(b.frame, 0.26);
    const botA = at(a.frame, bottomFrac);
    const botB = at(b.frame, bottomFrac);
    const shadeRgb = oklchToRgb(shadeEnamel(palette.enamel, a.tooth.shade));
    const scaleLum = lighting.hasToothSample
      ? Math.max(lighting.toothLum * 1.05, Math.min(lighting.highlightCeiling * 0.95, white * 0.90))
      : 0.90;
    const tone = (v: number) => {
      const r = Math.max(0, Math.min(255, Math.round(shadeRgb.r * scaleLum * tr * v)));
      const gr = Math.max(0, Math.min(255, Math.round(shadeRgb.g * scaleLum * tg * v)));
      const bl = Math.max(0, Math.min(255, Math.round(shadeRgb.b * scaleLum * tb * v)));
      return `rgb(${r} ${gr} ${bl})`;
    };
    const grad = g.createLinearGradient(topA.x, topA.y, botA.x, botA.y);
    grad.addColorStop(0, tone(0.78));
    grad.addColorStop(0.65, tone(0.86));
    grad.addColorStop(1, tone(0.76));
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(topA.x, topA.y);
    g.lineTo(topB.x, topB.y);
    g.lineTo(botB.x, botB.y);
    g.lineTo(botA.x, botA.y);
    g.closePath();
    g.fill();
  }
}

/**
 * The teeth as teeth, in photo coordinates (the caller set the transform).
 */
export function paintAfter(
  g: CanvasRenderingContext2D,
  plan: ViewPlan,
  palette: Palette,
  lighting: PhotoLighting = NEUTRAL_LIGHTING,
  pxPerPhotoPx = 1,
  exposedExtent?: readonly Point[],
  photo?: Drawable,
): void {
  const mouthCurve = curveThrough(plan.mouthOpening, true);
  const mouth = bezierPath(mouthCurve, true);
  const ring = exposedExtent ?? sampleCurve(mouthCurve, 8);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const q of ring) {
    minX = Math.min(minX, q.x);
    maxX = Math.max(maxX, q.x);
    minY = Math.min(minY, q.y);
    maxY = Math.max(maxY, q.y);
  }
  const mw = maxX - minX;
  const mh = maxY - minY;

  g.save();
  if (!exposedExtent) g.clip(mouth);

  const teeth = inDrawingOrder(plan.teeth);
  const designed = teeth.filter(tooth => tooth.state !== "kept" && inTreatmentScope(plan, tooth.fdi));

  // 1. Subtle overjet shadow + recessed middle-third contact fill (never in incisal embrasures)
  // Adjacent crowns of the same jaw share papillae. A sparse treatment scope
  // must leave the original photo between distant teeth and opposing jaws.
  if (!exposedExtent) {
    for (const row of contiguousCrownRows(designed)) {
      paintUpperOralBacking(g, row, palette, mh, lighting, pxPerPhotoPx);
      paintGum(g, row, mw, mh, lighting, pxPerPhotoPx);
    }
  }

  const fallbackFamily = plan.crownFamily ?? "ovoid";
  const roiPadX = Math.max(4, mw * 0.08);
  const roiPadY = Math.max(4, mh * 0.10);
  // Only what is on the screen is drawn (and a margin): zoomed in, the whole row at the render's size limit
  // came out coarser than the photo and was enlarged onto the screen, softer than the person's own teeth.
  // The margin is a few screen pixels (for the photo's blur at the edge), not a share of the mouth: that, times
  // the zoom, made the layer too large to be drawn at all beyond about 5× (the crowns vanished).
  const view = g.getTransform(), margin = 4 + 32 / Math.max(1e-6, view.a);
  const seen = view.a > 0 && view.d > 0 ? {
    minX: -view.e / view.a - margin, maxX: (g.canvas.width - view.e) / view.a + margin,
    minY: -view.f / view.d - margin, maxY: (g.canvas.height - view.f) / view.d + margin,
  } : null;
  const roiWanted = {
    minX: minX - roiPadX,
    minY: minY - roiPadY,
    maxX: maxX + roiPadX,
    maxY: maxY + roiPadY,
  };
  const roiDrawn = seen && seen.minX < roiWanted.maxX && seen.maxX > roiWanted.minX && seen.minY < roiWanted.maxY && seen.maxY > roiWanted.minY ? {
    minX: Math.max(roiWanted.minX, seen.minX), minY: Math.max(roiWanted.minY, seen.minY),
    maxX: Math.min(roiWanted.maxX, seen.maxX), maxY: Math.min(roiWanted.maxY, seen.maxY),
  } : roiWanted;
  const rendered3d = renderCrowns3d(
    designed.map((tooth) => {
      return {
        tooth,
        enamel: shadeEnamel(palette.enamel, tooth.shade),
        // With no shade chosen and the person's own teeth read, the design starts on the ladder's step whose lightness
        // is nearest their teeth made a little lighter (`lighterThanOwn`): the Colour window lights it, and the
        // lighter steps stay above it (the ladder is a ladder of lightness; their teeth's chroma, read with the light
        // divided out, is lower than any warm step's and would pull the choice to the bleached end).
        lch: tooth.shade || !ownTeethOf(lighting) ? shadeLch(tooth.shade) : rememberDefault(plan, stepNearestLightness(lighterThanOwn(ownTeethOf(lighting)!, lighting.ownTeeth, lighting.ownLowers).l).lch),
        surface: resolveToothSurface(tooth, fallbackFamily),
      };
    }),
    roiDrawn,
    pxPerPhotoPx,
    fallbackFamily,
    lighting,
    plan.headYawRad ?? 0,
    !!exposedExtent,
    !exposedExtent && plan.photo ? resolveFacialHorizon(plan.lines,
      plan.aestheticTargets?.horizonReference, plan.aestheticTargets?.cantOffsetDeg) : undefined,
    photo,
    exposedExtent ? undefined : plan.lines.find((line) => line.key === "smileCurve" && line.origin === "detected")?.points,
  );

  if (rendered3d) {
    // The crowns are drawn at the layer's own resolution and given the photo's losses there,
    // in linear light (degradeLikePhoto): its lens blur, its softer colour and its colour noise.
    const { roi } = rendered3d;
    const t = g.getTransform();
    const dx0 = Math.floor(t.a * roi.minX + t.e), dy0 = Math.floor(t.d * roi.minY + t.f);
    const dx1 = Math.ceil(t.a * roi.maxX + t.e), dy1 = Math.ceil(t.d * roi.maxY + t.f);
    const dw = dx1 - dx0, dh = dy1 - dy0;
    crownLayer ??= document.createElement("canvas");
    const cg = dw > 2 && dh > 2 && dw * dh < 16e6 ? sizedContext(crownLayer, dw, dh) : null;
    if (cg) {
      cg.imageSmoothingEnabled = true;
      cg.imageSmoothingQuality = "high";
      cg.drawImage(rendered3d.canvas, t.a * roi.minX + t.e - dx0, t.d * roi.minY + t.f - dy0, t.a * (roi.maxX - roi.minX), t.d * (roi.maxY - roi.minY));
      const img = cg.getImageData(0, 0, dw, dh);
      // The drawing is already soft by about half a layer pixel (it is supersampled and filtered), or by half
      // of its own pixel where it was drawn coarser than the layer and enlarged onto it.
      const renderPerPhotoPx = rendered3d.canvas.width / Math.max(1e-6, roi.maxX - roi.minX);
      const own = 0.5 * Math.max(1, pxPerPhotoPx / Math.max(1e-6, renderPerPhotoPx));
      const lens = lighting.blurPx * pxPerPhotoPx;
      const colour = Math.sqrt(Math.max(0, lighting.chromaBlurPx ** 2 - lighting.blurPx ** 2)) * pxPerPhotoPx;
      degradeLikePhoto(img.data, dw, dh, {
        lumaSigma: Math.sqrt(Math.max(0, lens * lens - own * own)),
        chromaSigma: colour,
        chromaNoise: lighting.chromaNoise,
        scale: pxPerPhotoPx,
        originX: t.e - dx0,
        originY: t.f - dy0,
      });
      cg.putImageData(img, 0, 0);
      g.save();
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.drawImage(crownLayer, dx0, dy0);
      g.restore();
    }
  } else {
    for (const tooth of designed) {
      paintTooth2d(g, tooth, shadeEnamel(palette.enamel, tooth.shade), lighting, fallbackFamily);
    }
  }

  if (exposedExtent) { g.restore(); return; }

  // Directional buccal corridor depth shading: keep subtle when real photo
  // illumination transfer already carries the portrait's side light falloff
  // so canines never get double/triple-darkened into olive-grey.
  g.globalCompositeOperation = "source-atop";
  const keyBias = Math.max(-0.5, Math.min(0.5, lighting.keyX));
  const corridorBase = lighting.hasToothSample ? 0.08 : 0.34;
  const leftCorridor = Math.max(0.05, Math.min(0.38, corridorBase + keyBias * (lighting.hasToothSample ? 0.06 : 0.16)));
  const rightCorridor = Math.max(0.05, Math.min(0.38, corridorBase - keyBias * (lighting.hasToothSample ? 0.06 : 0.16)));
  const corridor = g.createLinearGradient(minX, 0, maxX, 0);
  corridor.addColorStop(0, mouthDarkCss(lighting, leftCorridor));
  corridor.addColorStop(0.09, mouthDarkCss(lighting, leftCorridor * 0.36));
  corridor.addColorStop(0.19, mouthDarkCss(lighting, 0));
  corridor.addColorStop(0.81, mouthDarkCss(lighting, 0));
  corridor.addColorStop(0.91, mouthDarkCss(lighting, rightCorridor * 0.36));
  corridor.addColorStop(1, mouthDarkCss(lighting, rightCorridor));
  g.fillStyle = corridor;
  g.fillRect(minX - 2, minY - 2, mw + 4, mh + 4);

  // Subtle warm lower-lip bounce reflection along the lower border of the mouth
  const lipBounce = g.createLinearGradient(0, maxY - mh * 0.22, 0, maxY + 2);
  const bounceColor = ok(
    Math.min(0.76, lighting.gumLightness + 0.06),
    Math.min(0.11, lighting.gumChroma * 1.05),
    lighting.gumHue,
  );
  lipBounce.addColorStop(0, css(bounceColor, 0));
  lipBounce.addColorStop(0.6, css(bounceColor, 0.025));
  lipBounce.addColorStop(1, css(bounceColor, 0.075));
  g.fillStyle = lipBounce;
  g.fillRect(minX - 2, maxY - mh * 0.22, mw + 4, mh * 0.24 + 4);

  g.restore();
}

export function paintGum(
  g: CanvasRenderingContext2D,
  teeth: readonly ToothDesign[],
  mw: number,
  mh: number,
  lighting: PhotoLighting,
  pxPerPhotoPx: number,
): void {
  const items = teeth.map((t) => ({ tooth: t, frame: toothFrame(t.outline) }));
  if (items.length === 0) return;
  const { right, down } = archAxes(items.map((x) => x.frame));
  items.sort((a, b) =>
    (a.frame.zenith.x * right.x + a.frame.zenith.y * right.y)
    - (b.frame.zenith.x * right.x + b.frame.zenith.y * right.y),
  );

  const first = items[0]!.frame;
  const last = items[items.length - 1]!.frame;
  const avgL = items.reduce((s, x) => s + x.frame.length, 0) / items.length;
  const avgZenith = mul(
    items.reduce((acc, x) => add(acc, x.frame.zenith), { x: 0, y: 0 }),
    1 / items.length,
  );

  // Build scalloped cervical gingival margin with compact interdental papillae
  // strictly tucked into the cervical/middle third (never reaching into incisal embrasures).
  const marginPts: Point[] = [];
  const sulcusPts: Point[] = [];
  for (let i = 0; i < items.length; i++) {
    const cur = items[i]!;
    const f = cur.frame;
    const zPt = add(f.zenith, mul(f.u, f.length * 0.04));
    marginPts.push(zPt);
    sulcusPts.push(add(f.zenith, mul(f.u, f.length * 0.015)));

    const next = items[i + 1];
    if (next) {
      const nf = next.frame;
      const midZ = mul(add(f.zenith, nf.zenith), 0.5);
      const papillaTip = papillaTipBetween(cur, next, right, down, contactDepthBetween(cur.tooth.fdi, next.tooth.fdi));
      if (!papillaTip) continue;
      const leftShoulder = add(
        add(f.zenith, mul(f.v, f.width * 0.34)),
        mul(f.u, f.length * 0.22),
      );
      const rightShoulder = add(
        add(nf.zenith, mul(nf.v, -nf.width * 0.34)),
        mul(nf.u, nf.length * 0.22),
      );
      marginPts.push(leftShoulder, papillaTip, rightShoulder);
      sulcusPts.push(add(midZ, mul({ x: papillaTip.x - midZ.x, y: papillaTip.y - midZ.y }, 0.72)));
    }
  }

  // Compact cervical collar that feathers softly into the photograph's own gingiva
  // above the zeniths instead of painting an opaque pink wall across the upper mouth.
  const topReach = Math.min(mh * 0.75, avgL * 0.48);
  const sideReach = Math.min(mw * 0.14, first.width * 0.75);
  const leftOuter = add(first.zenith, mul(right, -sideReach));
  const rightOuter = add(last.zenith, mul(right, sideReach));
  const leftTop = add(leftOuter, mul(down, -topReach));
  const rightTop = add(rightOuter, mul(down, -topReach));
  const leftLow = add(leftOuter, mul(down, first.length * 0.38));
  const rightLow = add(rightOuter, mul(down, last.length * 0.38));

  const path = new Path2D();
  path.moveTo(leftTop.x, leftTop.y);
  path.lineTo(leftLow.x, leftLow.y);
  for (const { c1, c2, p3 } of curveThrough([leftLow, ...marginPts, rightLow], false)) {
    path.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, p3.x, p3.y);
  }
  path.lineTo(rightTop.x, rightTop.y);
  path.closePath();

  const lum = lighting.hasGumSample ? lighting.gumLightness : Math.max(0.32, lighting.gumLightness - 0.05);
  const chr = lighting.hasGumSample ? lighting.gumChroma : lighting.gumChroma * 0.82;
  const hue = lighting.gumHue;

  // Solid clean pink gingiva across the cervical collar & interdental papillae
  // so old yellow tooth necks never bleed through behind the new papillae.
  const gStart = add(avgZenith, mul(down, -topReach));
  const gEnd = add(avgZenith, mul(down, avgL * 0.56));
  const grad = g.createLinearGradient(gStart.x, gStart.y, gEnd.x, gEnd.y);
  grad.addColorStop(0, css(ok(Math.max(0.28, lum - 0.05), chr * 0.95, hue - 2), 0.72));
  grad.addColorStop(0.28, css(ok(Math.max(0.32, lum - 0.01), chr, hue), 0.96));
  grad.addColorStop(0.56, css(ok(Math.min(0.76, lum + 0.03), chr * 0.98, hue + 1), 1));
  grad.addColorStop(1, css(ok(Math.max(0.28, lum - 0.03), chr * 0.94, hue), 1));
  g.fillStyle = grad;
  g.fill(path);

  // Delicate gingival sulcus contour right along the free gingival margin
  const sulcusCurve = curveThrough(sulcusPts, false);
  g.save();
  const sulcusBlur = Math.max(0.35, Math.min(1.5, lighting.blurPx * pxPerPhotoPx * 0.65));
  if ("filter" in g) g.filter = `blur(${sulcusBlur.toFixed(2)}px)`;
  g.strokeStyle = css(ok(Math.max(0.22, lum - 0.16), chr * 0.85, hue - 4), 0.20);
  g.lineWidth = Math.max(0.55, avgL * 0.028);
  g.stroke(bezierPath(sulcusCurve, false));
  g.restore();
}

/**
 * The design's colour on a retracted photograph alone, until a shade is chosen: two steps of the shade ladder
 * lighter than the person's own enamel read under the crowns (each step L* +3.3, C* −2.4 and the hue towards
 * the lighter steps, `core/shade.ts`), not an absolute white: a design that is lighter than the person's teeth
 * on this photograph's own scale. Within the ladder's range (never lighter than Bleach 2, never more chromatic
 * than the person's own enamel).
 */
export let lastAloneDefault: { readonly url: string | undefined; readonly lch: Lch } | null = null;

/**
 * The person's own teeth as this photograph shows them, the light divided out: the enamel read under the crowns
 * (a retracted photograph laid with the design), else the teeth the light estimate sampled (a photograph designed
 * on directly). Null where neither was read: the design then starts on the ladder's default.
 */
export function ownTeethOf(lighting: PhotoLighting): Lch | null {
  if (lighting.ownEnamel) return lighting.ownEnamel;
  return lighting.hasToothSample ? srgbToLch(neutralizePhotoShade(lighting.toothRgb, lighting)) : null;
}

export function rememberDefault(plan: ViewPlan, lch: Lch): Lch {
  lastAloneDefault = { url: plan.photo?.url, lch };
  return lch;
}

/**
 * The colour a design on this photograph is drawn in while no shade is chosen, when it is not the ladder's
 * default (on a retracted photograph alone: two steps lighter than the person's own teeth, `lighterThanOwn`),
 * so that the Colour window shows that colour and no preset as chosen.
 */
export function drawnDefaultShade(alone: boolean, photoUrl: string | undefined): Lch | undefined {
  // A project on a retracted photograph alone has that one photograph: the last design drawn on one is this one
  // (the window's plan may carry the photograph under another address than the drawn one).
  void photoUrl;
  void alone;
  return lastAloneDefault ? lastAloneDefault.lch : undefined;
}

/** The designed enamel in the chosen shade (CIELAB LCh, `core/shade.ts`), as OKLCH for the canvas. */
export function shadeEnamel(_base: Oklch, shade: ToothShade | undefined): Oklch {
  const [r, g, b] = lchToSrgb(shadeLch(shade));
  return srgbToOklch(r, g, b);
}

/** Upgraded 2D analytical enamel fallback when WebGL2 is unavailable. */
export function paintTooth2d(
  g: CanvasRenderingContext2D,
  t: ToothDesign,
  enamel: Oklch,
  lighting: PhotoLighting,
  fallbackFamily: CrownFamily,
): void {
  const f = toothFrame(t.outline);
  const cls = toothClassOf(t.fdi);
  const path = toothOutlinePath(t);
  const surface = resolveToothSurface(t, fallbackFamily);
  const dim = CLASS_DIM[cls];
  // The 2D painter uses the same body colour for a chosen shade as the mesh painter.
  const chosen = isShade(t.shade) ? resolveCrownColors(shadeLch(t.shade), cls, lighting, t.shade).base : null;
  const targetL = lighting.hasToothSample
    ? Math.max(0.32, Math.min(0.95, Math.cbrt(Math.max(0.05, lighting.toothLum)) * 1.02))
    : Math.min(lighting.highlightCeiling, enamel.l * (0.90 + 0.10 * lighting.exposure));
  const exposed = { ...enamel, l: targetL };
  const base = chosen ? srgbToOklch(...chosen) : mixOklch(exposed, ok(Math.max(0.24, exposed.l - 0.16), exposed.c + 0.032, 80), dim);

  g.save();
  g.clip(path);
  const z = f.zenith;
  const reach = f.length + f.width;
  g.fillStyle = lighting.hasToothSample && !chosen
    ? `rgb(${Math.round(lighting.toothRgb[0] * 255)} ${Math.round(lighting.toothRgb[1] * 255)} ${Math.round(lighting.toothRgb[2] * 255)})`
    : css(base);
  g.fillRect(z.x - reach, z.y - reach, reach * 2, reach * 2.2);

  const neck = ok(Math.max(0.22, base.l - 0.12), base.c + 0.036, 78);
  const edge = ok(Math.max(0.24, base.l * 0.72), 0.025, 250);
  const halo = ok(Math.min(lighting.highlightCeiling, base.l + 0.035), base.c * 0.5, 92);
  const side = ok(Math.max(0.20, base.l - 0.14), base.c + 0.015, 68);
  const light = ok(Math.min(0.96, base.l + 0.06), 0, 0);
  g.save();
  g.transform(f.v.x, f.v.y, f.u.x, f.u.y, z.x, z.y);
  const pad = f.width * 0.1;

  const tAlpha = Math.max(0.12, Math.min(0.45, 0.22 + surface.translucency * 0.30));
  const along = ramp([
    [0, neck, 0.55],
    [0.34, neck, 0],
    [0.74, edge, 0],
    [0.91, edge, tAlpha],
    [0.96, halo, 0.28],
    [1, halo, 0.12],
  ]);
  if (along) g.drawImage(along, 0, 1, 1, RAMP - 2, f.vMin - pad, 0, f.width + 2 * pad, f.length);

  const specShift = Math.max(0.28, Math.min(0.72, 0.5 + lighting.keyX * 0.22));
  const lobeGlow = (0.06 + surface.gloss * 0.11) * (surface.highlightStrength ?? 1);
  const across = ramp([
    [0, side, 0.18],
    [0.14, side, 0.02],
    [Math.max(0.22, specShift - 0.14), light, 0],
    [specShift, light, lobeGlow],
    [Math.min(0.78, specShift + 0.14), light, 0],
    [0.86, side, 0.02],
    [1, side, 0.18],
  ]);
  if (across) {
    g.transform(0, 1, 1, 0, 0, 0);
    g.drawImage(across, 0, 1, 1, RAMP - 2, -pad, f.vMin, f.length + 2 * pad, f.width);
  }
  g.restore();
  g.restore();
}
