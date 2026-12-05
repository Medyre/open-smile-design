import type { Point } from "../core/view";
import { dot, sub } from "../scene/geometry";
import { toothFrame } from "../scene/teeth2d";

export type ShapeOrder = "catalog" | "match" | "width" | "neck";
type Profile = { widthHeight: number; neck: number; middle: number; edge: number };

/** Frontal silhouettes: widths at 20%, 50% and 85% of the cervical-to-incisal extent. */
export function outlineProfile(outline: readonly Point[]): Profile | null {
  if (outline.length < 3) return null;
  const frame = toothFrame(outline);
  const local = outline.map((point) => {
    const d = sub(point, frame.zenith);
    return { x: dot(d, frame.v), y: dot(d, frame.u) };
  });
  const ys = local.map((p) => p.y),
    xs = local.map((p) => p.x);
  const minY = Math.min(...ys),
    height = Math.max(...ys) - minY,
    width = Math.max(...xs) - Math.min(...xs);
  if (!(width > 0 && height > 0)) return null;
  function fractionWidth(level: number) {
    const y = minY + level * height;
    const crossings: number[] = [];
    local.forEach((a, i) => {
      const b = local[(i + 1) % local.length]!;
      if ((a.y <= y && y < b.y) || (b.y <= y && y < a.y)) crossings.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
    });
    return (Math.max(...crossings) - Math.min(...crossings)) / width;
  }
  const measured = {
    widthHeight: width / height,
    neck: fractionWidth(0.2),
    middle: fractionWidth(0.5),
    edge: fractionWidth(0.85),
  };
  return Object.values(measured).every(Number.isFinite) ? measured : null;
}

export function shapeRank(profile: Profile | null, order: ShapeOrder, reference: Profile | null) {
  if (order === "catalog") return 0;
  if (!profile) return Infinity;
  if (order === "width") return profile.widthHeight;
  if (order === "neck") return profile.neck;
  if (!reference) return Infinity;
  return Math.hypot(
    profile.widthHeight - reference.widthHeight,
    profile.neck - reference.neck,
    profile.middle - reference.middle,
    profile.edge - reference.edge,
  );
}

export type ImportedOrder = "catalog" | "ratio" | "widthMm" | "lengthMm" | "depthMm";

type Dimensions = { readonly widthMm: number; readonly lengthMm: number; readonly depthMm: number };

export function rankImportedLibraries<
  T extends {
    readonly crowns: readonly { readonly fdi: number | null; readonly dimensions: Dimensions }[];
  },
>(libraries: readonly T[], fdi: number, order: ImportedOrder) {
  const rows = libraries.map((library) => {
    // Match the assigned record used by applyUserCrownLibrary when an FDI appears twice.
    const record = [...library.crowns].reverse().find((crown) => crown.fdi === fdi);
    return { library, dimensions: record?.dimensions };
  });
  if (order === "catalog") return rows;
  const rank = (d?: Dimensions) => (d ? (order === "ratio" ? d.widthMm / d.lengthMm : d[order]) : Infinity);
  return rows.sort((a, b) => rank(a.dimensions) - rank(b.dimensions));
}
