import { describe, expect, it } from "vitest";
import { archiveMasterFdi, crownLibraryVariants, preferredVariantIndex } from "./archiveLayout";

describe("tooth library archive layout", () => {
  it("separates short ordinal models by family, jaw and treatment", () => {
    const files = [
      "catalog/teeth/First/upperjaw/1.eoff",
      "catalog/teeth/First/upperjaw/1-cutback.eoff",
      "catalog/teeth/Second/upperjaw/1.eoff",
      "catalog/pontics/First/lowerjaw/1.eoff",
      "catalog/First setup.stl",
    ];
    expect(crownLibraryVariants(files)).toEqual([
      { name: "First · upper teeth", paths: [files[0]] },
      { name: "First · upper teeth · cutback", paths: [files[1]] },
      { name: "Second · upper teeth", paths: [files[2]] },
      { name: "First · lower pontics", paths: [files[3]] },
    ]);
    expect(archiveMasterFdi(files[1]!, "right")).toBe(11);
    expect(archiveMasterFdi(files[1]!, "left")).toBe(21);
    expect(archiveMasterFdi(files[3]!, "right")).toBe(41);
    expect(archiveMasterFdi(files[3]!, "left")).toBe(31);
  });
});

it("opens the requested jaw from a segmented crown archive", () => {
  const variants = crownLibraryVariants(["teeth/A/upperjaw/1.eoff","teeth/A/lowerjaw/1.eoff"]);
  expect(variants[preferredVariantIndex(variants, "lower")]!.name).toContain("lower");
  expect(variants[preferredVariantIndex(variants)]!.name).toContain("upper");
});
