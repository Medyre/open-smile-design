import { describe, expect, it } from "vitest";
import { transformPoint3 } from "../core/frames";
import { exportSourceStl } from "../scan";
import {
  applyUserCrownFormRecord,
  isUserCrownFormId,
  MAX_USER_CROWN_PREVIEW_TRIANGLES,
  openUserLibrary,
  prepareUserCrown,
  projectUserCrownSilhouette,
  readStoredUserCrown,
  reorientUserCrown,
  suggestUserCrownFdi,
  toUserCrownFormRecord,
  validateUserCrownFiles,
} from "./index";

const points = [
  [10, 20, 30],
  [18, 20, 30],
  [10, 32, 30],
  [10, 20, 36],
] as const;
const faces = [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]] as const;
const obj = [
  ...points.map((point) => `v ${point.join(" ")}`),
  ...faces.map((face) => `f ${face.map((index) => index + 1).join(" ")}`),
].join("\n");
const ply = [
  "ply", "format ascii 1.0", "element vertex 4",
  "property float x", "property float y", "property float z",
  "element face 4", "property list uchar int vertex_indices", "end_header",
  ...points.map((point) => point.join(" ")),
  ...faces.map((face) => `3 ${face.join(" ")}`),
].join("\n");
const stl = exportSourceStl([{
  frame: "source",
  positions: Float64Array.from(points.flat()),
  indices: Uint32Array.from(faces.flat()),
}]);

describe("original user crowns", () => {
  it.each([
    ["#11.STL", 11], ["FDI-25.obj", 25], ["tooth18.ply", 18], ["sample-UR3-shade-A2.stl", 13],
    ["UR_8.ply", 18], ["lower_LR6_2025-11-24.obj", 46], ["2024-11-29.obj", null],
    ["Crown_11_21.stl", null], ["FDI21_FDI22.stl", null], ["series2119.obj", null], ["base-S24.ply", null],
  ])("suggests only unambiguous dental labels in %s", (name, fdi) => {
    expect(suggestUserCrownFdi(name)).toBe(fdi);
  });

  it.each([
    new File([obj], "Tooth11.obj"), new File([ply], "Tooth11.PLY"), new File([stl], "Tooth11.stl"),
  ])("reads $name with the same local extents and exact saved bytes", async (file) => {
    const crown = await prepareUserCrown(file);
    expect(crown.original).toBe(file);
    expect(crown.record.fdi).toBe(11);
    expect(crown.record.triangleCount).toBe(4);
    expect(crown.record.dimensions).toEqual({ widthMm: 8, lengthMm: 12, depthMm: 6 });
    expect(isUserCrownFormId(crown.record.id)).toBe(true);
    const originalBytes = await file.arrayBuffer();
    const digest = await crypto.subtle.digest("SHA-256", originalBytes);
    const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    expect(crown.record.sha256).toBe(hex);
    const restored = await readStoredUserCrown({ record: crown.record, original: new Blob([originalBytes]) });
    expect(restored).toEqual(crown.form);
    await expect(readStoredUserCrown({ record: crown.record, original: new Blob([originalBytes, " "]) }))
      .rejects.toThrow("hash");
  });

  it("records the explicit assignment, right-handed axes and source scale without changing the original", async () => {
    const file = new File([obj], "trial_11_21.obj");
    const initial = await prepareUserCrown(file);
    expect(initial.record.fdi).toBeNull();
    const orientation = { incisal: "-z", palatal: "+x", mmPerUnit: 0.5 } as const;
    const crown = await reorientUserCrown(initial, { fdi: 21, orientation });
    expect(crown.record.fdi).toBe(21);
    expect(crown.record.orientation).toEqual(orientation);
    expect(crown.record.dimensions).toEqual({ widthMm: 6, lengthMm: 3, depthMm: 4 });
    expect(crown.record.sha256).toBe(initial.record.sha256);
    expect(crown.record.id).not.toBe(initial.record.id);
    expect(crown.original).toBe(file);
    const raw = { x: 10, y: 20, z: 36 };
    expect(transformPoint3(crown.record["tooth<-source"], raw)).toEqual({ x: 0, y: 0, z: 0 });
    expect(crown.form.vertices).toContainEqual([0, 3, 0]);

    const resized = applyUserCrownFormRecord(crown.form, {
      ...toUserCrownFormRecord(crown.record), params: { widthMm: 12, lengthMm: 3, depthMm: 4 },
    })!;
    expect(toUserCrownFormRecord(resized).params.widthMm).toBe(12);
    expect(Math.max(...resized.vertices.map(([x]) => x)) - Math.min(...resized.vertices.map(([x]) => x))).toBe(12);
    expect(applyUserCrownFormRecord(resized, { ...toUserCrownFormRecord(resized), version: 2 })).toBeNull();
  });

  it("keeps a preview bounded but can regenerate the full triangulation for export", async () => {
    const width = 85;
    const vertices: string[] = [];
    const triangles: string[] = [];
    for (let y = 0; y < width; y++) {
      for (let x = 0; x < width; x++) {
        const z = Math.sin(x / width) + Math.cos(y / width);
        vertices.push(`v ${x / 10} ${y / 10} ${z}`);
        if (x === 0 || y === 0) continue;
        const i = y * width + x + 1;
        triangles.push(`f ${i} ${i - width} ${i - width - 1}`, `f ${i} ${i - width - 1} ${i - 1}`);
      }
    }
    const crown = await prepareUserCrown(new File([vertices.join("\n"), "\n", triangles.join("\n")], "11.obj"));
    expect(crown.record.triangleCount).toBeGreaterThan(MAX_USER_CROWN_PREVIEW_TRIANGLES);
    expect(crown.form.triangles.length).toBeLessThanOrEqual(MAX_USER_CROWN_PREVIEW_TRIANGLES);
    const full = await readStoredUserCrown(crown, "full");
    expect(full.triangles).toHaveLength(triangles.length);
    expect(full.outline).toEqual(crown.form.outline);
  });

  it("limits upload batches, accepts only plain mesh files, and checks invalid orientation", async () => {
    const file = new File([obj], "11.obj");
    expect(() => validateUserCrownFiles(Array(65).fill(file))).toThrow("64");
    await expect(prepareUserCrown(new File([obj], "11.eoff"))).rejects.toThrow("supported plaintext mesh");
    await expect(prepareUserCrown(new File([obj], "../11.obj"))).rejects.toThrow("plain filename");
    await expect(prepareUserCrown(file, { orientation: { incisal: "+z", palatal: "-z", mmPerUnit: 1 } }))
      .rejects.toThrow("different source axes");
    await expect(prepareUserCrown(file, { orientation: { incisal: "+y", palatal: "+z", mmPerUnit: 100 } }))
      .rejects.toThrow("dimensions");
    await expect(prepareUserCrown(file, { signal: AbortSignal.abort() })).rejects.toThrow();
    await expect(openUserLibrary("smile-design-user-libraries", null as never)).rejects.toThrow("storage is unavailable");
  });
});

describe("user crown projection", () => {
  it("retains an interior hole with opposite winding", () => {
    const points = [
      { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 },
      { x: 3, y: 3 }, { x: 7, y: 3 }, { x: 7, y: 7 }, { x: 3, y: 7 },
    ];
    const faces = Uint32Array.from([0, 1, 4, 4, 1, 5, 1, 2, 5, 5, 2, 6, 2, 3, 6, 6, 3, 7, 3, 0, 7, 7, 0, 4]);
    const loops = projectUserCrownSilhouette(points, faces);
    const signedArea = (loop: typeof points) => loop.reduce((sum, { x, y }, i) => {
      const next = loop[(i + 1) % loop.length]!;
      return sum + x * next.y - y * next.x;
    }, 0) / 2;
    expect(loops).toHaveLength(2);
    expect(signedArea(loops[0]!)).toBeCloseTo(100, 1);
    expect(signedArea(loops[1]!)).toBeLessThan(-15);
  });
});
