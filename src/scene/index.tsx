/**
 * The scene's public face. The screen imports from here and nowhere deeper.
 */
import type { Photo, SceneProps, ViewPlan } from "../core/view";
import { proposeDemoPlan as propose } from "./propose";
export { proposeFromLandmarks, reproposeFromGuides } from "./propose";
import { Scene as SceneView } from "./Scene";
import { SmileMark as Mark } from "./SmileMark";

/** The photo with what is drawn on it: pan, zoom, lines, teeth, before / after. */
export function Scene(props: SceneProps) {
  return <SceneView {...props} />;
}

/** The module's own drawing: a smile curve with the outlines of the front teeth. */
export function SmileMark(props: { readonly animate?: boolean }) {
  return <Mark {...props} />;
}

/**
 * A plausible first proposal for a photo, so the screen can be built and
 * judged before face detection and proportions exist. Replaced by lanes B, C.
 */
export function proposeDemoPlan(photo: Photo): ViewPlan {
  return propose(photo);
}
