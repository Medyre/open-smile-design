import { leaveTeethProposed } from "./treatmentChart";
import { openParameters, slider } from "./designParameters";
import { createCaseDesign } from "./caseDesignFixture";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { dragFrom, zonePoint } from "./toothZones";
import { syntheticPortrait } from "../../fixtures/syntheticPortrait";
import { inTeeth, stageDone, libraryCard } from "./stages";
import { evidenceDir } from "./evidence";

const EVIDENCE_DIR = evidenceDir("tooth-morphing");

test("whole-smile set, row size and edges, then one tooth with its twin: form, length on the photo, tilt and edge morphing", async ({ page, browserName }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/");

  const portrait = Buffer.from(await page.evaluate(syntheticPortrait), "base64");
  await createCaseDesign(page, {
    name: "synthetic-portrait.png",
    mimeType: "image/png",
    buffer: portrait,
  });
  await leaveTeethProposed(page);

  const outlines = page.locator(".sd-scene-tooth .sd-scene-stroke");
  const central21 = page.locator('.sd-scene-tooth[data-fdi="21"] .sd-scene-stroke');
  const central11 = page.locator('.sd-scene-tooth[data-fdi="11"] .sd-scene-stroke');
  // The front six: a new design ends at the canines (since 2 December; premolars only when marked).
  await expect(outlines).toHaveCount(6);

  // 1. Whole-smile library: pick a set, the row's size and its edges
  await (await inTeeth(page, "Crown library")).click();
  const libraryDialog = page.getByRole("dialog", { name: "Crown library" });
  // One library whole, the other sets (those that read differently) as its variants.
  await expect(libraryDialog.getByRole("list", { name: "Library" }).getByRole("listitem")).toHaveCount(1);
  await libraryCard(libraryDialog, "Natural 1");
  await expect(libraryDialog.getByRole("list", { name: "Library variants" }).getByRole("listitem")).toHaveCount(3);

  await (await libraryCard(libraryDialog, /Natural Soft/)).click();
  const afterArchCollection = await central11.getAttribute("d");
  await stageDone(page);
  await slider(await openParameters(page, "Arrangement"), "Row size").step(5);
  await expect(central11).not.toHaveAttribute("d", afterArchCollection!);
  const afterArchWiden = await central11.getAttribute("d");
  const form = await openParameters(page, "Form");
  await form.getByRole("radiogroup", { name: "Incisal edges" }).getByRole("radio", { name: "Crisp" }).click();
  await expect(central11).not.toHaveAttribute("d", afterArchWiden!);
  await page.keyboard.press("Escape");

  // 2. The chosen tooth: its twin follows by Single | Pair over the scene; its form from Form, applied to the pair;
  // its length and width taken on the photo; its tilt typed.
  await (await inTeeth(page, "Tooth 11")).click();
  await (await inTeeth(page, "Tooth settings")).click();
  const toothDialog = page.getByRole("dialog", { name: "Tooth 11 settings" });
  await expect(toothDialog).toBeVisible();
  // Nothing in the window is a size: the hand takes it on the photo; nor a second place for the twin.
  await expect(toothDialog.getByRole("slider", { name: "Width", exact: true })).toHaveCount(0);
  await expect(toothDialog.getByRole("slider", { name: "Length", exact: true })).toHaveCount(0);
  await expect(toothDialog.getByRole("button", { name: "21 follows", exact: true })).toHaveCount(0);

  // Verify the single-tooth window docks cleanly beside the smile
  const dialogBox = await toothDialog.boundingBox();
  const centralBox = await central11.boundingBox();
  expect(dialogBox).not.toBeNull();
  expect(centralBox).not.toBeNull();
  expect(dialogBox!.x).toBeGreaterThan(centralBox!.x + centralBox!.width);

  // The tooth alone is the scope by default; Pair over the scene makes its twin follow.
  const scope = page.getByRole("radiogroup", { name: "Tooth edit scope" });
  await expect(scope.getByRole("radio", { name: "Single" })).toHaveAttribute("aria-checked", "true");
  await scope.getByRole("radio", { name: "Pair" }).click();
  await expect(scope.getByRole("radio", { name: "Pair" })).toHaveAttribute("aria-checked", "true");

  const d11Before = await central11.getAttribute("d");
  const d21Before = await central21.getAttribute("d");
  const toothForm = await openParameters(page, "Form");
  await toothForm.getByRole("radiogroup", { name: "Apply to" }).getByRole("radio", { name: "Teeth 11, 21" }).click();
  await toothForm.getByRole("radiogroup", { name: "Shape" }).getByRole("radio", { name: /Tapered/ }).click();
  await expect(central11).not.toHaveAttribute("d", d11Before!);
  await expect(central21).not.toHaveAttribute("d", d21Before!);

  // Length at the edge and width at a side, on the photo; the tilt typed; then the edge's mesial corner rounder by a pull.
  const d11AfterForm = await central11.getAttribute("d");
  const edge = await zonePoint(page, 11, "edge");
  await dragFrom(page, edge, { x: 0, y: 8 });
  await expect(central11).not.toHaveAttribute("d", d11AfterForm!);
  const d11AfterLength = await central11.getAttribute("d");

  await (await inTeeth(page, "Tooth settings")).click();
  await slider(toothDialog, "Tilt").type(4);
  await expect(central11).not.toHaveAttribute("d", d11AfterLength!);
  const d11AfterTilt = await central11.getAttribute("d");

  const corner = await zonePoint(page, 11, "line", 47);
  await dragFrom(page, corner, { x: -4, y: -5 });
  await expect(central11).not.toHaveAttribute("d", d11AfterTilt!);

  // Colour this tooth alone (Design parameters → Colour, applied to the selected tooth)
  await page.keyboard.press("Escape");
  const colour = await openParameters(page, "Colour");
  await colour.getByRole("radiogroup", { name: "Apply to" }).getByRole("radio", { name: "Tooth 11" }).click();
  const step = colour.getByRole("radiogroup", { name: "Shade" }).getByRole("radio", { name: "Bleach 1" });
  await step.click();
  await expect(step).toHaveAttribute("aria-checked", "true");

  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCE_DIR, `single-tooth-morphing-${browserName}.png`) });

  expect(errors).toEqual([]);
});
