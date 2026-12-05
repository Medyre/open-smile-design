import { isFdi, type Fdi } from "../core/fdi";

const MESH_EXTENSION = /\.(stl|ply|obj|eoff)$/i;

/** Reject path-like names and leave case, accents and the original extension intact. */
export function userCrownName(name: string): string {
  if (name.trim().length === 0 || name.length > 240 || /[\\/\u0000-\u001f\u007f]/u.test(name)) {
    throw new Error("The crown needs a plain filename of up to 240 characters.");
  }
  if (!MESH_EXTENSION.test(name)) throw new Error("Choose an STL, PLY, OBJ or plaintext EOFF crown.");
  return name;
}

/** Suggests an unambiguous FDI token or a written quadrant/position, such as UR1. */
export function suggestUserCrownFdi(name: string): Fdi | null {
  const stem = (name.split(/[\\/]/).at(-1) ?? "").replace(MESH_EXTENSION, "").toLowerCase()
    .replace(/(^|\D)(?:19|20)\d{2}[-_.](?:0[1-9]|1[0-2])[-_.](?:0[1-9]|[12]\d|3[01])(?=\D|$)/g, "$1");
  const candidates = new Set<Fdi>();
  const add = (value: number) => { if (isFdi(value)) candidates.add(value); };
  for (const match of stem.matchAll(/(?:^|[^\p{L}\p{N}])(?:fdi|tooth|crown|zahn|dent)[ _.-]*(\d{2})(?!\p{N})/gu)) {
    add(Number(match[1]));
  }
  const quadrants = { ur: 1, ul: 2, ll: 3, lr: 4 };
  for (const match of stem.matchAll(/(?:^|[^\p{L}\p{N}])(ur|ul|ll|lr)[ _.-]*([1-8])(?![\p{L}\p{N}])/gu)) {
    add(quadrants[match[1] as keyof typeof quadrants] * 10 + Number(match[2]));
  }
  for (const match of stem.matchAll(/(?:^|[^\p{L}\p{N}])(\d{2})(?![\p{L}\p{N}])/gu)) {
    add(Number(match[1]));
  }
  return candidates.size === 1 ? candidates.values().next().value! : null;
}
