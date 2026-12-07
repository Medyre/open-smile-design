/**
 * The passes of a retracted photograph after the crowns are drawn: the side teeth shaded into the corridor, the
 * contacts closed, the gum brought down to necks moved below it (`carryGumDown`), and no crown redder than the
 * person's own teeth (`holdCrownHue`). Called by `paintLayers` (`paint.ts`).
 */
import type { Point, ToothDesign } from "../core/view";
import {
  closeContacts,
  gumLikeness,
  shadeEmbrasures,
  shapeJoints,
  softenMask,
  type JointInLayer,
  corridorColour,
  corridorShade,
} from "./photoComposite";
import { type PhotoLighting } from "./photoLight";
import { toothJoints } from "./joints";
import { designedGum, gumLevelAt, type GumRegion } from "./designedGum";

import { inDrawingOrder } from "./targets";
import { toothOutlinePath } from "./outlinePath";
import { shadeWarmth } from "./mouthMask";

/**
 * The retracted photograph has the same dark towards the ends of the arch as a
 * smile: the flash lights the front teeth and the premolars stand in the shade
 * of the retracted cheeks. A crown drawn there at the brightness of the
 * centrals is the brightest thing at the end of the row and reads as pasted
 * on, so the crowns take the corridor's shade from the photo's own teeth under
 * them (`corridorShade`, the same rule as on the portrait), at most at
 * `CORRIDOR_STRENGTH` of it. `outlines` is the mask of the designed crowns
 * (alpha), `reach` the part that may be shaded, `pixels` the drawn layer, all
 * of the same size as `original`.
 */
/**
 * The share of the photo's own fall of light at the ends taken over: the design stays a little lighter than the
 * teeth it replaces. At 0.7 a premolar drawn in a corridor where the photo's own premolars are barely seen stood
 * three times brighter than they do and read as a cut-out; 0.88 leaves it visible and in the shade.
 */
export const CORRIDOR_STRENGTH = 0.88;

/** Degrees a crown's hue turns towards orange in the corridor's shade, in full from 0.6 of the lit front's light down. */
export const CORRIDOR_HUE_TURN = 12;
/** The hue that turn stops at, degrees. */
export const CORRIDOR_HUE_FLOOR = 60;

/**
 * The hue (degrees) a crown's colour takes in the corridor, where `light` is the column's share of the lit front's.
 * A yellow darkened on its three channels alike keeps its hue and reads olive; the person's own teeth there are lit
 * off the cheek and the gum and stand nearer orange than their front teeth (by 5–20° on a warm photograph). A pale
 * colour in shade is grey-cream, not olive, and turned it read pink: the turn comes in with the chroma (none under
 * 10 C*, whole at 18).
 */
export function corridorHue(hueDeg: number, chroma: number, light: number): number {
  const most = CORRIDOR_HUE_TURN * Math.min(1, Math.max(0, 1 - light) / 0.4) * Math.min(1, Math.max(0, (chroma - 10) / 8));
  return Math.max(Math.min(hueDeg, CORRIDOR_HUE_FLOOR), hueDeg - most);
}

/** The lit front of a row (sRGB 0..1): the median colour of its middle fifth of columns, null if too little is there. */
export function litFrontOf(pixels: Uint8ClampedArray, inside: Uint8Array, colTop: Int32Array, colBottom: Int32Array, rw: number): [number, number, number] | null {
  let minX = rw, maxX = -1;
  for (let x = 0; x < rw; x++) if (colTop[x]! >= 0) { if (x < minX) minX = x; maxX = x; }
  if (maxX - minX < 16) return null;
  const mid = (minX + maxX) / 2, half = (maxX - minX) * 0.1;
  const lums: { l: number; p: number }[] = [];
  for (let x = Math.ceil(mid - half); x <= Math.floor(mid + half); x++) {
    for (let y = colTop[x]!; y >= 0 && y <= colBottom[x]!; y++) {
      const i = y * rw + x, p = i * 4;
      if (!inside[i] || pixels[p + 3]! < 200) continue;
      lums.push({ l: 0.2126 * pixels[p]! + 0.7152 * pixels[p + 1]! + 0.0722 * pixels[p + 2]!, p });
    }
  }
  if (lums.length < 12) return null;
  lums.sort((a, b) => a.l - b.l);
  const at = lums[Math.floor(lums.length * 0.75)]!.p;
  return [pixels[at]! / 255, pixels[at + 1]! / 255, pixels[at + 2]! / 255];
}

/**
 * The contacts between neighbouring crowns (`closeContacts`): each crown's own pixels, by index, in the
 * window; the stretch where two neighbours touch from `toothJoints` (the gingival embrasure's corner to the
 * contact's incisal end), the nearer of the two its mesial one.
 */
export function closeRetractedContacts(pixels: Uint8ClampedArray, original: Uint8ClampedArray, teeth: readonly ToothDesign[], gumLine: readonly Point[] | undefined, rw: number, rh: number, scale: number, ox: number, oy: number, ownEdge?: readonly Point[]): void {
  // Gum is told from an old neck in the photograph's own light (`inLightOf`).
  inLightOf(gumYellowOf(original), () => closeContactsOf(pixels, original, teeth, gumLine, rw, rh, scale, ox, oy, ownEdge));
}
function closeContactsOf(pixels: Uint8ClampedArray, original: Uint8ClampedArray, teeth: readonly ToothDesign[], gumLine: readonly Point[] | undefined, rw: number, rh: number, scale: number, ox: number, oy: number, ownEdge?: readonly Point[]): void {
  if (teeth.length < 2 || teeth.length > 250) return;
  const canvas = document.createElement("canvas");
  canvas.width = rw; canvas.height = rh;
  const cg = canvas.getContext("2d", { willReadFrequently: true });
  if (!cg) return;
  cg.setTransform(scale, 0, 0, scale, ox, oy);
  const order = inDrawingOrder(teeth);
  order.forEach((tooth, k) => { cg.fillStyle = `rgb(${k + 1},0,0)`; cg.fill(toothOutlinePath(tooth)); });
  const data = cg.getImageData(0, 0, rw, rh).data;
  const ids = new Uint8Array(rw * rh);
  for (let i = 0; i < rw * rh; i++) if (data[i * 4 + 3] === 255 && data[i * 4 + 1] === 0 && data[i * 4 + 2] === 0) ids[i] = data[i * 4]!;
  const index = new Map(order.map((tooth, k) => [tooth.fdi, k + 1] as const));
  const central = teeth.find((tooth) => tooth.fdi % 10 === 1);
  const mm = central ? (Math.max(...central.outline.map((q) => q.x)) - Math.min(...central.outline.map((q) => q.x))) * scale / 8.6 : 10;
  const regions = designedGum(teeth, gumLine);
  const pairs: { near: number; far: number; span: [number, number] }[] = [];
  const shaped: JointInLayer[] = [];
  for (const joint of toothJoints(teeth)) {
    const m = index.get(joint.mesial), d = index.get(joint.distal);
    if (!m || !d) continue;
    if (!joint.contact) continue;
    const papilla = regions.find((region) => region.kind === "papilla" && region.fdis[0] === joint.mesial && region.fdis[1] === joint.distal);
    // Where the designed papilla comes down between the two, the slit is closed only along the stretch where they
    // touch: above it the papilla fills the embrasure (closed with the crowns' edges, it drew them as one block).
    const top = papilla && joint.contactTop ? joint.contactTop.y - 0.25 * mm / scale
      : joint.gingival ? Math.min(joint.gingival.mesial.y, joint.gingival.distal.y) : joint.contact.y;
    const nearIsDistal = joint.nearer === joint.distal;
    pairs.push({ near: nearIsDistal ? d : m, far: nearIsDistal ? m : d, span: [top * scale + oy, joint.contact.y * scale + oy] });
    const dm = joint.depthMm.mesial, dd = joint.depthMm.distal;
    shaped.push({
      near: nearIsDistal ? d : m, far: nearIsDistal ? m : d,
      contact: { x: joint.contact.x * scale + ox, y: joint.contact.y * scale + oy },
      gingivalY: joint.gingival ? Math.min(joint.gingival.mesial.y, joint.gingival.distal.y) * scale + oy : null,
      incisalY: joint.incisal ? {
        near: (nearIsDistal ? joint.incisal.distal.y : joint.incisal.mesial.y) * scale + oy,
        far: (nearIsDistal ? joint.incisal.mesial.y : joint.incisal.distal.y) * scale + oy,
      } : null,
      depthStepMm: joint.nearer === "level" || dm === null || dd === null ? 0 : Math.abs(dd - dm),
    });
  }
  closeContacts(pixels, ids, rw, rh, pairs, Math.max(1, Math.round(0.6 * mm)));
  // The designed gum (`designedGum`): the papilla between each two neighbours and the margin over a crown whose
  // neck stands below the gum the photograph has, each soft-edged over about 0.15 mm.
  const maskOf = (kind: GumRegion["kind"], soften = 0.15): Float32Array | undefined => {
    const gum = regions.filter((region) => region.kind === kind);
    if (!gum.length) return undefined;
    cg.setTransform(1, 0, 0, 1, 0, 0);
    cg.clearRect(0, 0, rw, rh);
    cg.setTransform(scale, 0, 0, scale, ox, oy);
    cg.fillStyle = "#fff";
    for (const region of gum) {
      cg.beginPath();
      region.outline.forEach((q, k) => (k ? cg.lineTo(q.x, q.y) : cg.moveTo(q.x, q.y)));
      cg.closePath();
      cg.fill();
    }
    const m = cg.getImageData(0, 0, rw, rh).data;
    const mask = new Float32Array(rw * rh);
    for (let i = 0; i < rw * rh; i++) mask[i] = m[i * 4 + 3]! / 255;
    // Soft outwards only: blurred alone, a narrow band (over a canine's shoulder) never reached full cover and the old
    // tooth showed through it pale; the region itself stays whole and its edge fades over `soften` mm beyond it.
    const hard = mask.slice();
    softenMask(mask, rw, rh, soften * mm);
    // Outwards it fades as the square of the blur: soft at the edge, nothing a few pixels beyond (the design's gum
    // changes nothing of the photograph beyond its own soft edge, `design-covers.pw.ts`).
    for (let i = 0; i < rw * rh; i++) mask[i] = Math.max(hard[i]!, mask[i]! * mask[i]!);
    // Under a crown's edge the region is whole for about a third of a millimetre in: the gum goes under the crown
    // there (`carryGumDown`) and shows only where its edge is soft (the neck fading out); faded there with the rest,
    // the old tooth's neck showed through the soft edge as an orange line down each side of a papilla.
    const under = hard.slice();
    softenMask(under, rw, rh, UNDER_CROWN_MM * mm);
    for (let i = 0; i < rw * rh; i++) if (ids[i] && under[i]! > 0.02) mask[i] = 1;
    return mask;
  };
  shapeJoints(pixels, original, ids, rw, rh, shaped, mm);
  // The old upper teeth's edge in the layer, below which the lower teeth are left as they are.
  const edge = ownEdge && ownEdge.length ? [...ownEdge].map((q) => ({ x: q.x * scale + ox, y: q.y * scale + oy })).sort((p, q) => p.x - q.x) : null;
  const edgeAt = edge ? (x: number) => {
    // A little short of it: between two teeth the old edge, read at their middles, stands lower than the embrasure.
    if (x <= edge[0]!.x) return edge[0]!.y - 0.3 * mm;
    for (let k = 1; k < edge.length; k++) {
      const p = edge[k - 1]!, q = edge[k]!;
      if (x <= q.x) return p.y + ((x - p.x) / Math.max(1e-6, q.x - p.x)) * (q.y - p.y) - 0.3 * mm;
    }
    return edge[edge.length - 1]!.y - 0.3 * mm;
  } : undefined;
  // Only inside the embrasure's own shape (`maskOf` softens outwards; here the shade fades inwards).
  const embrasure = maskOf("embrasure", 0);
  if (embrasure) shadeEmbrasures(pixels, original, ids, rw, rh, embrasure, mm, edgeAt);
  // The margin lies above the crowns' shown necks, under the crowns: a crown as shown (its outline here, `ids`)
  // always covers it. (Laid over the painted bodies, whose necks run on to the gum line, it drew a dark streak
  // inside both laterals on a real photo.) After the joints' pass, which reads gum in the layer as the
  // photograph's (laid before it, a margin was drawn down a crown as a pink bar, photo 04).
  // Soft outwards over 0.15 mm and whole inside (`maskOf`): the design's gum, like its crowns, changes nothing of
  // the photograph beyond its own soft edge (`design-covers.pw.ts`).
  // The gum beside a canine's shoulder: the photograph's own gum carried down from just above the region, mirrored
  // about its top, so it keeps the gum's texture and light (a flat colour read as a pasted pale block).
  // Each region's gum goes under the crowns (`ids`), which keep their own edges over it.
  const line = new Float32Array(rw).fill(NaN);
  for (let x = 0; x < rw; x++) { const level = gumLevelAt(gumLine, (x - ox) / scale); if (level !== null) line[x] = level * scale + oy; }
  // The margins, the gum beside a side tooth's shoulder and the papillae, woven as one: the photograph's own gum
  // carried down over them, its texture and light, not a flat colour (a flat band read as a pale smear in the gum).
  // The papilla fills the gingival embrasure between two crowns down to their contact: left as the photograph had it,
  // the old teeth's necks and the dark between them showed there. Woven each from its own top, two regions that meet
  // drew a light line where one ended over the other.
  const gum = (["shoulder", "margin", "papilla"] as const).map((kind) => maskOf(kind)).filter((m): m is Float32Array => !!m);
  if (gum.length) {
    const all = gum[0]!;
    for (const m of gum.slice(1)) for (let i = 0; i < rw * rh; i++) if (m[i]! > all[i]!) all[i] = m[i]!;
    const unwoven = pixels.slice();
    carryGumDown(pixels, original, rw, rh, all, GUM_STRIP_MM * mm, GUM_SKIP_MM * mm, ids, line);
    rollBackStreaks(pixels, original, rw, rh, all, ids, embrasure, unwoven, 0.8 * mm);
  } else if (embrasure) rollBackStreaks(pixels, original, rw, rh, embrasure, ids);
}

/**
 * The person's own lower teeth covered round the designed lower crowns: the upper row's own pass
 * (`closeRetractedContacts`: the papilla between two crowns, the gum continued to a neck that stands off it, the shade
 * of an embrasure, each from the photograph's own pixels and rolled back where it does not come out clean) on the
 * window turned upside down. Turned so, a lower tooth is exactly an upper one (quadrant 4 as 1, 3 as 2), the lower
 * gum line is a gum line over the row, and the lower teeth's own edge is the edge the old teeth end at. `keep`: per
 * pixel, nonzero where the layer stays as it is whatever the pass lays (the upper crowns, what stands above the
 * lower teeth). Nothing of the lower gum is fitted or planned: this only covers the old teeth.
 */
export function coverOwnLowerTeeth(pixels: Uint8ClampedArray, original: Uint8ClampedArray, lower: readonly ToothDesign[], lowerGum: readonly Point[], lowerEdge: readonly Point[] | undefined, rw: number, rh: number, scale: number, ox: number, oy: number, keep?: Uint8Array): void {
  if (lower.length < 2 || lowerGum.length < 2) return;
  const turn = (data: Uint8ClampedArray) => {
    const out = new Uint8ClampedArray(data.length), row = 4 * rw;
    for (let y = 0; y < rh; y++) out.set(data.subarray(y * row, (y + 1) * row), (rh - 1 - y) * row);
    return out;
  };
  const up = (p: Point) => ({ x: p.x, y: -p.y });
  const teeth = lower.map((tooth) => ({ ...tooth, fdi: tooth.fdi - 30, outline: tooth.outline.map(up) }) as ToothDesign);
  const gum = [...lowerGum].map(up).sort((a, b) => a.x - b.x);
  const turned = turn(pixels);
  closeRetractedContacts(turned, turn(original), teeth, gum, rw, rh, scale, ox, rh - 1 - oy, lowerEdge?.length ? lowerEdge.map(up) : undefined);
  const back = turn(turned);
  for (let i = 0; i < rw * rh; i++) {
    if (keep?.[i]) continue;
    const o = 4 * i;
    pixels[o] = back[o]!; pixels[o + 1] = back[o + 1]!; pixels[o + 2] = back[o + 2]!; pixels[o + 3] = back[o + 3]!;
  }
}

/** A horizontal line or step this much (0-255 luminance) beyond what the photograph has there is a woven streak. */
export const STREAK_EXCESS = 6;

/**
 * Where what the passes laid over the photograph between and above the crowns (the woven gum, the papillae, the
 * shaded embrasures; `region` and `also`, outside the crowns `crowns`) came out as streaks, specks or a pasted block,
 * the photograph's own pixels instead: better the old teeth as they are than smeared pixels. A streak is a line or a
 * step at least three pixels long that the photograph itself has not there: across (a sample repeated down a band, a
 * row of the strip mirrored, a slit filled every other row; on a real photograph the gum between a canine and its
 * premolar came out in horizontal stripes) or down (the straight side of a woven block where it ends on the
 * photograph's gum). A speck is a pixel standing out of its neighbours as the photograph's does not (a dark sample
 * copied down beside a crown's edge). There the layer is made transparent, softly over two pixels round it; from a
 * seam, what was woven (`unwoven`: the layer before the weaving) over the photograph's own gum goes as far as
 * `floodPx`, and a piece of it those floods cut off; by a crown, the few pixels not judged between what goes and the
 * crown go with it; under a crown's soft edge the layer is as it was before the gum went under it. Returns how many
 * pixels were found wrong.
 */
export function rollBackStreaks(pixels: Uint8ClampedArray, original: Uint8ClampedArray, rw: number, rh: number, region: Float32Array, crowns?: Uint8Array, also?: Float32Array, unwoven?: Uint8ClampedArray, floodPx = Infinity): number {
  const n = rw * rh;
  const seen = new Float32Array(n), photo = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = 4 * i, a = pixels[p + 3]! / 255;
    const lo = 0.2126 * original[p]! + 0.7152 * original[p + 1]! + 0.0722 * original[p + 2]!;
    photo[i] = lo;
    seen[i] = a * (0.2126 * pixels[p]! + 0.7152 * pixels[p + 1]! + 0.0722 * pixels[p + 2]!) + (1 - a) * lo;
  }
  // What is judged is outside the crowns (a crown's soft edge over the gum is a step at every pixel of it); what is
  // given back includes that soft edge, which the gum goes under (`carryGumDown`).
  const soft = (i: number) => !!crowns?.[i] && !!unwoven && unwoven[4 * i + 3]! < 230;
  const inRegion = (i: number) => (region[i]! > 0.01 || (also?.[i] ?? 0) > 0.01) && (!crowns?.[i] || soft(i));
  // Nor two pixels round a crown: its antialiased silhouette reaches past its outline, and there every row is a step.
  const nearCrown = new Uint8Array(n);
  if (crowns) for (let i = 0; i < n; i++) {
    if (!crowns[i]) continue;
    const x = i % rw, y = (i - x) / rw;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < rw && yy < rh) nearCrown[yy * rw + xx] = 1;
    }
  }
  const own = (i: number) => inRegion(i) && !nearCrown[i] && pixels[4 * i + 3]! >= 8;
  const bad = new Uint8Array(n), seam = new Uint8Array(n);
  let count = 0;
  const mark = (i: number) => { if (!bad[i]) { bad[i] = 1; count++; } };
  // Lines and steps across the rows (a stripe) and down the columns (a seam): how much more of a line (a second
  // difference across it, beyond the one along it) and of a step the layer shows than the photograph does. Along it
  // only what is of the region counts: beside a crown's edge (a slit two pixels wide) a line is judged across alone.
  for (const [along, across] of [[1, rw], [rw, 1]] as const) {
    const excess = new Float32Array(n);
    const side = (v: Float32Array, i: number) => {
      const l = own(i - along) ? v[i - along]! : v[i]!, r = own(i + along) ? v[i + along]! : v[i]!;
      return Math.max(Math.abs(v[i]! - 0.5 * (l + r)), 0.5 * (Math.abs(r - v[i]!) + Math.abs(v[i]! - l)));
    };
    const lineOf = (v: Float32Array, i: number) => Math.abs(v[i]! - 0.5 * (v[i - across]! + v[i + across]!)) - side(v, i);
    const stepOf = (v: Float32Array, i: number) => Math.abs(v[i + across]! - v[i]!) - 2 * side(v, i);
    // What the photograph has about here, not at this pixel alone: a gum lined across by its own texture, woven down,
    // has its lines a row or two from where the photograph has them, and is no streak.
    const plain = (v: Float32Array, i: number, step: boolean) => {
      const sd = Math.max(Math.abs(v[i]! - 0.5 * (v[i - along]! + v[i + along]!)), 0.5 * (Math.abs(v[i + along]! - v[i]!) + Math.abs(v[i]! - v[i - along]!)));
      return Math.max(0, step ? Math.abs(v[i + across]! - v[i]!) - 2 * sd : Math.abs(v[i]! - 0.5 * (v[i - across]! + v[i + across]!)) - sd);
    };
    const photoLine = new Float32Array(n), photoStep = new Float32Array(n);
    for (let y = 1; y < rh - 1; y++) for (let x = 1; x < rw - 1; x++) {
      const i = y * rw + x;
      photoLine[i] = plain(photo, i, false); photoStep[i] = plain(photo, i, true);
    }
    // Nor than the photograph's gum has anywhere: woven over an old tooth, gum brings its own texture where the photograph
    // had smooth enamel (a gum lined across, as the synthetic photograph's, laid bare the old teeth at every papilla).
    const gumLevel = (map: Float32Array) => {
      const v: number[] = [];
      for (let i = 0; i < n; i += 3) {
        const q = 4 * i;
        if (gumLikeness(original[q]! / 255, original[q + 1]! / 255, original[q + 2]! / 255) > 0.5) v.push(map[i]!);
      }
      if (v.length < 50) return 0;
      v.sort((a, b) => a - b);
      return v[Math.floor(0.9 * (v.length - 1))]!;
    };
    const textureLine = gumLevel(photoLine), textureStep = gumLevel(photoStep);
    for (const map of [photoLine, photoStep]) for (const [stride, reach] of [[along, 2], [across, 4]] as const) {
      const was = map.slice();
      for (let i = 0; i < n; i++) {
        let most = was[i]!;
        for (let k = 1; k <= reach; k++) {
          const a = i - k * stride, b = i + k * stride;
          if (a >= 0) most = Math.max(most, was[a]!);
          if (b < n) most = Math.max(most, was[b]!);
        }
        map[i] = most;
      }
    }
    for (let y = 1; y < rh - 1; y++) for (let x = 1; x < rw - 1; x++) {
      const i = y * rw + x;
      if (!own(i) || !own(i - across) || !own(i + across)) continue;
      const line = Math.max(0, lineOf(seen, i)) - Math.max(photoLine[i]!, textureLine);
      const step = 0.6 * (Math.max(0, stepOf(seen, i)) - Math.max(photoStep[i]!, textureStep));
      excess[i] = Math.max(line, step);
    }
    // Three pixels in a run over the threshold, or the whole of a narrower slit.
    for (let y = 1; y < rh - 1; y++) for (let x = 1; x < rw - 1; x++) {
      const i = y * rw + x;
      if (excess[i]! <= STREAK_EXCESS) continue;
      let lo = 0, hi = 0, wide = 1;
      const inside = (k: number) => { const j = i + k * along, jx = j % rw, jy = (j - jx) / rw; return jx >= 1 && jx < rw - 1 && jy >= 1 && jy < rh - 1 && own(j); };
      while (lo < 2 && inside(-(lo + 1))) { lo++; wide++; }
      while (hi < 2 && inside(hi + 1)) { hi++; wide++; }
      let over = 1, k = 1;
      while (k <= lo && excess[i - k * along]! > STREAK_EXCESS) { over++; k++; }
      k = 1;
      while (k <= hi && excess[i + k * along]! > STREAK_EXCESS) { over++; k++; }
      if (over >= Math.min(3, wide)) { mark(i); if (along === rw) seam[i] = 1; }
    }
  }
  // Specks: a pixel further from the middle of its neighbours outside the crowns than the photograph's is from its own.
  const around = [-rw - 1, -rw, -rw + 1, -1, 1, rw - 1, rw, rw + 1];
  const middle = (v: Float32Array, i: number) => {
    const q = around.filter((d) => !crowns?.[i + d]).map((d) => v[i + d]!).sort((a, b) => a - b);
    return q.length < 4 ? NaN : q.length % 2 ? q[q.length >> 1]! : 0.5 * (q[(q.length >> 1) - 1]! + q[q.length >> 1]!);
  };
  // Beside a crown too, but there only a dark one (its antialiased silhouette is a light one at every pixel).
  for (let y = 1; y < rh - 1; y++) for (let x = 1; x < rw - 1; x++) {
    const i = y * rw + x;
    if (!inRegion(i) || crowns?.[i] || pixels[4 * i + 3]! < 8) continue;
    const ms = middle(seen, i), mp = middle(photo, i);
    if (!Number.isFinite(ms) || (nearCrown[i] && seen[i]! > ms)) continue;
    if (Math.abs(seen[i]! - ms) - Math.abs(photo[i]! - mp) > 2.5 * STREAK_EXCESS) mark(i);
  }
  if (!count) return 0;
  const whole = new Uint8Array(n), rim = new Uint8Array(n);
  // How near each pixel stands to one marked in `marks`, in pixels (the larger of across and down), up to two; 9 further.
  const nearTo = (...marks: Uint8Array[]) => {
    const near = new Uint8Array(n).fill(9);
    for (let i = 0; i < n; i++) {
      if (!marks.some((m) => m[i])) continue;
      const x = i % rw, y = (i - x) / rw;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= rw || yy >= rh) continue;
        const j = yy * rw + xx, d = Math.max(Math.abs(dx), Math.abs(dy));
        if (d < near[j]!) near[j] = d;
      }
    }
    return near;
  };
  // An old tooth the photograph is not given back over (below): what stays woven there neither counts as gone nor lets
  // what goes back run on from it. Its light enamel anywhere; between two new crowns, any of it, its yellow or orange
  // neck too (`oldToothBetween`).
  // (Its light enamel, peach as it is by the gum, is told from the gum by the photograph's gum about it, as between crowns.)
  const between = crowns ? betweenCrowns(crowns, rw, rh, Number.isFinite(floodPx) ? Math.round(3 * floodPx) : 24) : undefined;
  const gumThere = gumAtHeight(original, rw, rh, Number.isFinite(floodPx) ? Math.max(3, Math.round(1.25 * floodPx)) : 12);
  const sparedAt = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!inRegion(i)) continue;
    const q = 4 * i, r = original[q]! / 255, g = original[q + 1]! / 255, b = original[q + 2]! / 255;
    const gum = [gumThere[3 * i]!, gumThere[3 * i + 1]!, gumThere[3 * i + 2]!] as const;
    const light = 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45;
    if ((light && (gumLikeness(r, g, b) < 0.3 || (Number.isFinite(gum[0]) && oldToothBetween(original[q]!, original[q + 1]!, original[q + 2]!, gum))))
      || (between?.[i] && oldToothBetween(original[q]!, original[q + 1]!, original[q + 2]!, gum))) sparedAt[i] = 1;
  }
  const spared = (i: number) => sparedAt[i] === 1;
  let near: Uint8Array;
  if (unwoven) {
    const woven = (i: number) => pixels[4 * i] !== unwoven[4 * i] || pixels[4 * i + 3] !== unwoven[4 * i + 3];
    const changed = (i: number) => own(i) && woven(i);
    const gumUnder = (i: number) => gumLikeness(original[4 * i]! / 255, original[4 * i + 1]! / 255, original[4 * i + 2]! / 255) >= 0.3;
    const unlike = (i: number) => gumUnder(i) && Math.abs(seen[i]! - photo[i]!) > STREAK_EXCESS;
    const alike = (i: number) => gumUnder(i) && Math.abs(seen[i]! - photo[i]!) <= STREAK_EXCESS;
    // From a seam down a column, on into what was woven over the photograph's own gum (gum there already, only lighter
    // or darker than the band brought down over it): a block woven over a shadowed gum kept its other three sides. Not
    // further than `floodPx`: a whole margin's band went with one streak in it. (From every streak, and with each
    // patch whose outline was a quarter wrong taken whole, the margins along a whole row went, the old necks bared.)
    const queue: number[] = [], far = new Float32Array(n);
    for (let i = 0; i < n; i++) if (seam[i] && changed(i)) queue.push(i);
    for (let k = 0; k < queue.length; k++) {
      const i = queue[k]!, x = i % rw;
      if (far[i]! >= floodPx) continue;
      for (const j of [x > 0 ? i - 1 : -1, x < rw - 1 ? i + 1 : -1, i - rw, i + rw]) {
        if (j < 0 || j >= n || whole[j] || bad[j] || !changed(j) || !unlike(j)) continue;
        whole[j] = 1;
        far[j] = far[i]! + 1;
        queue.push(j);
      }
    }
    // What that reach left of such a block where two floods (or a flood and a streak's own two pixels) end short of
    // each other: a piece of the block, its edges the floods' straight diagonals (a pale wedge of the woven band stood in
    // the gum over a canine's neck). It goes too where it lies beside a flood, beside what goes back twice as much as
    // beside what stays, and at least as much as beside the block where it was woven as light as the photograph's gum
    // under it (`alike`, which may go or stay). A piece beside no flood stays: taken with its streaks' two pixels round
    // them, or beside what is alike as much as beside what goes, whole papillae went, the old teeth bared under them.
    near = nearTo(bad, whole);
    const flooded = nearTo(whole);
    const rest = new Uint8Array(n), met = new Uint8Array(n), piece: number[] = [];
    for (let i = 0; i < n; i++) if (near[i]! > 2 && changed(i) && unlike(i)) rest[i] = 1;
    let pieces = 0;
    for (let s = 0; s < n; s++) {
      if (!rest[s] || met[s]) continue;
      piece.length = 0; piece.push(s); met[s] = 1;
      let gone = 0, stays = 0, either = 0, flood = false;
      for (let k = 0; k < piece.length; k++) {
        const i = piece[k]!, x = i % rw;
        for (const j of [x > 0 ? i - 1 : -1, x < rw - 1 ? i + 1 : -1, i - rw, i + rw]) {
          if (j < 0 || j >= n) continue;
          if (rest[j]) { if (!met[j]) { met[j] = 1; piece.push(j); } continue; }
          // Beside a crown (its edge, not judged) neither: the crown bounds a piece of the gum over its neck.
          if (inRegion(j) && near[j]! <= 2 && !spared(j)) { gone++; if (flooded[j]! <= 2) flood = true; }
          else if (own(j) && changed(j) && alike(j)) either++;
          else if (own(j) || !inRegion(j)) stays++;
        }
      }
      if (flood && gone >= 2 * stays && gone >= either) { for (const i of piece) whole[i] = 1; pieces++; }
    }
    if (pieces) near = nearTo(bad, whole);
    // From what goes back, on over the pixels by a crown that are not judged (two round its outline, and its soft edge,
    // under which the gum went; down the slit between two crowns), as far as eight, wherever the photograph's pixel sits
    // better than the woven one among what will be shown round it: left woven between the photograph and the crown, they
    // stood along the crown's side as a rim of dark specks. (Taken back whatever they sat in, where the woven gum about
    // them stays and the photograph has the dark between two old teeth, they drew that dark down the crown's side.)
    const shown = (j: number) => ((rim[j] || near[j]! <= 1) && inRegion(j) && !spared(j) ? photo[j]! : seen[j]!);
    const fitsBetter = (j: number) => {
      const x = j % rw, y = (j - x) / rw, round: number[] = [];
      for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
        const xx = x + dx, yy = y + dy, q = yy * rw + xx;
        if (xx < 0 || yy < 0 || xx >= rw || yy >= rh || crowns?.[q] || (inRegion(q) && ((!own(q) && near[q]! > 1 && !rim[q]) || spared(q)))) continue;
        round.push(shown(q));
      }
      if (!round.length) return false;
      round.sort((a, b) => a - b);
      const mid = round[round.length >> 1]!;
      return Math.abs(photo[j]! - mid) < Math.abs(seen[j]! - mid);
    };
    const from: number[] = [], step = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (near[i]! <= 1 && inRegion(i) && !spared(i)) from.push(i);
    for (let k = 0; k < from.length; k++) {
      const i = from[k]!, x = i % rw;
      if (step[i]! >= 8) continue;
      for (const j of [x > 0 ? i - 1 : -1, x < rw - 1 ? i + 1 : -1, i - rw, i + rw]) {
        if (j < 0 || j >= n || rim[j] || near[j]! <= 1 || !inRegion(j) || own(j) || !woven(j) || !fitsBetter(j)) continue;
        rim[j] = 1;
        step[j] = step[i]! + 1;
        from.push(j);
      }
    }
  } else near = nearTo(bad, whole);
  // The photograph back over what is wrong and two pixels round it, fading over the second.
  for (let i = 0; i < n; i++) {
    if (!inRegion(i)) continue;
    const at = rim[i] ? 0 : near[i]!;
    if (at > 2) continue;
    // Not where it would bare an old tooth (`spared`): its light enamel anywhere, and between two new crowns any of it,
    // its yellow or orange neck too: the gum woven over it stays (no old tooth shows between new crowns, only the
    // papilla or the embrasure's shade, joints-on-photo.pw.ts).
    if (spared(i)) continue;
    const keep = at <= 1 ? 0 : 0.5;
    if (crowns?.[i]) {
      if (!unwoven) continue;
      for (let c = 0; c < 4; c++) pixels[4 * i + c] = Math.round(unwoven[4 * i + c]! + (pixels[4 * i + c]! - unwoven[4 * i + c]!) * keep);
    } else pixels[4 * i + 3] = Math.round(pixels[4 * i + 3]! * keep);
  }
  return count;
}

/**
 * Pixels between two new crowns (`crowns`: each crown's index per pixel, 0 outside): with a crown on each side in their
 * row, two different ones, each within `reach` pixels.
 */
export function betweenCrowns(crowns: Uint8Array, rw: number, rh: number, reach: number): Uint8Array {
  const out = new Uint8Array(rw * rh);
  for (let y = 0; y < rh; y++) {
    const row = y * rw;
    let id = 0, at = -Infinity;
    const left = new Int32Array(rw), leftAt = new Float64Array(rw);
    for (let x = 0; x < rw; x++) {
      if (crowns[row + x]) { id = crowns[row + x]!; at = x; }
      left[x] = id; leftAt[x] = at;
    }
    id = 0; at = Infinity;
    for (let x = rw - 1; x >= 0; x--) {
      if (crowns[row + x]) { id = crowns[row + x]!; at = x; continue; }
      if (id && left[x] && left[x] !== id && x - leftAt[x]! <= reach && at - x <= reach) out[row + x] = 1;
    }
  }
  return out;
}

/**
 * An old tooth in a photograph's pixel (0-255) between two new crowns, against the photograph's gum about it at its
 * height (`gum`, `gumAtHeight`; without it, no pink gum by `pinkGum`): yellower than that gum by more than
 * `OLD_TOOTH_YELLOW` (green over blue), or lighter by more than `OLD_TOOTH_LIGHTER` (a peach enamel by the gum passes
 * for gum by its red, and a warm gum is as yellow as some enamel), and not the dark between two teeth, which is the
 * embrasure's shade there. Its light enamel, and its yellow or orange neck as red as gum.
 */
export function oldToothBetween(r: number, g: number, b: number, gum?: readonly [number, number, number]): boolean {
  if (!(0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 * 255)) return false;
  if (!gum || !Number.isFinite(gum[0])) return pinkGum(r, g, b) < 0.3;
  return (g - b) - (gum[1] - gum[2]) > OLD_TOOTH_YELLOW || r + g + b - gum[0] - gum[1] - gum[2] > OLD_TOOTH_LIGHTER;
}
export const OLD_TOOTH_YELLOW = 12;
export const OLD_TOOTH_LIGHTER = 60;

/**
 * Gum laid where `mask` says, from the photograph's own gum just above it: in each column, a pixel at depth d under
 * the region's top takes the photograph's pixel d above that top (mirrored), blended by the mask over the layer.
 */
/**
 * How much redder than the person's own teeth (hue, degrees, in the photograph) a crown's pixel may stand. A crown
 * drawn in a ladder step that is not redder than their teeth came out 15° redder in a reddish photograph (the open
 * pair 01: crowns at 46°, the person's own teeth at 61°), from the passes that carry the photograph's light, the
 * mouth behind the edge and the gum near the neck; it read pink beside cream teeth. No red and no peach on teeth in a mouth.
 */
export const CROWN_HUE_MARGIN = 4;

/** The hue (CIELAB, degrees) of an sRGB colour, 0..1 channels. */
export function photoHueOf(rgb: readonly [number, number, number]): number {
  const [, a, b] = srgbToLabFast(rgb[0] * 255, rgb[1] * 255, rgb[2] * 255);
  return (Math.atan2(b, a) * 180) / Math.PI;
}

export const SRGB_TO_LINEAR = Float32Array.from({ length: 256 }, (_, v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });

export const labF = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);

export const labFInv = (t: number) => (t > 0.206893 ? t * t * t : (t - 16 / 116) / 7.787);

export const linearToSrgb = (c: number) => Math.round(255 * Math.max(0, Math.min(1, c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)));

export function srgbToLabFast(r: number, g: number, b: number): [number, number, number] {
  const R = SRGB_TO_LINEAR[Math.round(r)]!, G = SRGB_TO_LINEAR[Math.round(g)]!, B = SRGB_TO_LINEAR[Math.round(b)]!;
  const x = labF((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047), y = labF(0.2126 * R + 0.7152 * G + 0.0722 * B);
  const z = labF((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/**
 * Turns the hue of every crown pixel (`pixels`, RGBA, where `crowns` — the crowns' outlines drawn opaque — is
 * opaque) that stands redder than `floorDeg` round to it, keeping its lightness and chroma. Pixels with little
 * chroma, or past yellow towards green and blue, are left; so is all beyond the outlines (a neck running on under
 * the gum is gum there: turned, it came out as brown specks in the gum).
 */
export function holdCrownHue(pixels: Uint8ClampedArray, crowns: Uint8ClampedArray, rw: number, rh: number, floorDeg: number): void {
  if (!(floorDeg > 0 && floorDeg < 120)) return;
  const fa = Math.cos((floorDeg * Math.PI) / 180), fb = Math.sin((floorDeg * Math.PI) / 180);
  for (let i = 0; i < rw * rh; i++) {
    const p = 4 * i;
    if (pixels[p + 3]! < 8 || crowns[p + 3]! < 128) continue;
    const [L, a, b] = srgbToLabFast(pixels[p]!, pixels[p + 1]!, pixels[p + 2]!);
    const chroma = Math.hypot(a, b);
    if (chroma < 2) continue;
    const hue = (Math.atan2(b, a) * 180) / Math.PI;
    if (hue >= floorDeg || hue < -90) continue;
    const y = (L + 16) / 116, x = y + (chroma * fa) / 500, z = y - (chroma * fb) / 200;
    const X = 0.95047 * labFInv(x), Y = labFInv(y), Z = 1.08883 * labFInv(z);
    pixels[p] = linearToSrgb(3.2406 * X - 1.5372 * Y - 0.4986 * Z);
    pixels[p + 1] = linearToSrgb(-0.9689 * X + 1.8758 * Y + 0.0415 * Z);
    pixels[p + 2] = linearToSrgb(0.0557 * X - 0.2040 * Y + 1.0570 * Z);
  }
}

/** How far under a crown's edge a region of designed gum reaches whole, mm (under the crown: seen only where its edge is soft). */
export const UNDER_CROWN_MM = 0.35;

/**
 * The old upper teeth's edge read on the photograph: for each tooth of the upper row the lower of its incisal point and
 * its cusp (`observed-retracted-fdi-<n>-incisal` / `-cusp`), photo px.
 */
export function ownUpperEdge(landmarks: readonly { readonly id: string; readonly point: Point }[] | undefined): Point[] {
  const by = new Map<number, Point>();
  for (const mark of landmarks ?? []) {
    const match = /^observed-retracted-fdi-(\d+)-(incisal|cusp)$/.exec(mark.id);
    if (!match || Number(match[1]) > 28) continue;
    const fdi = Number(match[1]), known = by.get(fdi);
    if (!known || mark.point.y > known.y) by.set(fdi, mark.point);
  }
  return [...by.values()];
}

/** The strip of the photograph's gum above the gum line that the designed gum is woven from, mm. */
export const GUM_STRIP_MM = 2;

/**
 * How far above the gum line that strip starts once the band is deeper than this: the free margin itself is wet and
 * lit, and carries the old teeth's enamel edge; woven from it, a deep band showed the same bright arc again and again.
 */
export const GUM_SKIP_MM = 0.8;

/** A woven sample this much lighter (sum of its 0-255 channels) than its column's gum is a highlight. */
export const HIGHLIGHT_ABOVE = 60;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/**
 * How much a photograph's pixel (0-255) is gum: `gumLikeness`, and pink rather than orange. An old tooth's neck by the
 * gum is as red as gum against its green, and read as gum it was left standing in the new gum as an orange line; gum
 * has about as much blue as green, an orange neck far less.
 */
export function pinkGum(r: number, g: number, b: number): number {
  return gumLikeness(r / 255, g / 255, b / 255) * clamp01(1 - ((g - b) / 255 - 0.06 - warmCast) / 0.1);
}

/** The green over blue (0-1) that gum has at most in a photograph of neutral light: up to this, `pinkGum` is as it was drawn up. */
export const NEUTRAL_GUM_YELLOW = 0.04;
/** No cast is followed further than this (0-1, green over blue): beyond it the gum is as yellow as enamel. */
export const MOST_WARM_CAST = 0.1;
/**
 * How much yellower than in neutral light the gum of the photograph in hand is (0-1, green over blue; 0 in neutral
 * light). `pinkGum` tells gum from an old tooth's neck by "pink, not orange"; in a photograph of warm light all its
 * gum is orange by that measure (median green over blue 29 of 255, against -6 to 15 on the others), none was found,
 * and the designed gum came out a dark flat patch with a hard edge. With the cast the measure moves with the
 * photograph's own gum, and a neck is still what is yellower than that gum. Set for the length of one pass over one
 * photograph (`closeRetractedContacts`), 0 otherwise.
 */
let warmCast = 0;
/**
 * The green over blue (0-1) of the gum in `original` (RGBA): the median over what is as red as gum. Measured on the
 * pixels the pass reads, not taken from the photograph's lighting: that sample lies by the teeth and reads 0.04 to
 * 0.14 yellower than the gum itself, and with it old necks stood beside the new crowns as gum on photographs of
 * neutral light. None where too little is gum-like to say.
 */
export function gumYellowOf(original: Uint8ClampedArray): number | undefined {
  const counts = new Uint32Array(511);
  let n = 0;
  for (let q = 0; q < original.length; q += 4) {
    if (original[q + 3]! < 200) continue;
    const r = original[q]!, g = original[q + 1]!, b = original[q + 2]!;
    if (!(gumLikeness(r / 255, g / 255, b / 255) > 0.5)) continue;
    counts[g - b + 255]!++;
    n++;
  }
  if (n < 400) return undefined;
  let seen = 0;
  for (let i = 0; i < counts.length; i++) {
    seen += counts[i]!;
    if (seen * 2 >= n) return (i - 255) / 255;
  }
  return undefined;
}
/** The cast of a photograph whose gum has `yellow` green over blue (0-1), for `pinkGum`. */
export function warmCastOf(yellow: number | undefined): number {
  return yellow === undefined ? 0 : Math.max(0, Math.min(MOST_WARM_CAST, yellow - NEUTRAL_GUM_YELLOW));
}
/** `run` with `pinkGum` reading a photograph whose gum has `yellow` green over blue (0-1; none: neutral light). */
export function inLightOf<T>(yellow: number | undefined, run: () => T): T {
  const before = warmCast;
  warmCast = warmCastOf(yellow);
  try { return run(); } finally { warmCast = before; }
}

/**
 * How much a photograph's pixel (0-255) is the gum in a deep shade (of the lip, of the cheek): a dark, saturated red,
 * too dark for `gumLikeness`. Never the dark between two old teeth or the mouth's, which are brown or grey (their red
 * stands over their green by well under three quarters of it), nor an old margin's lit red line (red over 150).
 */
export function shadedGum(r: number, g: number, b: number): number {
  return clamp01(((r - Math.max(g, b)) / Math.max(1, r) - 0.72) / 0.08) * clamp01((r - 50) / 20) * clamp01((150 - r) / 30);
}

/** How far (0-255, each channel) a woven sample keeps from the level it is taken to: the gum's own grain. */
const WOVEN_GRAIN = 8;
/** Rows short of the photograph's edge where the strip the gum is woven from ends. */
const PHOTO_EDGE_ROWS = 3;
/**
 * A pixel of the photograph under the designed gum is no gum (and is covered) as it stands lighter (sum of its 0-255
 * channels, over 15 more in full) or yellower (green over blue, over 4 more in full) than the gum beside it at its
 * height by more than these.
 */
export const BESIDE_LIGHTER = 24;
export const BESIDE_YELLOWER = 7;

/** Each value the least within `r` pixels across and down (a square), in place. */
function minFilter(v: Float32Array, rw: number, rh: number, r: number): void {
  const row = new Float32Array(Math.max(rw, rh));
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) row[x] = v[y * rw + x]!;
    for (let x = 0; x < rw; x++) {
      let m = row[x]!;
      for (let k = Math.max(0, x - r); k <= Math.min(rw - 1, x + r); k++) if (row[k]! < m) m = row[k]!;
      v[y * rw + x] = m;
    }
  }
  for (let x = 0; x < rw; x++) {
    for (let y = 0; y < rh; y++) row[y] = v[y * rw + x]!;
    for (let y = 0; y < rh; y++) {
      let m = row[y]!;
      for (let k = Math.max(0, y - r); k <= Math.min(rh - 1, y + r); k++) if (row[k]! < m) m = row[k]!;
      v[y * rw + x] = m;
    }
  }
}

/**
 * A level for every pixel of a region (`mask`), RGB 0-255, 3 per pixel (NaN elsewhere or where nothing is near): over
 * cells of `cell` pixels, the mean of `of` (the photograph's gum about each pixel) where `seen` says the photograph's
 * gum shows and stays, and over the cells without, those cells' means within `reach` pixels above and beside them,
 * weighted by the inverse fourth power of their distance (the nearest gum counts most); between the cells' middles,
 * bilinear.
 */
function levelOver(rw: number, rh: number, mask: Float32Array, of: Float32Array, seen: (i: number) => boolean, cell: number, reach: number): Float32Array {
  const cw = Math.ceil(rw / cell), ch = Math.ceil(rh / cell), n = cw * ch;
  const sum = new Float64Array(3 * n), count = new Float64Array(n), want = new Uint8Array(n);
  for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
    const i = y * rw + x, k = Math.floor(y / cell) * cw + Math.floor(x / cell);
    if (mask[i]! > 0.01) want[k] = 1;
    if (!Number.isFinite(of[3 * i]!) || !seen(i)) continue;
    for (let c = 0; c < 3; c++) sum[3 * k + c] = sum[3 * k + c]! + of[3 * i + c]!;
    count[k] = count[k]! + 1;
  }
  // Every cell within a cell of the region is wanted, for the bilinear step round its edge.
  const near = want.slice();
  for (let k = 0; k < n; k++) if (want[k]) {
    const cx = k % cw, cy = (k - cx) / cw;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = cx + dx, yy = cy + dy;
      if (xx >= 0 && yy >= 0 && xx < cw && yy < ch) near[yy * cw + xx] = 1;
    }
  }
  const known = (k: number) => count[k]! >= Math.max(2, 0.2 * cell * cell);
  const field = new Float32Array(3 * n).fill(NaN);
  const r = Math.max(1, Math.ceil(reach / cell));
  for (let k = 0; k < n; k++) {
    if (!near[k]) continue;
    if (known(k)) { for (let c = 0; c < 3; c++) field[3 * k + c] = sum[3 * k + c]! / count[k]!; continue; }
    const cx = k % cw, cy = (k - cx) / cw;
    let w = 0; const acc = [0, 0, 0];
    // From above and beside only: the gum comes down over what it covers, and what is below (the dark under a contact,
    // the lower teeth) is none of its level.
    for (let dy = -r; dy <= 1; dy++) for (let dx = -r; dx <= r; dx++) {
      const xx = cx + dx, yy = cy + dy, j = yy * cw + xx;
      if (xx < 0 || yy < 0 || xx >= cw || yy >= ch || !known(j)) continue;
      const d2 = dx * dx + dy * dy, wt = 1 / (d2 * d2);
      for (let c = 0; c < 3; c++) acc[c]! += wt * sum[3 * j + c]! / count[j]!;
      w += wt;
    }
    if (w > 0) for (let c = 0; c < 3; c++) field[3 * k + c] = acc[c]! / w;
  }
  const out = new Float32Array(3 * rw * rh).fill(NaN);
  for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
    const i = y * rw + x;
    if (mask[i]! <= 0.01) continue;
    const fx = Math.max(0, Math.min(cw - 1, (x + 0.5) / cell - 0.5)), fy = Math.max(0, Math.min(ch - 1, (y + 0.5) / cell - 0.5));
    const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(cw - 1, x0 + 1), y1 = Math.min(ch - 1, y0 + 1), tx = fx - x0, ty = fy - y0;
    let w = 0; const acc = [0, 0, 0];
    for (const [xx, yy, wt] of [[x0, y0, (1 - tx) * (1 - ty)], [x1, y0, tx * (1 - ty)], [x0, y1, (1 - tx) * ty], [x1, y1, tx * ty]] as const) {
      const k = yy * cw + xx;
      if (!(wt > 0) || !Number.isFinite(field[3 * k]!)) continue;
      for (let c = 0; c < 3; c++) acc[c]! += wt * field[3 * k + c]!;
      w += wt;
    }
    if (w > 0) for (let c = 0; c < 3; c++) out[3 * i + c] = acc[c]! / w;
  }
  return out;
}

/**
 * The photograph's gum about each pixel at its height (RGB 0-255, 3 per pixel; NaN where there is none): the mean of
 * its plainly pink gum (`pinkGum` over 0.75) over `half` columns each side and three rows each side, or three times as
 * many columns where that holds too little; then again without what stands out of that mean by more than
 * `GUM_SPREAD` (a wet highlight, a vessel), or is yellower by a fifth of it (an old neck's rim, pink enough), which
 * pulled it.
 */
export function gumAtHeight(original: Uint8ClampedArray, rw: number, rh: number, half: number): Float32Array {
  const n = rw * rh;
  const isGum = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const q = 4 * i;
    if (original[q + 3]! >= 200 && (pinkGum(original[q]!, original[q + 1]!, original[q + 2]!) > 0.75 || shadedGum(original[q]!, original[q + 1]!, original[q + 2]!) > 0.5)) isGum[i] = 1;
  }
  const first = meanAbout(original, rw, rh, half, isGum);
  for (let i = 0; i < n; i++) {
    if (!isGum[i]) continue;
    const q = 4 * i, o = 3 * i;
    if (Math.abs(original[q]! + original[q + 1]! + original[q + 2]! - first[o]! - first[o + 1]! - first[o + 2]!) > GUM_SPREAD
      || Math.abs(original[q + 1]! - original[q + 2]! - first[o + 1]! + first[o + 2]!) > GUM_SPREAD / 5) isGum[i] = 0;
  }
  return meanAbout(original, rw, rh, half, isGum);
}
/** How far (sum of 0-255 channels) a pixel of gum may stand from the gum about it and still count towards its level. */
const GUM_SPREAD = 45;

function meanAbout(original: Uint8ClampedArray, rw: number, rh: number, half: number, take: Uint8Array): Float32Array {
  const rows = 3, least = 12;
  const out = new Float32Array(3 * rw * rh).fill(NaN);
  const col = new Float64Array(4 * rw), sum = new Float64Array(4 * (rw + 1));
  const add = (y: number, k: number) => {
    for (let x = 0; x < rw; x++) {
      const i = y * rw + x;
      if (!take[i]) continue;
      for (let c = 0; c < 3; c++) col[4 * x + c] = col[4 * x + c]! + k * original[4 * i + c]!;
      col[4 * x + 3] = col[4 * x + 3]! + k;
    }
  };
  for (let y = 0; y <= Math.min(rh - 1, rows); y++) add(y, 1);
  for (let y = 0; y < rh; y++) {
    if (y > 0) {
      if (y + rows < rh) add(y + rows, 1);
      if (y - rows - 1 >= 0) add(y - rows - 1, -1);
    }
    for (let x = 0; x < rw; x++) for (let c = 0; c < 4; c++) sum[4 * (x + 1) + c] = sum[4 * x + c]! + col[4 * x + c]!;
    for (let x = 0; x < rw; x++) {
      for (const span of [half, 3 * half]) {
        const lo = Math.max(0, x - span), hi = Math.min(rw - 1, x + span);
        const count = sum[4 * (hi + 1) + 3]! - sum[4 * lo + 3]!;
        if (count < least) continue;
        const o = 3 * (y * rw + x);
        for (let c = 0; c < 3; c++) out[o + c] = (sum[4 * (hi + 1) + c]! - sum[4 * lo + c]!) / count;
        break;
      }
    }
  }
  return out;
}

/** A woven sample less like gum than this (`gumLikeness`) is the gum's colour about its column instead, in part below it. */
export const NOT_GUM_BELOW = 0.35;
/** A woven sample this much darker (sum of its 0-255 channels) than its column's gum is a dark between old teeth. */
export const DARKER_THAN_GUM = 70;

/**
 * Gum laid where `mask` says, from the photograph's own gum just above it, at the level of the photograph's gum it
 * continues, and only over what of the photograph is no gum (an old tooth, the dark between two). `crowns`: per pixel,
 * nonzero inside a crown's outline (the crown's index): there the gum is laid under the layer's crown, not over it.
 * `line`: per column the gum line read, in rows of the window (NaN where none).
 */
export function carryGumDown(pixels: Uint8ClampedArray, original: Uint8ClampedArray, rw: number, rh: number, mask: Float32Array, reach = Infinity, skip = 0, crowns?: Uint8Array, line?: Float32Array): void {
  // The gum is taken from a strip of `reach` pixels just above the region's top and laid down by reflecting to and
  // fro inside it: a deep band (a row moved well down from the gum) mirrored once reached far up the photograph, into
  // the frenum and the lip, and drew long streaks down the gum.
  const strip = Math.max(3, Math.floor(reach)), lifted = Math.round(skip);
  const tops = new Int32Array(rw).fill(-1);
  for (let x = 0; x < rw; x++) for (let y = 0; y < rh; y++) if (mask[y * rw + x]! > 0.5) { tops[x] = y; break; }
  // The strip ends where the photograph does (a few rows short of its edge, which is blended with what lies beyond):
  // past it the weave drew the window's empty ground or the photograph's edge row down the gum.
  const strips = new Int32Array(rw).fill(strip);
  for (let x = 0; x < rw; x++) {
    if (tops[x]! < 0) continue;
    const start = tops[x]! - 2 - lifted;
    let k = 0;
    while (k < strip + PHOTO_EDGE_ROWS && start - k >= 0 && original[4 * ((start - k) * rw + x) + 3]! >= 200) k++;
    if (k < strip + PHOTO_EDGE_ROWS) strips[x] = Math.max(1, k - PHOTO_EDGE_ROWS);
  }
  const source = (d: number, x: number) => { const s = strips[x]!, k = d % (2 * s); return k < s ? k : 2 * s - 1 - k; };
  // The photograph's own gum about each pixel at its height (`gumAtHeight`): the woven gum takes its tone there, and a
  // pixel of the photograph is gum as far as it stands as the gum beside it does.
  const beside = gumAtHeight(original, rw, rh, Math.max(3, Math.round(strip / 2)));
  const close = gumAtHeight(original, rw, rh, Math.max(3, Math.round(strip / 6)));
  // The gum's own colour about each column: the median over the strip of each column, then over the columns about a
  // strip's width round it. A sample much lighter than that is the wet gum's highlight, or a gloss standing down the
  // gum, and takes the colour instead: repeated down a deep band, either became a white streak.
  const sum = new Float32Array(rw).fill(NaN), gumRgb = new Float32Array(3 * rw).fill(NaN);
  for (let x = 0; x < rw; x++) {
    if (tops[x]! < 0) continue;
    // Only gum: where the gum line was read a little low, the strip's first rows are the old tooth's neck or the dark
    // beside it, and their colour became the band's. Up to three strips up for a strip's worth of gum; a column
    // without enough takes its neighbours' (`around`).
    const rows: number[] = [];
    for (let k = 0; k < 3 * strip && rows.length < strip; k++) {
      const y = tops[x]! - 2 - lifted - k;
      if (y < 0) break;
      const q = 4 * (y * rw + x);
      if (original[q + 3]! < 200) break;
      if (pinkGum(original[q]!, original[q + 1]!, original[q + 2]!) > 0.3) rows.push(y);
    }
    if (rows.length < Math.max(2, strip / 4)) continue;
    for (let c = 0; c < 3; c++) {
      const v = rows.map((y) => original[4 * (y * rw + x) + c]!).sort((p, q) => p - q);
      gumRgb[3 * x + c] = v[v.length >> 1]!;
    }
    sum[x] = gumRgb[3 * x]! + gumRgb[3 * x + 1]! + gumRgb[3 * x + 2]!;
  }
  const around = new Int32Array(rw).fill(-1);
  for (let x = 0; x < rw; x++) {
    if (tops[x]! < 0) continue;
    let near: number[] = [];
    for (const span of [strip, 4 * strip]) {
      near = [];
      for (let k = Math.max(0, x - span); k <= Math.min(rw - 1, x + span); k++) if (!Number.isNaN(sum[k]!)) near.push(k);
      if (near.length) break;
    }
    if (!near.length) continue;
    near.sort((p, q) => sum[p]! - sum[q]!);
    around[x] = near[near.length >> 1]!;
  }
  // The gum's own colour along the arch, smoothed over two strips' width: what a deep band fades to. Per column it
  // stepped from one column to the next, and the steps ran down the band as lines.
  const smooth = new Float32Array(3 * rw).fill(NaN);
  for (let x = 0; x < rw; x++) {
    if (tops[x]! < 0) continue;
    let n = 0; const acc = [0, 0, 0];
    for (let k = Math.max(0, x - strip); k <= Math.min(rw - 1, x + strip); k++) {
      if (Number.isNaN(gumRgb[3 * k]!)) continue;
      for (let c = 0; c < 3; c++) acc[c]! += gumRgb[3 * k + c]!;
      n++;
    }
    const at = around[x]!;
    if (n) for (let c = 0; c < 3; c++) smooth[3 * x + c] = acc[c]! / n;
    else if (at >= 0) for (let c = 0; c < 3; c++) smooth[3 * x + c] = gumRgb[3 * at + c]!;
  }
  const lay = (i: number, a: number, sy: number, x: number, ref: number, deep: number) => {
    const p = 4 * i, under = pixels[p + 3]! / 255;
    const row = Math.max(0, Math.min(rh - 1, sy)) * rw;
    // The level the sample stands at, to be taken to the gum's it continues (below): the photograph's gum beside its
    // source row, or what it is replaced with.
    const xi = i % rw, from = 3 * (row + xi), seam = 3 * i;
    // (A source row with no gum about it, at the photograph's edge, gives no grain: the level alone, with one of its own.)
    const levelled = Number.isFinite(level[seam]!), sourced = Number.isFinite(close[from]!);
    const base = sourced ? [close[from]!, close[from + 1]!, close[from + 2]!] : [0, 0, 0];
    let r = 0, g = 0, b = 0, n = 0;
    // Three columns together, the middle twice: one column's own grain, repeated down a band, drew fine streaks.
    // A neighbour whose gum line stands elsewhere is left out: its pixel at this row is below its gum, an old tooth or
    // the dark between two, and drew a dotted dark line down the band's side.
    for (let k = Math.max(0, x - 1); k <= Math.min(rw - 1, x + 1); k++) {
      if (k !== x && Math.abs(tops[k]! - tops[x]!) > 2) continue;
      const w = k === x ? 2 : 1, q = 4 * (row + k);
      r += original[q]! * w; g += original[q + 1]! * w; b += original[q + 2]! * w; n += w;
    }
    r /= n; g /= n; b /= n;
    if (ref >= 0 && Number.isFinite(sum[ref]!) && r + g + b > sum[ref]! + HIGHLIGHT_ABOVE) {
      r = gumRgb[3 * ref]!; g = gumRgb[3 * ref + 1]!; b = gumRgb[3 * ref + 2]!;
      for (let c = 0; c < 3; c++) base[c] = gumRgb[3 * ref + c]!;
    }
    // A sample that is no gum (the old tooth's neck, the dark between two old teeth, a vessel's dark) takes the gum's
    // colour about its column, as far as it is not gum: copied down, each drew a pale or dark tick in the new gum.
    const near = around[x]!;
    if (near >= 0) {
      const like = pinkGum(r, g, b);
      const off = Math.max(1 - like / NOT_GUM_BELOW, clamp01((sum[near]! - DARKER_THAN_GUM - (r + g + b)) / 40));
      if (off > 0) {
        const k = Math.min(1, off);
        r += (gumRgb[3 * near]! - r) * k; g += (gumRgb[3 * near + 1]! - g) * k; b += (gumRgb[3 * near + 2]! - b) * k;
        for (let c = 0; c < 3; c++) base[c] = base[c]! + (gumRgb[3 * near + c]! - base[c]!) * k;
      }
    }
    // Below the first repeat of the strip the band fades into the gum's own colour along the arch, with a fine grain
    // of its own: whatever the strip holds (a vessel, a gloss, the old margin's arc), repeated, ran down the band as a
    // line, and taken from elsewhere along the gum it brought pieces of arcs.
    if (ref >= 0 && deep > 0 && Number.isFinite(smooth[3 * x]!)) {
      const grain = (((Math.imul(i * 2246822519 ^ 0x27d4eb2f, 0x9e3779b1) >>> 0) / 4294967296) - 0.5) * 6 * deep;
      r += (smooth[3 * x]! + grain - r) * deep; g += (smooth[3 * x + 1]! + grain - g) * deep; b += (smooth[3 * x + 2]! + grain - b) * deep;
      for (let c = 0; c < 3; c++) base[c] = base[c]! + (smooth[3 * x + c]! - base[c]!) * deep;
    }
    // At the level of the photograph's gum it continues (beside the nearest gum above it that stays, at that height):
    // woven from a strip in the shadow at the top of the photograph, the gum came down as a dark band along a crown's
    // side, and levelled to the gum at the region's top, a glossy one, as a pale wedge down a papilla. It keeps its
    // texture.
    // Of the sample only its grain about that level, a little each way: an old neck's orange rim or a vessel in the
    // strip, carried down whole, stood in the woven gum as a yellower or darker block with a straight side.
    if (levelled) {
      const own = ((((Math.imul(i * 2246822519 ^ 0x165667b1, 0x9e3779b1) >>> 0) / 4294967296) - 0.5) * 6);
      const grainOf = (v: number, c: number) => sourced ? Math.max(-WOVEN_GRAIN, Math.min(WOVEN_GRAIN, v - base[c]!)) : own;
      r = level[seam]! + grainOf(r, 0); g = level[seam + 1]! + grainOf(g, 1); b = level[seam + 2]! + grainOf(b, 2);
    }
    const cover = a * (1 - gumNow[i]!) * edgeFade(i);
    if (crowns?.[i]) {
      // Inside a crown's outline the gum goes under the crown: it shows only where the crown's edge is soft (its neck
      // fading into the gum), where the old tooth showed through as a pale rim along the new neck.
      const outC = under + cover * (1 - under);
      if (outC <= 0) return;
      pixels[p] = (pixels[p]! * under + r * cover * (1 - under)) / outC;
      pixels[p + 1] = (pixels[p + 1]! * under + g * cover * (1 - under)) / outC;
      pixels[p + 2] = (pixels[p + 2]! * under + b * cover * (1 - under)) / outC;
      pixels[p + 3] = Math.round(outC * 255);
      return;
    }
    // What the passes before laid there (a slit closed with a crown's edge colour, a contact's shade) gives way where the
    // photograph has the gum in a deep shade, which stays: left over it, it stood as a straight-sided column of its own
    // colour in that dark gum. Not by a crown, whose soft edge reaches past its outline; nor over a lit gum, where those
    // passes brought the old margin's red line back to the gum.
    const kept = byCrown?.[i] ? under : under * (1 - a * shadedGum(original[4 * i]!, original[4 * i + 1]!, original[4 * i + 2]!));
    const outC = cover + kept * (1 - cover);
    pixels[p] = (r * cover + pixels[p]! * kept * (1 - cover)) / Math.max(1e-6, outC);
    pixels[p + 1] = (g * cover + pixels[p + 1]! * kept * (1 - cover)) / Math.max(1e-6, outC);
    pixels[p + 2] = (b * cover + pixels[p + 2]! * kept * (1 - cover)) / Math.max(1e-6, outC);
    pixels[p + 3] = Math.round(outC * 255);
  };
  // A region the window cuts (it runs on past the window's side) fades out over a millimetre to that side: woven up to
  // the window's edge, it stood there as a straight seam against the photograph.
  // (Eased in over as many rows where the region comes to the side and leaves it, lest the fade's own start step.)
  const fadeBy = Math.max(2, strip >> 1);
  const sideCut = [new Float32Array(rh), new Float32Array(rh)];
  for (let y = 0; y < rh; y++) for (const [side, x] of [[0, 0], [1, rw - 1]] as const) {
    if (!(mask[y * rw + x]! > 0.01)) continue;
    for (let k = -fadeBy; k <= fadeBy; k++) {
      const yy = y + k;
      if (yy >= 0 && yy < rh) sideCut[side]![yy] = Math.max(sideCut[side]![yy]!, 1 - Math.abs(k) / (fadeBy + 1));
    }
  }
  const edgeFade = (i: number): number => {
    const x = i % rw, y = (i - x) / rw;
    let f = 1;
    if (x < fadeBy) f = Math.min(f, 1 - sideCut[0]![y]! * (1 - (x + 1) / (fadeBy + 1)));
    if (rw - 1 - x < fadeBy) f = Math.min(f, 1 - sideCut[1]![y]! * (1 - (rw - x) / (fadeBy + 1)));
    return f;
  };
  // A pixel round each crown's outline (its antialiased edge; beyond it a body painted on up to the gum goes too).
  let byCrown: Uint8Array | undefined;
  if (crowns) {
    byCrown = new Uint8Array(rw * rh);
    for (let i = 0; i < rw * rh; i++) {
      if (!crowns[i]) continue;
      const x = i % rw, y = (i - x) / rw;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < rw && yy < rh) byCrown[yy * rw + xx] = 1;
      }
    }
  }
  // Where the photograph already shows gum, it stays: only what is not gum there (old enamel, the dark between two
  // teeth, a wet highlight) is covered, so the woven gum ends on the photograph's own gum without a seam. A region
  // laid whole showed its outline as a pasted block in the gum, its straight sides included.
  const gumLikeAt = (i: number): number => {
    const x = i % rw, c = 4 * i, here = 3 * i, gr = smooth[3 * x]!, gg = smooth[3 * x + 1]!, gb = smooth[3 * x + 2]!;
    const lighter = original[c]! + original[c + 1]! + original[c + 2]! - (gr + gg + gb);
    // Gum is pink, not orange (an old neck's yellow enamel is as red as gum by its red alone), and neither much lighter
    // (a wet highlight) nor much darker (the dark between two old teeth, brown as it is) than the gum about it.
    const or = original[c]!, og = original[c + 1]!, ob = original[c + 2]!;
    // A wet highlight on the gum is pinkish white (red over green, about as much blue as green); an old tooth's enamel
    // is yellowish white. Covered as no gum, the highlights of a glossy gum came out as darker blocks with straight
    // edges where a region ended.
    const gloss = clamp01((or - og - 6) / 10) * clamp01(1 - (og - ob - 4) / 8) * clamp01((or + og + ob - 480) / 60);
    // Against the gum beside it at its height: an old neck by the gum is pink enough to pass for gum by its colour
    // alone, and half covered, the old tooth showed through the new gum as a pale shadow of itself. It is lighter or
    // yellower than the gum beside it; the gum's own grain is neither by as much.
    // (Where none is beside it, the strip's.)
    const known = Number.isFinite(beside[here]!), br = known ? beside[here]! : gr, bg = known ? beside[here + 1]! : gg, bb = known ? beside[here + 2]! : gb;
    const yellower = Number.isFinite(br) ? clamp01(((og - ob) - (bg - bb) - BESIDE_YELLOWER) / 4) : 0;
    const paler = Number.isFinite(br) ? clamp01((or + og + ob - br - bg - bb - BESIDE_LIGHTER) / 15) : 0;
    let gumLike = Number.isFinite(lighter)
      ? Math.max(gloss, Math.min(1 - Math.max(yellower, paler), pinkGum(or, og, ob) * (1 - clamp01((lighter - 45) / 60)) * (1 - clamp01((-lighter - DARKER_THAN_GUM) / 60)))) : 0;
    // Over the gum line read the photograph shows gum, by that reading: there only what is plainly no gum is covered,
    // an old tooth's yellowish or orange enamel or the dark between two teeth. A speckled or glossy gum taken for no
    // gum there was woven over in blotches, in a block as wide as the region.
    const ly = line?.[x];
    if (ly !== undefined && Number.isFinite(ly) && Math.floor(i / rw) < ly) {
      const yellow = Math.max(clamp01(((og - ob) - 12) / 14) * clamp01((or + og + ob - 330) / 90), yellower);
      const dark = Number.isFinite(lighter) ? clamp01((-lighter - DARKER_THAN_GUM) / 60) : 0;
      gumLike = Math.max(gumLike, 1 - Math.max(yellow, dark));
    }
    // The gum in a deep shade is gum: covered as the dark between two teeth, it was woven over lighter, from the lip's
    // lining or the lit gum, its edge ragged where the rollback gave some of it back.
    return Math.max(gumLike, shadedGum(or, og, ob));
  };
  // And as little gum as the least of its neighbours within a twelfth of a millimetre: the photograph's soft edge
  // between an old tooth and its gum, half covered, stood round the old tooth as a pale line in the new gum.
  const gumNow = new Float32Array(rw * rh).fill(1);
  for (let i = 0; i < rw * rh; i++) if (mask[i]! > 0.01 && tops[i % rw]! >= 0) gumNow[i] = gumLikeAt(i);
  minFilter(gumNow, rw, rh, Math.max(1, Math.round(strip / 25)));
  // Where the dark the woven gum would cover is the mouth's: down each column, against the photograph's gum about the
  // nearest row above where it stays as it is (`close`).
  const mouth = new Uint8Array(rw * rh);
  for (let x = 0; x < rw; x++) {
    if (tops[x]! < 0) continue;
    let kept = Math.max(0, tops[x]! - 2);
    for (let y = Math.max(0, tops[x]! - 8); y < rh; y++) {
      const i = y * rw + x, q = 4 * i;
      if (mask[i]! <= 0.01 && y > tops[x]!) break;
      if (mask[i]! > 0.01) {
        // A dark the woven gum would cover that is not between two crowns, and no darker than the photograph's gum beside
        // it at its height, is the mouth's or the gum's own shade, no gap between two old teeth: by the end of the row,
        // beside the cheek, the gum woven from the lip's lining stood in it as a pasted pale block. It stays as it is, and
        // what is woven below it between two crowns takes its level (the embrasure's shade, not a pale slit).
        const lv = close[3 * (kept * rw + x)]! + close[3 * (kept * rw + x) + 1]! + close[3 * (kept * rw + x) + 2]!;
        const own = original[q]! + original[q + 1]! + original[q + 2]!, here = 3 * i;
        if (!crowns?.[i] && own < lv - DARKER_THAN_GUM && Number.isFinite(beside[here]!) && own >= beside[here]! + beside[here + 1]! + beside[here + 2]! - DARKER_THAN_GUM) {
          // Between two crowns: one each side within one and a half millimetres.
          const reach = Math.max(2, Math.round(0.75 * strip));
          let left = false, right = false;
          for (let k = 1; k <= reach && !(left && right); k++) {
            if (x - k >= 0 && crowns?.[i - k]) left = true;
            if (x + k < rw && crowns?.[i + k]) right = true;
          }
          if (!(left && right)) mouth[i] = 1;
        }
      }
      if (mouth[i]) { kept = y; continue; }
      if (original[q + 3]! >= 200 && gumNow[i]! > 0.5 && pinkGum(original[q]!, original[q + 1]!, original[q + 2]!) > 0.75) kept = y;
    }
  }
  for (let i = 0; i < rw * rh; i++) if (mouth[i]) gumNow[i] = 1;
  // The level each woven pixel is taken to: the photograph's gum where it stays as it is round the region, above it and
  // beside it, carried in over what is covered (`levelOver`). Taken from the nearest gum above alone, column by column,
  // it stepped where those rows did (a row at the photograph's shadowed top edge over one column, one beside the old
  // neck over the next), and the steps ran down the gum as straight-sided blocks.
  // Beside the region, the gum that shows: pink, not under a crown, and no darker than the gum about it.
  const level = levelOver(rw, rh, mask, close, (i) => {
    const q = 4 * i;
    if (original[q + 3]! < 200) return false;
    if (mouth[i]) return true;
    if (!(pinkGum(original[q]!, original[q + 1]!, original[q + 2]!) > 0.75 || shadedGum(original[q]!, original[q + 1]!, original[q + 2]!) > 0.5)) return false;
    if (mask[i]! > 0.01) return gumNow[i]! > 0.5;
    return !crowns?.[i] && Number.isFinite(beside[3 * i]!)
      && original[q]! + original[q + 1]! + original[q + 2]! >= beside[3 * i]! + beside[3 * i + 1]! + beside[3 * i + 2]! - DARKER_THAN_GUM;
  }, Math.max(2, Math.round(strip / 6)), 1.5 * strip);
  for (let x = 0; x < rw; x++) {
    const top = tops[x]!;
    // A column with no gum of its own over it nor beside it (the region's top at the window's edge, a picture zoomed in
    // over the necks) is left as the photograph has it: woven from nothing, it drew straight seams down the gum.
    if (top < 0 || around[x]! < 0 || top - 2 - lifted < 1) continue;
    for (let y = Math.max(0, top - 8); y < rh; y++) {
      const i = y * rw + x, a = mask[i]!;
      if (a <= 0.01) { if (y > top) break; continue; }
      // Nothing past the photograph's edge (a crown it cuts has its gum region running on beyond it).
      if (original[4 * i + 3]! < 200) continue;
      // At the top itself the gum meets the photograph's gum seamlessly; deeper, it is woven from above the wet margin,
      // each sample a pixel or two aside at random (a step between two columns ran down the band as a line).
      const depth = Math.max(0, y - top), lift = Math.min(lifted, depth);
      let jitter = depth > lifted ? ((Math.imul(y * 73856093 ^ x * 19349663, 0x9e3779b1) >>> 0) % 5) - 2 : 0;
      // Only aside to a column whose gum line stands at this one's: elsewhere its pixel there is no gum.
      const jx = Math.max(0, Math.min(rw - 1, x + jitter));
      if (Math.abs(tops[jx]! - top) > 2) jitter = 0;
      const deep = Math.min(0.55, Math.max(0, (depth - 2) / (0.75 * strips[x]!)));
      lay(i, a, top - 2 - lift - source(depth, x), Math.max(0, Math.min(rw - 1, x + jitter)), depth > 1 ? around[x]! : -1, deep);
    }
  }
}

export function shadeRetractedEnds(
  original: Uint8ClampedArray,
  pixels: Uint8ClampedArray,
  outlines: Uint8ClampedArray,
  reach: Uint8ClampedArray,
  rw: number,
  rh: number,
  lighting: PhotoLighting,
  depthMm?: Float32Array,
): void {
  const inside = new Uint8Array(rw * rh);
  const colTop = new Int32Array(rw).fill(-1);
  const colBottom = new Int32Array(rw).fill(-1);
  for (let y = 0; y < rh; y++) {
    for (let x = 0; x < rw; x++) {
      const i = y * rw + x;
      if (outlines[i * 4 + 3]! < 128) continue;
      inside[i] = 1;
      if (colTop[x]! < 0) colTop[x] = y;
      colBottom[x] = y;
    }
  }
  const shade = corridorShade(original, inside, colTop, colBottom, rw, lighting.toothRgb, depthMm);
  // The drawn premolars are already in shade of their own (turned from the light): the corridor gives them what
  // the photo's own teeth there have against its lit front teeth, less what the drawing already has against its
  // own lit front, lighter or darker. Darkening by the photo's corridor alone left them at about the same
  // lightness on every photograph (L* 55–60): far lighter than premolars deep in a cheek's shadow, and grey
  // fins beside bright ones in an even light.
  const photoLit = litFrontOf(original, inside, colTop, colBottom, rw);
  const drawnLit = litFrontOf(pixels, inside, colTop, colBottom, rw);
  if (photoLit && drawnLit) {
    // A premolar deep in a cheek's shadow on a retracted photograph is read down to 5 % of the lit front (the
    // person's own on photos 19 and 20 stand at 10–20 %; read no lower than 20 %, the drawn ones stayed L* 48–60
    // beside their L* 27–40).
    // Read at the middle of a column, not its lighter quarter: under a drawn premolar the photo often holds a
    // part of a lit canine as well, and its lighter quarter was the canine's (photo 20: drawn L* 59, own 40).
    // And in full from a few mm behind the canines: the photo itself shows how deep the shade is there; the
    // ramp over 12 mm, a guess for a portrait, gave a first premolar half of it (photo 20: no change at all).
    const seen = corridorShade(original, inside, colTop, colBottom, rw, photoLit, depthMm, 0.05, 0.5, 4);
    const drawn = corridorShade(pixels, inside, colTop, colBottom, rw, drawnLit, depthMm, 0.05, 0.5, 4);
    // No deeper than six tenths of the lit front's light (a side tooth is darker towards
    // the corridor, never a grey or olive sliver): at 6 % (and at a third) the premolars and molars in a cheek's
    // shadow, or over the old canine's dark distal part, went grey.
    for (let x = 0; x < rw; x++) shade[x] = Math.max(0.6, Math.min(1.6, seen[x]! / Math.max(0.1, drawn[x]!)));
  }
  for (let x = 0; x < rw; x++) shade[x] = 1 + CORRIDOR_STRENGTH * (shade[x]! - 1);
  // Light that has come off the cheeks and the gingiva is coloured: the shade takes the colour the photo's own
  // teeth take there (`corridorColour`), so a crown in it is darker, not greyer. Without enamel to read, the colour the
  // photo's enamel takes in shade (`shadeWarmth`).
  const colour = corridorColour(original, inside, colTop, colBottom, rw, lighting.toothRgb, shade,
    (deep) => shadeWarmth(lighting, 1 - deep));
  for (let x = 0; x < rw; x++) {
    if (Math.abs(shade[x]! - 1) < 0.005) continue;
    // The factors are on linear light; the layer is in sRGB.
    // Darker by its shade (no blue-grey or grey-brown premolar): the column's factor is the light of the corridor's
    // colour, the same on the three channels but a touch warmer, and its hue then a little nearer orange (`corridorHue`).
    const lum = 0.2126 * colour[x * 3]! + 0.7152 * colour[x * 3 + 1]! + 0.0722 * colour[x * 3 + 2]!;
    const tint = [1.02, 1, 0.97].map((w) => Math.min(1.2, lum * (lum < 1 ? w : 1)) ** (1 / 2.2));
    for (let y = colTop[x]!; y >= 0 && y <= colBottom[x]!; y++) {
      const p = (y * rw + x) * 4;
      if (pixels[p + 3] === 0 || reach[p + 3]! < 128) continue;
      for (let c = 0; c < 3; c++) pixels[p + c] = Math.min(255, pixels[p + c]! * tint[c]!);
      if (!(lum < 0.97)) continue;
      const [L, a, b] = srgbToLabFast(pixels[p]!, pixels[p + 1]!, pixels[p + 2]!);
      const chroma = Math.hypot(a, b), hue = (Math.atan2(b, a) * 180) / Math.PI;
      const turned = (corridorHue(hue, chroma, lum) * Math.PI) / 180;
      if (!(hue - (turned * 180) / Math.PI > 0.3)) continue;
      const fy = (L + 16) / 116, fx = fy + (chroma * Math.cos(turned)) / 500, fz = fy - (chroma * Math.sin(turned)) / 200;
      const X = 0.95047 * labFInv(fx), Y = labFInv(fy), Z = 1.08883 * labFInv(fz);
      pixels[p] = linearToSrgb(3.2406 * X - 1.5372 * Y - 0.4986 * Z);
      pixels[p + 1] = linearToSrgb(-0.9689 * X + 1.8758 * Y + 0.0415 * Z);
      pixels[p + 2] = linearToSrgb(0.0557 * X - 0.2040 * Y + 1.0570 * Z);
    }
  }
}
