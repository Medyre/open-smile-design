import type { FaceLine, Photo, Point } from "../core/view";
import type { UpperToothBand } from "./toothBand";

export type FaceDetection = {
  readonly landmarks: readonly { readonly id: string; readonly point: Point }[];
  readonly lines: readonly FaceLine[];
  readonly mouthOpening: readonly Point[];
  /** Estimated 3D head yaw in radians (+turns nose toward photo-right), roll-invariant. */
  readonly headYawRad?: number;
};

// Face Mesh V2's two inner lip arcs, in subject-right to subject-left order.
// See face_landmarks_connections.ts in the pinned MediaPipe source.
const UPPER_INNER_LIP = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308];
const LOWER_INNER_LIP = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308];
const RIGHT_IRIS_CENTER = 468;
const LEFT_IRIS_CENTER = 473;
const RIGHT_COMMISSURE = 61;
const LEFT_COMMISSURE = 291;
const GLABELLA = 168;
const SUBNASALE = 2;
const PHILTRUM_BASE = 0;
const CHIN = 152;
const REQUIRED = [...new Set([
  ...UPPER_INNER_LIP, ...LOWER_INNER_LIP, RIGHT_IRIS_CENTER, LEFT_IRIS_CENTER,
  RIGHT_COMMISSURE, LEFT_COMMISSURE, GLABELLA, SUBNASALE, PHILTRUM_BASE,
])];

const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: Point, b: Point): number => a.x * b.x + a.y * b.y;

/** Fit through the nose bridge, nose base, and philtrum in an eye-aligned frame. */
function midline(anchors: readonly [Point, Point, Point], extent: number, horizontal: Point): readonly Point[] {
  const [origin] = anchors;
  const down = { x: -horizontal.y, y: horizontal.x };
  const coordinates = anchors.map((point) => {
    const offset = sub(point, origin);
    return { x: dot(offset, horizontal), y: dot(offset, down) };
  });
  const center = coordinates.reduce((sum, p) => ({ x: sum.x + p.x / 3, y: sum.y + p.y / 3 }), { x: 0, y: 0 });
  const spread = coordinates.map((p) => sub(p, center));
  const variance = spread.reduce((sum, p) => sum + p.y * p.y, 0);
  const slope = variance > 0 ? spread.reduce((sum, p) => sum + p.x * p.y, 0) / variance : 0;
  return [0, extent].map((y) => {
    const x = center.x + slope * (y - center.y);
    return { x: origin.x + x * horizontal.x + y * down.x, y: origin.y + x * horizontal.y + y * down.y };
  });
}

/** Normalized model coordinates map to original upright photo pixels, even after inference downsampling. */
export function mapFaceLandmarks(
  landmarks: readonly Point[],
  pose: readonly number[],
  { widthPx, heightPx }: Pick<Photo, "widthPx" | "heightPx">,
): FaceDetection | null {
  // The face geometry transform is rigid with uniform scale. MediaPipe stores
  // it column-major, so the face's forward axis is elements 8, 9, 10. (Reading
  // the third row instead turned the yaw round: on turned faces the wider teeth
  // and the 11/21 contact were on the side opposite to the one predicted.)
  // Its normalized Z component measures tilt out of the image plane and is invariant to photo roll.
  const normLen = Math.hypot(pose[8]!, pose[9]!, pose[10]!);
  const facing = pose[10]! / normLen;
  if (!(facing >= Math.cos(Math.PI / 6))) return null;
  if (!(widthPx > 0 && heightPx > 0 && Number.isFinite(widthPx) && Number.isFinite(heightPx))) return null;

  const points = new Map<number, Point>();
  for (const index of REQUIRED) {
    const point = landmarks[index];
    if (!point || !(point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1)) return null;
    points.set(index, { x: point.x * widthPx, y: point.y * heightPx });
  }
  const point = (index: number) => points.get(index)!;

  const eyes = [point(RIGHT_IRIS_CENTER), point(LEFT_IRIS_CENTER)] as const;
  const corners = [point(RIGHT_COMMISSURE), point(LEFT_COMMISSURE)] as const;
  const eyeVector = sub(eyes[1], eyes[0]);
  const mouthVector = sub(corners[1], corners[0]);
  const eyeWidth = Math.hypot(eyeVector.x, eyeVector.y);
  const mouthWidth = Math.hypot(mouthVector.x, mouthVector.y);
  if (eyeWidth < 0.04 * Math.min(widthPx, heightPx) || mouthWidth < 0.35 * eyeWidth || mouthWidth > 1.6 * eyeWidth) return null;

  const horizontal = { x: eyeVector.x / eyeWidth, y: eyeVector.y / eyeWidth };
  const down = { x: -horizontal.y, y: horizontal.x };
  const mouthDown = { x: -mouthVector.y / mouthWidth, y: mouthVector.x / mouthWidth };
  const anchors = [point(GLABELLA), point(SUBNASALE), point(PHILTRUM_BASE)] as const;
  const toLip = dot(sub(anchors[2], anchors[0]), down);
  if (dot(mouthDown, down) < 0.75 || toLip < 0.35 * eyeWidth) return null;
  // A tight crop can still deliver both eyes and both lips. Use the chin to
  // extend the guide when visible or continue to just below the smile.
  const chin = landmarks[CHIN];
  const extent = chin && chin.x >= 0 && chin.x <= 1 && chin.y >= 0 && chin.y <= 1
    ? Math.max(toLip, dot(sub({ x: chin.x * widthPx, y: chin.y * heightPx }, anchors[0]), down))
    : toLip + 0.45 * mouthWidth;

  const upperLip = UPPER_INNER_LIP.map(point);
  const lowerLip = LOWER_INNER_LIP.map(point);
  // Check the central lip separation relative to smile width, in the mouth's
  // frame. A narrow or crossed contour cannot support a meaningful proposal.
  const gaps = upperLip.slice(3, 8).map((upper, index) => dot(sub(lowerLip[index + 3]!, upper), mouthDown));
  const meanGap = gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length;
  if (gaps.some((gap) => gap <= 0) || meanGap < 0.045 * mouthWidth) return null;

  // Roll-invariant head yaw: project the face forward normal (pose[8], -pose[9], pose[10])
  // onto the eye-aligned horizontal axis (pose uses +Y up, screen uses +Y down).
  const yawComponent = (pose[8]! * horizontal.x - pose[9]! * horizontal.y) / normLen;
  const headYawRad = Math.max(-Math.PI / 6, Math.min(Math.PI / 6, Math.atan2(yawComponent, facing)));

  const facialMidline = midline(anchors, extent, horizontal);
  return {
    landmarks: [
      { id: "right-pupil", point: eyes[0] },
      { id: "left-pupil", point: eyes[1] },
      { id: "right-commissure", point: corners[0] },
      { id: "left-commissure", point: corners[1] },
      { id: "glabella", point: anchors[0] },
      { id: "subnasale", point: anchors[1] },
      { id: "philtrum-base", point: anchors[2] },
      ...([["menton",152],["right-alar",98],["left-alar",327],["upper-vermilion-mid",0],["lower-vermilion-mid",17],
        ["right-inner-canthus",133],["left-inner-canthus",362]] as const).flatMap(([id,index])=>{
        const p=landmarks[index]; return p && p.x>0 && p.x<1 && p.y>0 && p.y<1
          ? [{id:"observed-portrait-"+id,point:{x:p.x*widthPx,y:p.y*heightPx}}] : [];
      }),
      ...[10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109]
        .flatMap((index,i)=>{const p=landmarks[index];return p && p.x>0 && p.x<1 && p.y>0 && p.y<1
          ? [{id:"observed-portrait-face-outline-"+i,point:{x:p.x*widthPx,y:p.y*heightPx}}]:[];}),
      ...upperLip.map((point,i)=>({id:"observed-portrait-upper-lip-"+i,point})),
      ...lowerLip.map((point,i)=>({id:"observed-portrait-lower-lip-"+i,point})),
      ...facialMidline.map((point, i) => ({ id: `observed-facial-midline-${i}`, point })),
    ],
    lines: [
      { key: "midline", points: facialMidline },
      { key: "interpupillary", points: eyes },
      { key: "commissural", points: corners },
      { key: "upperLip", points: upperLip },
      { key: "smileCurve", points: lowerLip },
    ],
    mouthOpening: [...upperLip, ...lowerLip.slice(1, -1).reverse()],
    headYawRad: Number.isFinite(headYawRad) ? headYawRad : 0,
  };
}

/** Track dental measurements independently of the fitted facial axis and original lip guides. */
export function withUpperDentalObservation(detection: FaceDetection, band: UpperToothBand | null): FaceDetection {
  if (!band) return detection;
  return {
    ...detection,
    landmarks: [...detection.landmarks,
      { id: "enamel-left", point: { x: band.minX, y: band.centralIncisalY } },
      { id: "enamel-right", point: { x: band.maxX, y: band.centralIncisalY } },
      ...(band.seamX === undefined ? [] : [{ id: "observed-upper-seam", point: { x: band.seamX, y: band.centralIncisalY } }]),
      ...band.smileCurve.map((point, i) => ({ id: `observed-upper-incisal-${i}`, point })),
    ],
  };
}
