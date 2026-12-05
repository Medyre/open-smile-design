import { isFdi, type Fdi } from "../core/fdi";
import type { SignedAxis, UserCrownOrientation } from "./types";

export type ToothBowMetadata = {
  readonly fdiNumbers: readonly Fdi[];
  readonly hasUpper: boolean;
  readonly hasLower: boolean;
  readonly bilateral: boolean;
  readonly suggestedSide: "right" | "left";
  readonly suggestedOrientation: UserCrownOrientation;
};

const MAX_XML_CHARS = 1_000_000;

function parseVector(block: string, tag: string): readonly [number, number, number] | null {
  const match = new RegExp(
    `<${tag}\\b[^>]*>[\\s\\S]*?<x>\\s*([^<]+)\\s*</x>[\\s\\S]*?<y>\\s*([^<]+)\\s*</y>[\\s\\S]*?<z>\\s*([^<]+)\\s*</z>[\\s\\S]*?</${tag}>`,
    "i",
  ).exec(block);
  if (!match) return null;
  const x = Number(match[1]);
  const y = Number(match[2]);
  const z = Number(match[3]);
  return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) ? [x, y, z] : null;
}

function dominantAxis([x, y, z]: readonly [number, number, number]): SignedAxis | null {
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const az = Math.abs(z);
  const max = Math.max(ax, ay, az);
  if (!(max > 0.35)) return null;
  if (az >= ax && az >= ay) return z >= 0 ? "+z" : "-z";
  if (ay >= ax && ay >= az) return y >= 0 ? "+y" : "-y";
  return x >= 0 ? "+x" : "-x";
}

/**
 * Clean-room parser for standard dental CAD `<ToothBow>` XML metadata files
 * (`upperjaw.xml` / `lowerjaw.xml`). Extracts FDI numbers, symmetry flags, and
 * occlusal axis orientation so local device imports configure automatically.
 */
export function parseToothBowXml(xmlText: string): ToothBowMetadata | null {
  if (!xmlText || xmlText.length > MAX_XML_CHARS || !/<ToothBow\b/i.test(xmlText)) return null;
  const fdiSet = new Set<Fdi>();
  let occX = 0;
  let occY = 0;
  let occZ = 0;
  let occCount = 0;
  let anteriorPosY = 0;
  let anteriorCount = 0;

  for (const match of xmlText.matchAll(/<ModelTooth\b[^>]*>([\s\S]*?)<\/ModelTooth>/gi)) {
    const body = match[1]!;
    const numMatch = /<Number>\s*(\d{2})\s*<\/Number>/i.exec(body);
    if (!numMatch) continue;
    const number = Number(numMatch[1]);
    if (!isFdi(number)) continue;
    fdiSet.add(number);

    const occ = parseVector(body, "AxisOcclusal");
    if (occ) {
      occX += occ[0];
      occY += occ[1];
      occZ += occ[2];
      occCount++;
    }
    const pos = parseVector(body, "Position");
    const posIdx = number % 10;
    if (pos && (posIdx === 1 || posIdx === 2)) {
      anteriorPosY += pos[1];
      anteriorCount++;
    }
  }
  if (fdiSet.size === 0) return null;

  const fdiNumbers = [...fdiSet].sort((a, b) => a - b);
  const quadrants = new Set(fdiNumbers.map((fdi) => Math.floor(fdi / 10)));
  const hasUpper = quadrants.has(1) || quadrants.has(2);
  const hasLower = quadrants.has(3) || quadrants.has(4);
  const bilateral = (quadrants.has(1) && quadrants.has(2)) || (quadrants.has(3) && quadrants.has(4));
  const suggestedSide: "right" | "left" = quadrants.has(1) || quadrants.has(4) ? "right" : "left";

  // Standard dental CAD single-crown EOFF masters place incisal along +Z and labial along +Y (so palatal = -Y).
  const incisal: SignedAxis = occCount > 0
    ? (dominantAxis([occX / occCount, occY / occCount, occZ / occCount]) ?? "+z")
    : "+z";
  let palatal: SignedAxis = anteriorCount > 0 && anteriorPosY / anteriorCount < -1 ? "+y" : "-y";
  if (incisal.slice(1) === palatal.slice(1)) {
    palatal = incisal.endsWith("y") ? "-z" : "-y";
  }

  return {
    fdiNumbers,
    hasUpper,
    hasLower,
    bilateral,
    suggestedSide,
    suggestedOrientation: { incisal, palatal, mmPerUnit: 1 },
  };
}
