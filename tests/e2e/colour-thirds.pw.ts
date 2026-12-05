import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { chromaOf, crownOutlines, labGrids, largestChange, syntheticRetracted, zone, type LabGrid } from "./crownZones";
import { detailed, openParameters, slider } from "./designParameters";
import { evidenceDir } from "./evidence";
import { inTeeth } from "./stages";
import { saveAndReopen } from "./workFile";

/**
 * The colour of a crown's thirds and the optics of its incisal edge, read zone by zone inside each crown's outline
 * on a retracted photograph (the dark of the mouth behind the edges), and their controls in Colour › Detailed and
 * Teeth › Form.
 */
const EVIDENCE_DIR = evidenceDir("colour-thirds");
const ROWS = 24, COLS = 12;

async function designed(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: "New project" }).click();
  const records = page.getByRole("region", { name: "Project files" });
  await records.getByLabel("Add retracted photo", { exact: true }).setInputFiles(await syntheticRetracted(page));
  await records.getByRole("button", { name: "Design smile", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Teeth to design" });
  await dialog.getByRole("group", { name: "Teeth to design", exact: true }).getByRole("group", { name: "Upper arch" })
    .getByRole("button", { name: "5–5", exact: true }).click();
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  const photo = page.getByRole("group", { name: "Retracted design photo" });
  await expect(photo.locator(".sd-scene-tooth:not(.is-kept) .sd-scene-stroke")).toHaveCount(10);
  await page.waitForTimeout(1500);
  const display = page.getByRole("toolbar", { name: "Display" });
  const outline = display.getByRole("button", { name: "Outline", exact: true });
  let outlines: Record<string, number[][]> = {};
  /** The crowns' outlines read again (the picture may have moved), and put away. */
  const reread = async () => {
    if ((await outline.getAttribute("aria-pressed")) !== "true") await outline.click();
    await page.waitForTimeout(500);
    await expect(photo.locator(".sd-scene-tooth:not(.is-kept) .sd-scene-stroke")).toHaveCount(10);
    outlines = await crownOutlines(photo);
    await outline.click();
  };
  await reread();
  /** The crowns as drawn now, read on the grid (and kept as evidence). */
  const look = async (name: string): Promise<Record<string, LabGrid>> => {
    await page.mouse.move(5, 5);
    await page.waitForTimeout(900);
    const shot = await page.screenshot();
    fs.writeFileSync(path.join(EVIDENCE_DIR, `${name}.png`), shot);
    return labGrids(page, shot, outlines, ROWS, COLS);
  };
  return { look, reread };
}

async function colourDetailed(page: Page): Promise<Locator> {
  return detailed(await openParameters(page, "Colour"));
}


const cerv = (g: LabGrid) => zone(g, 2, 7, 3, 9);
const mid = (g: LabGrid) => zone(g, 10, 14, 3, 9);

test("a crown's neck is more chromatic than its middle, a canine's most; the halo lights the edge; the opalescence of the sides is blue at the proximal sides only", async ({ page }) => {
  test.setTimeout(180_000);
  const { look } = await designed(page);
  const drawn = await look("default");
  for (const fdi of ["11", "21", "12", "22"]) {
    const g = drawn[fdi]!;
    const central = fdi.endsWith("1");
    // The natural central's neck: 0.7 of the middle's chroma more at the junction, fading over the cervical third.
    expect(chromaOf(cerv(g)) - chromaOf(mid(g)), `${fdi} cervical over middle C*`).toBeGreaterThan(1.5);
    // Near the junction turned towards orange (a lower hue angle) on a central, never past it into red. (On this
    // photograph a lateral's neck, its enamel thinnest, stands 1.5° yellower than its middle: its dentin's own.)
    const hue = (v: readonly number[]) => (Math.atan2(v[2]!, v[1]!) * 180) / Math.PI;
    const junction = zone(g, 1, 4, 3, 9);
    if (central) expect(hue(junction), `${fdi} cervical hue under the middle's`).toBeLessThan(hue(mid(g)));
    expect(hue(junction), `${fdi} cervical hue`).toBeGreaterThan(50);
  }
  for (const side of [1, 2]) {
    // The canine is the most chromatic at its neck, about a shade step (2.4 C*) over its lateral's neck.
    const k = chromaOf(cerv(drawn[`${side}3`]!)), l = chromaOf(cerv(drawn[`${side}2`]!));
    // (On eleven real retracted photographs +2.4 C* at the median; on this flat synthetic one a little less.)
    expect(k - l, `${side}3 neck over ${side}2 neck, C*`).toBeGreaterThan(1);
    expect(k - l, `${side}3 neck over ${side}2 neck, C*`).toBeLessThan(6);
    // A premolar no more chromatic than its canine in the middle.
    expect(chromaOf(mid(drawn[`${side}4`]!)), `${side}4 middle under ${side}3`).toBeLessThan(chromaOf(mid(drawn[`${side}3`]!)) + 0.5);
  }

  const colour = await colourDetailed(page);
  // The halo: the rim along the edge lighter, the band above it (the opalescent zone) as it was.
  await slider(colour, "Halo").type(0);
  const none = await look("halo-0");
  await slider(colour, "Halo").type(100);
  const full = await look("halo-100");
  for (const fdi of ["11", "21"]) {
    const rim = (g: LabGrid) => zone(g, ROWS - 1, ROWS, 3, 9)[0];
    const above = (g: LabGrid) => zone(g, 16, 19, 3, 9)[0];
    const edge = (g: LabGrid) => zone(g, ROWS - 3, ROWS - 1, 3, 9)[0];
    expect(rim(full[fdi]!) - rim(none[fdi]!), `${fdi} rim lighter with the halo, L*`).toBeGreaterThan(2);
    expect(Math.abs(above(full[fdi]!) - above(none[fdi]!)), `${fdi} above the rim unchanged, L*`).toBeLessThan(1);
    // Against the incisal edge just above it (the last row holds the outline's dark antialiased edge too).
    expect((rim(full[fdi]!) - edge(full[fdi]!)) - (rim(none[fdi]!) - edge(none[fdi]!)), `${fdi} the rim lighter than the edge beside it by the halo`).toBeGreaterThan(1.5);
  }
  await slider(colour, "Halo").type(0);

  // The opalescence at its strongest, against none: the mamelons' type turns the middle of the incisal zone blue where
  // the dark of the mouth is behind it, past the crown's edge (on this photograph below every crown); the sides' type
  // leaves the middle as the body is and turns the proximal sides. (What the photograph has where the old upper teeth
  // stand is not behind the crowns: taken as their backing, it turned the incisal zone of real centrals amber before
  // the dark of an open mouth. The light case, before the lower teeth, is `mouthBackdrop`'s alpha, a unit test.)
  await slider(colour, "Opalescence").type(0);
  const plain = await look("opal-0");
  await slider(colour, "Opalescence").type(100);
  const types = colour.getByRole("radiogroup", { name: "Opalescence type", exact: true });
  await types.getByRole("radio", { name: "Mamelons", exact: true }).click();
  const three = await look("opal-mamelons");
  await types.getByRole("radio", { name: "Sides", exact: true }).click();
  const proximal = await look("opal-sides");
  const centre = (g: LabGrid) => zone(g, 18, 22, 4, 8)[2];
  const sides = (g: LabGrid) => (zone(g, 12, 21, 0, 1)[2] + zone(g, 12, 21, COLS - 1, COLS)[2]) / 2;
  // (A lateral's edge stands above the lower teeth here, half a millimetre above the centrals': the dark is behind its
  // last twelfth.)
  const tip = (g: LabGrid) => zone(g, 22, 24, 4, 8)[2];
  for (const fdi of ["12", "22"]) {
    expect(tip(three[fdi]!) - tip(plain[fdi]!), `${fdi} mamelons: the incisal zone bluer before the dark (b*)`).toBeLessThan(-1.5);
  }
  for (const fdi of ["11", "21"]) {
    expect(centre(three[fdi]!) - centre(plain[fdi]!), `${fdi} mamelons: the incisal zone bluer before the dark (b*)`).toBeLessThan(-1.5);
  }
  for (const fdi of ["11", "21", "12", "22"]) {
    expect(Math.abs(centre(proximal[fdi]!) - centre(plain[fdi]!)), `${fdi} the sides: the middle of the edge as without (b*)`).toBeLessThan(0.8);
    expect(Math.abs(sides(proximal[fdi]!) - sides(plain[fdi]!)), `${fdi} the sides: the proximal sides turned (b*)`).toBeGreaterThan(1);
  }
});

test("white spots and cracks lie where a crown has them, the same each time it is drawn; Vary lays another pattern, one step back the first again", async ({ page }) => {
  test.setTimeout(240_000);
  const { look: lookAll } = await designed(page);
  // The front six (the window stands over the premolars on one side, and what it shows changes with it).
  const look = async (name: string) => Object.fromEntries(Object.entries(await lookAll(name))
    .filter(([fdi]) => ["13", "12", "11", "21", "22", "23"].includes(fdi)));
  const colour = await colourDetailed(page);
  const none = await look("character-none");
  /** The largest change of a cell over some rows of the front six, against none. */
  const most = (g: Record<string, LabGrid>, r0: number, r1: number) => {
    let m = 0;
    for (const fdi of Object.keys(none)) for (let r = r0; r < r1; r++) for (let c = 0; c < COLS; c++) {
      const v = g[fdi]?.[r]?.[c], w = none[fdi]?.[r]?.[c];
      if (v && w && Number.isFinite(v[0]) && Number.isFinite(w[0])) m = Math.max(m, Math.hypot(v[0] - w[0], v[1] - w[1], v[2] - w[2]));
    }
    return m;
  };
  // Cracks, stained: from the incisal edge up into the middle of the crown, none over the neck.
  await slider(colour, "Cracks").type(5);
  await slider(colour, "Crack colour").type(-100);
  const cracks = await look("character-cracks");
  expect(most(cracks, 12, ROWS), "cracks over the incisal half").toBeGreaterThan(1);
  expect(most(cracks, 0, 3), "no crack at the neck").toBeLessThan(0.5);
  // A cloud of white spots over the incisal third: lighter there, the neck untouched.
  await colour.getByRole("radiogroup", { name: "White spots", exact: true }).getByRole("radio", { name: "Cloud", exact: true }).click();
  await slider(colour, "Spot strength").type(80);
  const both = await look("character-both");
  let lighter = 0;
  for (const fdi of ["11", "21"]) lighter = Math.max(lighter, zone(both[fdi]!, 15, 22, 3, 9)[0] - zone(cracks[fdi]!, 15, 22, 3, 9)[0]);
  expect(lighter, "the cloud lightens the incisal third, L*").toBeGreaterThan(1);
  expect(most(both, 0, 3), "nor at the neck").toBeLessThan(0.5);
  // Drawn again (shown before and after), the same picture: the pattern is the tooth's own, not drawn anew.
  const display = page.getByRole("toolbar", { name: "Display" });
  await display.getByRole("button", { name: "Before", exact: true }).click();
  await page.waitForTimeout(600);
  await display.getByRole("button", { name: "After", exact: true }).click();
  const again = await look("character-again");
  expect(largestChange(both, again), "drawn again").toBeLessThan(0.3);
  // Vary: another pattern of the same characterisations; Undo: the first again.
  await colour.getByRole("button", { name: "Vary", exact: true }).click();
  const varied = await look("character-varied");
  expect(largestChange(again, varied), "varied").toBeGreaterThan(1);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  expect(largestChange(again, await look("character-undone")), "undone").toBeLessThan(0.3);
});

test("every control of the thirds, the incisal optics and the transition lines changes the crowns; one step back undoes it; a tooth alone takes its own; the file keeps them", async ({ page }) => {
  test.setTimeout(300_000);
  const { look, reread } = await designed(page);
  let before = await look("controls-0");
  let n = 0;
  const changes = async (what: string, act: () => Promise<void>) => {
    await act();
    const after = await look(`controls-${++n}`);
    expect(largestChange(before, after), what).toBeGreaterThan(0.6);
    before = after;
  };
  const colour = await colourDetailed(page);
  // The neck and the edge, one value each; the middle third is the shade (Lightness, Warmth).
  await changes("Neck", () => slider(colour, "Neck").type(-100));
  await changes("Neck warmer", () => slider(colour, "Neck").type(100));
  await changes("Edge", () => slider(colour, "Edge").type(-100));
  // What only says how a thing looks stands once the thing is set: no pattern without opalescence, no strength
  // without a spot, no colour without a crack.
  await slider(colour, "Opalescence").type(0);
  await expect(colour.getByRole("radiogroup", { name: "Opalescence type", exact: true })).toHaveCount(0);
  await expect(colour.getByRole("slider", { name: "Spot strength", exact: true })).toHaveCount(0);
  await expect(colour.getByRole("slider", { name: "Crack colour", exact: true })).toHaveCount(0);
  for (const gone of ["Halo spikes", "Worn rim", "Spot size", "Chroma", "Hue", "Cervical lightness", "Incisal lightness"])
    await expect(colour.getByRole("slider", { name: gone, exact: true })).toHaveCount(0);
  await expect(colour.getByRole("radiogroup", { name: "Translucency pattern", exact: true })).toHaveCount(0);
  before = await look("controls-opal-0");
  await changes("Opalescence", () => slider(colour, "Opalescence").type(100));
  await changes("Opalescence type", () => colour.getByRole("radiogroup", { name: "Opalescence type", exact: true }).getByRole("radio", { name: "Even band", exact: true }).click());
  await changes("Halo", () => slider(colour, "Halo").type(100));
  await changes("White spots", () => colour.getByRole("radiogroup", { name: "White spots", exact: true }).getByRole("radio", { name: "Bands", exact: true }).click());
  await changes("Spot strength", () => slider(colour, "Spot strength").type(100));
  await changes("Cracks", () => slider(colour, "Cracks").type(3));
  await changes("Crack colour", () => slider(colour, "Crack colour").type(-100));
  // The band has no mamelons: their colour is offered with the mamelons' form.
  await expect(colour.getByRole("slider", { name: "Mamelon colour", exact: true })).toHaveCount(0);
  await changes("Opalescence type", () => colour.getByRole("radiogroup", { name: "Opalescence type", exact: true }).getByRole("radio", { name: "Mamelons", exact: true }).click());
  await changes("Mamelon colour", () => slider(colour, "Mamelon colour").type(100));

  // One step back: the mamelons' colour as it was, and the crowns as they were before it.
  const beforeMamelons = await look("undo-ref");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(slider(colour, "Mamelon colour").track).toHaveValue("0");
  expect(largestChange(await look("undo"), beforeMamelons)).toBeGreaterThan(0.6);
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(slider(colour, "Mamelon colour").track).toHaveValue("100");
  await changes("Opalescence type", () => colour.getByRole("radiogroup", { name: "Opalescence type", exact: true }).getByRole("radio", { name: "Sides", exact: true }).click());

  // The transition lines in Teeth › Form, drawn: how far apart they stand; their course follows the shape type.
  const form = await openParameters(page, "Form");
  const lines = form.getByRole("radiogroup", { name: "Transition lines", exact: true });
  await expect(form.getByRole("slider", { name: "Line taper", exact: true })).toHaveCount(0);
  await changes("Transition lines", () => lines.getByRole("radio", { name: "Wide", exact: true }).click());

  // A tooth alone: 11 takes its halo, 21 keeps its own.
  await (await inTeeth(page, "Tooth 11")).click();
  const colour11 = await colourDetailed(page);
  await (await openParameters(page, "Colour")).getByRole("radiogroup", { name: "Apply to" }).getByRole("radio", { name: "Tooth 11", exact: true }).click();
  const all = await look("scope-before");
  await slider(colour11, "Halo").type(0);
  const alone = await look("scope-after");
  const rim = (g: LabGrid) => zone(g, ROWS - 2, ROWS, 2, 10)[0];
  expect(Math.abs(rim(alone["11"]!) - rim(all["11"]!)), "11's rim changes").toBeGreaterThan(1);
  expect(Math.abs(rim(alone["21"]!) - rim(all["21"]!)), "21's rim does not").toBeLessThan(0.3);
  await expect(slider(colour11, "Halo").track).toHaveValue("0");

  // Saved and opened again: the values and the picture as they were.
  const kept = await look("saved");
  await saveAndReopen(page);
  await expect(page.getByRole("group", { name: "Retracted design photo" })).toBeVisible();
  await page.waitForTimeout(2500);
  const opened = await colourDetailed(page);
  await expect(slider(opened, "Opalescence").track).toHaveValue("100");
  await expect(opened.getByRole("radiogroup", { name: "Opalescence type", exact: true }).getByRole("radio", { name: "Sides", exact: true }))
    .toHaveAttribute("aria-checked", "true");
  await expect(slider(opened, "Cracks").track).toHaveValue("3");
  await page.getByRole("toolbar", { name: "Display" }).getByRole("button", { name: "After", exact: true }).click();
  // The picture glides to its place beside the window first.
  await page.waitForTimeout(2000);
  await reread();
  // (Tooth 11 opens chosen, its handles drawn over it, and the picture moved: the teeth on view beside it are compared.)
  const others = (grids: Record<string, LabGrid>) => Object.fromEntries(Object.entries(grids).filter(([fdi]) => ["12", "13", "21", "22"].includes(fdi)));
  // Read as the thirds' means (the picture is drawn at another scale there: a cell of fine bands is not the same cell).
  const reopened = await look("reopened");
  for (const fdi of Object.keys(others(kept))) for (const [r0, r1] of [[2, 7], [10, 14], [17, 22]]) {
    const a = zone(kept[fdi]!, r0!, r1!, 2, 10), b = zone(reopened[fdi]!, r0!, r1!, 2, 10);
    expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), `${fdi} rows ${r0}–${r1} after opening the file again`).toBeLessThan(1.5);
  }
});
