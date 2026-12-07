import { leaveTeethProposed } from "./treatmentChart";
import { detailed, openParameters, slider } from "./designParameters";
import { createCaseDesign } from "./caseDesignFixture";
import fs from "node:fs";
import path from "node:path";
import { crc32 } from "node:zlib";
import { expect, test } from "@playwright/test";
import { fixtureEoff } from "../../fixtures/crownArchive";
import { syntheticPortrait } from "../../fixtures/syntheticPortrait";
import { inTeeth, stageDone, libraryCard } from "./stages";
import { evidenceDir } from "./evidence";

const NATURAL_EVIDENCE_DIR = evidenceDir("natural-library");
const FRONTAL_FIXTURE = path.resolve(process.cwd(), "fixtures/frontal-synthetic.jpg");

function multiEntryZip(entries: readonly (readonly [path: string, data: Buffer])[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  let cdLength = 0;

  for (const [path, data] of entries) {
    const name = Buffer.from(path);
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += local.length + name.length + data.length;
    cdLength += central.length + name.length;
  }

  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cdLength, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

const TOOTHBOW_XML = Buffer.from(`<?xml version="1.0" encoding="utf-8"?>
<ToothBow>
  <ModelTooth>
    <Number>11</Number>
    <Position><x>-4.2</x><y>14.0</y><z>0.4</z></Position>
    <AxisOcclusal><x>0</x><y>0.25</y><z>0.96</z></AxisOcclusal>
  </ModelTooth>
  <ModelTooth><Number>21</Number></ModelTooth>
</ToothBow>`);

test("switches starter libraries, shades, texture, translucency and arch length live beside the unobstructed smile", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const pageErrors: Error[] = [];
  page.on("pageerror", (err) => pageErrors.push(err));
  await page.goto("/");

  const portrait = Buffer.from(await page.evaluate(syntheticPortrait), "base64");
  await createCaseDesign(page, {
    name: "synthetic-portrait.png",
    mimeType: "image/png",
    buffer: portrait,
  });
  await leaveTeethProposed(page);

  const outlines = page.locator(".sd-scene-tooth .sd-scene-stroke");
  const central11 = page.locator('.sd-scene-tooth[data-fdi="11"] .sd-scene-stroke');
  // The front six: a new design ends at the canines (since 2 December; premolars only when marked).
  await expect(outlines).toHaveCount(6);
  const centralBefore = await central11.getAttribute("d");
  const sceneCanvas = page.locator(".sd-scene canvas").locator("visible=true").first();

  // Open the non-blocking docked Crown library drawer
  await (await inTeeth(page, "Crown library")).click();
  const dialog = page.getByRole("dialog", { name: "Crown library" });
  // One library whole; the other sets and the starter forms are its variants, folded away.
  await expect(dialog.getByRole("list", { name: "Library" }).getByRole("listitem")).toHaveCount(1);
  await expect(dialog.getByRole("list", { name: "Library variants" })).toBeHidden();
  await libraryCard(dialog, "Natural 1");
  // Four sets that read differently on a photograph: Natural 1, two more built-in sets and one smooth starter form.
  await expect(dialog.getByRole("listitem")).toHaveCount(4);
  await expect(dialog.getByRole("radiogroup", { name: "Crown family" })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Natural 1", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog).not.toContainText("University of Dundee");

  // Verify the drawer sits beside the smile with zero horizontal overlap on desktop
  const dialogBox = await dialog.boundingBox();
  const centralBox = await central11.boundingBox();
  expect(dialogBox).not.toBeNull();
  expect(centralBox).not.toBeNull();
  expect(dialogBox!.x).toBeGreaterThan(centralBox!.x + centralBox!.width);

  // Pick "Natural Soft" — immediately activates photorealistic 3D "After" render
  await (await libraryCard(dialog, /Natural Soft/)).click();
  await expect(central11).not.toHaveAttribute("d", centralBefore!);
  const centralCrisp = await central11.getAttribute("d");
  await page.screenshot({ path: testInfo.outputPath("library-gallery.png") });

  // Make the whole designed row larger on its slider (Teeth › Arrange)
  await stageDone(page);
  await slider(await openParameters(page, "Arrangement"), "Row size").step(5);
  await expect(central11).not.toHaveAttribute("d", centralCrisp!);
  await page.keyboard.press("Escape");

  // Switch to "Natural 2" and close drawer
  await (await inTeeth(page, "Crown library")).click();
  await (await libraryCard(dialog, /Natural 2/)).click();
  await stageDone(page);
  await expect(dialog).toBeHidden();

  // Hide guide lines & teeth outlines so we inspect pure photorealistic 3D enamel
  const display = page.getByRole("toolbar", { name: "Display" });
  // (The drawn portrait does not match its own mouth: the design is on the retracted photograph alone, with no
  // references to hide.)
  const references = display.getByRole("button", { name: "References", exact: true });
  if (await references.isEnabled() && await references.getAttribute("aria-pressed") === "true") await references.click();
  await display.getByRole("button", { name: "Outline", exact: true }).click();
  const afterDefault = await sceneCanvas.screenshot();
  await page.screenshot({ path: testInfo.outputPath("after-3d-enamel.png") });

  // Change arch shade to Bleach 2, texture to Textured, translucency to Opalescent -> rendered canvas pixels change
  const colour = await openParameters(page, "Colour");
  await colour.getByRole("radiogroup", { name: "Shade" }).getByRole("radio", { name: "Bleach 2" }).click();
  await slider(await detailed(colour), "Incisal translucency").type(74);
  await (await detailed(await openParameters(page, "Form"))).getByRole("radiogroup", { name: "Surface texture" }).getByRole("radio", { name: "Textured" }).click();
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await sceneCanvas.screenshot()).equals(afterDefault)).toBe(false);

  // Enable Compare split view and capture evidence
  await display.getByRole("button", { name: "Compare", exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath("compare-split.png") });
  expect(pageErrors).toEqual([]);
});

test("auto-stages preferred crown-only variant from multi-variant ZIP with ToothBow XML in one click", async ({ page }) => {
  await page.goto("/?scans#editor");
  await (await inTeeth(page, "Crown library")).click();
  await page.getByRole("button", { name: "My libraries", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "My crown libraries" });

  const archive = multiEntryZip([
    ["library/teeth/AutoDemo/lowerjaw/1.eoff", fixtureEoff()],
    ["library/teeth/AutoDemo/upperjaw/1.eoff", fixtureEoff()],
    ["library/teeth/AutoDemo (no roots)/upperjaw/1.eoff", fixtureEoff()],
    ["library/metadata/AutoDemo (no roots)/upperjaw.xml", TOOTHBOW_XML],
  ]);
  const choosing = page.waitForEvent("filechooser");
  await panel.getByRole("button", { name: "Choose files or ZIP" }).click();
  await (await choosing).setFiles({ name: "auto-demo.zip", mimeType: "application/zip", buffer: archive });

  // Automatically selects the preferred crown-only upper variant + parses occlusal axes (+z / -y) + right + mirror
  await expect(panel.getByRole("textbox", { name: "Library name" })).toHaveValue("AutoDemo (no roots) · upper teeth");
  await expect(panel.getByLabel("Incisal direction")).toHaveValue("+z");
  await expect(panel.getByLabel("Palatal direction")).toHaveValue("-y");
  await expect(panel.getByLabel("Side of archive masters")).toHaveValue("right");
  await expect(panel.getByRole("checkbox", { name: "Mirror masters to the other side" })).toBeChecked();
  const saveButton = panel.getByRole("button", { name: "Save library" });
  await expect(saveButton).toBeEnabled();
  await saveButton.click();

  await expect(panel.getByRole("button", { name: /AutoDemo/ })).toBeVisible();
  await panel.getByRole("button", { name: "Remove library" }).click();
  await expect(panel.getByRole("button", { name: /AutoDemo/ })).toBeHidden();
});

test("uses the built-in natural crown library by default after a photo is chosen; its credit stands on the Licences page, not in the window", async ({ page, browserName }) => {
  const pageErrors: Error[] = [];
  const requestedPaths: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err));
  page.on("request", (req) => {
    try {
      requestedPaths.push(new URL(req.url()).pathname);
    } catch {
      // ignore non-URL requests
    }
  });

  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/#editor");

  // Opening the empty gallery is also a pre-photo path.
  await (await inTeeth(page, "Crown library")).click();
  await expect(page.getByRole("dialog", { name: "Crown library" })).not.toContainText("CC BY");
  await page.keyboard.press("Escape");
  // No library file and no face model requested before a photo is chosen
  expect(requestedPaths.some((p) => p.includes("/libraries/natural/"))).toBe(false);
  expect(requestedPaths.some((p) => p.includes("/face-detector/"))).toBe(false);

  // Drop a publishable frontal portrait -> built-in Natural crowns load lazily and become the default proposal
  await page.locator('input[accept^="image/"]').setInputFiles(FRONTAL_FIXTURE);
  await expect(page.locator('.sd-scene-face-line[data-origin="detected"]')).toHaveCount(5, { timeout: 15_000 });
  // The front six: a new design ends at the canines (since 2 December; premolars only when marked).
  await expect(page.locator(".sd-scene-tooth .sd-scene-stroke")).toHaveCount(6);
  expect(requestedPaths.some((p) => p.includes("/libraries/natural/library.json"))).toBe(true);
  expect(requestedPaths.some((p) => p.includes("/libraries/natural/21.stl"))).toBe(true);

  // Open Crown library -> Natural is active by default; the window holds the crowns and no credit line
  await (await inTeeth(page, "Crown library")).click();
  const dialog = page.getByRole("dialog", { name: "Crown library" });
  await expect(dialog.getByRole("button", { name: "Natural 1", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog).not.toContainText("University of Dundee");

  const sectionDir = evidenceDir("E");
  fs.mkdirSync(sectionDir, { recursive: true });
  await dialog.screenshot({ path: path.join(sectionDir, `library-${browserName}.png`) });
  fs.mkdirSync(NATURAL_EVIDENCE_DIR, { recursive: true });
  await page.screenshot({ path: path.join(NATURAL_EVIDENCE_DIR, `drawer-${browserName}.png`) });

  await stageDone(page);
  const display = page.getByRole("toolbar", { name: "Display" });
  // (The drawn portrait does not match its own mouth: the design is on the retracted photograph alone, with no
  // references to hide.)
  const references = display.getByRole("button", { name: "References", exact: true });
  if (await references.isEnabled() && await references.getAttribute("aria-pressed") === "true") await references.click();
  await display.getByRole("button", { name: "Outline", exact: true }).click();
  const afterButton = display.getByRole("button", { name: "After", exact: true });
  if ((await afterButton.getAttribute("aria-pressed")) !== "true") {
    await afterButton.click();
  }
  await page.screenshot({ path: path.join(NATURAL_EVIDENCE_DIR, `after-${browserName}.png`) });
  expect(pageErrors).toEqual([]);
});

test("the credits the licences ask for stand on the Licences page, one press from the home screen", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("navigation", { name: "Legal" }).getByRole("link", { name: "Licences", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Licences", exact: true })).toBeVisible();
  const credits = page.getByRole("main");
  for (const words of ["Xiang Li", "10.6084/m9.figshare.26965903", "University of Dundee", "CC BY 4.0", "Changed:", "MediaPipe", "Open Font License"]) {
    await expect(credits).toContainText(words);
  }
  // Each licence's own text is carried with the page.
  for (const link of await credits.locator('a[href^="licences/"], a[href^="face-detector/"]').all()) {
    const answer = await page.request.get(new URL((await link.getAttribute("href"))!, page.url()).href);
    expect(answer.ok(), await link.innerText()).toBe(true);
    expect((await answer.text()).length).toBeGreaterThan(900);
  }
  await page.getByRole("link", { name: /Open Smile Design/ }).click();
  await expect(page.getByRole("button", { name: "New project", exact: true })).toBeVisible();
});
