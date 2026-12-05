import { loadScanLocally } from "../app/scanLoader";
import type { Point3 } from "../core/frames";
import type { ScanRecord } from "../core/plan";
import { MAX_SCAN_BYTES, type ScanBounds } from "../scan";

export type ProjectScan = {
  readonly original: Blob;
  readonly record: ScanRecord;
};

type ScanRole = "scan" | "opposing scan" | "wax-up";

export function checkScanSize(original: Blob, role: ScanRole = "scan"): void {
  if (!original.size || original.size > MAX_SCAN_BYTES) {
    throw new Error(`Local projects support ${role} files up to 96 MiB.`);
  }
}

export function sameScanRecord(a: ScanRecord, b: ScanRecord): boolean {
  return a.sha256 === b.sha256 && a.name === b.name && a.jaw === b.jaw && a.unit === b.unit;
}

export function checkMatchBounds(point: Point3, { min, max }: ScanBounds, role: ScanRole = "scan"): void {
  for (const axis of ["x", "y", "z"] as const) {
    const tolerance = Math.max(1e-8, 32 * Number.EPSILON * Math.max(Math.abs(min[axis]), Math.abs(max[axis])));
    if (point[axis] < min[axis] - tolerance || point[axis] > max[axis] + tolerance) {
      throw new Error(`A saved alignment point is outside its original ${role} bounds.`);
    }
  }
}

export async function decodeProjectScan(original: Blob, record: ScanRecord, signal: AbortSignal, role: ScanRole = "scan") {
  checkScanSize(original, role);
  const file = new File([original], record.name, { type: original.type });
  const loaded = await loadScanLocally(file, record.jaw, signal);
  if (!sameScanRecord(loaded.record, record)) throw new Error(`The saved original ${role} failed verification.`);
  return loaded;
}
