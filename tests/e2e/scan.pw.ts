import { shownCamera } from "./photoSpace";
import { readFile } from "node:fs/promises";
import { detailed } from "./designParameters";
import { expect, test } from "@playwright/test";
import { projectSourceToPhoto, type Matrix4, type PhotoCamera, type Point3 } from "../../src/core/frames";
import { parseScan } from "../../src/scan";
import { fitCamera, toScreen } from "../../src/scene/camera";
import { DEFAULT_SCAN_CAMERA, projectScanPoint, scanView } from "../../src/scene/scanCamera";
import { ONE_CROWN } from "../../fixtures/crownArchive";
import { createCrownForm } from "../../src/teeth";
import { syntheticArch } from "../../fixtures/syntheticArch";
import { syntheticPortrait } from "../../fixtures/syntheticPortrait";
import { saveAndReopen } from "./workFile";
import { exportRow } from "./exportMenu";
import { inTeeth, teethStage, stageDone, libraryCard } from "./stages";

test("opens a scan locally, orbits with the keyboard and returns to the same photo view", async ({ page }, testInfo) => {
  await page.goto("/?scans#editor");
  const portrait = Buffer.from(await page.evaluate(syntheticPortrait), "base64");
  await page.locator('input[accept^="image/"]').setInputFiles({
    name: "synthetic-portrait.png", mimeType: "image/png", buffer: portrait,
  });
  const photo = page.getByRole("group", { name: "Photo", exact: true });
  const midline = page.locator(".sd-scene-face-line").first().locator(".sd-scene-stroke");
  await expect(photo).toBeVisible();
  const firstView = await midline.getAttribute("d");

  await page.getByRole("button", { name: "Add scan", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Add scan" });
  await expect(picker.getByRole("radio", { name: "Upper" })).toHaveAttribute("aria-checked", "true");
  const firstChoice = page.waitForEvent("filechooser");
  await picker.getByRole("button", { name: "Choose STL, PLY or OBJ" }).click();
  await (await firstChoice).setFiles({ name: "invalid.obj", mimeType: "text/plain", buffer: Buffer.from("v 0 0 0\n") });
  await expect(picker.getByRole("alert")).toBeVisible();

  const choosing = page.waitForEvent("filechooser");
  await picker.getByRole("button", { name: "Choose STL, PLY or OBJ" }).click();
  await (await choosing).setFiles({
    name: "synthetic-arch.obj", mimeType: "text/plain", buffer: Buffer.from(syntheticArch()),
  });
  const scan = page.getByLabel("Upper scan", { exact: true });
  await expect(scan).toBeVisible();
  await expect(scan).toHaveAttribute("data-renderer", "ready");
  await expect(photo).toBeHidden();

  await scan.focus();
  const canvas = scan.locator("canvas");
  const before = await canvas.screenshot();
  await scan.press("ArrowRight");
  await expect.poll(async () => (await canvas.screenshot()).equals(before)).toBe(false);
  await page.screenshot({ path: testInfo.outputPath("scan-review.png") });

  const toggle = page.getByRole("button", { name: "Scan", exact: true });
  await toggle.click();
  await expect(photo).toBeVisible();
  await expect(midline).toHaveAttribute("d", firstView!);
  await toggle.click();
  await expect(scan).toBeVisible();

  await page.setViewportSize({ width: 320, height: 720 });
  const button = await toggle.boundingBox();
  expect(button!.x).toBeGreaterThanOrEqual(0);
  expect(button!.x + button!.width).toBeLessThanOrEqual(320);
});

test("links an aligned scan, portrait crown edits and source-coordinate export", async ({ page }, testInfo) => {
  const location = { x: 120, y: -70, z: 910 };
  const point = ([x, y]: readonly [number, number]): Point3 => ({
    x: location.x + x, y: location.y + y, z: location.z,
  });
  const vertices = [[-32, -22], [32, -22], [32, 22], [-32, 22]] as const;
  const obj = vertices.map((xy) => {
    const { x, y, z } = point(xy);
    return `v ${x} ${y} ${z}`;
  }).join("\n") + "\nf 1 2 3 4\n";
  const mesh = parseScan(new TextEncoder().encode(obj).buffer, "registration-plane.obj");
  const yaw = 0.3;
  const pitch = 0.35;
  const c = Math.cos;
  const s = Math.sin;
  const rows = [
    [c(yaw), 0, s(yaw)],
    [s(pitch) * s(yaw), c(pitch), -s(pitch) * c(yaw)],
    [-c(pitch) * s(yaw), s(pitch), c(pitch) * c(yaw)],
  ] as const;
  const cameraOrigin = [0, 22, 180];
  const [r0, r1, r2] = rows.map((row, i) => [
    ...row,
    cameraOrigin[i]! - row[0] * location.x - row[1] * location.y - row[2] * location.z,
  ]);
  const cameraFromSource = [...r0!, ...r1!, ...r2!, 0, 0, 0, 1] as Matrix4;
  const camera: PhotoCamera = {
    intrinsics: [900, 0, 320, 0, 900, 320, 0, 0, 1],
    extrinsics: { "camera<-source": cameraFromSource },
    residual: { px: 0, mm: 0 },
  };

  await page.goto("/?scans#editor");
  const portrait = Buffer.from(await page.evaluate(syntheticPortrait), "base64");
  await page.locator('input[accept^="image/"]').setInputFiles({
    name: "synthetic-portrait.png", mimeType: "image/png", buffer: portrait,
  });
  const photo = page.getByRole("group", { name: "Photo", exact: true });
  await expect(photo).toBeVisible();
  await page.getByRole("button", { name: "Add scan", exact: true }).click();
  const choosing = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Choose STL, PLY or OBJ" }).click();
  await (await choosing).setFiles({ name: "registration-plane.obj", mimeType: "text/plain", buffer: Buffer.from(obj) });
  const scan = page.getByRole("group", { name: "Upper scan", exact: true });
  await expect(scan).toHaveAttribute("data-renderer", "ready");
  const align = page.getByRole("button", { name: "Align photo and scan" });
  await align.click();
  const controls = page.getByRole("group", { name: "Scan alignment" });
  const fitButton = controls.getByRole("button", { name: "Fit alignment" });
  await expect(fitButton).toBeDisabled();

  const scanRect = (await scan.boundingBox())!;
  const scanSize = { w: scanRect.width, h: scanRect.height };
  const view = scanView(DEFAULT_SCAN_CAMERA, scanSize);
  for (const xy of [[-25, -15], [0, -17], [24, -12], [26, 14], [1, 16], [-23, 12]] as const) {
    const source = point(xy);
    const inScan = projectScanPoint(source, mesh.bounds, view, scanSize);
    expect(inScan).toBeTruthy();
    await scan.click({ position: inScan! });
    await expect(controls.getByRole("status")).toHaveText("Mark the matching point on the photo");
    const photoRect = (await photo.boundingBox())!;
    const fit = await shownCamera(photo);
    const inPhoto = toScreen(fit, projectSourceToPhoto(camera, source));
    await photo.click({ position: inPhoto });
    await expect(controls.getByRole("status")).toHaveText("Mark a point on the scan");
  }

  await fitButton.click();
  const result = page.getByRole("dialog", { name: "Scan alignment" });
  await expect(result).toBeVisible();
  const reported = await result.locator("dd").first().textContent();
  expect(Number.parseFloat(reported!)).toBeLessThan(3);
  await result.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.locator(".sd-registration-wire")).toBeVisible();
  await page.getByRole("button", { name: "Overlay", exact: true }).click();
  await expect(page.locator(".sd-registration-wire")).toHaveCount(0);

  // Saving a named variant waits behind the active draft write. Reopen it
  // after a full page reload, with no second upload or solve.
  await page.getByRole("button", { name: "Local designs", exact: true }).click();
  const designs = page.getByRole("dialog", { name: "Local designs" });
  await designs.getByRole("textbox", { name: "Design name" }).fill("Aligned scan review");
  await designs.getByRole("button", { name: "Save a copy" }).click();
  await expect(designs.getByRole("button", { name: "Aligned scan review", exact: true })).toBeVisible();
  await saveAndReopen(page);
  await expect(page.locator(".sd-registration-wire")).toBeVisible();
  await align.click();
  await expect(result.locator("dd").first()).toHaveText(reported!);
  await result.getByRole("button", { name: "Edit matching points", exact: true }).click();
  await expect(scan).toHaveAttribute("data-renderer", "ready");
  await expect(controls.getByRole("button", { name: "Fit alignment" })).toBeEnabled();
  await controls.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator(".sd-registration-wire")).toBeVisible();

  const originalOutline = page.locator('.sd-scene-tooth[data-fdi="11"] .sd-scene-stroke');
  const beforeLibrary = await originalOutline.getAttribute("d");
  await (await inTeeth(page, "Crown library")).click();
  const library = page.getByRole("dialog", { name: "Crown library" });
  // A starter form: its crowns are made from numbers, which the placed crown's size and pose fields edit. (A crown
  // family on the built-in natural crowns is now their shape type and keeps them natural.)
  await (await libraryCard(library, /Natural Soft/)).click();
  await stageDone(page);
  await expect(originalOutline).not.toHaveAttribute("d", beforeLibrary!);

  const display = page.getByRole("toolbar", { name: "Display" });
  const showScan = display.getByRole("button", { name: "Scan", exact: true });
  await showScan.click();
  await expect(scan).toHaveAttribute("data-renderer", "ready");
  const canvas = scan.locator("canvas");
  const originalSurface = await canvas.screenshot();
  await page.getByRole("button", { name: "Place crowns on scan", exact: true }).click();
  await expect.poll(async () => (await canvas.screenshot()).equals(originalSurface)).toBe(false);
  await page.screenshot({ path: testInfo.outputPath("placed-crowns.png") });
  const saveCrown = async (name: string, choice = "Crowns only") => {
    await (await exportRow(page, "Export STL")).click();
    const saved = page.waitForEvent("download");
    await page.getByRole("dialog", { name: "Export STL" }).getByRole("button", { name: choice, exact: true }).click();
    const path = testInfo.outputPath(name);
    await (await saved).saveAs(path);
    return readFile(path);
  };
  const initial = await saveCrown("initial-crowns.stl");
  const triangles = initial.readUInt32LE(80);
  expect(triangles).toBeGreaterThan(500);
  const combined = await saveCrown("combined-scan.stl", "Scan and crowns");
  expect(combined.readUInt32LE(80)).toBe(triangles + mesh.indices.length / 3);

  await showScan.click();
  const initialProjection = await originalOutline.getAttribute("d");
  await showScan.click();

  const tooth = { click: async () => (await inTeeth(page, "Tooth 11")).click() };
  await tooth.click();
  await (await inTeeth(page, "Tooth settings")).click();
  const inspector = page.getByRole("dialog", { name: "Tooth 11 settings" });
  await detailed(inspector);  // the crown on the scan is placed under Detailed settings
  const fromX = inspector.getByRole("textbox", { name: "Source X", exact: false });
  const originalX = Number(await fromX.inputValue());
  expect(Number.isFinite(originalX)).toBe(true);
  await fromX.fill((originalX + 1.1).toFixed(2));
  await fromX.press("Enter");
  // The crown's shape type is Form's (Shape, applied to the tooth): the tooth's window holds no second one.
  await expect(inspector.getByRole("radiogroup", { name: "Crown shape" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  const placedEdit = await saveCrown("source-edit.stl");
  expect(placedEdit.equals(initial)).toBe(false);

  await showScan.click();
  await expect(originalOutline).not.toHaveAttribute("d", initialProjection!);
  await tooth.click();
  const tools = page.getByRole("toolbar", { name: "Tools" });
  await teethStage(page);
  await photo.press("Shift+ArrowRight");
  await stageDone(page);
  const portraitEdit = await saveCrown("portrait-edit.stl");
  expect(portraitEdit.equals(placedEdit)).toBe(false);
  expect(portraitEdit.readUInt32LE(80)).toBe(triangles);

  await page.getByRole("button", { name: "Local designs", exact: true }).click();
  await designs.getByRole("textbox", { name: "Design name" }).fill("Linked crown variant");
  await designs.getByRole("button", { name: "Save a copy" }).click();
  await expect(designs.getByRole("button", { name: "Linked crown variant", exact: true })).toBeVisible();
  await saveAndReopen(page);
  await expect((await exportRow(page, "Export STL"))).toBeVisible();
  const restored = await saveCrown("restored-crowns.stl");
  expect(restored.equals(portraitEdit)).toBe(true);

  await (await inTeeth(page, "Crown library")).click();
  await page.getByRole("button", { name: "My libraries", exact: true }).click();
  const myLibrary = page.getByRole("dialog", { name: "My crown libraries" });
  const uploading = page.waitForEvent("filechooser");
  await myLibrary.getByRole("button", { name: "Choose files or ZIP" }).click();
  await (await uploading).setFiles({ name: "11.obj", mimeType: "text/plain", buffer: Buffer.from(ONE_CROWN) });
  await myLibrary.getByRole("textbox", { name: "Library name" }).fill("Local mesh");
  await myLibrary.getByRole("button", { name: "Save library" }).click();
  await myLibrary.getByRole("button", { name: /Local mesh/ }).click();
  await expect(myLibrary).toBeHidden();
  const withImport = await saveCrown("imported-shape.stl");
  expect(withImport.readUInt32LE(80)).toBe(triangles - createCrownForm(11, { family: "tapered" }).triangles.length + 4);

  await page.getByRole("button", { name: "Local designs", exact: true }).click();
  await designs.getByRole("textbox", { name: "Design name" }).fill("Placed import");
  await designs.getByRole("button", { name: "Save a copy" }).click();
  await expect(designs.getByRole("button", { name: "Placed import", exact: true })).toBeVisible();
  await saveAndReopen(page);
  const exact = await saveCrown("imported-shape-restored.stl");
  expect(exact.equals(withImport)).toBe(true);
});
