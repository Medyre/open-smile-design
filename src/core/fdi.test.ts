import { describe, expect, it } from "vitest";
import { describeFdi, isFdi, LOWER_SMILE_FDI, mirrorFdi, parseFdi, UPPER_SMILE_FDI } from "./fdi";

describe("FDI notation", () => {
  it("orders upper and lower smile positions towards the patient's left", () => {
    expect(UPPER_SMILE_FDI).toEqual([15, 14, 13, 12, 11, 21, 22, 23, 24, 25]);
    expect(LOWER_SMILE_FDI).toEqual([45, 44, 43, 42, 41, 31, 32, 33, 34, 35]);
  });

  it("describes and mirrors permanent and primary positions", () => {
    expect(describeFdi(11)).toEqual({ jaw: "upper", side: "right", dentition: "permanent", position: 1 });
    expect(describeFdi(38)).toEqual({ jaw: "lower", side: "left", dentition: "permanent", position: 8 });
    expect(describeFdi(65)).toEqual({ jaw: "upper", side: "left", dentition: "primary", position: 5 });
    expect(describeFdi(83)).toEqual({ jaw: "lower", side: "right", dentition: "primary", position: 3 });
    expect([mirrorFdi(11), mirrorFdi(41), mirrorFdi(65), mirrorFdi(83)]).toEqual([21, 31, 55, 73]);
  });

  it("parses only canonical permanent and primary FDI keys", () => {
    expect(parseFdi("25")).toBe(25);
    expect(parseFdi("71")).toBe(71);
    for (const invalid of ["0", "20", "49", "56", "86", "91", "021", "21.0", " 21", "21\n", "0x15"]) {
      expect(parseFdi(invalid)).toBeNull();
    }
    expect(isFdi("21")).toBe(false);
    expect(isFdi(21.1)).toBe(false);
  });
});
