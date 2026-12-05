import { ScanFormatError } from "./mesh";

const DECIMAL = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
const INTEGER = /^[+-]?\d+$/;

export function decimal(token: string | undefined): number {
  if (token === undefined || token.length > 64 || !DECIMAL.test(token)) {
    throw new ScanFormatError("Expected a finite decimal number");
  }
  const value = Number(token);
  if (!Number.isFinite(value)) throw new ScanFormatError("Expected a finite decimal number");
  return value;
}

export function integer(token: string | undefined): number {
  if (token === undefined || token.length > 16 || !INTEGER.test(token)) {
    throw new ScanFormatError("Expected an integer");
  }
  const value = Number(token);
  if (!Number.isSafeInteger(value)) throw new ScanFormatError("Expected an integer");
  return value;
}

export function decodeScanText(bytes: ArrayBuffer | Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new ScanFormatError("Scan text is not valid UTF-8");
  }
}

export function* scanLines(text: string): Generator<string> {
  let start = 0;
  while (start < text.length) {
    const newline = text.indexOf("\n", start);
    const end = newline === -1 ? text.length : newline;
    if (end - start > 65_536) throw new ScanFormatError("A scan line is too long");
    yield text.slice(start, end);
    start = end + 1;
  }
}
