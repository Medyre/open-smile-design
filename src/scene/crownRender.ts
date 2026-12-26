/**
 * Offscreen WebGL2 3D enamel renderer for the portrait "after" simulation and
 * dark-studio library gallery thumbnails.
 *
 * Renders both built-in clean-room 3D crowns and imported user 3D crowns
 * directly in the mouth ROI with true 3D arch+head yaw vertex rotation. The
 * colour of each pixel is the tooth as layers (`restorationOptics.ts`): labial
 * enamel of its measured thickness by height over a dentin core whose colour
 * is solved from the chosen shade, over lingual enamel, over what the photo
 * shows behind the teeth; the core ends where the crown's thickness along the
 * line of sight (measured on the whole crown) no longer holds it, in three
 * mamelons. On top lies a wet film's Fresnel reflection, its peak held to the
 * photo's own highlights, and the portrait's dynamic range (black floor and
 * highlight ceiling).
 *
 * Falls back cleanly (returns null) if WebGL2 is unavailable.
 */
import { lchToSrgb, shadeLch, type Lch } from "../core/shade";
import type { CrownFamily, Point, ToothDesign, ToothShade } from "../core/view";
import {
  archTurnDeg,
  defaultLineAngleTaper,
  opticsOf,
  readSurfaceCharacter,
  type SurfaceCharacter,
} from "../teeth";
import { oklchToRgb, type Oklch } from "./colors";
import { type PhotoLighting } from "./photoLight";
import {
  bodyExposure,
  DENTIN_S,
  ENAMEL_K,
  ENAMEL_S,
  enamelProfile,
  enamelSubstrate,
  mouthBackdrop,
  shadeReflectance,
  solveDentin,
} from "./restorationOptics";
import { srgbToLch } from "../core/shade";
import { portraitCentralProjection } from "./portraitCentralProjection";
import { mesialSign, toothClassOf, toothFrame, type ToothClass } from "./teeth2d";
import { archTorqueDeg } from "./crownShape";
import { type PackedMesh, getOrPackCachedMesh, resolveMeshForTooth, rotatedBoundsX } from "./crownMesh";
import { FRAG_SRC, VERT_SRC } from "./crownShader";
import { characterSeedOf, crackLayout, crackUniforms } from "./crownCharacter";
import { CLASS_LOOK_VEC4S, packedClassLook } from "./classLook";
import { inDrawingOrder } from "./targets";

export type RenderRoi = {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
};

export type RenderedCrowns3d = {
  readonly canvas: HTMLCanvasElement;
  readonly roi: RenderRoi;
};

export type GlRenderer = {
  readonly canvas: HTMLCanvasElement;
  readonly gl: WebGL2RenderingContext;
  readonly program: WebGLProgram;
  readonly uniforms: Readonly<Record<string, WebGLUniformLocation | null>>;
  readonly cache: Map<string, PackedMesh>;
  /** The photo's own teeth under the design (veneer mode); a grey pixel until one is asked for. */
  readonly substrate: WebGLTexture | null;
  substrateKey: string;
  /** What lies behind the teeth in the photo (`mouthBackdrop`), on texture unit 1. */
  readonly backdrop: WebGLTexture | null;
  backdropKey: string;
  lost: boolean;
};

const MAX_SURFACE_PX = 1400;
/** Slight arch depth offset (0 = centrals closest to camera, increasing distally). */
const CLASS_ARCH_DEPTH: Readonly<Record<ToothClass, number>> = {
  central: 0.0,
  lateral: 0.09,
  canine: 0.18,
  premolar1: 0.32,
  premolar2: 0.46,
  molar1: .58, molar2: .70,
};

/** The class's place along the row, central to molar (the canine and the teeth behind it from 2). */
const CLASS_CODE: Readonly<Record<ToothClass, number>> = {
  central: 0, lateral: 1, canine: 2, premolar1: 3, premolar2: 3.5, molar1: 4, molar2: 4,
};

let renderer: GlRenderer | null | undefined;

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    // The flat 2D enamel is drawn instead; say why, once, for whoever looks at the console.
    console.warn("Crown shader did not compile:", gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

export function getRenderer(): GlRenderer | null {
  if (renderer === null) return null;
  if (renderer && !renderer.lost && !renderer.gl.isContextLost()) return renderer;
  if (typeof document === "undefined") {
    renderer = null;
    return null;
  }

  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2", {
      alpha: true,
      antialias: true,
      depth: true,
      premultipliedAlpha: true,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    });
    if (!gl) {
      renderer = null;
      return null;
    }

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      renderer = null;
      return null;
    }

    const program = gl.createProgram();
    if (!program) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      renderer = null;
      return null;
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      renderer = null;
      return null;
    }

    const names = [
      "uZenith", "uAxisV", "uAxisU", "uMidXZ", "uRotBoundsX", "uBoundsY", "uFrameV",
      "uFrameLen", "uDepthScale", "uArchDepth", "uPadScale", "uIncisalCorrection", "uRoi", "uYawRad", "uTorqueRad",
      "uBaseColor", "uLightTint", "uMouthDark",
      "uExposure", "uHighlightCeiling", "uBlackFloor", "uKeyX",
      "uLobeRelief", "uMicroTexture", "uTranslucency", "uLineAngleWidth", "uLineAngleTaper", "uLineAngleSharpness", "uFaceTurn", "uGloss", "uHighlightStrength",
      "uIsUserMesh", "uPhotoMatched", "uExposedDentition", "uTargetLum", "uGumColor", ...Array.from({ length: CLASS_LOOK_VEC4S }, (_, i) => `uLook${i}`), "uToothSeed", "uToothMirror", "uHang",
      "uWhite", "uVeneer", "uSubstrate", "uSpecularHeadroom", "uVeneerReference",
      "uEnamelS", "uEnamelK", "uDentinInf", "uDentinS", "uEnamelProfile", "uCrownLengthMm", "uLingualScale", "uMamelonMm",
      "uTranslucencyZone", "uCervicalChroma", "uCervical", "uIncisal", "uOpal", "uHalo", "uCharacter", "uCrackTint", "uCharacterSeed", "uCrackA", "uCrackB",
      "uBackdrop", "uHasBackdrop", "uShadeColour", "uNeckLight", "uEdgeLight", "uNeckChroma", "uShadeChosen", "uNeckHue", "uHighlightShare", "uFlashProfile",
    ];
    const uniforms: Record<string, WebGLUniformLocation | null> = {};
    for (const name of names) uniforms[name] = gl.getUniformLocation(program, name);

    const substrate = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, substrate);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([200, 200, 200, 255]));
    for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, name, value);

    const backdrop = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, backdrop);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([40, 30, 30, 255]));
    for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, name, value);

    const state: GlRenderer = {
      canvas,
      gl,
      program,
      uniforms,
      cache: new Map(),
      substrate,
      substrateKey: "",
      backdrop,
      backdropKey: "",
      lost: false,
    };
    canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      state.lost = true;
      state.cache.clear();
    });
    renderer = state;
    return state;
  } catch {
    renderer = null;
    return null;
  }
}

/** Anything a 2D canvas can draw: the photograph the design stands in. */
export type SubstrateSource = HTMLImageElement | HTMLCanvasElement | HTMLVideoElement | ImageBitmap;

const substrateOwner = new WeakMap<GlRenderer, SubstrateSource>();
let substrateCanvas: HTMLCanvasElement | null = null;

function readSubstrate(photo: SubstrateSource, roi: RenderRoi, lighting: PhotoLighting): { width: number; height: number; data: Uint8Array } | null {
  const roiW = roi.maxX - roi.minX, roiH = roi.maxY - roi.minY;
  const width = 192, height = Math.max(16, Math.min(192, Math.round((192 * roiH) / roiW)));
  substrateCanvas ??= document.createElement("canvas");
  if (substrateCanvas.width !== width || substrateCanvas.height !== height) { substrateCanvas.width = width; substrateCanvas.height = height; }
  const ctx = substrateCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  try {
    ctx.clearRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.setTransform(width / roiW, 0, 0, height / roiH, (-roi.minX * width) / roiW, (-roi.minY * height) / roiH);
    ctx.drawImage(photo, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    return { width, height, data: enamelSubstrate(ctx.getImageData(0, 0, width, height).data, width, height, lighting) };
  } catch {
    return null;
  }
}

export type Crown3dRenderItem = {
  readonly tooth: ToothDesign;
  /** The chosen shade, as the canvas colour (used when `lch` is not given). */
  readonly enamel: Oklch;
  /** Unused: the dentin is solved from the shade (`resolveCrownColors`). */
  readonly dentin?: Oklch;
  /** The chosen shade in CIELAB LCh: the colour of a central incisor's middle third. */
  readonly lch?: Lch;
  readonly surface: SurfaceCharacter;
};

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

const srgbToLin = (v: number) => { const c = clamp01(v); return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const linToSrgb = (v: number) => { const c = clamp01(v); return c <= 0.0031308 ? 12.92 * c : 1.055 * (c ** (1 / 2.4)) - 0.055; };
const lumOf = (rgb: readonly number[]) => 0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!;

/** The linear value of a white surface facing the light in the photo, per channel (exposure and the colour of the light). */
export function photoWhite(lighting: PhotoLighting): readonly [number, number, number] {
  const whiteLin = srgbToLin(Math.max(0.36, Math.min(0.97, lighting.highlightCeiling * 1.03)));
  return [whiteLin * lighting.tint[0], whiteLin * lighting.tint[1], whiteLin * lighting.tint[2]];
}

/** The highlight level under which the body of a crown is eased (`bodyExposure`), linear. */
export function photoBodyLimit(lighting: PhotoLighting): number {
  return srgbToLin(Math.min(0.985, Math.max(0.42, lighting.highlightCeiling * 1.05)));
}

/**
 * The colours a crown is drawn with: the middle-third reflectance its shade
 * and class ask for (`shadeReflectance`), eased under the photo's highlights
 * (`bodyExposure`: a shade lighter than the exposure can show), the dentin
 * that gives exactly that through the enamel (`solveDentin`), and the white
 * of the photo it is lit by. `photoShade.ts` inverts the same chain, so a
 * colour picked from a tooth is drawn as that tooth.
 */
export function resolveCrownColors(
  lch: Lch,
  cls: ToothClass,
  lighting: PhotoLighting,
  selectedShade?: ToothShade,
): {
  readonly base: readonly [number, number, number];
  readonly dentinInf: readonly [number, number, number];
  readonly photoMatched: number;
  readonly targetLum: number;
  /** What a white surface facing the light is in the photo, linear RGB. */
  readonly white: readonly [number, number, number];
} {
  const target = shadeReflectance(lch, cls, lighting.ownCanineStep);
  if (!lighting.hasToothSample) {
    const base = target.map(linToSrgb) as [number, number, number];
    return { base, dentinInf: solveDentin(target), photoMatched: 0, targetLum: lumOf(base), white: [1, 1, 1] };
  }
  const photo = photoWhite(lighting);
  const whiteLum = lumOf(photo);
  // A deliberately chosen bleach step keeps more of the shade's neutral white. The measured light
  // still sets the exposure, the shadows and the reflections. Picked colours must keep the full
  // adaptation so the eyedropper remains the inverse of this draw.
  const shadeWeight = selectedShade === "bleach-2" ? 0.72 : selectedShade === "bleach-1" ? 0.36 : 0;
  const white = photo.map((channel) => channel + (whiteLum - channel) * shadeWeight) as [number, number, number];
  const y = lumOf(target) * whiteLum;
  const cap = photoBodyLimit(lighting);
  const adapted = bodyExposure(y, cap);
  // Give the pale steps some of the available headroom. Keep the body below the photograph's highlights.
  const bodyLimit = cap * 0.95;
  const nominal = Math.min(y, bodyLimit);
  const pale = nominal + (bodyLimit - nominal) * 0.4;
  const body = adapted + Math.max(0, pale - adapted) * shadeWeight;
  const gain = body / Math.max(1e-4, y);
  const eased = target.map((v) => v * gain) as [number, number, number];
  const drawn = eased.map((v, i) => v * white[i]!);
  const peak = Math.max(...drawn);
  const base = drawn.map((v) => linToSrgb(peak > cap ? (v * cap) / peak : v)) as [number, number, number];
  return { base, dentinInf: solveDentin(eased), photoMatched: 1, targetLum: lumOf(base), white };
}

/**
 * How far the dentin-free enamel reaches under the translucency control: the
 * lingual enamel as a share of the labial, 0.1–0.5. No measured lingual
 * profile of incisors was found; at the middle of the control (0.44 for the
 * natural library) the dentin ends where the crown is about 1.4 mm thick, near
 * 1–1.5 mm from the edge of a central.
 */
const lingualScaleOf = (translucency: number) => 0.1 + 0.4 * clamp01(translucency);
/** How much further the enamel reaches between the three mamelons, mm: no measured value was found; kept subtle. */
const MAMELON_MM = 0.6;

const backdropOwner = new WeakMap<GlRenderer, SubstrateSource>();
let backdropCanvas: HTMLCanvasElement | null = null;

function readBackdrop(photo: SubstrateSource, roi: RenderRoi, lighting: PhotoLighting, keepTeeth: boolean, upperEdge?: readonly Point[]): { width: number; height: number; data: Uint8Array } | null {
  const roiW = roi.maxX - roi.minX, roiH = roi.maxY - roi.minY;
  const width = 160, height = Math.max(16, Math.min(160, Math.round((160 * roiH) / roiW)));
  backdropCanvas ??= document.createElement("canvas");
  if (backdropCanvas.width !== width || backdropCanvas.height !== height) { backdropCanvas.width = width; backdropCanvas.height = height; }
  const ctx = backdropCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  try {
    ctx.clearRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.setTransform(width / roiW, 0, 0, height / roiH, (-roi.minX * width) / roiW, (-roi.minY * height) / roiH);
    ctx.drawImage(photo, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // The photo's own upper incisal edge, per column of this image (a little below it, past its blur).
    let keepBelow: Float32Array | undefined;
    if (upperEdge && upperEdge.length >= 2) {
      const pts = [...upperEdge].sort((a, b) => a.x - b.x).map((q) => ({ x: ((q.x - roi.minX) * width) / roiW, y: ((q.y - roi.minY) * height) / roiH }));
      keepBelow = new Float32Array(width).fill(Infinity);
      for (let x = 0; x < width; x++) {
        const j = pts.findIndex((q) => q.x >= x + 0.5);
        if (j <= 0) continue;
        const a = pts[j - 1]!, b = pts[j]!;
        keepBelow[x] = a.y + ((b.y - a.y) * (x + 0.5 - a.x)) / Math.max(1e-6, b.x - a.x) + 0.02 * height;
      }
    }
    return { width, height, data: mouthBackdrop(ctx.getImageData(0, 0, width, height).data, width, height, lighting, keepTeeth, keepBelow) };
  } catch {
    return null;
  }
}

/**
 * The marginal gum over each designed tooth, as the photo shows it: a band 0.5–1.5 mm beyond the crown's
 * neck (above an upper tooth, below a lower one; the crowns' necks are seated on the gum line read from the
 * photo, `face/gumLine.ts`), over the middle 60 % of its width; the median of its gum-coloured pixels
 * (sRGB 0..1). Teeth whose band holds too little gum (lip, a gap, another tooth) are left out.
 */
function marginalGumOf(photo: SubstrateSource, items: readonly Crown3dRenderItem[], roi: RenderRoi): Map<number, [number, number, number]> | null {
  const widths = items.filter((it) => it.tooth.fdi % 10 === 1 && it.tooth.outline.length >= 3)
    .map((it) => { const xs = it.tooth.outline.map((q) => q.x); return Math.max(...xs) - Math.min(...xs); }).sort((a, b) => a - b);
  if (!widths.length) return null;
  const pxPerMm = widths[widths.length >> 1]! / 8.6;
  const roiW = roi.maxX - roi.minX, roiH = roi.maxY - roi.minY;
  const k = Math.min(1, 480 / roiW), width = Math.max(16, Math.round(roiW * k)), height = Math.max(16, Math.round(roiH * k));
  gumProbeCanvas ??= document.createElement("canvas");
  if (gumProbeCanvas.width !== width || gumProbeCanvas.height !== height) { gumProbeCanvas.width = width; gumProbeCanvas.height = height; }
  const ctx = gumProbeCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  let data: Uint8ClampedArray;
  try {
    ctx.clearRect(0, 0, width, height);
    ctx.setTransform(k, 0, 0, k, -roi.minX * k, -roi.minY * k);
    ctx.drawImage(photo, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    data = ctx.getImageData(0, 0, width, height).data;
  } catch { return null; }
  const out = new Map<number, [number, number, number]>();
  for (const { tooth } of items) {
    const o = tooth.outline;
    if (o.length < 3) continue;
    const xs = o.map((q) => q.x), x0 = Math.min(...xs), x1 = Math.max(...xs), w = x1 - x0;
    const upper = tooth.fdi < 30;
    const mid = o.filter((q) => q.x >= x0 + 0.2 * w && q.x <= x1 - 0.2 * w);
    if (!mid.length) continue;
    const neck = upper ? Math.min(...mid.map((q) => q.y)) : Math.max(...mid.map((q) => q.y));
    const dir = upper ? -1 : 1;
    const px: [number, number, number][] = [];
    for (let y = neck + dir * 0.5 * pxPerMm; dir * (y - (neck + dir * 1.5 * pxPerMm)) <= 0; y += dir / k) {
      for (let x = x0 + 0.2 * w; x <= x1 - 0.2 * w; x += 1 / k) {
        const cx = Math.round((x - roi.minX) * k), cy = Math.round((y - roi.minY) * k);
        if (cx < 0 || cy < 0 || cx >= width || cy >= height) continue;
        const i = (cy * width + cx) * 4;
        if (data[i + 3]! < 200) continue;
        const r = data[i]! / 255, g = data[i + 1]! / 255, b = data[i + 2]! / 255, peak = Math.max(r, g, b, 1e-4);
        // Gum: redder than it is yellow, not a wet highlight, not the dark of the mouth.
        if ((r - g) / peak < 0.12 || peak > 0.97 || peak < 0.15) continue;
        px.push([r, g, b]);
      }
    }
    if (px.length < 8) continue;
    const med = (c: 0 | 1 | 2) => px.map((p) => p[c]).sort((a, b) => a - b)[px.length >> 1]!;
    out.set(tooth.fdi, [med(0), med(1), med(2)]);
  }
  return out;
}
let gumProbeCanvas: HTMLCanvasElement | null = null;

export function renderCrowns3d(
  items: readonly Crown3dRenderItem[],
  roi: RenderRoi,
  pxPerPhotoPx: number,
  fallbackFamily: CrownFamily,
  lighting: PhotoLighting,
  headYawRad = 0,
  exposedDentition = false,
  portraitHorizon?: Point,
  photo?: SubstrateSource,
  /** The photo's own upper incisal edge (photo px), if it was found: the teeth under it are lower teeth, behind the new edges. */
  upperEdge?: readonly Point[],
): RenderedCrowns3d | null {
  if (items.length === 0) return null;
  const r = getRenderer();
  if (!r) return null;

  const roiW = roi.maxX - roi.minX;
  const roiH = roi.maxY - roi.minY;
  if (!(roiW > 1 && roiH > 1)) return null;

  // Supersample slightly for clean anti-aliased enamel contours & specular reflections
  const targetScale = Math.max(0.5, pxPerPhotoPx * 1.4);
  const scale = Math.min(targetScale, MAX_SURFACE_PX / Math.max(roiW, roiH));
  const width = Math.max(32, Math.min(MAX_SURFACE_PX, Math.ceil(roiW * scale)));
  const height = Math.max(32, Math.min(MAX_SURFACE_PX, Math.ceil(roiH * scale)));

  const { gl, canvas, program, uniforms } = r;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }

  gl.viewport(0, 0, width, height);
  gl.clearColor(0, 0, 0, 0);
  gl.clearDepth(1.0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  gl.disable(gl.BLEND);
  gl.disable(gl.CULL_FACE);

  gl.useProgram(program);
  gl.uniform4f(uniforms.uRoi!, roi.minX, roi.minY, 1 / roiW, 1 / roiH);
  gl.uniform3f(uniforms.uLightTint!, lighting.tint[0], lighting.tint[1], lighting.tint[2]);
  gl.uniform3f(uniforms.uMouthDark!, lighting.mouthDark[0], lighting.mouthDark[1], lighting.mouthDark[2]);
  gl.uniform1f(uniforms.uExposure!, lighting.exposure);
  gl.uniform1f(uniforms.uHighlightCeiling!, lighting.highlightCeiling);
  const toLin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  gl.uniform1f(uniforms.uSpecularHeadroom!, Math.max(0.08, Math.min(0.5, toLin(lighting.specularPeak) - toLin(lighting.toothLum))));
  gl.uniform1f(uniforms.uBlackFloor!, lighting.blackFloor);
  gl.uniform1f(uniforms.uKeyX!, lighting.keyX);
  gl.uniform1f(uniforms.uExposedDentition!, exposedDentition ? 1 : 0);
  const gumRgb = oklchToRgb({ l: lighting.gumLightness, c: lighting.gumChroma, h: lighting.gumHue, a: 1 });
  gl.uniform3f(uniforms.uGumColor!, gumRgb.r / 255, gumRgb.g / 255, gumRgb.b / 255);
  const marginalGum = photo ? marginalGumOf(photo, items, roi) : null;

  const reference = lchToSrgb(shadeLch("natural")).map(toLin) as [number, number, number];
  gl.uniform3f(uniforms.uVeneerReference!, reference[0], reference[1], reference[2]);
  // The photo's own teeth, for the crowns drawn as veneers.
  const wantsSubstrate = !!photo && lighting.hasToothSample && items.some((item) => (item.surface.veneer ?? 0) > 0.5);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, r.substrate);
  gl.uniform1i(uniforms.uSubstrate!, 0);
  if (wantsSubstrate) {
    const key = `${roi.minX.toFixed(1)}:${roi.minY.toFixed(1)}:${roi.maxX.toFixed(1)}:${roi.maxY.toFixed(1)}:${lighting.tint.join(",")}:${lighting.highlightCeiling}`;
    if (r.substrateKey !== key || substrateOwner.get(r) !== photo) {
      const map = readSubstrate(photo!, roi, lighting);
      if (map) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, map.width, map.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, map.data);
        r.substrateKey = key;
        substrateOwner.set(r, photo!);
      }
    }
  }

  // What lies behind the teeth: the incisal enamel shows it.
  const wantsBackdrop = !!photo && lighting.hasToothSample;
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, r.backdrop);
  gl.uniform1i(uniforms.uBackdrop!, 1);
  if (wantsBackdrop) {
    const key = `${roi.minX.toFixed(1)}:${roi.minY.toFixed(1)}:${roi.maxX.toFixed(1)}:${roi.maxY.toFixed(1)}:${lighting.toothRgb.join(",")}:${exposedDentition}:${upperEdge?.length ?? 0}:${upperEdge?.[0]?.y ?? 0}`;
    if (r.backdropKey !== key || backdropOwner.get(r) !== photo) {
      // On a retracted photograph what stands below the old upper edge (the lower teeth, the tongue) is behind the
      // crowns' edges as the photograph has it; the old upper teeth themselves are what the crowns replace, and are
      // not behind them: kept as backdrop, they lit the edges from behind and Incisal translucency changed almost
      // nothing on a retracted photograph (2 of a million pixels, 3 December 2026). Without the edge read, as before.
      const map = readBackdrop(photo!, roi, lighting, exposedDentition && !(upperEdge && upperEdge.length >= 2), upperEdge);
      if (map) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, map.width, map.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, map.data);
        r.backdropKey = key;
        backdropOwner.set(r, photo!);
      }
    }
  }
  gl.uniform1f(uniforms.uHasBackdrop!, wantsBackdrop && r.backdropKey ? 1 : 0);
  gl.uniform3f(uniforms.uShadeColour!, lighting.shadeColour[0], lighting.shadeColour[1], lighting.shadeColour[2]);
  gl.uniform1f(uniforms.uNeckLight!, lighting.neckLight ?? 1);
  gl.uniform1f(uniforms.uEdgeLight!, exposedDentition ? (lighting.edgeLight ?? 1) : 1);
  gl.uniform1f(uniforms.uNeckChroma!, lighting.neckChroma ?? -100);
  gl.uniform1f(uniforms.uNeckHue!, lighting.neckHue ?? -1);
  gl.uniform1f(uniforms.uHighlightShare!, lighting.highlightShare ?? -1);
  const flash = lighting.flashProfile;
  gl.uniform4f(uniforms.uFlashProfile!, flash?.level ?? 0.4, flash?.spread ?? 0.2, flash?.area ?? 0, flash?.mesial ?? 0);
  gl.activeTexture(gl.TEXTURE0);
  gl.uniform3f(uniforms.uEnamelS!, ENAMEL_S[0], ENAMEL_S[1], ENAMEL_S[2]);
  gl.uniform3f(uniforms.uEnamelK!, ENAMEL_K[0], ENAMEL_K[1], ENAMEL_K[2]);
  gl.uniform1f(uniforms.uDentinS!, DENTIN_S);
  gl.uniform1f(uniforms.uMamelonMm!, MAMELON_MM);

  const clampedHeadYaw = Number.isFinite(headYawRad)
    ? Math.max(-Math.PI / 6, Math.min(Math.PI / 6, headYawRad))
    : 0;
  const isArchRender = items.length > 1;
  let drewAny = false;
  // The crowns lie over one another as their outlines do (`inDrawingOrder`: the teeth behind first, the centrals last),
  // each whole over the ones before it: left to the depth test, two crowns pulled into each other met where their
  // surfaces crossed, a wavy seam with a wedge of the one behind showing through the one in front.
  const ordered = isArchRender ? inDrawingOrder(items.map((item) => ({ fdi: item.tooth.fdi, item }))).map((o) => o.item) : items;
  for (const item of ordered) {
    if (isArchRender) gl.clear(gl.DEPTH_BUFFER_BIT);
    const { tooth, enamel, surface } = item;
    const resolved = resolveMeshForTooth(tooth, fallbackFamily);
    if (!resolved) continue;
    const cls = toothClassOf(tooth.fdi);
    const onLeft = Math.floor(tooth.fdi / 10) === 1 || Math.floor(tooth.fdi / 10) === 4;
    const mirror = onLeft ? 1 : -1;
    // Each crown turns with the arch only, the same turn its outline was traced at
    // (`naturalLibrary.ts`), so the drawn crown fills its outline exactly.
    // In the crown's own frame, where a lower crown is an upper one turned half round (`mesialSign`).
    const rawYaw = (-mesialSign(tooth.fdi) * archTurnDeg(tooth.fdi) * Math.PI) / 180;
    const yawRad = Math.max(-1.4, Math.min(1.4, rawYaw));
    const torqueRad = (archTorqueDeg(tooth.fdi) * Math.PI) / 180;
    const packed = getOrPackCachedMesh(r, resolved.key, resolved.mesh, resolved.isUserMesh, cls, yawRad, torqueRad);
    if (!packed) continue;
    const [rotMinX, rotMaxX] = rotatedBoundsX(packed.xzHull, yawRad);
    const archDepth = CLASS_ARCH_DEPTH[cls] - mirror * Math.sin(clampedHeadYaw) * 0.04;
    // Minimal per-side overlap closes sub-pixel contact anti-aliasing seams
    // while preserving crisp incisal embrasures and individual tooth contours
    // (including crowns whose cervical collar was fitted to the patient's gingiva).
    const padScaleX = isArchRender ? (tooth.origin === "hand" ? (tooth.form ? 1.024 : 1.0) : 1.032) : 1.0;
    const padScaleY = tooth.form ? 1.005 : 1.015;
    const central = portraitHorizon && packed.incisalEdge && (tooth.fdi === 11 || tooth.fdi === 21)
      ? portraitCentralProjection(tooth, portraitHorizon, padScaleX) : null;
    const frame = central?.frame ?? toothFrame(tooth.outline);
    if (!(frame.width > 0.5 && frame.length > 0.5)) continue;
    const incisal = central && packed.incisalEdge ? central.incisal.map((target, index) => {
      const y = 0.5 + (packed.incisalEdge![index]! - 0.5) * padScaleY;
      const limit = frame.length * 0.10;
      return Math.max(-limit, Math.min(limit, target - frame.length * y));
    }) : [0, 0];
    const depthScale = 0.045 / Math.max(4, packed.depthMm);

    const shade = item.lch ?? (() => { const rgb = oklchToRgb(enamel); return srgbToLch([rgb.r / 255, rgb.g / 255, rgb.b / 255]); })();
    const colors = resolveCrownColors(shade, cls, lighting, tooth.shade);
    const profile = enamelProfile(cls);

    gl.uniform2f(uniforms.uZenith!, frame.zenith.x, frame.zenith.y);
    gl.uniform2f(uniforms.uAxisV!, frame.v.x, frame.v.y);
    gl.uniform2f(uniforms.uAxisU!, frame.u.x, frame.u.y);
    gl.uniform2f(uniforms.uMidXZ!, packed.midX, packed.midZ);
    gl.uniform2f(uniforms.uRotBoundsX!, rotMinX, rotMaxX);
    gl.uniform2f(uniforms.uBoundsY!, packed.minY, packed.maxY);
    gl.uniform2f(uniforms.uFrameV!, frame.vMin, frame.vMax);
    gl.uniform1f(uniforms.uFrameLen!, frame.length);
    gl.uniform1f(uniforms.uDepthScale!, depthScale);
    gl.uniform1f(uniforms.uArchDepth!, archDepth);
    gl.uniform2f(uniforms.uPadScale!, padScaleX, padScaleY);
    gl.uniform2f(uniforms.uIncisalCorrection!, incisal[0]!, incisal[1]!);
    gl.uniform1f(uniforms.uYawRad!, yawRad);
    gl.uniform1f(uniforms.uTorqueRad!, torqueRad);

    gl.uniform3f(uniforms.uBaseColor!, colors.base[0], colors.base[1], colors.base[2]);
    gl.uniform3f(uniforms.uDentinInf!, colors.dentinInf[0], colors.dentinInf[1], colors.dentinInf[2]);
    gl.uniform4f(uniforms.uEnamelProfile!, profile[0], profile[1], profile[2], profile[3]);
    gl.uniform1f(uniforms.uCrownLengthMm!, packed.lengthMm ?? 10);
    gl.uniform1f(uniforms.uLingualScale!, lingualScaleOf(surface.translucency));
    gl.uniform1f(uniforms.uTranslucencyZone!, surface.translucencyZone ?? 1);
    gl.uniform1f(uniforms.uCervicalChroma!, surface.cervicalChroma ?? 0.5);
    // The thirds' colour and the incisal optics (`teeth/optics.ts`).
    const optics = opticsOf(surface);
    gl.uniform2f(uniforms.uCervical!, optics.cervicalLightness, optics.cervicalHue);
    gl.uniform3f(uniforms.uIncisal!, optics.incisalLightness, optics.incisalChroma, optics.incisalHue);
    gl.uniform4f(uniforms.uOpal!, optics.opalescenceType, optics.opalescence, optics.mamelonTint, 0);
    gl.uniform4f(uniforms.uHalo!, optics.halo, optics.haloSpikes, optics.wornRim, 0);
    gl.uniform4f(uniforms.uCharacter!, optics.intensive, optics.intensiveShape, optics.intensiveSize, optics.cracks);
    gl.uniform1f(uniforms.uCrackTint!, optics.crackTint);
    gl.uniform1f(uniforms.uCharacterSeed!, optics.characterSeed);
    gl.uniform1f(uniforms.uLobeRelief!, surface.lobeRelief);
    gl.uniform1f(uniforms.uMicroTexture!, surface.microTexture);
    gl.uniform1f(uniforms.uTranslucency!, surface.translucency);
    gl.uniform1f(uniforms.uLineAngleWidth!, surface.lineAngleWidth ?? 0.5);
    // The line angles' course: the crown's own, or what its shape type gives (an oval crown's bow out, a triangular
    // one's converge to the neck).
    gl.uniform1f(uniforms.uLineAngleTaper!, surface.lineAngleTaper ?? defaultLineAngleTaper(tooth.form?.params));
    gl.uniform1f(uniforms.uLineAngleSharpness!, surface.lineAngleSharpness ?? 0.5);
    // The turn the model of the face's line angles is seen at: the turn the crown is drawn at. A canine's mesh is lit
    // at the arch's whole turn (`bodyLightTurnDeg`, 34°), its distal slope edge-on; the person's own canines on real
    // photographs are lit as a dome, their light highest just mesial of the ridge and falling 10–15 L* to either
    // edge, as a roof turned by the drawn turn (14°) is.
    const generated = (resolved.mesh as { readonly generated?: { readonly turnDeg: number } }).generated;
    const faceTurnDeg = generated ? generated.turnDeg : archTurnDeg(tooth.fdi);
    gl.uniform1f(uniforms.uFaceTurn!, (faceTurnDeg * Math.PI) / 180);
    gl.uniform1f(uniforms.uGloss!, surface.gloss);
    gl.uniform1f(uniforms.uHighlightStrength!, surface.highlightStrength ?? 1);
    gl.uniform1f(uniforms.uIsUserMesh!, packed.isUserMesh ? 1 : 0);
    gl.uniform1f(uniforms.uPhotoMatched!, colors.photoMatched);
    gl.uniform1f(uniforms.uTargetLum!, colors.targetLum);
    gl.uniform3f(uniforms.uWhite!, colors.white[0], colors.white[1], colors.white[2]);
    gl.uniform1f(uniforms.uVeneer!, wantsSubstrate && r.substrateKey && (surface.veneer ?? 0) > 0.5 ? 1 : 0);
    // Every tooth is drawn as its own class (`classLook.ts`): a canine or a premolar painted as the lateral took
    // mamelons, an incisal band and a face held frontal, and the row's light broke at the first molar.
    packedClassLook(cls).forEach((v, i) => gl.uniform4f(uniforms[`uLook${i}`]!, v[0], v[1], v[2], v[3]));
    const classCode = CLASS_CODE[cls];
    // A canine and the teeth behind it take the light the person's own canines have at the neck (his: −4.6 L*
    // under the middle, premolars −8.6; from the incisors' reading ours stood at −0.3).
    gl.uniform1f(uniforms.uNeckLight!, classCode >= 2 && lighting.canineNeckLight != null ? Math.min(lighting.canineNeckLight, lighting.neckLight ?? 1) : lighting.neckLight ?? 1);
    const toothSeed = (tooth.fdi % 10) * 1.73 + (onLeft ? 0.4 : 2.1);
    gl.uniform1f(uniforms.uToothSeed!, toothSeed);
    const cracks = crackUniforms(crackLayout(characterSeedOf(toothSeed, optics.characterSeed), optics.cracks, -optics.crackTint));
    gl.uniform4fv(uniforms.uCrackA!, cracks.a);
    gl.uniform4fv(uniforms.uCrackB!, cracks.b);
    gl.uniform1f(uniforms.uToothMirror!, mesialSign(tooth.fdi));
    gl.uniform1f(uniforms.uHang!, tooth.fdi < 30 ? 1 : -1);
    gl.uniform1f(uniforms.uShadeChosen!, tooth.shade ? 1 : 0);
    const ownGum = marginalGum?.get(tooth.fdi);
    if (ownGum) gl.uniform3f(uniforms.uGumColor!, ownGum[0], ownGum[1], ownGum[2]);
    else gl.uniform3f(uniforms.uGumColor!, gumRgb.r / 255, gumRgb.g / 255, gumRgb.b / 255);

    gl.bindBuffer(gl.ARRAY_BUFFER, packed.vbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
    if (packed.tbo) {
      gl.bindBuffer(gl.ARRAY_BUFFER, packed.tbo);
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 4, 0);
    } else {
      gl.disableVertexAttribArray(3);
      gl.vertexAttrib1f(3, 8);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, packed.ibo);
    gl.drawElements(gl.TRIANGLES, packed.indexCount, gl.UNSIGNED_INT, 0);
    drewAny = true;
  }

  return drewAny ? { canvas, roi } : null;
}

export function resolveToothSurface(tooth: ToothDesign, fallbackFamily?: CrownFamily): SurfaceCharacter {
  return readSurfaceCharacter(tooth.form?.params, fallbackFamily);
}
