import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { crownOutlines, labGrids, syntheticRetracted, zone, type LabGrid } from "./crownZones";
import { detailed, openParameters, slider } from "./designParameters";
import { evidenceDir } from "./evidence";

/**
 * Every optical control of a crown changes what is seen of the row at the size a row is looked at (the whole row in
 * a window of 1600 × 1000): from one end of it to the other, a part of a crown changes by more than 3 ΔE (about what
 * one tells apart side by side), not a few pixels of the frame. Before, the incisal translucency, its patterns, the
 * opalescence's types, the halo, the cracks and the surface's texture changed under 1 % of the row by
 * that much (the audit of the interface, 4 December 2026).
 */
const EVIDENCE_DIR = evidenceDir("effects-visible");
const ROWS = 24, COLS = 12;
const SEEN = 3;

/** How many cells of the crowns' grids changed by more than `SEEN` ΔE between two readings. */
function cellsSeen(a: Record<string, LabGrid>, b: Record<string, LabGrid>): number {
  let n = 0;
  for (const [fdi, grid] of Object.entries(a)) grid.forEach((row, r) => row.forEach((v, c) => {
    const w = b[fdi]?.[r]?.[c];
    if (w && Number.isFinite(v[0]) && Number.isFinite(w[0]) && Math.hypot(v[0] - w[0], v[1] - w[1], v[2] - w[2]) > SEEN) n++;
  }));
  return n;
}

async function designed(page: Page) {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).click();
  const records = page.getByRole("region", { name: "Project files" });
  await records.getByLabel("Add retracted photo", { exact: true }).setInputFiles(await syntheticRetracted(page));
  await records.getByRole("button", { name: "Design smile", exact: true }).click();
  await page.getByRole("dialog", { name: "Teeth to design" }).getByRole("button", { name: "Done", exact: true }).click();
  const photo = page.getByRole("group", { name: "Retracted design photo" });
  const strokes = photo.locator(".sd-scene-tooth:not(.is-kept) .sd-scene-stroke");
  await expect(strokes.first()).toBeVisible();
  await page.waitForTimeout(1500);
  return photo;
}

test("every optical control changes a part of a crown one can see, on the row as a whole", async ({ page }) => {
  test.setTimeout(240_000);
  const photo = await designed(page);
  const colour = await detailed(await openParameters(page, "Colour"));
  const outline = page.getByRole("toolbar", { name: "Display" }).getByRole("button", { name: "Outline", exact: true });
  if ((await outline.getAttribute("aria-pressed")) !== "true") await outline.click();
  await page.waitForTimeout(500);
  const outlines = await crownOutlines(photo);
  await outline.click();
  const look = async (name: string, rows = ROWS, cols = COLS) => {
    await page.mouse.move(5, 5);
    await page.waitForTimeout(900);
    const shot = await page.screenshot();
    fs.writeFileSync(path.join(EVIDENCE_DIR, `${name}.png`), shot);
    return labGrids(page, shot, outlines, rows, cols);
  };
  const seen: Record<string, number> = {};
  // `fine`: a line a pixel wide (a crack) is read on a grid of about a pixel a cell, and wants more cells.
  const between = async (what: string, first: () => Promise<void>, second: () => Promise<void>, fine = false) => {
    const [rows, cols] = fine ? [4 * ROWS, 4 * COLS] : [ROWS, COLS];
    await first();
    const a = await look(`${what}-a`, rows, cols);
    await second();
    const b = await look(`${what}-b`, rows, cols);
    seen[what] = cellsSeen(a, b) / (fine ? 4 : 1);
  };
  const choose = (group: string, name: string) => () => colour.getByRole("radiogroup", { name: group, exact: true }).getByRole("radio", { name, exact: true }).click();
  const set = (name: string, value: number) => () => slider(colour, name).type(value);

  await between("Incisal translucency", set("Incisal translucency", 0), set("Incisal translucency", 100));
  await set("Incisal translucency", 42)();
  // The types where the opalescence is seen (its strength is the parent control: at none there is no zone to shape).
  await set("Opalescence", 70)();
  await between("Opalescence type: even band", choose("Opalescence type", "Mamelons"), choose("Opalescence type", "Even band"));
  await between("Opalescence type: sides", choose("Opalescence type", "Mamelons"), choose("Opalescence type", "Sides"));
  await choose("Opalescence type", "Mamelons")();
  await set("Opalescence", 35)();
  await between("Halo", set("Halo", 0), set("Halo", 100));
  await set("Halo", 30)();
  // Choosing a form turns the spots on at 40 %; their strength is shown from then on.
  await between("White spots", choose("White spots", "Spot"), choose("White spots", "Cloud"));
  await set("Spot strength", 0)();
  await between("Cracks", set("Cracks", 0), set("Cracks", 5), true);
  await set("Cracks", 0)();
  await between("Mamelon colour", set("Mamelon colour", -100), set("Mamelon colour", 100));
  await set("Mamelon colour", 0)();
  const form = await detailed(await openParameters(page, "Form"));
  const texture = (name: string) => () => form.getByRole("radiogroup", { name: "Surface texture", exact: true }).getByRole("radio", { name, exact: true }).click();
  await between("Surface texture", texture("Smooth"), texture("Textured"));

  console.log(JSON.stringify(seen));
  // A cell is a twelfth of a crown's width and a twenty-fourth of its length: four of them are a part of a central
  // about a sixth of its width across, or a stretch of its edge.
  for (const [what, cells] of Object.entries(seen)) expect(cells, what).toBeGreaterThanOrEqual(4);
});

/**
 * The three forms of the opalescent zone are told apart on a central, at the default strength and towards the top of
 * the control, by where the zone lies: tongues reaching up between the mamelons, an even band from corner to corner,
 * the proximal sides. Before there were five, and at the default strength they differed by under 1 ΔE over 98 % of a
 * central's incisal third (they were seen apart only from about 70 %). Read on 11 and 21 against the crowns without
 * opalescence, cell by cell of the incisal half (a cell a twelfth of the width and a twenty-fourth of the length).
 */
test("the three opalescence types are told apart on a central, at the default strength and at 80 %", async ({ page }) => {
  test.setTimeout(240_000);
  const photo = await designed(page);
  const colour = await detailed(await openParameters(page, "Colour"));
  const outline = page.getByRole("toolbar", { name: "Display" }).getByRole("button", { name: "Outline", exact: true });
  if ((await outline.getAttribute("aria-pressed")) !== "true") await outline.click();
  await page.waitForTimeout(500);
  const outlines = Object.fromEntries(Object.entries(await crownOutlines(photo)).filter(([fdi]) => fdi === "11" || fdi === "21"));
  await outline.click();
  const look = async (name: string) => {
    await page.mouse.move(5, 5);
    await page.waitForTimeout(900);
    const shot = await page.screenshot();
    fs.writeFileSync(path.join(EVIDENCE_DIR, `types-${name}.png`), shot);
    return labGrids(page, shot, outlines, ROWS, COLS);
  };
  const types = colour.getByRole("radiogroup", { name: "Opalescence type", exact: true });
  const NAMES = ["Mamelons", "Even band", "Sides"] as const;
  await expect(types.getByRole("radio")).toHaveCount(3);
  // A crown no hand set has the mamelons' form, at the default strength.
  await expect(slider(colour, "Opalescence").track).toHaveValue("35");
  await expect(types.getByRole("radio", { name: "Mamelons", exact: true })).toHaveAttribute("aria-checked", "true");

  const INCISAL = 12;
  /** The cells of the incisal half of 11 and 21 that differ by more than `over` ΔE between two readings. */
  const apart = (a: Record<string, LabGrid>, b: Record<string, LabGrid>, over: number) => {
    let n = 0;
    for (const fdi of ["11", "21"]) for (let r = INCISAL; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const v = a[fdi]![r]![c]!, w = b[fdi]![r]![c]!;
      if (Number.isFinite(v[0]) && Number.isFinite(w[0]) && Math.hypot(v[0] - w[0], v[1] - w[1], v[2] - w[2]) > over) n++;
    }
    return n;
  };
  /** How much bluer (b*) than without opalescence: the mean over rows [r0, r1) and columns [c0, c1) of 11 and 21. */
  const bluer = (g: Record<string, LabGrid>, none: Record<string, LabGrid>, r0: number, r1: number, c0: number, c1: number) =>
    ["11", "21"].reduce((s, fdi) => s + zone(none[fdi]!, r0, r1, c0, c1)[2] - zone(g[fdi]!, r0, r1, c0, c1)[2], 0) / 2;
  /** How unevenly bluer across the middle of the crown at rows [r0, r1): the spread of the columns' b* against none. */
  const uneven = (g: Record<string, LabGrid>, none: Record<string, LabGrid>, r0: number, r1: number) => {
    const spread = (fdi: string) => {
      const d = Array.from({ length: COLS - 4 }, (_, i) => zone(none[fdi]!, r0, r1, i + 2, i + 3)[2] - zone(g[fdi]!, r0, r1, i + 2, i + 3)[2]);
      const m = d.reduce((s, x) => s + x, 0) / d.length;
      return Math.sqrt(d.reduce((s, x) => s + (x - m) ** 2, 0) / d.length);
    };
    return (spread("11") + spread("21")) / 2;
  };
  const report: Record<string, unknown> = {};
  for (const strength of [35, 80]) {
    await slider(colour, "Opalescence").type(strength);
    const grids: Record<string, Record<string, LabGrid>> = {};
    for (const name of NAMES) {
      await types.getByRole("radio", { name, exact: true }).click();
      grids[name] = await look(`${strength}-${name}`);
    }
    await slider(colour, "Opalescence").type(0);
    const none = await look(`${strength}-none`);
    // Every two of them differ over a part of the incisal half one sees: by 1.5 ΔE (seen side by side on a crown) at
    // the default, where the zone is faint by design, and by 3 ΔE at 80 %.
    const over = strength === 35 ? 1.5 : 3;
    const pairs: Record<string, number> = {};
    for (let i = 0; i < NAMES.length; i++) for (let j = i + 1; j < NAMES.length; j++)
      pairs[`${NAMES[i]} / ${NAMES[j]}`] = apart(grids[NAMES[i]!]!, grids[NAMES[j]!]!, over);
    // Where each is blue: the mamelons' unevenly across the crown, in tongues (above the last sixth, below the band's
    // top), the band evenly; the sides at the proximal columns above the band, not in the middle of the edge.
    const signs = Object.fromEntries(NAMES.map((name) => [name, {
      tongues: uneven(grids[name]!, none, 20, 22),
      sides: bluer(grids[name]!, none, 12, 19, 0, 2) / 2 + bluer(grids[name]!, none, 12, 19, COLS - 2, COLS) / 2,
      middle: bluer(grids[name]!, none, 20, 24, 4, 8),
    }]));
    report[strength] = { pairs, signs };
    console.log(strength, JSON.stringify({ pairs, signs }));
    // (The 192 cells of the incisal halves: 24 are about a twelfth of them, a part of a central a third of its width
    // across and a sixth of its length.)
    for (const [pair, cells] of Object.entries(pairs)) expect(cells, `${pair} at ${strength} %: cells over ${over} ΔE`).toBeGreaterThanOrEqual(24);
    // (b*, against the crowns without opalescence; the second figure of each at 80 %.)
    const k = strength === 35 ? 1 : 2;
    expect(signs["Mamelons"]!.tongues, `${strength} %: the mamelons' tongues uneven across the crown`).toBeGreaterThan(signs["Even band"]!.tongues + 0.5 * k);
    expect(signs["Even band"]!.middle, `${strength} %: the band blue in the middle of the edge`).toBeGreaterThan(Math.max(1.5 * k, signs["Mamelons"]!.middle + 0.5 * k));
    expect(signs["Sides"]!.sides - signs["Sides"]!.middle, `${strength} %: the sides bluer at the proximal sides than in the middle`).toBeGreaterThan(k);
    expect(signs["Sides"]!.sides, `${strength} %: the sides bluer there than the band`).toBeGreaterThan(signs["Even band"]!.sides + 0.5 * k);
    await slider(colour, "Opalescence").type(strength);
  }
  fs.writeFileSync(path.join(EVIDENCE_DIR, "types.json"), JSON.stringify(report, null, 1));
});
