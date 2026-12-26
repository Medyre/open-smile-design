import { describe, expect, it } from "vitest";
import type { Point, ToothDesign, ViewPlan } from "../core/view";
import { CROWN_COLLECTIONS, createCollectionCrownForm, toCrownFormRecord, type CrownFdi } from "../teeth";
import { LAYOUT, readLayoutSkeleton } from "./crownShape";
import { regenerateRow } from "./crownSkeleton";
import { distToPolyline, pointInPolygon } from "./geometry";
import { FOLLOW_GUM, gumOver, holdZenithLine, PROPOSAL_REACH, seatNecks, SEAT_TOLERANCE, settleNecksOnGum, withGumPlanned, ZENITH_LINE } from "./seatNecks";
import { toothFrame, toothOutline } from "./teeth2d";
import { dragGingivalZenith, restorePhotoZenith } from "./fitGingivalMargins";

const ROW: readonly CrownFdi[] = [13, 12, 11, 21, 22, 23];
const WIDTH: Record<number, number> = { 13: 66, 12: 62, 11: 84, 21: 84, 22: 62, 23: 66 };
const LENGTH: Record<number, number> = { 13: 104, 12: 92, 11: 108, 21: 108, 22: 92, 23: 104 };
const ZENITH_Y = 100;

/** Six generated crowns in a straight row, contacts joined, zeniths at one level. */
function row(lift: Partial<Record<number, number>> = {}): ToothDesign[] {
  const collection = CROWN_COLLECTIONS[0]!;
  let x = 80;
  const teeth = ROW.map((fdi): ToothDesign => {
    const width = WIDTH[fdi]!, length = LENGTH[fdi]!;
    const zenith = { x: x + width / 2, y: ZENITH_Y + (lift[fdi] ?? 0) };
    x += width;
    return {
      fdi, origin: "proposed", state: "designed",
      outline: toothOutline(fdi, { zenith, width, length: length - (lift[fdi] ?? 0), tilt: 0 }),
      form: toCrownFormRecord(createCollectionCrownForm(fdi, collection), { collection }),
    };
  });
  return regenerateRow(teeth, { join: true });
}

/** The gum of this row: a scallop over each crown, a papilla between two, one point per pixel. */
function gumOf(teeth: readonly ToothDesign[], zenithY = ZENITH_Y, rough: (x: number) => number = () => 0): Point[] {
  const contacts = teeth.flatMap((t) => [t.outline[LAYOUT.mesialContact]!.x, t.outline[LAYOUT.distalContact]!.x]).sort((a, b) => a - b);
  // The seams: the outer ends and the middle of every pair of contacts that meet.
  const seams = [contacts[0]!];
  for (let i = 1; i + 1 < contacts.length; i += 2) seams.push((contacts[i]! + contacts[i + 1]!) / 2);
  seams.push(contacts[contacts.length - 1]!);
  const line: Point[] = [];
  for (let x = Math.floor(seams[0]!) - 2; x <= Math.ceil(seams[seams.length - 1]!) + 2; x++) {
    let k = 0;
    while (k < seams.length - 2 && x > seams[k + 1]!) k++;
    const t = Math.max(0, Math.min(1, (x - seams[k]!) / (seams[k + 1]! - seams[k]!)));
    line.push({ x, y: zenithY + 38 * Math.pow(Math.abs(2 * t - 1), 2.6) + rough(x) });
  }
  return line;
}

/** What a margin read on a wet gum does: it saws by two pixels, stands a step of ten into the gum over a fifth of one crown, and leaps at its end. */
const wet = (teeth: readonly ToothDesign[]) => {
  const c = teeth.find((t) => t.fdi === 11)!, lo = c.outline[LAYOUT.distalContact]!.x, w = c.outline[LAYOUT.mesialContact]!.x - lo;
  const last = teeth.find((t) => t.fdi === 23)!.outline[LAYOUT.distalContact]!.x;
  return (x: number) => {
    const v = Math.sin(x * 12.9898) * 43758.5453;
    const saw = 4 * (v - Math.floor(v)) - 2;
    return saw + (x > lo + 0.5 * w && x < lo + 0.7 * w ? -10 : 0) + (x > last - 5 ? -150 : 0);
  };
};

const neckOf = (t: ToothDesign) => [...t.outline.slice(LAYOUT.distalContact), ...t.outline.slice(0, LAYOUT.mesialContact + 1)];

/** Signed turn at each inner point of a run, degrees. */
function turns(pts: readonly Point[]): number[] {
  const out: number[] = [];
  for (let i = 1; i + 1 < pts.length; i++) {
    const a = pts[i - 1]!, b = pts[i]!, c = pts[i + 1]!;
    const ux = b.x - a.x, uy = b.y - a.y, vx = c.x - b.x, vy = c.y - b.y;
    out.push((Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy) * 180) / Math.PI);
  }
  return out;
}

/**
 * What makes an outline a tooth's at the neck: it turns one way only (one arch), no point of it is a
 * corner, and no long piece of it is straight.
 */
function expectToothNeck(tooth: ToothDesign): void {
  const neck = neckOf(tooth), frame = toothFrame(tooth.outline);
  const t = turns(neck);
  const way = Math.sign(t.reduce((s, v) => s + v, 0));
  // One arch: nothing turns back by more than the rounding of the points.
  expect(Math.min(...t.map((v) => v * way))).toBeGreaterThan(-0.6);
  // No corner: a neck of some sixty points turns through about half a circle, never a seventh of it at one point.
  expect(Math.max(...t.map(Math.abs))).toBeLessThan(26);
  // No straight run: any stretch a fifth of the crown's width long turns by a few degrees at least,
  // the ends beside the contacts left out (a crown's side is nearly straight where it leaves its contact).
  let run = 0, turned = 0, longest = 0;
  for (let i = 1; i + 1 < neck.length; i++) {
    const p = neck[i]!, q = neck[i + 1]!;
    const u = (p.x - frame.zenith.x) * frame.u.x + (p.y - frame.zenith.y) * frame.u.y;
    if (u > 0.3 * frame.length) { run = 0; turned = 0; continue; }
    run += Math.hypot(q.x - p.x, q.y - p.y); turned += Math.abs(t[i - 1]!);
    if (turned > 3) { run = 0; turned = 0; }
    longest = Math.max(longest, run);
  }
  expect(longest).toBeLessThan(0.3 * frame.width);
  expect(tooth.outline).toHaveLength(LAYOUT.count);
  expect(readLayoutSkeleton(tooth)).not.toBeNull();
}

const topOf = (t: ToothDesign) => Math.min(...neckOf(t).map((p) => p.y));
/** Two runs of points are the same run (to a rounding). */
const expectSameRun = (a: readonly Point[], b: readonly Point[]) => {
  expect(a).toHaveLength(b.length);
  a.forEach((p, i) => expect(Math.hypot(p.x - b[i]!.x, p.y - b[i]!.y)).toBeLessThan(1e-6));
};

describe("necks on a photograph that shows the gum", () => {
  it("gives every crown a neck that is a tooth's: one arch, no corner, no straight run, its top on the gum's zenith", () => {
    const teeth = row(), gum = gumOf(teeth);
    const { shown } = seatNecks(teeth, gum);
    for (const tooth of shown) {
      expectToothNeck(tooth);
      expect(Math.abs(topOf(tooth) - ZENITH_Y)).toBeLessThan(2);
      // The crown below its contacts is the designed one, point for point.
      const planned = teeth.find((t) => t.fdi === tooth.fdi)!;
      expectSameRun(tooth.outline.slice(LAYOUT.mesialContact, LAYOUT.distalContact + 1), planned.outline.slice(LAYOUT.mesialContact, LAYOUT.distalContact + 1));
    }
  });

  it("lies along a clean gum: between the shoulders the neck is within a few hundredths of the crown's width of the margin", () => {
    const teeth = row(), gum = gumOf(teeth);
    for (const tooth of seatNecks(teeth, gum).shown) {
      const frame = toothFrame(tooth.outline);
      for (const p of neckOf(tooth)) {
        if (Math.abs(p.x - frame.centre.x) > 0.36 * frame.width) continue;
        expect(distToPolyline(p, gum, false).d).toBeLessThan(0.05 * frame.width);
      }
    }
  });

  it("does not take the roughness of the line read: over a margin that saws, steps and leaps the necks are the same arches", () => {
    const teeth = row(), clean = seatNecks(teeth, gumOf(teeth)).shown, rough = seatNecks(teeth, gumOf(teeth, ZENITH_Y, wet(teeth))).shown;
    rough.forEach((tooth, i) => {
      expectToothNeck(tooth);
      // The same level as on the clean margin, within a fortieth of the crown's length.
      expect(Math.abs(topOf(tooth) - topOf(clean[i]!))).toBeLessThan(0.025 * LENGTH[tooth.fdi]!);
      // And nowhere far from the clean neck: no dent, no step, no spike.
      for (const p of neckOf(tooth)) expect(distToPolyline(p, neckOf(clean[i]!), false).d).toBeLessThan(0.06 * WIDTH[tooth.fdi]!);
    });
  });

  it("lets two neighbours leave their contact side by side: a hair between them above it, never a wedge", () => {
    const teeth = row(), gum = gumOf(teeth);
    const { shown } = seatNecks(teeth, gum);
    const by = new Map(shown.map((t) => [t.fdi, t]));
    /** Where a horizontal line at `y` leaves the outline on one side. */
    const edge = (t: ToothDesign, y: number, side: "left" | "right") => {
      const xs: number[] = [];
      t.outline.forEach((p, i) => {
        const q = t.outline[(i + 1) % t.outline.length]!;
        if ((p.y - y) * (q.y - y) <= 0 && p.y !== q.y) xs.push(p.x + ((y - p.y) / (q.y - p.y)) * (q.x - p.x));
      });
      return side === "left" ? Math.min(...xs) : Math.max(...xs);
    };
    for (let i = 0; i + 1 < ROW.length; i++) {
      const left = by.get(ROW[i]!)!, right = by.get(ROW[i + 1]!)!;
      const between = (toothFrame(left.outline).centre.x + toothFrame(right.outline).centre.x) / 2;
      const contactY = Math.min(...[left, right].flatMap((t) => [t.outline[LAYOUT.mesialContact]!, t.outline[LAYOUT.distalContact]!])
        .filter((p) => Math.abs(p.x - between) < 12).map((p) => p.y));
      const narrow = Math.min(WIDTH[ROW[i]!]!, WIDTH[ROW[i + 1]!]!);
      // From the contact a third of the way up to the zeniths the two crowns are within a hair of each other.
      for (let y = contactY - 1; y > contactY - (contactY - ZENITH_Y) / 3; y -= 2) {
        expect(edge(right, y, "left") - edge(left, y, "right")).toBeLessThan(0.05 * narrow);
      }
      // At the tip of the papilla the gap is the papilla's own width there, not a wedge.
      expect(edge(right, ZENITH_Y + 38, "left") - edge(left, ZENITH_Y + 38, "right")).toBeLessThan(0.2 * narrow);
    }
  });

  it("keeps the planned zenith of a tooth whose gum was planned by hand, as the same arch beside its seated neighbours", () => {
    // 12 is designed longer by more than the tolerance, in the Gingiva stage: a gingival correction.
    const lift = -(SEAT_TOLERANCE.apical + 0.05) * LENGTH[12]!;
    const teeth = row({ 12: lift }).map((t) => (t.fdi === 12 ? withGumPlanned(t, true) : t)), gum = gumOf(row());
    const { shown, body } = seatNecks(teeth, gum);
    const planned = teeth.find((t) => t.fdi === 12)!, seen = shown.find((t) => t.fdi === 12)!;
    expectToothNeck(seen);
    expect(Math.abs(topOf(seen) - topOf(planned))).toBeLessThan(0.5);
    expect(body.find((t) => t.fdi === 12)).toBe(seen);
    // Its neighbours are seated all the same.
    expect(Math.abs(topOf(shown.find((t) => t.fdi === 11)!) - ZENITH_Y)).toBeLessThan(2);
    // And at their shared contact the planned crown and its seated neighbour leave side by side.
    const mine = seen.outline[LAYOUT.mesialContact]!, theirs = shown.find((t) => t.fdi === 11)!.outline[LAYOUT.distalContact]!;
    const up = (t: ToothDesign, from: number, step: number) => t.outline[(from + step + LAYOUT.count) % LAYOUT.count]!;
    for (const k of [1, 2, 3]) {
      expect(Math.abs(up(seen, LAYOUT.mesialContact, -k).x - mine.x)).toBeLessThan(0.03 * WIDTH[12]!);
      expect(Math.abs(up(shown.find((t) => t.fdi === 11)!, LAYOUT.distalContact, k).x - theirs.x)).toBeLessThan(0.03 * WIDTH[11]!);
    }
  });

  it("takes a neck lifted above the gum under it, and leaves a neck moved down where the hand put it (the gum layer comes down to it)", () => {
    const lift = -(SEAT_TOLERANCE.apical + 0.2) * LENGTH[12]!, drop = (SEAT_TOLERANCE.coronal + 0.2) * LENGTH[11]!;
    const teeth = row({ 12: lift, 11: drop }), gum = gumOf(row());
    const { shown } = seatNecks(teeth, gum);
    expect(Math.abs(topOf(shown.find((t) => t.fdi === 12)!) - ZENITH_Y)).toBeLessThan(2);
    expect(Math.abs(topOf(shown.find((t) => t.fdi === 11)!) - (ZENITH_Y + drop))).toBeLessThan(2);
  });

  it("rounds the exposed box tip on a proposed canine without moving a contact or a hand-made neck", () => {
    const teeth = row(), original = teeth.find(t => t.fdi === 23)!;
    // The margin reading stops after the centrals. The lateral and canine
    // on the right have no gum to seat them on.
    const c = teeth.find(t => t.fdi === 21)!;
    const gum = gumOf(teeth).filter(p => p.x < c.outline[LAYOUT.distalContact]!.x + 2);
    const shown = (tooth: ToothDesign) => {
      const seated = seatNecks(teeth.map(t => t === original ? tooth : t), gum);
      return seated.shown.find(t => t.fdi === 23)!;
    };
    const tip = shown(original);
    expect(tip.outline[0]!.y).toBeGreaterThan(original.outline[0]!.y + 3);
    expect(tip.outline.slice(4, -3)).toEqual(original.outline.slice(4, -3));
    for (const held of [{ ...original, locked: true }, { ...original, origin: "hand" as const }, withGumPlanned(original, true)]) {
      expect(shown(held)).toBe(held);
    }
  });

  it("draws a row that stands nowhere near the gum exactly as it is planned", () => {
    // The whole row further from the gum read than a reading is trusted for: nothing is seated, nothing is redrawn.
    const teeth = row(), gum = gumOf(teeth, ZENITH_Y - (FOLLOW_GUM.coronal + 0.1) * Math.max(...Object.values(LENGTH)));
    const { shown, body } = seatNecks(teeth, gum);
    shown.forEach((tooth, i) => { expect(tooth).toBe(teeth[i]); expect(body[i]).toBe(teeth[i]); });
  });

  it("takes a neck a little above the gum under it, and keeps one a little below it where it is", () => {
    const teeth = row({ 11: -0.06 * LENGTH[11]!, 21: 0.07 * LENGTH[21]! }), gum = gumOf(row());
    const { shown } = seatNecks(teeth, gum);
    expect(Math.abs(topOf(shown.find((t) => t.fdi === 11)!) - ZENITH_Y)).toBeLessThan(2);
    expect(Math.abs(topOf(shown.find((t) => t.fdi === 21)!) - (ZENITH_Y + 0.07 * LENGTH[21]!))).toBeLessThan(2);
  });

  it("settles a proposed row: zeniths within the tolerance go onto the gum, the incisal edges stay, a correction stays", () => {
    const beyond = -(SEAT_TOLERANCE.apical + 0.05) * LENGTH[12]!;
    const teeth = row({ 11: -0.06 * LENGTH[11]!, 21: 0.07 * LENGTH[21]!, 12: beyond }), gum = gumOf(row());
    const settled = settleNecksOnGum(teeth, gum);
    for (const fdi of [11, 21]) {
      const before = teeth.find((t) => t.fdi === fdi)!, after = settled.find((t) => t.fdi === fdi)!;
      expect(Math.abs(after.outline[0]!.y - ZENITH_Y)).toBeLessThan(1);
      expect(after.outline[LAYOUT.tip]!.y).toBeCloseTo(before.outline[LAYOUT.tip]!.y, 3);
      expect(readLayoutSkeleton(after)).not.toBeNull();
    }
    expect(settled.find((t) => t.fdi === 12)).toBe(teeth.find((t) => t.fdi === 12));
    // Settled once, it stays: nothing moves the second time.
    const again = settleNecksOnGum(settled, gum);
    again.forEach((t, i) => expect(t).toBe(settled[i]));
    // A row that is only being proposed is brought from further off.
    const proposed = settleNecksOnGum(teeth, gum, undefined, PROPOSAL_REACH);
    expect(Math.abs(proposed.find((t) => t.fdi === 12)!.outline[0]!.y - ZENITH_Y)).toBeLessThan(1);
  });

  it("reads the gum's zenith from the arch that fits the line, not from its highest point", () => {
    const teeth = row(), c = teeth.find((t) => t.fdi === 21)!;
    const clean = gumOver(gumOf(teeth), c.outline[LAYOUT.mesialContact]!.x, c.outline[LAYOUT.distalContact]!.x)!;
    const rough = gumOver(gumOf(teeth, ZENITH_Y, wet(teeth)), c.outline[LAYOUT.mesialContact]!.x, c.outline[LAYOUT.distalContact]!.x)!;
    expect(Math.abs(clean.zenith - ZENITH_Y)).toBeLessThan(1);
    expect(clean.clean).toBe(true);
    expect(Math.abs(rough.zenith - ZENITH_Y)).toBeLessThan(2.5);
    // Where the line does not reach across the crown nothing is said.
    expect(gumOver(gumOf(teeth).slice(0, 40), c.outline[LAYOUT.mesialContact]!.x, c.outline[LAYOUT.distalContact]!.x)).toBeNull();
  });

  it("gives a body that holds the seen crown and runs under the gum, in a box that holds the body", () => {
    const teeth = row(), gum = gumOf(teeth);
    const { shown, body } = seatNecks(teeth, gum);
    shown.forEach((tooth, i) => {
      const solid = body[i]!;
      for (const p of neckOf(tooth).slice(1, -1)) {
        expect(pointInPolygon(p, solid.outline) || distToPolyline(p, solid.outline, true).d < 0.75).toBe(true);
      }
      const top = neckOf(tooth).reduce((a, b) => (b.y < a.y ? b : a));
      expect(pointInPolygon(top, solid.outline)).toBe(true);
      expect(distToPolyline(top, solid.outline, true).d).toBeGreaterThan(1.5);
      // Nothing of the body stands above the top of its box: a crown is drawn inside its box.
      const frame = toothFrame(solid.outline);
      for (const p of solid.outline) {
        expect((p.x - frame.zenith.x) * frame.u.x + (p.y - frame.zenith.y) * frame.u.y).toBeGreaterThan(-0.75);
      }
      // Below the contacts the body is the crown as designed.
      expectSameRun(solid.outline.slice(LAYOUT.mesialContact, LAYOUT.distalContact + 1), teeth[i]!.outline.slice(LAYOUT.mesialContact, LAYOUT.distalContact + 1));
    });
  });

  it("levels the two centrals: where the gum over one stands lower, both necks stand on the higher of the two", () => {
    const teeth = row();
    const c11 = teeth.find((t) => t.fdi === 11)!;
    const a = Math.min(c11.outline[LAYOUT.mesialContact]!.x, c11.outline[LAYOUT.distalContact]!.x), b = Math.max(c11.outline[LAYOUT.mesialContact]!.x, c11.outline[LAYOUT.distalContact]!.x);
    // The gum over 11 stands 14 px lower than over 21 (an eighth of the crown): the person's own centrals are unequal.
    const gum = gumOf(teeth, ZENITH_Y, (x) => (x > a && x < b ? 14 : 0));
    const top = (t: ToothDesign) => Math.min(...t.outline.map((p) => p.y));
    const settled = settleNecksOnGum(teeth, gum, undefined, PROPOSAL_REACH);
    const s11 = settled.find((t) => t.fdi === 11)!, s21 = settled.find((t) => t.fdi === 21)!;
    expect(Math.abs(top(s11) - top(s21))).toBeLessThan(1);
    expect(Math.abs(top(s21) - ZENITH_Y)).toBeLessThan(3);
    // And they are shown level: the shorter tooth's crown stands over its own gum, as a lengthened one does.
    const { shown } = seatNecks(settled, gum);
    expect(Math.abs(top(shown.find((t) => t.fdi === 11)!) - top(shown.find((t) => t.fdi === 21)!))).toBeLessThan(1.5);
    // The laterals keep their own gum.
    expect(Math.abs(top(settled.find((t) => t.fdi === 12)!) - top(settled.find((t) => t.fdi === 22)!))).toBeLessThan(1);
    // Two gums a third of the crown apart are not a pair's: each central keeps its own.
    const far = gumOf(teeth, ZENITH_Y, (x) => (x > a && x < b ? 42 : 0));
    const apart = settleNecksOnGum(teeth, far, undefined, PROPOSAL_REACH);
    expect(top(apart.find((t) => t.fdi === 11)!) - top(apart.find((t) => t.fdi === 21)!)).toBeGreaterThan(25);
  });

  it("changes nothing without a gum line, for a tooth kept as it is and for a lower tooth", () => {
    const teeth = row();
    expect(seatNecks(teeth, undefined).shown).toEqual(teeth);
    const kept = teeth.map((t) => (t.fdi === 21 ? { ...t, state: "kept" as const } : t));
    expect(seatNecks(kept, gumOf(teeth)).shown.find((t) => t.fdi === 21)!.outline).toEqual(teeth.find((t) => t.fdi === 21)!.outline);
  });

  it("keeps an untouched central's displayed margin through a local edit and photo restore", () => {
    const teeth = row();
    const other = teeth.find((tooth) => tooth.fdi === 21)!;
    const a = other.outline[LAYOUT.mesialContact]!.x, b = other.outline[LAYOUT.distalContact]!.x;
    const gumLine = gumOf(teeth, ZENITH_Y, (x) => x > Math.min(a, b) && x < Math.max(a, b) ? 14 : 0);
    const plan: ViewPlan = { photo: null, teeth: settleNecksOnGum(teeth, gumLine, undefined, PROPOSAL_REACH),
      lines: [], mouthOpening: [], gumLine, mmPerPx: null, scaleApproximate: true };
    const seen = seatNecks(plan.teeth, gumLine).shown;
    const shifted = dragGingivalZenith(plan, 11, { x: 4, y: 0 });
    expect(shifted).not.toBe(plan);
    const restored = restorePhotoZenith(shifted, 11, "retracted");
    expect(restored).not.toBe(shifted);
    const lifted = dragGingivalZenith(plan, 11, { x: 0, y: -12 });
    expect(lifted).not.toBe(plan);
    for (const edited of [shifted, restored, lifted]) {
      const shown = seatNecks(edited.teeth, gumLine).shown;
      expect(shown.find((tooth) => tooth.fdi === 11)!.outline).not.toEqual(seen.find((tooth) => tooth.fdi === 11)!.outline);
      for (const original of seen.filter((tooth) => tooth.fdi !== 11)) {
        expectSameRun(shown.find((tooth) => tooth.fdi === original.fdi)!.outline, original.outline);
      }
    }
  });
});

describe("a premolar beyond the gum read", () => {
  /** 14 to 23 in a row, the premolar's zenith `drop` px below the others'. */
  function withPremolar(drop: number): ToothDesign[] {
    const collection = CROWN_COLLECTIONS[0]!;
    const fdis: CrownFdi[] = [14, ...ROW];
    const width = (fdi: number) => WIDTH[fdi] ?? 58, length = (fdi: number) => LENGTH[fdi] ?? 90;
    let x = 22;
    const teeth = fdis.map((fdi): ToothDesign => {
      const lift = fdi === 14 ? drop : 0;
      const zenith = { x: x + width(fdi) / 2, y: ZENITH_Y + lift };
      x += width(fdi);
      return {
        fdi, origin: "proposed", state: "designed",
        outline: toothOutline(fdi, { zenith, width: width(fdi), length: length(fdi) - lift, tilt: 0 }),
        form: toCrownFormRecord(createCollectionCrownForm(fdi, collection), { collection }),
      };
    });
    return regenerateRow(teeth, { join: true });
  }
  const top = (t: ToothDesign) => t.outline[0]!.y;

  it("goes up towards the gum over its canine when no gum was read over it, never down, and no further than a proposal reaches", () => {
    const teeth = withPremolar(30);
    // The line read ends at the canine (the cheek's retractor over the premolar).
    const gum = gumOf(teeth.filter((t) => t.fdi !== 14));
    const p14 = teeth.find((t) => t.fdi === 14)!, length = toothFrame(p14.outline).length;
    const settled = settleNecksOnGum(teeth, gum, undefined, PROPOSAL_REACH).find((t) => t.fdi === 14)!;
    const canine = settleNecksOnGum(teeth, gum, undefined, PROPOSAL_REACH).find((t) => t.fdi === 13)!;
    expect(top(settled)).toBeLessThan(top(p14) - 20);
    expect(top(settled) - top(canine)).toBeCloseTo(0.06 * length, 0);
    // The edge stays.
    expect(Math.max(...settled.outline.map((p) => p.y))).toBeCloseTo(Math.max(...p14.outline.map((p) => p.y)), 0);
    // A premolar standing above that level is not brought down.
    const high = withPremolar(-10);
    expect(top(settleNecksOnGum(high, gum, undefined, PROPOSAL_REACH).find((t) => t.fdi === 14)!)).toBeCloseTo(top(high.find((t) => t.fdi === 14)!), 6);
    // Over the gum read, a premolar is the gum's as any crown.
    const read = gumOf(teeth);
    expect(settleNecksOnGum(teeth, read, undefined, PROPOSAL_REACH).find((t) => t.fdi === 14)!.outline)
      .not.toEqual(settled.outline);
  });
});

describe("a premolar's neck on the gum", () => {
  it("is its own, narrowing from its contacts, brought to the gum: not a superellipse as wide as the crown", () => {
    const collection = CROWN_COLLECTIONS[0]!;
    const fdis: CrownFdi[] = [14, ...ROW];
    const width = (fdi: number) => WIDTH[fdi] ?? 50, length = (fdi: number) => LENGTH[fdi] ?? 90;
    let x = 30;
    const teeth = regenerateRow(fdis.map((fdi): ToothDesign => {
      const zenith = { x: x + width(fdi) / 2, y: ZENITH_Y - (fdi === 14 ? 14 : 0) };
      x += width(fdi);
      return {
        fdi, origin: "proposed", state: "designed",
        outline: toothOutline(fdi, { zenith, width: width(fdi), length: length(fdi) + (fdi === 14 ? 14 : 0), tilt: 0 }),
        form: toCrownFormRecord(createCollectionCrownForm(fdi, collection), { collection }),
      };
    }), { join: true });
    const p14 = teeth.find((t) => t.fdi === 14)!;
    const shown = seatNecks(teeth, gumOf(teeth)).shown.find((t) => t.fdi === 14)!;
    const across = (o: readonly Point[], y: number) => {
      const xs: number[] = [];
      o.forEach((p, i) => { const q = o[(i + 1) % o.length]!; if ((p.y - y) * (q.y - y) <= 0 && p.y !== q.y) xs.push(p.x + ((y - p.y) / (q.y - p.y)) * (q.x - p.x)); });
      return Math.max(...xs) - Math.min(...xs);
    };
    const f = toothFrame(shown.outline), top = Math.min(...shown.outline.map((p) => p.y));
    // Seated: its neck reaching above the gum goes under it, to the gum.
    expect(top).toBeGreaterThan(Math.min(...p14.outline.map((p) => p.y)) + 5);
    const contacts = across(shown.outline, shown.outline[LAYOUT.distalContact]!.y);
    expect(across(shown.outline, top + 0.12 * f.length) / contacts).toBeLessThan(0.78);
    // Below its contacts it is the crown as it was.
    for (let i = LAYOUT.mesialContact + 2; i < LAYOUT.distalContact - 1; i++) expect(shown.outline[i]).toEqual(p14.outline[i]);
    expectToothNeck(shown);
  });
});

describe("the line of zeniths of a proposed row", () => {
  const FDIS: CrownFdi[] = [15, 14, 13, 12, 11, 21, 22, 23, 24, 25];
  /** 15 to 25 in a row, each zenith `drop[fdi]` px below the centrals' (negative: above), the edges where a standard row has them. */
  function wholeRow(drop: Partial<Record<number, number>>): ToothDesign[] {
    const collection = CROWN_COLLECTIONS[0]!;
    const width = (fdi: number) => WIDTH[fdi] ?? 58, length = (fdi: number) => LENGTH[fdi] ?? 86;
    let x = 22;
    const teeth = FDIS.map((fdi): ToothDesign => {
      const d = drop[fdi] ?? 0;
      const zenith = { x: x + width(fdi) / 2, y: ZENITH_Y + d };
      x += width(fdi);
      return {
        fdi, origin: "proposed", state: "designed",
        outline: toothOutline(fdi, { zenith, width: width(fdi), length: length(fdi) - d, tilt: 0 }),
        form: toCrownFormRecord(createCollectionCrownForm(fdi, collection), { collection }),
      };
    });
    return regenerateRow(teeth, { join: true });
  }
  const C = LENGTH[11]!;
  /** A standard row's zeniths: the laterals 0.08 of the central's length below the centrals, the canines level, the premolars 0.12 and 0.18 below. */
  const standard = { 12: 0.08 * C, 22: 0.08 * C, 13: -0.01 * C, 23: -0.01 * C, 14: 0.12 * C, 24: 0.12 * C, 15: 0.18 * C, 25: 0.18 * C };
  const zenithOf = (teeth: readonly ToothDesign[], fdi: number) => teeth.find((t) => t.fdi === fdi)!.outline[0]!.y;
  /** A canine's neck at its arch, beside the tip its zenith point stands up as (three points each side). */
  const archOf = (teeth: readonly ToothDesign[], fdi: number) => {
    const o = teeth.find((t) => t.fdi === fdi)!.outline;
    return Math.min(...[4, 5, 6, 7, 8, 9].flatMap((k) => [o[k]!.y, o[o.length - k]!.y]));
  };
  /** The centrals' zenith level and length, as the line takes them. */
  const centralsOf = (teeth: readonly ToothDesign[]) => {
    const c = teeth.filter((t) => t.fdi === 11 || t.fdi === 21);
    return { level: c.reduce((s, t) => s + t.outline[0]!.y, 0) / c.length, length: c.reduce((s, t) => s + toothFrame(t.outline).length, 0) / c.length };
  };
  const edgeOf = (teeth: readonly ToothDesign[], fdi: number) => Math.max(...teeth.find((t) => t.fdi === fdi)!.outline.map((p) => p.y));

  it("leaves a row whose zeniths stand on or below the line as it is", () => {
    const teeth = wholeRow(standard);
    expect(holdZenithLine(teeth)).toEqual(teeth);
    // A gum lower than the line is the gum's: a short lateral or premolar stays short.
    const low = wholeRow({ ...standard, 12: 0.2 * C, 24: 0.3 * C });
    expect(holdZenithLine(low)).toEqual(low);
  });

  it("brings down a premolar whose neck went up a receded gum, to below its canine's zenith; its edge stays", () => {
    // The gum over 14 and 25 receded: their necks were settled a fifth of a central's length above the canine's.
    const teeth = wholeRow({ ...standard, 14: -0.2 * C, 25: -0.15 * C });
    const held = holdZenithLine(teeth);
    const { level, length } = centralsOf(teeth);
    for (const [fdi, canine, line] of [[14, 13, 0.07], [25, 23, 0.13]] as const) {
      // A standard row's drop from the canine (0.13 to a first premolar, 0.19 to a second) less the slack a gum is
      // followed within; the canine taken no higher than the centrals.
      const ref = Math.max(zenithOf(held, canine), level - 0.01 * length);
      expect((zenithOf(held, fdi) - ref) / length, `${fdi}`).toBeCloseTo(line, 2);
      expect(edgeOf(held, fdi), `${fdi} edge`).toBeCloseTo(edgeOf(teeth, fdi), 0);
    }
    // The other crowns are not touched.
    for (const fdi of [15, 13, 12, 11, 21, 22, 23, 24]) expect(held.find((t) => t.fdi === fdi)).toBe(teeth.find((t) => t.fdi === fdi));
  });

  it("puts a lateral settled as high as the centrals a little below their zeniths; its edge stays", () => {
    const teeth = wholeRow({ ...standard, 12: 0, 22: -0.05 * C });
    const held = holdZenithLine(teeth);
    const { level, length } = centralsOf(teeth);
    for (const fdi of [12, 22]) {
      expect((zenithOf(held, fdi) - level) / length, `${fdi}`).toBeCloseTo(ZENITH_LINE.lateral, 2);
      expect(edgeOf(held, fdi), `${fdi} edge`).toBeCloseTo(edgeOf(teeth, fdi), 0);
    }
  });

  it("brings a canine that went up a receded gum to the centrals' line, its edge staying, and the premolar behind it below it", () => {
    // A canine settled on a receded gum a quarter of a central's length above the centrals, its premolar on the same gum.
    const teeth = wholeRow({ ...standard, 13: -0.25 * C, 14: -0.2 * C, 23: -0.12 * C });
    const held = holdZenithLine(teeth);
    const { level, length } = centralsOf(teeth);
    for (const fdi of [13, 23]) {
      // On one line with the centrals: no higher than them by more than `ZENITH_LINE.canine`, at its arch; its zenith
      // point no tip above it.
      expect((archOf(held, fdi) - level) / length, `${fdi}`).toBeCloseTo(-ZENITH_LINE.canine, 2);
      expect(zenithOf(held, fdi), `${fdi} tip`).toBeGreaterThanOrEqual(archOf(held, fdi) - 1e-6);
      expect(edgeOf(held, fdi), `${fdi} edge`).toBeCloseTo(edgeOf(teeth, fdi), 0);
    }
    // The premolar below the canine as it stands now (taken no higher than the centrals' level).
    expect((zenithOf(held, 14) - level) / length).toBeCloseTo(-0.01 + 0.07, 2);
    // A canine on the line already, or below it, is the gum's.
    const onLine = wholeRow({ ...standard, 13: 0, 23: 0.05 * C });
    for (const fdi of [13, 23]) expect(holdZenithLine(onLine).find((t) => t.fdi === fdi), `${fdi}`).toBe(onLine.find((t) => t.fdi === fdi));
  });

  it("leaves a canine the hand holds, one whose gum was planned, and one not just proposed", () => {
    const teeth = wholeRow({ ...standard, 13: -0.25 * C, 23: -0.25 * C });
    const locked = teeth.map((t) => t.fdi === 13 ? { ...t, locked: true } : t.fdi === 23 ? withGumPlanned(t, true) : t);
    const held = holdZenithLine(locked);
    for (const fdi of [13, 23]) expect(held.find((t) => t.fdi === fdi), `${fdi}`).toBe(locked.find((t) => t.fdi === fdi));
    const notProposed = holdZenithLine(teeth, new Set([11, 21, 12, 22, 14, 24]));
    for (const fdi of [13, 23]) expect(notProposed.find((t) => t.fdi === fdi), `${fdi}`).toBe(teeth.find((t) => t.fdi === fdi));
  });

  it("leaves a crown the hand holds, one whose gum was planned, and one not just proposed", () => {
    const teeth = wholeRow({ ...standard, 14: -0.2 * C, 24: -0.2 * C, 12: 0, 22: 0 }).map((t) =>
      t.fdi === 14 ? { ...t, locked: true } : t.fdi === 24 ? withGumPlanned(t, true) : t);
    const held = holdZenithLine(teeth, new Set([13, 14, 24, 11, 21, 22, 23]));
    for (const fdi of [14, 24, 12]) expect(held.find((t) => t.fdi === fdi), `${fdi}`).toBe(teeth.find((t) => t.fdi === fdi));
    expect(zenithOf(held, 22)).toBeGreaterThan(zenithOf(teeth, 22));
  });

  it("holds the line after the necks of a proposal went to a receded gum", () => {
    const teeth = wholeRow(standard);
    // The gum as read: a scallop over each crown at its zenith, gone up over 14 and 24 by about 1.5 mm.
    const receded = gumOf(teeth, ZENITH_Y).map((p) => {
      const over = (fdi: number) => { const t = teeth.find((u) => u.fdi === fdi)!; const xs = t.outline.map((q) => q.x); return p.x > Math.min(...xs) && p.x < Math.max(...xs); };
      return over(14) || over(24) ? { x: p.x, y: p.y - 0.15 * C } : p;
    });
    const settled = settleNecksOnGum(teeth, receded, undefined, PROPOSAL_REACH);
    // Settled, the premolars stand above their canines: the defect this line is for.
    expect(zenithOf(settled, 14)).toBeLessThan(zenithOf(settled, 13));
    const held = holdZenithLine(settled);
    for (const [fdi, canine] of [[14, 13], [24, 23]] as const) expect(zenithOf(held, fdi) - zenithOf(held, canine), `${fdi}`).toBeGreaterThan(0.06 * centralsOf(held).length);
  });

  it("holds a canine on the centrals' line after its neck went to a receded gum", () => {
    const teeth = wholeRow(standard);
    // The gum over 13 and 23 gone up by about 2 mm.
    const receded = gumOf(teeth, ZENITH_Y).map((p) => {
      const over = (fdi: number) => { const t = teeth.find((u) => u.fdi === fdi)!; const xs = t.outline.map((q) => q.x); return p.x > Math.min(...xs) && p.x < Math.max(...xs); };
      return over(13) || over(23) ? { x: p.x, y: p.y - 0.2 * C } : p;
    });
    const settled = settleNecksOnGum(teeth, receded, undefined, PROPOSAL_REACH);
    const { level, length } = centralsOf(settled);
    // Settled, the canines stand well above the centrals.
    for (const fdi of [13, 23]) expect((archOf(settled, fdi) - level) / length, `${fdi} settled`).toBeLessThan(-0.1);
    const held = holdZenithLine(settled);
    for (const fdi of [13, 23]) {
      expect((archOf(held, fdi) - level) / length, `${fdi}`).toBeGreaterThanOrEqual(-ZENITH_LINE.canine - 0.005);
      expect(edgeOf(held, fdi), `${fdi} edge`).toBeCloseTo(edgeOf(settled, fdi), 0);
      expect(held.find((t) => t.fdi === fdi)!.outline).toHaveLength(LAYOUT.count);
    }
  });
});
