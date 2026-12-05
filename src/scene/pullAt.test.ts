import { describe, expect, it } from "vitest";
import type { Point, ToothDesign } from "../core/view";
import { CROWN_COLLECTIONS, createCollectionCrownForm, toCrownFormRecord, type CrownFdi } from "../teeth";
import { regenerateRow } from "./crownSkeleton";
import { toothOutline } from "./teeth2d";
import { POINT_INDEX } from "./toothPoints";
import { isSimpleClosed, pullAtBox, toToothBox } from "./toothPull";

// A row generated as the program generates it (as in `toothPull.test.ts`), photo px.
const ROW: readonly CrownFdi[] = [13, 12, 11, 21, 22, 23];
const WIDTH: Record<number, number> = { 13: 66, 12: 62, 11: 84, 21: 84, 22: 62, 23: 66 };
const LENGTH: Record<number, number> = { 13: 104, 12: 92, 11: 108, 21: 108, 22: 92, 23: 104 };
function row(): ToothDesign[] {
  const collection = CROWN_COLLECTIONS[0]!;
  let x = 80;
  return regenerateRow(ROW.map((fdi): ToothDesign => {
    const width = WIDTH[fdi]!, zenith = { x: x + width / 2, y: 100 };
    x += width;
    return {
      fdi, origin: "proposed", state: "designed",
      outline: toothOutline(fdi, { zenith, width, length: LENGTH[fdi]!, tilt: 0 }),
      form: toCrownFormRecord(createCollectionCrownForm(fdi, collection), { collection }),
    };
  }), { join: true });
}

/** How far each outline point moved, photo px. */
const moved = (a: readonly Point[], b: readonly Point[]) => a.map((p, i) => ({ x: b[i]!.x - p.x, y: b[i]!.y - p.y }));

describe("an outline taken by the hand at a point", () => {
  for (const name of ["mLine", "mContact", "mCorner", "edge", "dCorner", "dContact", "dLine"] as const) {
    for (const d of [{ x: 6, y: 0 }, { x: -6, y: 0 }, { x: 0, y: 6 }, { x: 0, y: -6 }]) {
      it(`${name} carried by (${d.x}, ${d.y}): the point goes with the hand, its neighbours follow the same way, the outline stays simple`, () => {
        const tooth = row().find((t) => t.fdi === 22)!;
        const i = POINT_INDEX[name]!;
        const pulled = pullAtBox(tooth, i, toToothBox(tooth, d));
        const m = moved(tooth.outline, pulled.outline);
        expect(isSimpleClosed(pulled.outline)).toBe(true);
        // The point taken goes (almost) where the hand went.
        expect(Math.hypot(m[i]!.x - d.x, m[i]!.y - d.y)).toBeLessThan(1.2);
        // Nothing moves against the hand: every point moves along the hand's direction or not at all.
        for (const v of m) expect(v.x * d.x + v.y * d.y).toBeGreaterThan(-0.3);
      });
    }
  }
});

describe("a pulled tooth seen on the gum", () => {
  it("shows the pull the same way: nothing of the seen outline moves against the hand", async () => {
    const { seatNecksOnGum } = await import("./seatNecks");
    const teeth = row();
    const gum = Array.from({ length: 600 }, (_, k) => ({ x: 40 + k, y: 104 }));
    const before = seatNecksOnGum(teeth, gum).find((t) => t.fdi === 22)!;
    for (const i of [100, 105, 110, 20, 64]) {
      const d = { x: 6, y: 0 };
      const pulledRow = teeth.map((t) => (t.fdi === 22 ? pullAtBox(t, i, toToothBox(t, d)) : t));
      const after = seatNecksOnGum(pulledRow, gum).find((t) => t.fdi === 22)!;
      const m = moved(before.outline, after.outline);
      expect(Math.min(...m.map((v) => v.x * d.x + v.y * d.y))).toBeGreaterThan(-0.3);
      expect(Math.hypot(m[i]!.x - d.x, m[i]!.y - d.y)).toBeLessThan(1.2);
    }
  });
});
