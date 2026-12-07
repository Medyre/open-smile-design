import { shownCamera } from "./photoSpace";
import { createCaseDesign } from "./caseDesignFixture";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { syntheticPortrait } from "../../fixtures/syntheticPortrait";
import { projectSourceToPhoto, type Matrix4, type PhotoCamera, type Point3 } from "../../src/core/frames";
import { parseScan } from "../../src/scan";
import { fitCamera, toScreen } from "../../src/scene/camera";
import { DEFAULT_SCAN_CAMERA, projectScanPoint, scanView } from "../../src/scene/scanCamera";
import { chooseTreatment, leaveTeethProposed } from "./treatmentChart";
import { exportRow } from "./exportMenu";
import { inTeeth, showPortrait } from "./stages";
import { dragFrom, zonePoint } from "./toothZones";
import { evidenceDir } from "./evidence";

const PORTRAIT_EVIDENCE = evidenceDir("portrait");
const LINKED_EVIDENCE = evidenceDir("linked-3d");
const FRONTAL_PORTRAIT = path.resolve(process.cwd(), "fixtures/frontal-synthetic.jpg");

function stlExtent(buffer: Buffer): {
  readonly triangles: number;
  readonly min: Point3;
  readonly max: Point3;
  readonly span: Point3;
} {
  const triangles = buffer.readUInt32LE(80);
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < triangles; i++) {
    const base = 84 + i * 50;
    for (let v = 0; v < 3; v++) {
      const off = base + 12 + v * 12;
      const x = buffer.readFloatLE(off);
      const y = buffer.readFloatLE(off + 4);
      const z = buffer.readFloatLE(off + 8);
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
  }
  return {
    triangles,
    min: { x: minX, y: minY, z: minZ },
    max: { x: maxX, y: maxY, z: maxZ },
    span: { x: maxX - minX, y: maxY - minY, z: maxZ - minZ },
  };
}

test("portrait to proposal without presses shows the smile proportions and updates live on hand edit", async ({ page, browserName }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/?scans");

  // Load real synthetic portrait -> face, lips, facial lines, and the six selected anterior teeth
  await createCaseDesign(page, FRONTAL_PORTRAIT);
  await leaveTeethProposed(page);
  // The front six: a new design ends at the canines (since 2 December; premolars only when marked).
  await expect(page.locator(".sd-scene-tooth .sd-scene-stroke")).toHaveCount(6, { timeout: 15_000 });
  // The facial references stand on the portrait of the pair (the retracted photograph keeps the room).
  await showPortrait(page);
  await expect(page.locator(".sd-scene-face-line")).toHaveCount(6);

  // Teeth › Arrange: the proportions computed from the automatic proposal stand under the sliders that move them
  await (await inTeeth(page, "Arrangement")).click();
  const dialog = page.getByRole("dialog", { name: "Design parameters" });
  // Each proportion on its slider over the reported band.
  const ratio = dialog.getByRole("slider", { name: "Central width / length", exact: true });
  await expect(ratio).toBeVisible();
  // The ratios along the row stand on view; the face's angles are the Face stage's, not the teeth's.
  await expect(dialog.getByRole("slider", { name: "Lateral / central", exact: true })).toBeVisible();
  await expect(dialog.getByText("Eye line tilt")).toHaveCount(0);

  const initialRatioText = await ratio.inputValue();
  const initialRatio = Number.parseFloat(initialRatioText ?? "NaN");
  expect(initialRatio).toBeGreaterThan(55);
  expect(initialRatio).toBeLessThan(110);

  fs.mkdirSync(PORTRAIT_EVIDENCE, { recursive: true });
  await page.screenshot({ path: path.join(PORTRAIT_EVIDENCE, `portrait-proportions-${browserName}.png`) });

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  // The face's angles under its lines, in the Face stage.
  await page.getByRole("toolbar", { name: "Tools" }).getByRole("button", { name: "Face", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Design parameters" }).getByText("Eye line tilt")).toBeVisible();
  await page.getByRole("group", { name: "Finish the tool" }).getByRole("button", { name: "Cancel" }).click();

  // Fast hand morph on central incisors (11 & mirrored 21) -> make longer on the photo -> Central W/H ratio decreases
  await (await inTeeth(page, "Tooth 11")).click();
  await page.keyboard.press("Escape");
  await lengthenPair(page);

  await (await inTeeth(page, "Arrangement")).click();
  const updatedRatioText = await ratio.inputValue();
  const updatedRatio = Number.parseFloat(updatedRatioText ?? "NaN");
  expect(updatedRatio).toBeLessThan(initialRatio);

  expect(errors).toEqual([]);
});

test("carries 2D design and single-tooth morphing to 3D crowns on the scan and source-coordinate STL", async ({ page, browserName }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  const location = { x: 120, y: -70, z: 910 };
  const point = ([x, y]: readonly [number, number]): Point3 => ({
    x: location.x + x,
    y: location.y + y,
    z: location.z,
  });
  const vertices = [[-32, -22], [32, -22], [32, 22], [-32, 22]] as const;
  const obj = vertices.map((xy) => {
    const { x, y, z } = point(xy);
    return `v ${x} ${y} ${z}`;
  }).join("\n") + "\nf 1 2 3 4\n";
  const mesh = parseScan(new TextEncoder().encode(obj).buffer, "registration-plane.obj");

  const yaw = 0.25;
  const pitch = 0.28;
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

  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/?scans#editor");

  const portrait = Buffer.from(await page.evaluate(syntheticPortrait), "base64");
  await page.locator('input[accept^="image/"]').setInputFiles({
    name: "synthetic-portrait.png",
    mimeType: "image/png",
    buffer: portrait,
  });
  // This case covers the complete upper 15–25 design, including both premolars per side. A new design is the
  // front six (since 2 December the premolars stay the person's own until marked): they are marked here.
  await chooseTreatment(page, async (chart) => {
    await chart.getByRole("group", { name: "Upper arch" }).getByRole("button", { name: "5–5", exact: true }).click();
    for (const fdi of [14, 15, 24, 25]) {
      await expect(chart.getByRole("button", { name: `Include FDI ${fdi}`, exact: true })).toHaveAttribute("aria-pressed", "true");
    }
  });
  const photo = page.getByRole("group", { name: "Photo", exact: true });
  await expect(photo).toBeVisible();

  await page.getByRole("button", { name: "Add scan", exact: true }).click();
  const choosing = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Choose STL, PLY or OBJ" }).click();
  await (await choosing).setFiles({
    name: "registration-plane.obj",
    mimeType: "text/plain",
    buffer: Buffer.from(obj),
  });

  const scan = page.getByRole("group", { name: "Upper scan", exact: true });
  await expect(scan).toHaveAttribute("data-renderer", "ready");

  await page.getByRole("button", { name: "Align photo and scan" }).click();
  const controls = page.getByRole("group", { name: "Scan alignment" });
  const scanRect = (await scan.boundingBox())!;
  const scanSize = { w: scanRect.width, h: scanRect.height };
  const view = scanView(DEFAULT_SCAN_CAMERA, scanSize);

  for (const xy of [[-25, -15], [0, -17], [24, -12], [26, 14], [1, 16], [-23, 12]] as const) {
    const source = point(xy);
    const inScan = projectScanPoint(source, mesh.bounds, view, scanSize);
    expect(inScan).toBeTruthy();
    await scan.click({ position: inScan! });
    const photoRect = (await photo.boundingBox())!;
    const fit = await shownCamera(photo);
    const inPhoto = toScreen(fit, projectSourceToPhoto(camera, source));
    await photo.click({ position: inPhoto });
  }

  await controls.getByRole("button", { name: "Fit alignment" }).click();
  const alignmentDialog = page.getByRole("dialog", { name: "Scan alignment" });
  await expect(alignmentDialog).toBeVisible();

  // Direct one-click placement right from the Scan alignment result dialog
  await alignmentDialog.getByRole("button", { name: "Place crowns on scan", exact: true }).click();
  await expect(scan).toHaveAttribute("data-renderer", "ready");

  const exportCrowns = async () => {
    await (await exportRow(page, "Export STL")).click();
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("dialog", { name: "Export STL" }).getByRole("button", { name: "Crowns only", exact: true }).click();
    const download = await downloadPromise;
    const filePath = await download.path();
    expect(filePath).toBeTruthy();
    return fs.readFileSync(filePath!);
  };

  const beforeStl = await exportCrowns();
  const beforeExt = stlExtent(beforeStl);
  expect(beforeExt.triangles).toBeGreaterThan(500);
  // Confirm vertices live in the scan's offset source frame (around x=120, y=-70, z=910), not origin
  expect(beforeExt.min.x).toBeGreaterThan(80);
  expect(beforeExt.max.y).toBeLessThan(-30);
  expect(beforeExt.min.z).toBeGreaterThan(880);

  // Switch back to 2D portrait view, morph Tooth 11 (mirrored to 21) via ToothInspector
  const display = page.getByRole("toolbar", { name: "Display" });
  await display.getByRole("button", { name: "Scan", exact: true }).click();
  await expect(photo).toBeVisible();

  await (await inTeeth(page, "Tooth 11")).click();
  await page.keyboard.press("Escape");
  // 11 and 21 longer, taken at the edge on the photo with the pair.
  await lengthenPair(page);

  // Return to 3D scan view -> verify crowns reflect linked morphing & STL changes in source coordinates
  await display.getByRole("button", { name: "Scan", exact: true }).click();
  await expect(scan).toHaveAttribute("data-renderer", "ready");

  fs.mkdirSync(LINKED_EVIDENCE, { recursive: true });
  await page.screenshot({ path: path.join(LINKED_EVIDENCE, `linked-crowns-3d-${browserName}.png`) });

  const afterStl = await exportCrowns();
  const afterExt = stlExtent(afterStl);
  expect(afterExt.triangles).toBe(beforeExt.triangles);
  expect(afterStl.equals(beforeStl)).toBe(false);
  // Still anchored in the scan's offset source coordinates
  expect(afterExt.min.x).toBeGreaterThan(80);
  expect(afterExt.min.z).toBeGreaterThan(880);
  // Exactly the 2 mirrored crowns (11 & 21) moved in 3D source mm after the length taken on the photo
  let changedVerts = 0;
  let maxDeltaMm = 0;
  for (let i = 0; i < beforeExt.triangles; i++) {
    const base = 84 + i * 50;
    for (let v = 0; v < 3; v++) {
      const off = base + 12 + v * 12;
      const dx = afterStl.readFloatLE(off) - beforeStl.readFloatLE(off);
      const dy = afterStl.readFloatLE(off + 4) - beforeStl.readFloatLE(off + 4);
      const dz = afterStl.readFloatLE(off + 8) - beforeStl.readFloatLE(off + 8);
      const delta = Math.hypot(dx, dy, dz);
      if (delta > 1e-4) {
        changedVerts++;
        if (delta > maxDeltaMm) maxDeltaMm = delta;
      }
    }
  }
  expect(changedVerts).toBeGreaterThan(0);
  // Two crowns of ten, by weight: the incisors are 6,000 faces each and the anatomical side teeth 5,000,
  // so the two centrals are 22 % of the vertices, not a fifth.
  expect(changedVerts).toBeLessThanOrEqual(beforeExt.triangles * 3 * 0.25);
  expect(maxDeltaMm).toBeGreaterThan(0.3);

  // Choose a visibly blue crown on the rendered scan and check its FDI and highlight.
  // The chosen tooth is the current one of the list; its twin is pressed with it (the pair is the scope by default).
  const selected = page.getByRole("list", { name: "Teeth" }).locator('[aria-current="true"]');
  const reached = page.getByRole("list", { name: "Teeth" }).locator('[aria-pressed="true"]');
  if (await selected.count()) await selected.click();
  await expect(selected).toHaveCount(0);
  await expect(reached).toHaveCount(0);
  const image = (await scan.locator("canvas").screenshot()).toString("base64");
  const pointOnCrown = await page.evaluate(async (png) => {
    const bitmap = await createImageBitmap(await (await fetch("data:image/png;base64," + png)).blob());
    const surface = document.createElement("canvas");
    surface.width = bitmap.width;
    surface.height = bitmap.height;
    const ctx = surface.getContext("2d")!;
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const { data, width, height } = ctx.getImageData(0, 0, surface.width, surface.height);
    const blue = (x: number, y: number) => {
      const off = 4 * (y * width + x);
      return data[off + 2]! > 1.35 * data[off]! && data[off + 1]! > data[off]! * 1.12 && data[off + 2]! > 85;
    };
    for (let y = 5; y < height - 5; y++) for (let x = 5; x < width - 5; x++) {
      if (blue(x, y) && blue(x - 4, y) && blue(x + 4, y) && blue(x, y + 4) && blue(x, y - 4)) {
        return { x: x / width, y: y / height };
      }
    }
    return null;
  }, image);
  expect(pointOnCrown).toBeTruthy();
  const canvas = scan.locator("canvas");
  const box = (await canvas.boundingBox())!;
  const hit = { x: pointOnCrown!.x * box.width, y: pointOnCrown!.y * box.height };
  const sample = { x: box.x + hit.x - 2, y: box.y + hit.y - 2, width: 5, height: 5 };
  const blueSample = (await page.screenshot({ clip: sample })).toString("base64");
  await canvas.click({ position: hit });
  await expect(selected).toHaveCount(1);
  // The tooth alone is reached by default.
  await expect(reached).toHaveCount(1);
  await expect.poll(async () => (await page.screenshot({ clip: sample })).toString("base64")).not.toBe(blueSample);
  const selectedFdi = await selected.getAttribute("aria-label");
  await canvas.click({ position: { x: 8, y: box.height - 8 } });
  await expect(selected).toHaveAttribute("aria-label", selectedFdi!);

  expect(errors).toEqual([]);
});

/** 11 and its twin made longer on the photo: Pair over the scene, then the middle of 11's edge drawn down. */
async function lengthenPair(page: import("@playwright/test").Page) {
  const pair = page.getByRole("radiogroup", { name: "Tooth edit scope" }).getByRole("radio", { name: "Pair", exact: true });
  if (await pair.count() && (await pair.getAttribute("aria-checked")) !== "true") await pair.click();
  await page.waitForTimeout(400);
  await dragFrom(page, await zonePoint(page, 11, "edge"), { x: 0, y: 90 }, { steps: 12 });
  await page.waitForTimeout(400);
}
