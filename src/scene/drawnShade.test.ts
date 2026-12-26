import { expect, test, vi } from "vitest";
import { drawnDefaultShade, rememberDefault, watchDrawnShade } from "./drawnShade";

test("painting a second photograph cannot replace the colour shown for the first", () => {
  const first = { url: "synthetic", widthPx: 800, heightPx: 600, name: "front" };
  const other = { ...first };
  const listener = vi.fn();
  const stop = watchDrawnShade(listener);
  const sample = { l: 85, c: 12, h: 74 };
  rememberDefault(first, sample);
  expect(drawnDefaultShade(other)).toBeUndefined();
  rememberDefault(other, { ...sample, c: 17 });
  rememberDefault(first, { ...sample });
  expect(drawnDefaultShade(first)).toBe(sample);
  expect(drawnDefaultShade(other)?.c).toBe(17);
  expect(listener).toHaveBeenCalledTimes(2);
  stop();
  rememberDefault(other, { ...sample, l: 80 });
  expect(listener).toHaveBeenCalledTimes(2);
  expect(drawnDefaultShade(null)).toBeUndefined();
});
