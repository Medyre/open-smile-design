import type { Fdi } from "../core/fdi";

export const CROWN_FILE = /\.(?:stl|ply|obj|eoff)$/i;

type MasterFolder = {
  readonly name: string;
  readonly kind: "teeth" | "pontics";
  readonly jaw: "upper" | "lower";
  readonly position: number | null;
  readonly treatment: string | null;
};

export function masterFolder(path: string): MasterFolder | null {
  const match = /(?:^|\/)(teeth|pontics)\/([^/]+)\/(upper|lower)jaw\/([^/]+)$/i.exec(path);
  if (!match) return null;
  const [, directory, name, jaw, file] = match;
  const position = /^([1-8])(?:[-_](.+))?\.eoff$/i.exec(file!);
  return {
    name: name!,
    kind: directory!.toLowerCase() as MasterFolder["kind"],
    jaw: jaw!.toLowerCase() as MasterFolder["jaw"],
    position: position ? Number(position[1]) : null,
    treatment: position?.[2]?.replaceAll(/[-_]/g, " ") ?? null,
  };
}

export function archiveMasterFdi(path: string, side: "right" | "left"): Fdi | null {
  const folder = masterFolder(path);
  if (!folder?.position) return null;
  const quadrant = folder.jaw === "upper" ? (side === "right" ? 1 : 2) : (side === "right" ? 4 : 3);
  return (quadrant * 10 + folder.position) as Fdi;
}

export type LibraryVariant = { readonly name: string; readonly paths: readonly string[] };

export function crownLibraryVariants(paths: readonly string[]): readonly LibraryVariant[] {
  const variants = new Map<string, string[]>();
  for (const path of paths) {
    if (!CROWN_FILE.test(path) || /(?:\bsetup\b|\bfull[-_ ]?arch\b)/i.test(path)) continue;
    const layout = masterFolder(path);
    const caption = layout
      ? [layout.name, `${layout.jaw} ${layout.kind}`, layout.treatment].filter(Boolean).join(" · ")
      : "Individual teeth";
    const selected = variants.get(caption) ?? [];
    selected.push(path);
    variants.set(caption, selected);
  }
  return [...variants.entries()].map(([name, paths]) => ({ name, paths }));
}

/**
 * Prefer the requested treatment arch and crown-only, non-reduced variants.
 */
export function preferredVariantIndex(variants: readonly LibraryVariant[], jaw: "upper" | "lower" = "upper"): number {
  if (variants.length <= 1) return 0;
  let bestIndex = 0;
  let bestScore = -Infinity;
  variants.forEach((variant, index) => {
    const sample = variant.paths[0] ? masterFolder(variant.paths[0]) : null;
    let score = 0;
    if (sample) {
      if (sample.jaw === jaw) score += 100;
      if (!sample.treatment) score += 40;
      if (sample.kind === "teeth") score += 12;
      else if (sample.kind === "pontics") score += 8;
      if (/\bno[-_ ]?roots?\b|\bcrown/i.test(sample.name)) score += 35;
      if (/\bwith[-_ ]?roots?\b/i.test(sample.name)) score -= 25;
    }
    if (score > bestScore) {
      bestScore = score;
      bestIndex = index;
    }
  });
  return bestIndex;
}

/** Locate the matching `metadata/<setName>/<jaw>jaw.xml` path for an archive variant when present. */
export function companionXmlPath(
  variant: LibraryVariant,
  allPaths: readonly string[],
): string | null {
  const sample = variant.paths.map(masterFolder).find((entry): entry is MasterFolder => entry !== null);
  if (!sample) return null;
  const targetName = sample.name.toLowerCase();
  const targetFile = `${sample.jaw}jaw.xml`;
  for (const path of allPaths) {
    const match = /(?:^|\/)metadata\/([^/]+)\/((?:upper|lower)jaw\.xml)$/i.exec(path);
    if (match && match[1]!.toLowerCase() === targetName && match[2]!.toLowerCase() === targetFile) {
      return path;
    }
  }
  // Also check sibling `<jaw>jaw.xml` next to the tooth meshes if present.
  const firstDir = variant.paths[0]?.replace(/\/[^/]+$/, "").toLowerCase();
  if (firstDir) {
    for (const path of allPaths) {
      if (path.toLowerCase() === `${firstDir}/${targetFile}`) return path;
    }
  }
  return null;
}
