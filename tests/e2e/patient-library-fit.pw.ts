import { readFile } from "node:fs/promises";
import { openParameters } from "./designParameters";
import { expect, test } from "@playwright/test";
import { createCaseDesign } from "./caseDesignFixture";
import { chooseTreatment } from "./treatmentChart";
import { readZip } from "../../src/export/zipArchive";
import type { SmilePlan } from "../../src/core/plan";
import { exportRow } from "./exportMenu";
import { photoNumbers, samePath } from "./photoSpace";
import { inTeeth } from "./stages";

test("applies a sparse private crown to its tooth, preserves the neighbour and reopens the project", async ({ page }, info) => {
  // The case file goes out with the scans (`?scans`): it carries the plan this test reads.
  await page.goto("/?scans");
  await createCaseDesign(page, {name:"synthetic.jpg",mimeType:"image/jpeg",buffer: await readFile(new URL("../../fixtures/frontal-synthetic.jpg",import.meta.url))});
  await chooseTreatment(page, async chart => {
    const upper = chart.getByRole("group",{name:"Upper arch"});
    // The lit 3–3 put off by its own press clears the upper teeth.
    await upper.getByRole("button",{name:"3–3",exact:true}).click();
    for (const fdi of [12,22]) await upper.getByRole("button",{name:`Include FDI ${fdi}`}).click();
  });
  const path = (fdi: number) => page.locator(`.sd-scene-tooth[data-fdi="${fdi}"] .sd-scene-stroke`);
  // Compared in the photo's own pixels: the picture may still be gliding to the mouth or moving over for a window.
  const before = await photoNumbers(path(12)), neighbour = await photoNumbers(path(22));
  await (await inTeeth(page, "Crown library")).click();
  await page.getByRole("button",{name:"My libraries",exact:true}).click();
  const libraries=page.getByRole("dialog",{name:"My crown libraries"});
  // A binary-size fixture exercises the same background reader used for large crown files.
  const obj = Buffer.from("v -4 0 0\nv 4 0 0\nv 0 10 0\nv 0 2 4\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 3 1 4\n" + "# synthetic padding\n".repeat(6000));
  await libraries.locator('input[type=file]').first().setInputFiles({name:"FDI-12.obj",mimeType:"text/plain",buffer:obj});
  await expect(libraries.getByRole("img",{name:"Frontal crown silhouette for FDI 12"})).toBeVisible();
  await expect(libraries.getByText("8.0 × 10.0 × 4.0 mm")).toBeVisible();
  await libraries.getByRole("textbox",{name:"Library name"}).fill("Lateral");
  await libraries.getByRole("button",{name:"Save library"}).click();
  const entry=libraries.getByRole("button",{name:/Lateral.*Fits 12.*Missing FDI 22/});
  await entry.click();
  await expect.poll(async () => samePath(await photoNumbers(path(12)), before)).toBe(false);
  await expect.poll(async () => samePath(await photoNumbers(path(22)), neighbour)).toBe(true);
  const saved=await photoNumbers(path(12));
  await page.keyboard.press("Escape");
  const pending=page.waitForEvent("download");
  await (await exportRow(page, "Download project ZIP")).click();
  const packageFile=await (await pending).path();
  const files=await readZip(await readFile(packageFile!));
  const plan=JSON.parse(Buffer.from(files.get("smile-plan.json")!).toString("utf8")) as SmilePlan;
  const inferred=plan.face.landmarks.filter(mark=>/^observed-portrait-fdi-\d+-incisal$/.test(mark.id)).map(mark=>mark.id);
  await info.attach("Detected photographic edges", {body:Buffer.from(JSON.stringify(inferred)),contentType:"application/json"});
  expect(files.has("FDI-12.obj")).toBe(false);
  expect(plan.teeth[12]?.form?.id).toBeTruthy();
  await page.keyboard.press("Escape");
  await page.getByRole("button",{name:"Project files",exact:true}).click();
  await page.getByRole("button",{name:"Design smile",exact:true}).click();
  await expect(path(12)).toBeVisible();
  expect(samePath(await photoNumbers(path(12)), saved)).toBe(true);
  // The imported crown is bent in Form by what bends it (its edges), not by a shape type of the built-in crowns.
  const tooth12 = await inTeeth(page, "Tooth 12");
  if (await tooth12.getAttribute("aria-pressed") !== "true") {
    await tooth12.click();
    await expect(page.getByRole("dialog", { name: "Tooth 12 settings" })).toBeVisible();
  }
  const form = await openParameters(page, "Form");
  await form.getByRole("radiogroup", { name: "Apply to" }).getByRole("radio", { name: "Tooth 12", exact: true }).click();
  await expect(form.getByRole("radiogroup", { name: "Incisal edges" })).toBeVisible();
  await expect(form.getByRole("radiogroup", { name: "Shape" })).toHaveCount(0);
});
