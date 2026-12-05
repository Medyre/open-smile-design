import { expect, test } from "@playwright/test";
import { detailed, openParameters, slider } from "./designParameters";
import { facelessPhoto } from "./faceless";
import { inTeeth, libraryCard } from "./stages";

test("changing a crown form keeps its texture and its single-tooth optical settings", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New project", exact: true }).click();
  await page.getByLabel("Add retracted photo", { exact: true }).setInputFiles({
    name: "retracted.jpg", mimeType: "image/jpeg", buffer: await facelessPhoto(page),
  });
  await page.getByRole("button", { name: "Design smile", exact: true }).click();
  await page.getByRole("dialog", { name: "Teeth to design" }).getByRole("button", { name: "Done", exact: true }).click();

  const texture = async () => (await detailed(await openParameters(page, "Form")))
    .getByRole("radiogroup", { name: "Surface texture" });
  await (await texture()).getByRole("radio", { name: "Textured", exact: true }).click();

  // The crown form changed for the row, from the library (a set for one tooth alone is no longer offered).
  const chooseForm = async (name: string) => {
    await (await inTeeth(page, "Crown library")).click();
    await (await libraryCard(page.getByRole("dialog", { name: "Crown library" }), name)).click();
  };
  await (await inTeeth(page, "Tooth 13")).click();
  await chooseForm("Natural Soft");
  await expect((await texture()).getByRole("radio", { name: "Textured", exact: true })).toHaveAttribute("aria-checked", "true");

  const optics = async (fdi: number) => {
    const colour = await openParameters(page, "Colour");
    const scope = colour.getByRole("radiogroup", { name: "Apply to" });
    await scope.getByRole("radio", { name: "Tooth " + fdi, exact: true }).click();
    return detailed(colour);
  };
  const selected = await optics(13);
  await slider(selected, "Incisal translucency").type(79);
  await slider(selected, "Highlights").type(31);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(slider(selected, "Highlights").track).toHaveValue("100");
  await expect(slider(selected, "Incisal translucency").track).toHaveValue("79");
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(slider(selected, "Highlights").track).toHaveValue("31");

  await chooseForm("Natural 2");
  const preserved = await optics(13);
  await expect(slider(preserved, "Highlights").track).toHaveValue("31");
  await expect(slider(preserved, "Incisal translucency").track).toHaveValue("79");
  await (await inTeeth(page, "Tooth 12")).click();
  const neighbour = await optics(12);
  await expect(slider(neighbour, "Highlights").track).toHaveValue("100");
  await expect(slider(neighbour, "Incisal translucency").track).not.toHaveValue("79");
});
