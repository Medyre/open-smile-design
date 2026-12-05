type PermanentQuadrant = 1 | 2 | 3 | 4;
type PrimaryQuadrant = 5 | 6 | 7 | 8;
type PrimaryPosition = 1 | 2 | 3 | 4 | 5;
type PermanentPosition = PrimaryPosition | 6 | 7 | 8;
type Numeric<T extends string> = T extends `${infer Value extends number}` ? Value : never;

export type Fdi = Numeric<`${PermanentQuadrant}${PermanentPosition}` | `${PrimaryQuadrant}${PrimaryPosition}`>;

export const UPPER_SMILE_FDI = [15, 14, 13, 12, 11, 21, 22, 23, 24, 25] as const satisfies readonly Fdi[];
export const LOWER_SMILE_FDI = [45, 44, 43, 42, 41, 31, 32, 33, 34, 35] as const satisfies readonly Fdi[];

export function isFdi(value: unknown): value is Fdi {
  return typeof value === "number" && /^(?:[1-4][1-8]|[5-8][1-5])$/.test(String(value));
}

export function parseFdi(value: string): Fdi | null {
  const id = Number(value);
  return isFdi(id) && String(id) === value ? id : null;
}

export function describeFdi(fdi: Fdi): {
  readonly dentition: "permanent" | "primary";
  readonly jaw: "upper" | "lower";
  readonly side: "right" | "left";
  readonly position: PermanentPosition;
} {
  const quadrant = Math.floor(fdi / 10);
  const permanent = ((quadrant - 1) % 4) + 1;
  return {
    dentition: quadrant <= 4 ? "permanent" : "primary",
    jaw: permanent <= 2 ? "upper" : "lower",
    side: permanent === 1 || permanent === 4 ? "right" : "left",
    position: (fdi % 10) as PermanentPosition,
  };
}

export function mirrorFdi(fdi: Fdi): Fdi {
  const quadrant = Math.floor(fdi / 10);
  return (quadrant % 2 === 1 ? fdi + 10 : fdi - 10) as Fdi;
}
