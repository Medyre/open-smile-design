/**
 * Where an edit of the form or the colour changed the picture, lit for a moment so the eye knows where to look: the
 * picture painted before the edit and the one painted after it are compared in small cells over the crowns, and the
 * cells that changed are laid as a soft blue over the photo, fading out in two seconds (with reduced motion, not at
 * all). Drawn on a canvas of its own over the scene's: never in the picture, its comparison or an export.
 */

/** The cells of a picture that changed: a cell is lit when enough of its pixels moved more than `threshold`. */
export type ChangedCells = { readonly cols: number; readonly rows: number; readonly lit: Uint8Array; readonly count: number };

/**
 * Compares two RGBA pictures of `w` × `h` in cells of `cell` px: a pixel changed when one of its channels moved more
 * than `threshold` (of 255), a cell when at least `share` of its pixels did. Noise of a repaint (a pixel or two) lights
 * nothing.
 */
export function changedCells(before: Uint8ClampedArray, after: Uint8ClampedArray, w: number, h: number, cell: number,
  threshold = 8, share = 0.18): ChangedCells {
  const cols = Math.max(1, Math.ceil(w / cell)), rows = Math.max(1, Math.ceil(h / cell));
  const hits = new Uint32Array(cols * rows);
  for (let y = 0; y < h; y++) {
    const row = Math.floor(y / cell) * cols;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (Math.abs(before[i]! - after[i]!) > threshold || Math.abs(before[i + 1]! - after[i + 1]!) > threshold
        || Math.abs(before[i + 2]! - after[i + 2]!) > threshold) hits[row + Math.floor(x / cell)]!++;
    }
  }
  const lit = new Uint8Array(cols * rows);
  let count = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cw = Math.min(cell, w - c * cell), ch = Math.min(cell, h - r * cell);
      if (hits[r * cols + c]! >= Math.max(2, share * cw * ch)) { lit[r * cols + c] = 1; count++; }
    }
  }
  return { cols, rows, lit, count };
}

/** How long the light lasts, ms, fading. */
export const FLASH_MS = 2000;

/** Edits closer than this, ms, are one run: lit against the picture before the first of them. */
export const BURST_MS = 1500;

/**
 * The lit cells laid on `target` (cleared first) at `box` (its device px): each cell a soft blue patch, blurred into
 * its neighbours so the light follows the change, not the grid.
 */
export function drawChangedCells(target: HTMLCanvasElement, cells: ChangedCells, box: { readonly x: number; readonly y: number }, cell: number, dpr: number) {
  const ctx = target.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, target.width, target.height);
  const mask = document.createElement("canvas");
  mask.width = cells.cols;
  mask.height = cells.rows;
  const m = mask.getContext("2d")!;
  const img = m.createImageData(cells.cols, cells.rows);
  for (let i = 0; i < cells.lit.length; i++) if (cells.lit[i]) img.data[i * 4 + 3] = 255;
  m.putImageData(img, 0, 0);
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.filter = `blur(${Math.round(4 * dpr)}px)`;
  ctx.drawImage(mask, box.x, box.y, cells.cols * cell, cells.rows * cell);
  ctx.filter = "none";
  ctx.globalCompositeOperation = "source-in";
  ctx.fillStyle = "rgba(74, 146, 255, 0.5)";
  ctx.fillRect(0, 0, target.width, target.height);
  ctx.restore();
}
