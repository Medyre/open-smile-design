/**
 * Puts Smile design into an element of a page or of a host application.
 * Everything it draws is scoped under the class `sd-root` on that element;
 * the host restyles it by overriding `--sd-*` variables through `theme`.
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { ViewPlan } from "../core/view";
import "../ui/tokens.css";
import "../ui/base.css";
import { CaseStudio } from "./CaseStudio";

export type MountOptions = {
  /** CSS variables to set on the element: "--sd-accent" or just "accent". */
  readonly theme?: Readonly<Record<string, string>>;
  /** Draw the module's own bar with its name; off when the host page has its own header. */
  readonly bar?: boolean;
  readonly onChange?: (plan: ViewPlan) => void;
};

export function mount(element: HTMLElement, options: MountOptions = {}): { unmount(): void } {
  element.classList.add("sd-root");
  const themed: string[] = [];
  for (const [key, value] of Object.entries(options.theme ?? {})) {
    const name = key.startsWith("--") ? key : `--sd-${key}`;
    element.style.setProperty(name, value);
    themed.push(name);
  }
  const root = createRoot(element);
  root.render(
    <StrictMode>
      <CaseStudio bar={options.bar ?? false} onChange={options.onChange} />
    </StrictMode>,
  );
  return {
    unmount() {
      root.unmount();
      for (const name of themed) element.style.removeProperty(name);
      element.classList.remove("sd-root");
    },
  };
}
