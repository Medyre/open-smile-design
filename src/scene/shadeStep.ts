/**
 * The colour a designed crown is drawn in, against the person's own teeth on the same photograph (CIELAB LCh,
 * the photo's light divided out, `photoLight.ts`): the default on a retracted photograph alone
 * (`lighterThanOwn`) and the step from the person's teeth to the crowns (`crownShadeStep`).
 */
import { SHADE_PRESETS, shadeLch, stepNearestLightness, type Lch } from "../core/shade";
import type { ToothShade } from "../core/view";
import type { PhotoLighting } from "./photoLight";

export type OwnLch = { readonly l: number; readonly c: number; readonly h: number };

/**
 * How far a default crown may stand from the person's teeth as the photo shows them (the middle of their
 * centrals and laterals, stains, necks and all) and still read as their own teeth made good rather than a new
 * white row: 10 L* lighter and 7 C* paler at most, about three steps of a shade guide (3.3 L*, 2.4 C*). Our
 * choice, from the twelve real photographs: two steps over their clearer enamel stood 8.7–12.6 L* over that
 * middle; 8 brought the default down to the person's own lightness on four of them (not lighter, as wanted).
 */
const BELIEVABLE_LIGHTER = 10, BELIEVABLE_PALER = 7;

/**
 * The person's teeth a little lighter: their upper front teeth under the design (their clearer enamel), about
 * one and a half steps of a shade guide lighter (L* +5, C* −3.6), in their hue. Where the lower front teeth
 * show, which stay in the picture beside the crowns, the default is held near them as well: no more than
 * 10 L* lighter and 9 C* paler than the lowers, its hue turned a quarter of the way to theirs. On real
 * photographs the lowers were 7–15 C* more chromatic than the uppers read under the crowns, and a default
 * from the uppers alone came out grey-white beside yellow lowers (03: 15 L* lighter and 10 b* bluer than
 * them); averaging the two outright turned 03's crowns pink (the lowers' hue, 48°, in the photo's light).
 * Also within BELIEVABLE_* of the middle of the uppers, and within the ladder's range.
 */
export function lighterThanOwn(own: OwnLch, teeth?: OwnLch, lowers?: OwnLch): { l: number; c: number; h: number } {
  const lightest = SHADE_PRESETS[0]!.lch;
  let l = Math.min(lightest.l, own.l + 5), c = Math.max(lightest.c, own.c - 3.6), h = own.h;
  if (lowers) {
    l = Math.min(l, Math.max(own.l, lowers.l + 10));
    c = Math.max(c, Math.min(Math.max(own.c, lowers.c), lowers.c - 9));
    h = own.h + 0.25 * ((((lowers.h - own.h) % 360) + 540) % 360 - 180);
  }
  if (teeth) { l = Math.min(l, Math.max(own.l, teeth.l + BELIEVABLE_LIGHTER)); c = Math.max(c, Math.min(own.c, teeth.c - BELIEVABLE_PALER)); }
  return { l, c, h: (h + 360) % 360 };
}

/**
 * Choose a step by lightness, but check the saturation it brings with it.
 * In a dim photograph the middle can be pale and still fall on the deepest
 * step. The photo's warm light would then be added to a saturated colour.
 * Use a chroma target no warmer than the upper enamel, even if a shadow
 * below it was read as a lower tooth. The lightness limit takes precedence
 * when low chroma would otherwise take a dark tooth to absolute white.
 */
export function initialCrownShade(own: OwnLch, middle?: OwnLch, lowers?: OwnLch): Lch {
  const proposal = lighterThanOwn(own, middle, lowers);
  const step = SHADE_PRESETS[1]!.lch.c - SHADE_PRESETS[0]!.lch.c;
  const chroma = Math.max(own.c - step, Math.min(own.c, proposal.c));
  const closest = SHADE_PRESETS.reduce((a, b) => Math.abs(a.lch.c - chroma) <= Math.abs(b.lch.c - chroma) ? a : b);
  const limit = Math.min(own.l, middle?.l ?? own.l) + BELIEVABLE_LIGHTER;
  return stepNearestLightness(Math.max(proposal.l, Math.min(closest.lch.l, limit))).lch;
}

export type ShadeStep = {
  /** The person's own teeth (their clearer enamel under the design), the light divided out. */
  readonly own: OwnLch;
  /** The crowns' shade: the chosen one, or the default on a photograph alone. */
  readonly crown: OwnLch;
  readonly dL: number;
  readonly dC: number;
  /** Degrees, the shorter way round (−180…180). */
  readonly dh: number;
};

/**
 * The step the rendered crowns take against the person's own teeth on this photograph: from their clearer
 * enamel (`PhotoLighting.ownEnamel`) to the crowns' shade — the shade chosen, or, with none chosen on a
 * retracted photograph alone, the default (`lighterThanOwn`); beside a portrait with none chosen, the
 * ladder's default. Pure. Null where the person's own enamel was not read (no crowns placed on a retracted
 * photograph). Both in the shade's space (the light divided out), so a step applied to anything seen in this
 * photograph's light moves it as the crowns are moved.
 */
export function crownShadeStep(lighting: PhotoLighting, chosen: ToothShade | undefined, alone: boolean): ShadeStep | null {
  const own = lighting.ownEnamel;
  if (!own) return null;
  const crown = chosen || !alone ? shadeLch(chosen) : lighterThanOwn(own, lighting.ownTeeth, lighting.ownLowers);
  const dh = ((((crown.h - own.h) % 360) + 540) % 360) - 180;
  return { own, crown, dL: crown.l - own.l, dC: crown.c - own.c, dh };
}
