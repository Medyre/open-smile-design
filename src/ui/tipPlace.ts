/**
 * Where a tooltip stands beside its anchor, in the view's pixels. Apart from the tooltip itself so that the rule can
 * be checked without a page.
 */

export type Side = "left" | "right" | "top" | "bottom";

const TIP_GAP_PX = 10;
/** The least room left between a tip and the window's edge. */
const TIP_MARGIN_PX = 6;

type Box = { readonly left: number; readonly top: number; readonly width: number; readonly height: number };

/**
 * Where a tip of this size stands beside its anchor: on the asked side, or on the opposite one where the asked side
 * has no room for it, and slid along that side so that it stays whole inside the view. It never lies over the anchor.
 */
export function placeTip(anchor: Box, tip: { readonly width: number; readonly height: number }, side: Side,
  view: { readonly width: number; readonly height: number }): { left: number; top: number; side: Side } {
  const opposite: Record<Side, Side> = { left: "right", right: "left", top: "bottom", bottom: "top" };
  const room = (s: Side) => s === "left" ? anchor.left - TIP_GAP_PX - TIP_MARGIN_PX
    : s === "right" ? view.width - (anchor.left + anchor.width) - TIP_GAP_PX - TIP_MARGIN_PX
    : s === "top" ? anchor.top - TIP_GAP_PX - TIP_MARGIN_PX
    : view.height - (anchor.top + anchor.height) - TIP_GAP_PX - TIP_MARGIN_PX;
  const need = (s: Side) => (s === "left" || s === "right" ? tip.width : tip.height);
  const chosen = room(side) >= need(side) || room(opposite[side]) < need(opposite[side]) ? side : opposite[side];
  const slide = (at: number, size: number, limit: number) =>
    Math.max(TIP_MARGIN_PX, Math.min(limit - size - TIP_MARGIN_PX, at));
  if (chosen === "left" || chosen === "right") {
    const left = chosen === "left" ? anchor.left - TIP_GAP_PX - tip.width : anchor.left + anchor.width + TIP_GAP_PX;
    return { side: chosen, left, top: slide(anchor.top + anchor.height / 2 - tip.height / 2, tip.height, view.height) };
  }
  const top = chosen === "top" ? anchor.top - TIP_GAP_PX - tip.height : anchor.top + anchor.height + TIP_GAP_PX;
  return { side: chosen, top, left: slide(anchor.left + anchor.width / 2 - tip.width / 2, tip.width, view.width) };
}
