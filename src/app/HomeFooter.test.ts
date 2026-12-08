import { describe, expect, it } from "vitest";
import { starCount } from "./HomeFooter";

describe("the count of stars beside the source", () => {
  it("is whole up to a thousand, then in thousands to one decimal", () => {
    expect(starCount(7)).toBe("7");
    expect(starCount(999)).toBe("999");
    expect(starCount(1000)).toBe("1k");
    expect(starCount(1234)).toBe("1.2k");
    expect(starCount(15860)).toBe("15.9k");
  });
});
