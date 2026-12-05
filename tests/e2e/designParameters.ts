import type { Locator, Page } from "@playwright/test";
import { inTeeth } from "./stages";

const STAGE = { Landmarks: "Face", Gingiva: "Gingiva", Colour: "Colour" } as const;

/** Opens the design parameters of a group where the stages keep it: Landmarks under Face, Arrangement and Form under Teeth, Gingiva and Colour as their own stages. */
export async function openParameters(page: Page, group: "Landmarks" | "Arrangement" | "Form" | "Gingiva" | "Colour"): Promise<Locator> {
  const dialog = page.getByRole("dialog", { name: "Design parameters" });
  if (!(await dialog.locator(`.sd-params[data-group="${group.toLowerCase()}"]`).isVisible())) {
    if (group === "Arrangement" || group === "Form") await (await inTeeth(page, group)).click();
    else await page.getByRole("toolbar", { name: "Tools" }).getByRole("button", { name: STAGE[group], exact: true }).click();
  }
  return dialog;
}

/** A slider of a window by its name: its value read as the number shown, set by the keyboard or typed (pressing the value).
 * Each is one change of the plan, as a finished drag is. */
export function slider(scope: Locator, name: string) {
  const track = scope.getByRole("slider", { name, exact: true });
  return {
    track,
    value: async () => Number(await track.inputValue()),
    /** Steps on the track from the keyboard: positive to the right. */
    step: async (steps: number) => { await track.focus(); for (let i = 0; i < Math.abs(steps); i++) await track.press(steps > 0 ? "ArrowRight" : "ArrowLeft"); },
    /** The value typed, the secondary way: press the number, type, Enter. */
    type: async (value: number | string) => {
      await scope.getByRole("button", { name: new RegExp(`^${name}: .*type a value$`) }).click();
      const box = scope.getByRole("textbox", { name, exact: true });
      await box.fill(String(value));
      await box.press("Enter");
    },
  };
}

/** Opens the Detailed settings at the foot of a window (closed by default). */
export async function detailed(scope: Locator): Promise<Locator> {
  const disclosure = scope.locator("details.sd-detailed").first();
  if ((await disclosure.getAttribute("open")) === null) await disclosure.locator("summary").click();
  return disclosure;
}
