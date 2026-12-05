/**
 * The points of a crown's form a hand can take in the Points way of the Teeth
 * stage: the zenith, the two contacts, the two incisal corners and the edge on
 * the outline; a ring below the edge that tilts the crown about its neck and a
 * grip in its middle that turns it about its long axis (sideways) or inclines it
 * to the lip (up and down); and, while the pointer is over the tooth, the fine
 * points — the two halves of the edge, the two line angles and the roundness of
 * the two corners. Every one of them changes the same model as the zones of the
 * Outline way (`toothZones.ts`, `toothPull.ts`). A side tooth shows its length grip on the cusp and the tilt ring.
 */
import type { Point, ToothDesign } from "../core/view";
import type { Camera } from "./camera";
import { toScreen } from "./camera";
import { add, dot, mul, norm, sub } from "./geometry";
import { PULL_COUNT } from "./toothPull";
import { drawnAsBody } from "./crownShape";
import { toothFrame } from "./teeth2d";
import { drawnOutline } from "./toothZones";

export type ToothPointName =
  | "zenith" | "mContact" | "dContact" | "mCorner" | "dCorner" | "edge"
  | "mHalf" | "dHalf" | "mLine" | "dLine" | "mRound" | "dRound"
  | "cusp" | "tilt" | "turn";

/** Where each point stands on a generated outline (`LAYOUT` in `crownShape.ts`). */
export const POINT_INDEX: Readonly<Partial<Record<ToothPointName, number>>> = {
  zenith: 0, mLine: 19, mContact: 32, mCorner: 47, mHalf: 55, edge: 64, dHalf: 73, dCorner: 81, dContact: 96, dLine: 110,
};
// The points the chosen tooth always shows on its outline, round it from the mesial line angle to the distal one. The
// zenith is not one of them: the neck stands on the gum, which only the Gingiva stage changes (its own zenith handles).
const MAIN: readonly ToothPointName[] = ["mLine", "mContact", "mCorner", "edge", "dCorner", "dContact", "dLine"];
// No finer points: seven on the outline are enough to take, and the outline itself is taken anywhere between them.
const FINE: readonly ToothPointName[] = [];

/** Screen px of the ring below the edge, and of a roundness point inside its corner. */
const TILT_OFFSET = 24, ROUND_OFFSET = 15;

export function toothPoints(tooth: ToothDesign, cam: Camera, near: boolean): { name: ToothPointName; at: Point; dir?: Point }[] {
  const f = toothFrame(tooth.outline);
  const S = (p: Point) => toScreen(cam, p);
  const out: { name: ToothPointName; at: Point; dir?: Point }[] = [];
  const body = drawnAsBody(tooth);
  const generated = tooth.outline.length === PULL_COUNT && !body;
  const mid = (f.vMin + f.vMax) / 2;
  const onAxis = (u: number) => add(f.zenith, add(mul(f.u, u), mul(f.v, mid)));
  if (generated) {
    for (const name of [...MAIN, ...(near ? FINE : [])]) {
      if (name === "mRound" || name === "dRound") {
        const i = POINT_INDEX[name === "mRound" ? "mCorner" : "dCorner"]!;
        const c = S(tooth.outline[i]!), a = S(tooth.outline[(i - 6 + PULL_COUNT) % PULL_COUNT]!), b = S(tooth.outline[(i + 6) % PULL_COUNT]!);
        const dir = norm(sub(mul(add(a, b), 0.5), c));
        out.push({ name, at: add(c, mul(dir, ROUND_OFFSET)), dir });
      } else out.push({ name, at: S(tooth.outline[POINT_INDEX[name]!]!) });
    }
  }
  let edge = generated ? tooth.outline[POINT_INDEX.edge!]! : onAxis(f.length);
  if (body && tooth.outline.length >= 3) {
    // Take the incisal extremity of the drawn silhouette, including tilted and legacy outlines.
    const along = (p: Point) => dot(sub(p, f.zenith), f.u);
    edge = drawnOutline(tooth).reduce((tip, p) => along(p) > along(tip) ? p : tip);
    out.push({ name: "cusp", at: S(edge), dir: f.u });
  }
  out.push({ name: "tilt", at: add(S(edge), mul(f.u, TILT_OFFSET)) });
  // No grip in the middle: a press inside the tooth moves it (with ⌘ it turns it, `toothZones.ts`); a grip there took the
  // press meant to move the tooth.
  return out;
}

export const isFinePoint = (name: ToothPointName) => FINE.includes(name);
