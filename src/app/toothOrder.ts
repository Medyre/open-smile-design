/**
 * The order of teeth as they are seen on the photograph: the person's right first, the upper arch before the lower.
 * The Teeth lists and a range chosen with Shift follow it.
 */
export function toothOrder(fdi: number): number {
  const quadrant = Math.floor(fdi / 10);
  const n = fdi % 10;
  const upper = quadrant === 1 || quadrant === 2 || quadrant === 5 || quadrant === 6;
  const right = quadrant === 1 || quadrant === 4 || quadrant === 5 || quadrant === 8;
  return (upper ? 0 : 100) + (right ? 50 - n : 50 + n);
}

/** A list of teeth breaks where it crosses the midline or passes to the other arch. */
export const crossesMidline = (prev: number | undefined, fdi: number) =>
  prev !== undefined && Math.floor(toothOrder(prev) / 50) !== Math.floor(toothOrder(fdi) / 50);
