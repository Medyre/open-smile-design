import { expect, test, type Locator } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { inTeeth, teethStage, stageDone } from "./stages";
import { facelessPhoto } from "./faceless";

async function mark(photo: Locator, x: number, y: number) {
  const at = await photo.evaluate((svg, p) => {
    const point = new DOMPoint(p.x,p.y).matrixTransform((svg as SVGSVGElement).getScreenCTM()!);
    const box = svg.getBoundingClientRect();
    return {x:point.x-box.left,y:point.y-box.top};
  },{x,y});
  await photo.click({position:at});
}

test("one local design can be repositioned on either registered photo and the source marks remain independent", async ({page})=>{
  await page.goto("/");
  await page.getByRole("button",{name:"New project"}).click();
  const records=page.getByRole("region",{name:"Project files"});
  const bytes=await readFile(new URL("../../fixtures/frontal-synthetic.jpg",import.meta.url));
  // The second photograph has the face painted out above the mouth, so that the program takes it for the
  // retracted one (`project/photoRole.ts`); the mouth keeps its pixels, so the known transformation holds.
  const faceless=await facelessPhoto(page);
  for(const [label,name,buffer] of [["face photo","portrait.jpg",bytes],["retracted photo","second.jpg",faceless]] as const) {
    await records.getByLabel("Add "+label,{exact:true}).setInputFiles({name,mimeType:"image/jpeg",buffer});
    await expect(records.locator(".sd-case-filename",{hasText:name})).toBeVisible();
  }
  await records.getByRole("button",{name:"Align records"}).click();
  const moving=page.getByRole("group",{name:"Moving record",exact:true});
  const target=page.getByRole("group",{name:"Reference record",exact:true});
  // The program first tries to match the photographs itself, and takes no points meanwhile; here they are marked by hand.
  await expect(page.locator(".sd-record-instruction")).toHaveAttribute("data-match",/proposed|unavailable/,{timeout:25000});
  const manual=page.getByRole("button",{name:"Mark by hand",exact:true});
  if (await manual.isVisible()) await manual.click();
  // The same publishable image provides an exact known transformation.
  for(const [x,y] of [[460,650],[570,641],[525,677]] as const) {await mark(moving,x,y);await mark(target,x,y);}
  await page.getByRole("button",{name:"Save alignment",exact:true}).click();
  await records.getByRole("button",{name:"Design smile",exact:true}).click();
  await page.getByRole("dialog",{name:"Teeth to design"}).getByRole("button",{name:"Done"}).click();
  const face=page.getByRole("group",{name:"Photo",exact:true}), secondary=page.getByRole("group",{name:"Retracted design photo"});
  const outline=(g:Locator)=>g.locator('.sd-scene-tooth[data-fdi="11"] .sd-scene-stroke');
  // Without a stage the teeth are still the work: the retracted photograph has the room, the portrait waits in the corner.
  await expect(outline(secondary)).toBeVisible();await expect(face).toBeHidden();
  await page.getByRole("button",{name:"Portrait",exact:true}).click();
  await expect(outline(face)).toBeVisible();
  const initial=[await outline(face).getAttribute("d"),""];
  await page.getByRole("button",{name:"Retracted photo",exact:true}).click();
  await expect(outline(secondary)).toBeVisible();
  initial[1]=(await outline(secondary).getAttribute("d"))!;
  await teethStage(page);
  // The Teeth stage works on the retracted photograph: it takes the room, the portrait waits as a thumbnail.
  await expect(secondary).toBeVisible();await expect(face).toBeHidden();
  const portraitThumb=page.getByRole("button",{name:"Portrait",exact:true});
  const retractedThumb=page.getByRole("button",{name:"Retracted photo",exact:true});
  await expect(portraitThumb).toBeVisible();
  // The facial references are drawn on the portrait: with the retracted photograph alone the switch is not lit.
  const references=page.getByRole("toolbar",{name:"Display"}).getByRole("button",{name:"References",exact:true});
  await expect(references).toHaveAttribute("aria-pressed","false");await expect(references).toBeDisabled();
  // Select is a part of the stage like the others: its chart stands beside the teeth, under the stage's strip.
  await (await inTeeth(page, "Select teeth to design")).click();
  const scope=page.getByRole("dialog",{name:"Teeth to design"});
  await expect(scope.getByRole("group",{name:"Teeth stage"})).toBeVisible();
  // The chart lies over the scene beside the teeth: the picture was fitted left of the windows' place.
  const chartBox=await scope.boundingBox();
  const teethRight=await secondary.locator(".sd-scene-tooth").evaluateAll((nodes)=>Math.max(...nodes.map((n)=>n.getBoundingClientRect().right)));
  expect(chartBox!.x).toBeGreaterThanOrEqual(teethRight-1);
  await (await inTeeth(page, "Tooth 11")).click();
  await secondary.focus();await secondary.press("ArrowRight");
  await expect(outline(secondary)).not.toHaveAttribute("d",initial[1]!);
  const adjusted=await outline(secondary).getAttribute("d");
  await portraitThumb.click();
  await expect(face).toBeVisible();await expect(secondary).toBeHidden();await expect(retractedThumb).toBeVisible();
  await expect(references).toHaveAttribute("aria-pressed","true");await expect(references).toBeEnabled();
  await expect(outline(face)).not.toHaveAttribute("d",initial[0]!);
  await face.focus();await face.press("ArrowDown");
  await retractedThumb.click();
  await expect(outline(secondary)).not.toHaveAttribute("d",adjusted!);
  await page.getByRole("button",{name:"Undo",exact:true}).click();
  await expect(outline(secondary)).toHaveAttribute("d",adjusted!);
  // Arrange holds the numbers a smile is judged by; the program's own source points are not on screen.
  await (await inTeeth(page, "Arrangement")).click();
  const analysis=page.getByRole("dialog",{name:"Design parameters"});
  await expect(analysis.locator("summary", { hasText: "Source points" })).toHaveCount(0);
  await expect(page.locator('[aria-label="Source landmarks"]')).toHaveCount(0);
  await portraitThumb.click();
  await page.keyboard.press("Escape");
  // The swap holds while the stage is open; another stage starts from its own photograph.
  await expect(face).toBeVisible();
  await page.getByRole("toolbar",{name:"Tools"}).getByRole("button",{name:"Gingiva",exact:true}).click();
  await expect(secondary).toBeVisible();await expect(face).toBeHidden();
  await page.getByRole("toolbar",{name:"Tools"}).getByRole("button",{name:"Teeth",exact:true}).click();
  await expect(secondary).toBeVisible();await expect(face).toBeHidden();
  // Out of the stages the teeth are still the work: the retracted photograph keeps the room, the portrait waits in the corner.
  await stageDone(page);
  await expect(secondary).toBeVisible();await expect(face).toBeHidden();
  await expect(portraitThumb).toHaveCount(1);
});
