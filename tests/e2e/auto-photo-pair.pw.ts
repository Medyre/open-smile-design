import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { saveAndReopen, savedStores } from "./workFile";

test("offers locally matched dental landmarks for review, saves only on acceptance and leaves the lower jaw independent", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New project", exact: true }).click();
  const original = await readFile(new URL("../../fixtures/frontal-synthetic.jpg", import.meta.url));
  const crop = await page.evaluate(async (base64) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0))]));
    const canvas = document.createElement("canvas");
    canvas.width = 680;
    canvas.height = 320;
    const ctx = canvas.getContext("2d")!;
    ctx.filter = "brightness(0.88)";
    ctx.drawImage(bitmap, 345, 585, 340, 160, 0, 0, 680, 320);
    bitmap.close();
    return canvas.toDataURL("image/png").split(",")[1]!;
  }, original.toString("base64"));
  await page
    .getByLabel("Add face photo", { exact: true })
    .setInputFiles({ name: "portrait.jpg", mimeType: "image/jpeg", buffer: original });
  await expect(page.locator(".sd-case-filename", { hasText: "portrait.jpg" })).toBeVisible();
  await page
    .getByLabel("Add retracted photo", { exact: true })
    .setInputFiles({ name: "retracted.png", mimeType: "image/png", buffer: Buffer.from(crop, "base64") });
  await expect(page.locator(".sd-case-filename", { hasText: "retracted.png" })).toBeVisible();
  const open = page.getByRole("button", { name: "Align records", exact: true });
  await open.click();
  // Five pairs, the same in both photographs.
  const suggested = page.locator(".sd-record-pin");
  await expect(suggested).toHaveCount(10, { timeout: 25000 });
  const accepted = async () => (await savedStores(page))["smile-design-cases"]!.cases![0]!.value.registrations as { jaw?: "upper" | "lower"; uprightReferenceFromMoving: readonly number[] }[];
  expect(await accepted()).toHaveLength(0);
  await page.getByRole("button", { name: "Mark by hand" }).click();
  await expect(page.locator(".sd-record-pin")).toHaveCount(0);
  await page.getByRole("button", { name: "Back to records" }).click();
  await open.click();
  await expect(suggested).toHaveCount(10, { timeout: 25000 });
  await page.getByRole("button", { name: "Save alignment" }).click();
  await expect(open).toBeVisible();
  const [link] = await accepted();
  const m = link!.uprightReferenceFromMoving;
  expect(m[0]).toBeCloseTo(0.5, 1);
  expect(Math.abs(m[2]! - 345)).toBeLessThan(3);
  expect(Math.abs(m[5]! - 585)).toBeLessThan(3);
  await open.click();
  await page.getByRole("combobox", { name: "Jaw for photo alignment" }).selectOption("lower");
  await expect(page.locator(".sd-record-pin")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save alignment" })).toBeDisabled();
  async function mark(label: string, x: number, y: number) {
    const svg = page.getByRole("group", { name: label, exact: true });
    const position = await svg.evaluate(
      (node, p) => {
        const q = new DOMPoint(p.x, p.y).matrixTransform((node as SVGSVGElement).getScreenCTM()!);
        const rect = node.getBoundingClientRect();
        return { x: q.x - rect.left, y: q.y - rect.top };
      },
      { x, y },
    );
    await svg.click({ position });
  }
  for (const [x, y] of [
    [210, 210],
    [310, 240],
    [450, 215],
  ] as const) {
    await mark("Moving record", x, y);
    // Give the lower a distinct jaw position from the upper.
    await mark("Reference record", 345 + 0.5 * x, 593 + 0.5 * y);
  }
  await page.getByRole("button", { name: "Save alignment" }).click();
  await expect(open).toBeVisible();
  const byJaw = async () => Object.fromEntries((await accepted()).map((entry) => [entry.jaw ?? "upper", entry]));
  const both = await byJaw();
  expect(both.upper).toEqual(link);
  expect(Math.abs(both.lower!.uprightReferenceFromMoving[5]! - 593)).toBeLessThan(4);
  await open.click();
  await page.getByRole("combobox", { name: "Jaw for photo alignment" }).selectOption("upper");
  const moving = page.getByRole("group", { name: "Moving record", exact: true });
  await expect(moving.locator(".sd-record-pin").first()).toBeVisible();
  await page.getByRole("button", { name: "Save alignment" }).click();
  await expect(open).toBeVisible();
  await saveAndReopen(page);
  const reopened = await byJaw();
  expect(reopened.lower).toEqual(both.lower);
  expect(reopened.upper).toEqual(both.upper);
});
