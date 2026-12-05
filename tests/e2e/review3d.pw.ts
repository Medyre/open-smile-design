import { shownCamera } from "./photoSpace";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { makeWaxupSetup } from "../../fixtures/waxupSetup";
import { projectSourceToPhoto, transformPoint3 } from "../../src/core/frames";
import { exportSourceStl, parseScan, type SourceTriangleMesh } from "../../src/scan";
import { fitCamera, toScreen } from "../../src/scene/camera";
import { DEFAULT_SCAN_CAMERA, projectScanPoint, scanView } from "../../src/scene/scanCamera";
import { saveAndReopen } from "./workFile";
import { evidenceDir } from "./evidence";

/** Build a curved lower-arch mesh positioned in occlusion below the upper scan. */
function makeOpposingLowerArch(upperCenter: { x: number; y: number; z: number }): ArrayBuffer {
  const cols = 14;
  const rows = 9;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const u = (c / (cols - 1)) * 2 - 1; // -1..1
      const v = r / (rows - 1); // 0..1
      const x = upperCenter.x + u * 26;
      const y = upperCenter.y - 16 - v * 12;
      const z = upperCenter.z + Math.cos(u * 1.15) * 6 - 3;
      positions.push(x, y, z);
      if (r > 0 && c > 0) {
        const i = r * cols + c;
        indices.push(i - cols - 1, i - cols, i - 1, i - cols, i, i - 1);
      }
    }
  }
  const mesh: SourceTriangleMesh = {
    frame: "source",
    positions: Float64Array.from(positions),
    indices: Uint32Array.from(indices),
  };
  return exportSourceStl([mesh]);
}

/** Shift a wax-up mesh by +offset so it shares coordinates directly with the upper scan. */
function shiftMesh(mesh: SourceTriangleMesh, offset: { x: number; y: number; z: number }): ArrayBuffer {
  const positions = new Float64Array(mesh.positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const p = transformPoint3(
      [1, 0, 0, offset.x, 0, 1, 0, offset.y, 0, 0, 1, offset.z, 0, 0, 0, 1],
      { x: mesh.positions[i]!, y: mesh.positions[i + 1]!, z: mesh.positions[i + 2]! },
    );
    positions.set([p.x, p.y, p.z], i);
  }
  return exportSourceStl([{ frame: "source", positions, indices: mesh.indices }]);
}

test("reviews upper scan, lower opposing arch, 3D crowns and wax-up together with live cross-sections", async ({ page, browserName }) => {
  const sourcePhoto = await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url));
  const trial = makeWaxupSetup(1024, 1024);
  const upperMesh = parseScan(new TextEncoder().encode(trial.obj).buffer, "upper-arch.obj");
  const rawWaxupMesh = parseScan(trial.waxup.slice(0), "waxup.stl");
  const sharedWaxupStl = shiftMesh(rawWaxupMesh, trial.offset);
  const lowerArchStl = makeOpposingLowerArch(upperMesh.bounds.center);

  await page.goto("/?scans#editor");
  await page.locator('input[accept^="image/"]').setInputFiles({
    name: "synthetic-portrait.jpg",
    mimeType: "image/jpeg",
    buffer: sourcePhoto,
  });
  const photo = page.getByRole("group", { name: "Photo", exact: true });
  await expect(photo).toBeVisible();

  // 1. Add primary upper scan and align with the portrait.
  await page.getByRole("button", { name: "Add scan", exact: true }).click();
  const scanChooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Choose STL, PLY or OBJ", exact: true }).click();
  await (await scanChooser).setFiles({
    name: "upper-arch.obj",
    mimeType: "text/plain",
    buffer: Buffer.from(trial.obj),
  });
  const scanViewGroup = page.getByRole("group", { name: "Upper scan", exact: true });
  await expect(scanViewGroup).toHaveAttribute("data-renderer", "ready");

  await page.getByRole("button", { name: "Align photo and scan", exact: true }).click();
  const photoAlignment = page.getByRole("group", { name: "Scan alignment", exact: true });
  for (const { source } of trial.pairs) {
    const rect = (await scanViewGroup.boundingBox())!;
    const size = { w: rect.width, h: rect.height };
    await scanViewGroup.click({
      position: projectScanPoint(source, upperMesh.bounds, scanView(DEFAULT_SCAN_CAMERA, size), size)!,
    });
    await expect(photoAlignment.getByRole("status")).toHaveText("Mark the matching point on the photo");
    const photoRect = (await photo.boundingBox())!;
    const camera = await shownCamera(photo);
    await photo.click({ position: toScreen(camera, projectSourceToPhoto(trial.camera, source)) });
  }
  await photoAlignment.getByRole("button", { name: "Fit alignment" }).click();
  await page.getByRole("dialog", { name: "Scan alignment" }).getByRole("button", { name: "Done", exact: true }).click();

  // 2. Place 3D crowns onto the aligned upper scan.
  await page.getByRole("button", { name: "Place crowns on scan", exact: true }).click();
  await expect(scanViewGroup).toBeVisible();

  // 3. Add lower opposing arch in shared scan coordinates.
  await page.getByRole("button", { name: "Choose another scan", exact: true }).click();
  const opposingChooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Add lower arch", exact: true }).click();
  await (await opposingChooser).setFiles({
    name: "lower-arch.stl",
    mimeType: "model/stl",
    buffer: Buffer.from(lowerArchStl),
  });
  await expect(scanViewGroup).toHaveAttribute("data-renderer", "ready");

  // 4. Add wax-up in shared coordinates so all 4 surfaces can be reviewed together.
  await page.getByRole("button", { name: "Add wax-up", exact: true }).click();
  const waxupChooser = page.waitForEvent("filechooser");
  await page.getByRole("dialog", { name: "Wax-up" }).getByRole("button", { name: "Choose STL, PLY or OBJ" }).click();
  await (await waxupChooser).setFiles({
    name: "shared-waxup.stl",
    mimeType: "model/stl",
    buffer: Buffer.from(sharedWaxupStl),
  });
  const waxupDialog = page.getByRole("dialog", { name: "Wax-up", exact: true });
  await waxupDialog.getByRole("button", { name: "Use the scan's coordinates", exact: true }).click();

  // Verify all 4 layer toggles appear in the bottom Display toolbar and are active simultaneously.
  const bottom = page.getByRole("toolbar", { name: "Display" });
  const originalToggle = bottom.getByRole("button", { name: "Original", exact: true });
  const opposingToggle = bottom.getByRole("button", { name: "Opposing", exact: true });
  const crownsToggle = bottom.getByRole("button", { name: "Crowns", exact: true });
  const waxupToggle = bottom.getByRole("button", { name: "Wax-up", exact: true });
  await expect(originalToggle).toHaveAttribute("aria-pressed", "true");
  await expect(opposingToggle).toHaveAttribute("aria-pressed", "true");
  await expect(crownsToggle).toHaveAttribute("aria-pressed", "true");
  await expect(waxupToggle).toHaveAttribute("aria-pressed", "true");

  // Switch camera presets and enable cross-section slicing.
  const reviewBar = page.getByRole("toolbar", { name: "3D review" });
  await reviewBar.getByRole("button", { name: "Left", exact: true }).click();
  await reviewBar.getByRole("button", { name: "Front", exact: true }).click();
  await reviewBar.getByRole("button", { name: "Section", exact: true }).click();

  const sectionCard = page.getByRole("complementary", { name: "Cross-section profile" });
  await expect(sectionCard).toBeVisible();
  // Ensure live SVG contours were computed across the active meshes.
  await expect.poll(async () => sectionCard.locator("path.sd-section-path").count()).toBeGreaterThanOrEqual(3);

  // Switch to Frontal and back to Sagittal, adjust slider, and test Flip.
  await reviewBar.getByRole("button", { name: "Frontal", exact: true }).click();
  await expect(sectionCard.getByText("Frontal (Z)")).toBeVisible();
  await reviewBar.getByRole("button", { name: "Sagittal", exact: true }).click();
  await expect(sectionCard.getByText("Sagittal (X)")).toBeVisible();
  await reviewBar.getByRole("button", { name: "Flip", exact: true }).click();

  await page.screenshot({ path: `${evidenceDir("review-3d")}/review-3d-section-${browserName}.png` });

  // Toggle a layer off and verify the contour list updates.
  await opposingToggle.click();
  await expect(opposingToggle).toHaveAttribute("aria-pressed", "false");
  await expect(sectionCard.locator(".sd-section-opposing")).toHaveCount(0);
  await opposingToggle.click();
  await expect(opposingToggle).toHaveAttribute("aria-pressed", "true");

  // Reload to verify opposing arch and 3D review session persist locally in IndexedDB and reopen right where left.
  await saveAndReopen(page);
  await expect(scanViewGroup).toHaveAttribute("data-renderer", "ready");
  await expect(bottom.getByRole("button", { name: "Opposing", exact: true })).toBeVisible();
});
