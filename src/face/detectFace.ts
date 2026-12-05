/**
 * Finds the face on a photograph and its landmarks (MediaPipe Face Landmarker, on the CPU), in two passes: the face at
 * bounded resolution, then the photograph resampled once into an eye-aligned frame. Runs in a worker
 * (`detect.worker.ts`), and on the page where a worker has no WebGL of its own: MediaPipe takes even its CPU input
 * through WebGL, which a worker of Firefox or of Safari before 17 may not have.
 */
import type { Point } from "../core/view";
import type { DetectionRequest } from "./detect";
import { withUpperDentalObservation, type FaceDetection } from "./landmarks";
import { mapDetection, openFaceRuntime } from "./faceRuntime";
import { detectUpperToothBand } from "./toothBand";

const MAX_EDGE_PX = 1024;
const CANONICAL_SIZE = 640;
const CANONICAL_IPD_SPAN = 5.0;

/** Separable binomial prefilter before model downsampling, also on canvases
 * without a working CSS blur filter. The unfiltered crop is kept for enamel. */
function filteredFace(ctx: OffscreenCanvasRenderingContext2D): OffscreenCanvas {
  const n = CANONICAL_SIZE;
  const image = ctx.getImageData(0, 0, n, n);
  const rgb = image.data;
  const horizontal = new Uint16Array(rgb.length);
  const stride = 4 * n;
  for (let y = 0; y < n; y++) {
    const start = y * stride;
    for (let i = start + 4; i < start + stride - 4; i++) {
      horizontal[i] = rgb[i - 4]! + 2 * rgb[i]! + rgb[i + 4]!;
    }
  }
  for (let y = 1; y < n - 1; y++) {
    const start = y * stride;
    for (let i = start + 4; i < start + stride - 4; i++) {
      rgb[i] = (horizontal[i - stride]! + 2 * horizontal[i]! + horizontal[i + stride]! + 8) >> 4;
    }
  }
  const filtered = new OffscreenCanvas(n, n);
  filtered.getContext("2d")!.putImageData(image, 0, 0);
  return filtered;
}

/**
 * Stabilize the crop using the iris intensity minimum near the model's pupil.
 * This is only a resampling anchor. The exported landmarks still come from
 * the face model. A bounded search keeps eyelid and eyebrow shadows out.
 */
function pupilAnchor(image: ImageBitmap, pupil: Point, ipd: number): Point {
  const radius = Math.ceil(ipd * 0.065);
  const x0 = Math.floor(pupil.x) - radius;
  const y0 = Math.floor(pupil.y) - radius;
  const size = radius * 2 + 1;
  const ctx = new OffscreenCanvas(size, size).getContext("2d", { willReadFrequently: true });
  if (!ctx) return pupil;
  ctx.drawImage(image, -x0, -y0);
  const { data } = ctx.getImageData(0, 0, size, size);
  const values = Array.from({ length: size * size }, (_, i) => data[4 * i + 1]!);
  const sorted = [...values].sort((a, b) => a - b);
  const shadow = sorted[Math.floor(sorted.length * 0.1)]!;
  const light = sorted[Math.floor(sorted.length * 0.70)]!;
  if (light - shadow < 12) return pupil;
  const sigma = ipd * 0.023;
  let center = pupil;
  for (let step = 0; step < 24; step++) {
    let mass = 0, sumX = 0, sumY = 0;
    for (let i = 0; i < values.length; i++) {
      const x = x0 + i % size + 0.5;
      const y = y0 + Math.floor(i / size) + 0.5;
      const dark = Math.max(0, Math.min(1, (light - values[i]!) / (light - shadow)));
      const weight = dark ** 3 * Math.exp(-((x - center.x) ** 2 + (y - center.y) ** 2) / (2 * sigma ** 2));
      sumX += weight * x;
      sumY += weight * y;
      mass += weight;
    }
    if (mass < 1) break;
    const next = { x: sumX / mass, y: sumY / mass };
    if (Math.hypot(next.x - pupil.x, next.y - pupil.y) > ipd * 0.045) break;
    const converged = Math.hypot(next.x - center.x, next.y - center.y) < 0.005;
    center = next;
    if (converged) break;
  }
  return center;
}

/** Lip surface to the labial face of the incisors at the philtrum, mm (an adult soft-tissue thickness). */
const PHILTRUM_TO_INCISOR_MM = 12;

/**
 * The facial midline at the height of the upper lip, moved from the lip
 * surface back to the teeth by head yaw: with the nose turned towards photo
 * right the philtrum, in front of the teeth, stands right of the 11/21 contact
 * (seen on two turned faces of the panel, 15–17°, by 3–4 mm).
 */
function facialMidlineAtTeeth(detection: FaceDetection, upperLip: readonly Point[], ipdPx: number): number | undefined {
  const line = detection.lines.find((l) => l.key === "midline")?.points;
  if (!line || line.length < 2) return undefined;
  const a = line[0]!, b = line[line.length - 1]!;
  const y = upperLip.reduce((s, p) => s + p.y, 0) / upperLip.length;
  if (Math.abs(b.y - a.y) < 1e-6) return undefined;
  const x = a.x + (y - a.y) / (b.y - a.y) * (b.x - a.x);
  const yaw = detection.headYawRad ?? 0;
  return x - Math.sin(yaw) * PHILTRUM_TO_INCISOR_MM * ipdPx / 63;
}

/**
 * The teeth are measured on the face crop drawn at `scale` times the canonical size (2: the 11/21
 * contact is a crease a pixel or two wide, which the canonical 2 px per millimetre loses on most
 * smiles), and the results are given back in canonical pixels.
 */
function refineCanonicalWithToothBand(
  ctx: OffscreenCanvasRenderingContext2D,
  canonical: FaceDetection,
  scale = 1,
): FaceDetection {
  const up = (p: Point): Point => ({ x: p.x * scale, y: p.y * scale });
  const detection = scale === 1 ? canonical : mapDetectionPoints(canonical, up);
  const eyeLine = detection.lines.find((line) => line.key === "interpupillary")?.points;
  const upperLip = detection.lines.find((line) => line.key === "upperLip")?.points;
  const lowerLip = detection.lines.find((line) => line.key === "smileCurve")?.points;
  if (!eyeLine || eyeLine.length < 2 || !upperLip || !lowerLip) return canonical;

  const ipdPx = Math.hypot(eyeLine[1]!.x - eyeLine[0]!.x, eyeLine[1]!.y - eyeLine[0]!.y);
  if (!(ipdPx > 12)) return canonical;

  const allMouth = [...upperLip, ...lowerLip];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of allMouth) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const padX = 8 * scale;
  const padY = 10 * scale;
  const rx0 = Math.max(0, Math.floor(minX) - padX);
  const ry0 = Math.max(0, Math.floor(minY) - padY);
  const rx1 = Math.min(CANONICAL_SIZE * scale, Math.ceil(maxX) + padX);
  const ry1 = Math.min(CANONICAL_SIZE * scale, Math.ceil(maxY) + padY);
  const rw = rx1 - rx0;
  const rh = ry1 - ry0;
  if (rw < 12 || rh < 8) return canonical;

  const img = ctx.getImageData(rx0, ry0, rw, rh);
  const facialMidX = facialMidlineAtTeeth(detection, upperLip, ipdPx);
  const band = detectUpperToothBand(img.data, rw, rh, rx0 + 0.5, ry0 + 0.5, upperLip, lowerLip, ipdPx, facialMidX, detection.headYawRad ?? 0);
  const observed = withUpperDentalObservation(detection, band);
  const y = upperLip.reduce((sum, p) => sum + p.y, 0) / upperLip.length;
  const measured = facialMidX === undefined ? observed
    : { ...observed, landmarks: [...observed.landmarks, { id: "facial-midline-at-teeth", point: { x: facialMidX, y } }] };
  return scale === 1 ? measured : mapDetectionPoints(measured, (p) => ({ x: p.x / scale, y: p.y / scale }));
}

function mapDetectionPoints(detection: FaceDetection, mapPoint: (p: Point) => Point): FaceDetection {
  return {
    landmarks: detection.landmarks.map((lm) => ({ ...lm, point: mapPoint(lm.point) })),
    lines: detection.lines.map((line) => ({ ...line, points: line.points.map(mapPoint) })),
    mouthOpening: detection.mouthOpening.map(mapPoint),
    ...(detection.headYawRad !== undefined ? { headYawRad: detection.headYawRad } : {}),
  };
}

/** Each observation has the same model topology and is already back in the photo frame. */
function combineDetections(measurements: readonly FaceDetection[]): FaceDetection {
  const first = measurements[0]!;
  const average = (pick: (face: FaceDetection) => Point, robust = false, faces: readonly FaceDetection[] = measurements): Point => {
    const points = faces.map(pick);
    const mean = (values: number[]): number => {
      // One crop can lock onto the mandibular teeth or a single highlight.
      const sorted = robust && values.length >= 4 ? values.sort((a, b) => a - b).slice(1, -1) : values;
      return sorted.reduce((a, b) => a + b, 0) / sorted.length;
    };
    return { x: mean(points.map((p) => p.x)), y: mean(points.map((p) => p.y)) };
  };
  const yaws = measurements.map((d) => d.headYawRad).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  const sortedYaws = yaws.length >= 4 ? [...yaws].sort((a, b) => a - b).slice(1, -1) : yaws;
  const headYawRad = sortedYaws.length > 0
    ? sortedYaws.reduce((a, b) => a + b, 0) / sortedYaws.length
    : undefined;
  return {
    landmarks: [...new Set(measurements.flatMap(d => d.landmarks.map(p => p.id)))].flatMap(id => {
      const seen = measurements.filter(d => d.landmarks.some(p => p.id === id));
      if (seen.length * 2 < measurements.length) return [];
      return [{ id, point: average(d => d.landmarks.find(p => p.id === id)!.point, true, seen) }];
    }),
    lines: first.lines.map((line, i) => ({
      ...line, points: line.points.map((_, j) =>
        average((d) => d.lines[i]!.points[j]!, line.key === "smileCurve" || line.key === "midline")),
    })),
    mouthOpening: first.mouthOpening.map((_, i) => average((d) => d.mouthOpening[i]!)),
    ...(headYawRad !== undefined ? { headYawRad } : {}),
  };
}

/** The face and its landmarks in the photograph's pixels; null where there is no face. Throws where it cannot look. */
export async function detectFaceIn(data: DetectionRequest): Promise<FaceDetection | null> {
  let detector: Awaited<ReturnType<typeof openFaceRuntime>> | undefined;
  let bitmap: ImageBitmap | undefined;
  try {
    const scale = Math.min(1, MAX_EDGE_PX / Math.max(data.widthPx, data.heightPx));
    const width = Math.max(1, Math.round(data.widthPx * scale));
    const height = Math.max(1, Math.round(data.heightPx * scale));
    bitmap = await createImageBitmap(data.image, { imageOrientation: "from-image" });
    let input: ImageBitmap | OffscreenCanvas = bitmap;
    // Locate the face at bounded resolution, then resample the original once
    // into the eye-aligned frame. Resizing twice made the crop depend on roll.
    if (bitmap.width !== width || bitmap.height !== height) {
      const scratch = new OffscreenCanvas(width, height);
      const pixels = scratch.getContext("2d");
      if (!pixels) throw new Error("Photo could not be resized for detection");
      pixels.drawImage(bitmap, 0, 0, width, height);
      input = scratch;
    }

    detector = await openFaceRuntime(data.modelUrl, "IMAGE");
    const pass1 = mapDetection(detector.detect(input), { widthPx: width, heightPx: height });
    if (!pass1) {
      return null;
    }

    const sx = width / data.widthPx;
    const sy = height / data.heightPx;
    const inputToPhoto = (p: Point): Point => ({ x: p.x / sx, y: p.y / sy });

    // Pass 2: render a canonical upright, eye-leveled, IPD-normalized face crop
    // so both landmarks and mouth-pixel tooth measurements are invariant to head roll (B.6)
    // and photo framing.
    const eyes = pass1.lines.find((line) => line.key === "interpupillary")?.points;
    if (eyes && eyes.length >= 2) {
      const targetCanonicalIpd = CANONICAL_SIZE / CANONICAL_IPD_SPAN;
      const runCanonical = (eyeA: Point, eyeB: Point, zoom = 1) => {
        const ipd = Math.hypot(eyeB.x - eyeA.x, eyeB.y - eyeA.y);
        if (!(ipd > 12)) return null;
        const hx = (eyeB.x - eyeA.x) / ipd;
        const hy = (eyeB.y - eyeA.y) / ipd;
        const downX = -hy;
        const downY = hx;
        const cx = 0.5 * (eyeA.x + eyeB.x) + 0.48 * ipd * downX;
        const cy = 0.5 * (eyeA.y + eyeB.y) + 0.48 * ipd * downY;
        const k = zoom * targetCanonicalIpd / ipd;

        const canonical = new OffscreenCanvas(CANONICAL_SIZE, CANONICAL_SIZE);
        const ctx = canonical.getContext("2d", { willReadFrequently: true });
        if (!ctx) return null;
        ctx.fillStyle = "#181416";
        ctx.fillRect(0, 0, CANONICAL_SIZE, CANONICAL_SIZE);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        const raster = new OffscreenCanvas(CANONICAL_SIZE * 2, CANONICAL_SIZE * 2);
        const rasterCtx = raster.getContext("2d");
        if (!rasterCtx) return null;
        rasterCtx.fillStyle = "#181416";
        rasterCtx.fillRect(0, 0, raster.width, raster.height);
        rasterCtx.scale(2, 2);
        rasterCtx.transform(
          k * hx,
          k * downX,
          k * hy,
          k * downY,
          CANONICAL_SIZE / 2 - k * (cx * hx + cy * hy),
          CANONICAL_SIZE / 2 - k * (cx * downX + cy * downY),
        );
        rasterCtx.drawImage(bitmap!, 0, 0, width, height);
        ctx.drawImage(raster, 0, 0, CANONICAL_SIZE, CANONICAL_SIZE);

        // The regression network works on a downsampled face. Suppress near-
        // Nyquist texture before inference, while keeping full detail for the
        // enamel measurement in ctx.
        const filtered = filteredFace(ctx);
        const detected = mapDetection(detector!.detect(filtered), {
          widthPx: CANONICAL_SIZE,
          heightPx: CANONICAL_SIZE,
        });
        if (!detected) return null;
        const toInput = (u: Point): Point => {
          const fx = (u.x - CANONICAL_SIZE / 2) / k;
          const fy = (u.y - CANONICAL_SIZE / 2) / k;
          return {
            x: cx + fx * hx + fy * downX,
            y: cy + fx * hy + fy * downY,
          };
        };
        return { ctx, fine: rasterCtx, detected, toInput };
      };

      const initial = runCanonical(eyes[0]!, eyes[1]!);
      const alignedEyes = initial?.detected.lines.find((line) => line.key === "interpupillary")?.points;
      if (initial && alignedEyes?.length === 2) {
        const modelEyes = alignedEyes.map((p) => initial.toInput(p));
        const photoEyes = modelEyes.map(inputToPhoto);
        const ipd = Math.hypot(photoEyes[1]!.x - photoEyes[0]!.x, photoEyes[1]!.y - photoEyes[0]!.y);
        const opticalEyes = photoEyes.map((p) => pupilAnchor(bitmap!, p, ipd)).map((p) => ({ x: p.x * sx, y: p.y * sy }));
        const measurements: FaceDetection[] = [];
        for (const anchors of [modelEyes, opticalEyes]) {
          for (const zoom of [0.90, 0.95, 1, 1.05, 1.10]) {
            const crop = runCanonical(anchors[0]!, anchors[1]!, zoom);
            if (!crop) continue;
            const measured = refineCanonicalWithToothBand(crop.fine, crop.detected, 2);
            measurements.push(mapDetectionPoints(measured, (p) => inputToPhoto(crop.toInput(p))));
          }
        }
        if (measurements.length) {
          return combineDetections(measurements);
        }
        return mapDetectionPoints(refineCanonicalWithToothBand(initial.fine, initial.detected, 2),
          (p) => inputToPhoto(initial.toInput(p)));
      }
    }

    return mapDetectionPoints(pass1, inputToPhoto);
  } finally {
    bitmap?.close();
    detector?.close();
  }
}
