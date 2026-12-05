/**
 * A pinhole camera that sees the arch (`archForm.ts`): no lens distortion.
 *
 * The camera looks at the incisal contact of the centrals from `distanceMm` in front of it; it is
 * turned about the arch by `yaw` (about the vertical; +: the camera moves to the patient's right, so
 * that side of the row, the photo's left, faces it more), `pitch` (about the row's left–right axis; +: the camera looks
 * up at the row from below) and `roll` (about its own axis; +: the picture turns clockwise). The
 * incisal contact lands at `(cx, cy)` in the photograph, and a millimetre there spans
 * `pxPerMm` pixels; the focal length is `pxPerMm · distanceMm`.
 *
 * Distortion, in the sense a dentist uses it: a retracted photograph is taken from 30–50 cm with a
 * macro lens, so a premolar 15–20 mm behind the incisors is 4–6 % smaller and seen a little more from
 * the front; a portrait from 1.5–2 m hardly changes either.
 */
import type { Vec3 } from "./archForm";

export type ArchCamera = {
  readonly pxPerMm: number;
  readonly distanceMm: number;
  readonly yaw: number;
  readonly pitch: number;
  readonly roll: number;
  readonly cx: number;
  readonly cy: number;
};

export type Projected = { readonly x: number; readonly y: number; /** Distance along the optical axis, mm. */ readonly depth: number };

/** Arch frame (x left, y up, z back) → the camera's frame (x right in the picture, y down, z ahead), mm. */
export function toCamera(cam: ArchCamera, p: Vec3): Vec3 {
  const cyw = Math.cos(cam.yaw), syw = Math.sin(cam.yaw);
  const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
  const cr = Math.cos(cam.roll), sr = Math.sin(cam.roll);
  // Yaw about the vertical (y).
  const x1 = p.x * cyw - p.z * syw;
  const z1 = p.x * syw + p.z * cyw;
  const y1 = p.y;
  // Pitch about the left–right axis: from below (+) the row's back rises in the picture.
  const y2 = y1 * cp - z1 * sp;
  const z2 = y1 * sp + z1 * cp;
  // Picture axes: x right, y down.
  const X = x1, Y = -y2;
  // Roll about the optical axis (clockwise in the picture for +).
  return { x: X * cr - Y * sr, y: X * sr + Y * cr, z: z2 + cam.distanceMm };
}

export function project(cam: ArchCamera, p: Vec3): Projected {
  const c = toCamera(cam, p);
  const f = cam.pxPerMm * cam.distanceMm;
  const z = Math.max(1e-3, c.z);
  return { x: cam.cx + (f * c.x) / z, y: cam.cy + (f * c.y) / z, depth: z };
}

/** The camera's position in the arch frame, mm. */
export function cameraPosition(cam: ArchCamera): Vec3 {
  // `toCamera` inverted for the camera's own point: z2 = −d, x1 = y2 = 0, back through pitch and yaw.
  const d = cam.distanceMm;
  const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
  const cyw = Math.cos(cam.yaw), syw = Math.sin(cam.yaw);
  return { x: -d * cp * syw, y: -d * sp, z: -d * cp * cyw };
}
