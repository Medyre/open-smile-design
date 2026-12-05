import type { ScanRecord } from "../core/plan";
import { MAX_SCAN_BYTES, ScanFormatError, type ScanFormat, type ScanMesh } from "./mesh";
import { parseObj } from "./obj";
import { parsePly } from "./ply";
import { parseStl } from "./stl";
import { sha256Hex } from "../core/sha256";

export { exportSourceStl, placeMeshInSource } from "./export";
export { MAX_SCAN_BYTES, ScanFormatError } from "./mesh";
export type { ScanBounds, ScanFormat, ScanMesh, SourceTriangleMesh } from "./mesh";
export { pickScan, sourceRayThroughPhoto } from "./pick";
export type { ScanHit, SourceRay } from "./pick";
export { combineScanBounds, sliceMeshByPlane } from "./section";
export type { SectionAxis, SectionPlane, SectionSegment, SectionSlice } from "./section";

export const SCAN_FILE_ACCEPT = ".stl,.ply,.obj";

export type LoadedScan = {
  readonly original: File;
  readonly record: ScanRecord;
  readonly mesh: ScanMesh;
};

function scanFormat(name: string): Exclude<ScanFormat, "eoff"> {
  const extension = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  if (name.includes(".") && (extension === "stl" || extension === "ply" || extension === "obj")) return extension;
  throw new ScanFormatError("Choose an STL, PLY or OBJ scan");
}

function validateSize(size: number) {
  if (size === 0) throw new ScanFormatError("The scan file is empty");
  if (size > MAX_SCAN_BYTES) throw new ScanFormatError("The scan exceeds 96 MiB");
}

export function parseScan(bytes: ArrayBuffer, name: string): ScanMesh {
  validateSize(bytes.byteLength);
  switch (scanFormat(name)) {
    case "stl": return parseStl(bytes);
    case "ply": return parsePly(bytes);
    case "obj": return parseObj(bytes);
  }
}

/** Reads the file locally and records its hash without modifying the original. */
export async function loadScanFile(file: File, jaw: ScanRecord["jaw"]): Promise<LoadedScan> {
  if (jaw !== "upper" && jaw !== "lower") throw new ScanFormatError("Choose the upper or lower jaw");
  validateSize(file.size);
  scanFormat(file.name);
  const bytes = await file.arrayBuffer();
  const sha256 = await sha256Hex(bytes);
  return {
    original: file,
    record: { name: file.name, sha256, unit: "mm", jaw },
    mesh: parseScan(bytes, file.name),
  };
}
