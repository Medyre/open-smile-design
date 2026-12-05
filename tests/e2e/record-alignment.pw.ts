import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { syntheticPortrait } from "../../fixtures/syntheticPortrait";
import {
  invertMatrix3,
  multiplyMatrix3,
  transformPoint2,
  projectSourceToPhoto,
  type PhotoCamera,
  type Point2,
} from "../../src/core/frames";
import type { SmilePlan } from "../../src/core/plan";
import { toothFrame } from "../../src/scene/teeth2d";
import { parseScan } from "../../src/scan";
import { DEFAULT_SCAN_CAMERA, projectScanPoint, scanView } from "../../src/scene/scanCamera";
import { saveAndReopen, savedStores } from "./workFile";
import { exportRow } from "./exportMenu";

async function upload(page: Page, label: string, name: string, buffer: Buffer) {
  await page
    .getByLabel("Add " + label, { exact: true })
    .setInputFiles({ name, mimeType: name.endsWith(".png") ? "image/png" : "text/plain", buffer });
  await expect(page.locator(".sd-case-filename", { hasText: name })).toBeVisible();
}
async function imagePoint(svg: Locator, point: Point2) {
  const screen = await svg.evaluate((node, p) => {
    const at = new DOMPoint(p.x, p.y).matrixTransform((node as SVGSVGElement).getScreenCTM()!);
    const rect = node.getBoundingClientRect();
    return { x: at.x - rect.left, y: at.y - rect.top };
  }, point);
  await svg.click({ position: screen });
}
async function save(page: Page) {
  const overlay = page.getByRole("button", { name: "Overlay", exact: true });
  if ((await overlay.getAttribute("aria-pressed")) !== "true") await overlay.click();
  await page.getByRole("button", { name: "Save alignment" }).click();
  await expect(page.getByRole("region", { name: "Project files" })).toBeVisible();
}
/** Read the actual persisted case binding, then its versioned plan. Browser contexts are clean per test. */
async function savedPlan(page: Page): Promise<SmilePlan> {
  const stores = await savedStores(page);
  const record = stores["smile-design-cases"]!.cases![0]!.value as { designs: Record<string, string> };
  const id = Object.values(record.designs)[0]!;
  const saved = stores["smile-design-projects"]!.plans!.find(row => row.key === id)!.value as string;
  return JSON.parse(saved);
}

// It begins with a design made on the portrait alone, to draw its secondary photograph from the proposed tooth; a
// design opens only on a retracted photograph since 4 December 2026. To be rebuilt with the scans (behind `?scans`).
test.fixme("pairs photos and scans, reviews an assembled face and jaw in the portrait, and restores the registered layers", async ({
  page,
}, testInfo) => {
  await page.goto("/?scans");
  await page.getByRole("button", { name: "New project" }).click();
  const photo = Buffer.from(await page.evaluate(syntheticPortrait), "base64");
  await upload(page, "face photo", "portrait.png", photo);
  // Draw diagnostic contact shadows in the registered secondary image, using a real saved
  // proposed tooth as the test fixture's region. The portrait itself stays unchanged.
  await page.getByRole("button", { name: "Design smile" }).click();
  const chart = page.getByRole("dialog", { name: "Teeth to design" });
  await expect(chart).toBeVisible();
  const initial = await savedPlan(page);
  const tooth = initial.teeth["11"]!;
  const uprightFromFace = multiplyMatrix3(
    initial.frames["upright<-photo"],
    invertMatrix3(initial.frames["face<-photo"]!),
  );
  const frame = toothFrame(tooth.outline2d!.points.map((p) => transformPoint2(uprightFromFace, p)));
  const secondary = await page.evaluate(
    async ({ frame, original }) => {
      const image = new Image();
      image.src = "data:image/png;base64," + original;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(image, 0, 0);
      const { zenith, u, v, vMin, width, length } = frame;
      ctx.setTransform(
        (v.x * width) / 64,
        (v.y * width) / 64,
        (u.x * length) / 64,
        (u.y * length) / 64,
        zenith.x + v.x * vMin,
        zenith.y + v.y * vMin,
      );
      ctx.fillStyle = "#a54857";
      ctx.fillRect(-20, -18, 104, 20);
      ctx.fillStyle = "#eadfd5";
      ctx.fillRect(-20, 1, 104, 60);
      ctx.fillStyle = "#332126";
      ctx.fillRect(-20, 61, 104, 18);
      ctx.fillRect(0, 3, 3, 58);
      ctx.fillRect(62, 3, 3, 58);
      // A retracted photograph shows no face: the eyes and nose above the mouth are painted over, so that the
      // program takes it for the retracted one (`project/photoRole.ts`). The mouth keeps its pixels.
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = "#6f687b";
      ctx.fillRect(0, 0, canvas.width, 420);
      return canvas.toDataURL("image/png").split(",")[1]!;
    },
    { frame, original: photo.toString("base64") },
  );
  await chart.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Project files", exact: true }).click();
  await upload(page, "retracted photo", "retracted.png", Buffer.from(secondary, "base64"));
  const plane = (dx: number) =>
    Buffer.from(
      [
        [-32, -22],
        [32, -22],
        [32, 22],
        [-32, 22],
      ]
        .map(([x, y]) => `v ${x! + dx} ${y} 0`)
        .join("\n") + "\nf 1 2 3 4\n",
    );
  await upload(page, "face scan", "fixture-face.obj", plane(0));
  await upload(page, "upper dental scan", "fixture-jaw.obj", plane(9));
  const align = page.getByRole("button", { name: "Align records", exact: true });
  await align.click();
  const moving = page.getByRole("group", { name: "Moving record", exact: true }),
    reference = page.getByRole("group", { name: "Reference record", exact: true });
  const a = page.getByRole("combobox", { name: "Moving record", exact: true }),
    b = page.getByRole("combobox", { name: "Reference record", exact: true });
  // The program first tries to match the two photographs itself, and takes no points meanwhile; here they are marked by hand.
  await expect(page.locator(".sd-record-instruction")).toHaveAttribute("data-match", /proposed|unavailable/, { timeout: 25000 });
  const byHand = page.getByRole("button", { name: "Mark by hand", exact: true });
  if (await byHand.isVisible()) await byHand.click();
  for (const p of [
    { x: 270, y: 444 },
    { x: 370, y: 450 },
    { x: 321, y: 476 },
  ]) {
    await imagePoint(moving, p);
    await imagePoint(reference, p);
  }
  // A point is chosen on the photo itself: a press on its pin.
  await imagePoint(moving, { x: 370, y: 450 });
  await imagePoint(reference, { x: 370, y: 450 });
  await expect(page.locator(".sd-record-pin")).toHaveCount(6);
  await page.screenshot({ path: testInfo.outputPath("photo-landmarks.png") });
  await save(page);
  await align.click();
  await a.selectOption({ label: "Face scan · fixture-face.obj" });
  await b.selectOption({ label: "Portrait · portrait.png" });
  const mesh = parseScan(new Uint8Array(plane(0)).buffer, "plane.obj");
  await expect(moving).toHaveAttribute("data-renderer", "ready");
  const camera: PhotoCamera = {
    intrinsics: [960, 0, 320, 0, 960, 320, 0, 0, 1],
    extrinsics: { "camera<-source": [1, 0, 0, 0, 0, 1, 0, 28, 0, 0, 1, 220, 0, 0, 0, 1] },
    residual: { px: 0, mm: 0 },
  };
  const coords = [
    [-23, -13],
    [19, -12],
    [17, 12],
    [-19, 13],
    [0, -15],
    [1, 10],
  ] as const;
  const viewport = (await moving.boundingBox())!,
    size = { w: viewport.width, h: viewport.height };
  for (const [x, y] of coords) {
    const p = { x, y, z: 0 };
    await moving.click({ position: projectScanPoint(p, mesh.bounds, scanView(DEFAULT_SCAN_CAMERA, size), size)! });
    await imagePoint(reference, projectSourceToPhoto(camera, p));
  }
  await save(page);
  await align.click();
  await a.selectOption({ label: "Upper scan · fixture-jaw.obj" });
  await b.selectOption({ label: "Face scan · fixture-face.obj" });
  await expect(moving).toHaveAttribute("data-renderer", "ready");
  await expect(reference).toHaveAttribute("data-renderer", "ready");
  for (const [x, y] of coords.slice(0, 3)) {
    for (const box of [moving, reference]) {
      const rect = (await box.boundingBox())!,
        size = { w: rect.width, h: rect.height };
      await box.click({
        position: projectScanPoint({ x, y, z: 0 }, mesh.bounds, scanView(DEFAULT_SCAN_CAMERA, size), size)!,
      });
    }
  }
  await save(page);
  await saveAndReopen(page);
  // A saved file opens on the design saved in it; its files are one press away.
  await page.getByRole("button", { name: "Project files", exact: true }).click({ timeout: 20_000 });
  await align.click();
  await page.getByRole("button", { name: "Combined view" }).click();
  const layers = page.getByRole("group", { name: "Registered layers" });
  await expect(layers.getByRole("checkbox")).toHaveCount(3);
  await expect(page.locator(".sd-record-wire")).toHaveCount(2);
  // The photograph laid over the portrait fades with the same slider as in the matching.
  await layers.getByRole("slider", { name: "Overlay opacity" }).fill("0.8");
  await expect(page.getByRole("group", { name: "Combined records" }).locator("image[opacity]")).toHaveAttribute("opacity", "0.8");
  await page.screenshot({ path: testInfo.outputPath("combined-records.png") });
  await layers.getByRole("checkbox", { name: "fixture-jaw.obj" }).uncheck();
  await expect(page.locator(".sd-record-wire")).toHaveCount(1);
  await page.getByRole("button", { name: "Back to records" }).click();
  await page.getByRole("button", { name: "Design smile" }).click();
  const exportButton = (await exportRow(page, "Export STL"));
  await expect(exportButton).toBeVisible();
  const fitted = await savedPlan(page);
  expect(fitted.records.scan?.name).toBe("fixture-jaw.obj");
  expect(fitted.registration?.pairs).toHaveLength(coords.length);
  expect(fitted.frames["photo<-source"]!.residual.px).toBeLessThan(4);
  expect(fitted.teeth["11"]!.pose3d?.["source<-tooth"]).toHaveLength(16);
  expect(fitted.face.landmarks.map((p) => p.id)).toContain("observed-retracted-fdi-11-incisal");
  await exportButton.click();
  const download = page.waitForEvent("download");
  await page
    .getByRole("dialog", { name: "Export STL" })
    .getByRole("button", { name: "Crowns only", exact: true })
    .click();
  const stl = await readFile((await (await download).path())!);
  const triangles = stl.readUInt32LE(80);
  expect(triangles).toBeGreaterThan(500);
  expect(stl.byteLength).toBe(84 + 50 * triangles);
});
