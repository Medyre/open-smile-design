import type { Photo } from "../core/view";
import type { Point2 } from "../core/frames";
import { fitPhotoSimilarity, type PointPair } from "../project/recordAlignment";
import { detectFace, type FaceDetection } from "./detect";
import { anchorPairs, upperAnchors, type Anchor, type NamedPair } from "./matchAnchors";
import { lumaOf, similarityOfMatrix, spreadSubset, type Luma } from "./pairPoints";
import type { DentalWindow, MatchRequest, SampleImage } from "./photoCorrespondence";

/** A part of a photograph, in its upright pixels. */
export type PhotoBox = { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number };
export type PhotoMatch = {
  /** Pairs the clinician accepts or corrects; null when the two photographs could not be matched. */
  readonly pairs: readonly NamedPair[] | null;
  /** The mouth in the reference photograph: where to look when there are no pairs to show. */
  readonly referenceTeeth?: PhotoBox;
};
/** As many pairs as a person can check at a glance. */
const SHOWN_PAIRS = 5;

async function readSamples(photo: Photo, signal: AbortSignal) {
  const img = new Image();
  img.src = photo.url;
  await img.decode();
  signal.throwIfAborted();
  const scale = Math.min(1, 1200 / Math.max(photo.widthPx, photo.heightPx));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(photo.widthPx * scale));
  canvas.height = Math.max(1, Math.round(photo.heightPx * scale));
  try {
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Cannot read image pixels");
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return {
      image: { width: canvas.width, height: canvas.height, rgba: pixels.data } satisfies SampleImage,
      sx: canvas.width / photo.widthPx,
      sy: canvas.height / photo.heightPx,
    };
  } finally {
    canvas.width = canvas.height = 0;
  }
}

/** The brightness of a photograph, for finding the same detail in another one. */
export async function readPhotoLuma(photo: Photo, signal: AbortSignal): Promise<Luma> {
  const { image, sx } = await readSamples(photo, signal);
  return lumaOf(image.rgba, image.width, image.height, sx);
}

function windowInSamples(face: FaceDetection | null, sx: number, sy: number): DentalWindow | undefined {
  if (!face) return undefined;
  const point = (p: Point2) => ({ x: p.x * sx, y: p.y * sy });
  return {
    opening: face.mouthOpening.map(point),
    incisal: face.landmarks
      .filter((l) => l.id.startsWith("observed-upper-incisal-"))
      .map((l) => point(l.point)),
  };
}
function mouthOf(face: FaceDetection | null): PhotoBox | undefined {
  if (!face || face.mouthOpening.length < 3) return undefined;
  const xs = face.mouthOpening.map((p) => p.x),
    ys = face.mouthOpening.map((p) => p.y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

/**
 * Upright secondary-photo to upright portrait correspondences. The clinician
 * explicitly accepts or replaces them. The photographs are matched by the
 * texture of the upper teeth; what is shown are a few pairs on places a person
 * can name and check — where the incisors meet, the tips of the canines — and,
 * where those are not seen, a few of the matched details spread over the teeth.
 */
export async function suggestUpperPhotoPairs(
  moving: Photo,
  reference: Photo,
  signal: AbortSignal,
): Promise<PhotoMatch> {
  const [face, a, b] = await Promise.all([
    detectFace(reference, signal),
    readSamples(moving, signal),
    readSamples(reference, signal),
  ]);
  signal.throwIfAborted();
  const referenceTeeth = mouthOf(face);
  const referenceWindow = windowInSamples(face, b.sx, b.sy);
  if (!referenceWindow?.incisal.length) return { pairs: null, referenceTeeth };
  // An extraoral frame with retractors can still contain a detectable face. Tight intraoral crops have none.
  const movingFace = moving.heightPx > moving.widthPx * 0.7 ? await detectFace(moving, signal) : null;
  signal.throwIfAborted();
  // Read before the pixels leave for the worker.
  const anchors = upperAnchors(a.image.rgba, a.image.width, a.image.height).map((anchor) => ({
    feature: anchor.feature,
    point: { x: (anchor.point.x + 0.5) / a.sx, y: (anchor.point.y + 0.5) / a.sy },
  }));
  const data: MatchRequest = {
    moving: a.image,
    reference: b.image,
    referenceWindow,
    movingWindow: windowInSamples(movingFace, a.sx, a.sy),
  };
  const worker = new Worker(new URL("./matchPhotos.worker.ts", import.meta.url), { type: "module" });
  try {
    const found = await new Promise<readonly PointPair<Point2>[] | null>((resolve, reject) => {
      const abort = () => reject(signal.reason);
      const finish = (result: readonly PointPair<Point2>[] | null) => {
        signal.removeEventListener("abort", abort);
        resolve(result);
      };
      signal.addEventListener("abort", abort, { once: true });
      worker.onmessage = (event: MessageEvent<readonly PointPair<Point2>[] | null>) => finish(event.data);
      worker.onerror = worker.onmessageerror = () => finish(null);
      worker.postMessage(data, [a.image.rgba.buffer as ArrayBuffer, b.image.rgba.buffer as ArrayBuffer]);
    });
    if (!found?.length) return { pairs: null, referenceTeeth };
    const matched = found.map((p) => ({
      moving: { x: p.moving.x / a.sx, y: p.moving.y / a.sy },
      reference: { x: p.reference.x / b.sx, y: p.reference.y / b.sy },
    }));
    return { pairs: shownPairs(matched, anchors), referenceTeeth };
  } finally {
    worker.terminate();
  }
}

/**
 * Of what was matched, the pairs to put on the screen: the named places where
 * at least three were seen, across enough of the teeth to hold the fit;
 * otherwise a few of the matched details themselves.
 */
export function shownPairs(matched: readonly PointPair<Point2>[], anchors: readonly Anchor[]): readonly NamedPair[] {
  const few = () => spreadSubset(matched, (pair) => pair.reference, SHOWN_PAIRS);
  if (anchors.length < 3) return few();
  try {
    const named = anchorPairs(anchors, similarityOfMatrix(fitPhotoSimilarity(matched).uprightReferenceFromMoving));
    fitPhotoSimilarity(named);
    return named;
  } catch {
    return few();
  }
}
