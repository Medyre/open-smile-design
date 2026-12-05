import { drawnAsBody } from "../scene/crownShape";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { IDENTITY_4 } from "../core/frames";
import {
  activeNaturalSet,
  isNaturalCrownFormId,
  isNaturalLibraryReady,
  loadNaturalLibraryFromBuffers,
  naturalCrownFdiFromId,
  naturalCrownForm,
  naturalLibraryCredit,
  naturalSetOfFormId,
  resetNaturalLibraryCache,
  setActiveNaturalSet,
  resizeNaturalCrownForm,
  toNaturalCrownFormRecord,
  type NaturalLibraryMetadata,
} from "./naturalLibrary";
import { CROWN_COLLECTIONS, createCrownForm, type CrownFdi } from "../teeth";
import { createPlacedCrownMesh } from "../placement";
import {
  applyCrownCollection,
  applyCrownLibrary,
  applyNaturalCrownLibrary,
  applySingleNaturalCrown,
  isNaturalLibraryPlan,
  isNaturalTooth,
  morphSingleTooth,
} from "../scene/designCrowns";
import { proposeDemoPlan } from "../scene/propose";
import { toothFrame } from "../scene/teeth2d";

const UPPER_FDIS: readonly CrownFdi[] = [15, 14, 13, 12, 11, 21, 22, 23, 24, 25];
const LEFT_FDIS: readonly CrownFdi[] = [21, 22, 23, 24, 25];

/** Encodes a closed crown mesh positioned in the Dundee dentition frame into a binary STL buffer. */
function encodeDentitionStl(
  leftFdi: CrownFdi,
  centre: readonly [number, number, number],
  tangentAngleRad: number,
  family: "ovoid" | "square" = "ovoid",
): ArrayBuffer {
  const form = createCrownForm(leftFdi, { family });
  const cos = Math.cos(tangentAngleRad);
  const sin = Math.sin(tangentAngleRad);
  const verts = form.vertices.map(([lx, ly, lz]) => {
    const x = centre[0] + lx * cos - lz * sin;
    const y = centre[1] + lx * sin + lz * cos;
    const z = centre[2] - ly;
    return [x, y, z] as const;
  });

  const triCount = form.triangles.length;
  const buffer = new ArrayBuffer(84 + triCount * 50);
  const view = new DataView(buffer);
  view.setUint32(80, triCount, true);
  let offset = 84;
  for (const [a, b, c] of form.triangles) {
    const va = verts[a]!;
    const vb = verts[b]!;
    const vc = verts[c]!;
    view.setFloat32(offset, 0, true);
    view.setFloat32(offset + 4, 0, true);
    view.setFloat32(offset + 8, 0, true);
    view.setFloat32(offset + 12, va[0], true);
    view.setFloat32(offset + 16, va[1], true);
    view.setFloat32(offset + 20, va[2], true);
    view.setFloat32(offset + 24, vb[0], true);
    view.setFloat32(offset + 28, vb[1], true);
    view.setFloat32(offset + 32, vb[2], true);
    view.setFloat32(offset + 36, vc[0], true);
    view.setFloat32(offset + 40, vc[1], true);
    view.setFloat32(offset + 44, vc[2], true);
    view.setUint16(offset + 48, 0, true);
    offset += 50;
  }
  return buffer;
}

function loadSyntheticNaturalLibrary(id = "natural", family: "ovoid" | "square" = "ovoid"): void {
  const positions: Record<number, readonly [number, number, number]> = {
    21: [4.5, -24.0, 2.0],
    22: [12.0, -21.5, 2.4],
    23: [18.5, -16.5, 2.8],
    24: [23.0, -9.5, 3.0],
    25: [26.0, -2.0, 3.2],
  };
  const angles: Record<number, number> = {
    21: 0.18,
    22: 0.5,
    23: 0.78,
    24: 0.9,
    25: 1.05,
  };
  const teeth: Record<string, NaturalLibraryMetadata["teeth"][string]> = {};
  const buffers: Record<number, ArrayBuffer> = {};
  for (const fdi of LEFT_FDIS) {
    const centre = positions[fdi]!;
    teeth[String(fdi)] = {
      file: `${fdi}.stl`,
      name: `Upper left ${fdi}`,
      crown_height_mm: 10,
      crown_width_mm: 8,
      centre_mm: centre,
      long_axis_to_occlusal: [0, 0, -1],
      faces: 100,
    };
    buffers[fdi] = encodeDentitionStl(fdi, centre, angles[fdi]!, family);
  }
  const meta: NaturalLibraryMetadata = {
    id,
    title: "Natural",
    frame: "x: patient's left, y: posterior, z: up; mm",
    sides: "left only; mirror x about midline_x for right",
    midline_x: { upper: 0, lower: 0 },
    cut: "CEJ",
    credit:
      "Tooth models by the University of Dundee, School of Dentistry, CC BY 4.0.",
    teeth,
  };
  loadNaturalLibraryFromBuffers(meta, buffers);
}

function signedVolume(
  vertices: readonly (readonly [number, number, number])[],
  triangles: readonly (readonly [number, number, number])[],
): number {
  let volume6 = 0;
  for (const [a, b, c] of triangles) {
    const va = vertices[a]!;
    const vb = vertices[b]!;
    const vc = vertices[c]!;
    volume6 +=
      va[0] * (vb[1] * vc[2] - vb[2] * vc[1]) +
      va[1] * (vb[2] * vc[0] - vb[0] * vc[2]) +
      va[2] * (vb[0] * vc[1] - vb[1] * vc[0]);
  }
  return volume6 / 6;
}

describe("built-in natural crown library (University of Dundee CC BY 4.0)", () => {
  beforeEach(() => {
    resetNaturalLibraryCache();
  });

  afterEach(() => {
    resetNaturalLibraryCache();
  });

  it("exposes the required CC BY 4.0 attribution line even before lazy load", () => {
    expect(isNaturalLibraryReady()).toBe(false);
    const credit = naturalLibraryCredit();
    expect(credit).toContain("University of Dundee");
    expect(credit).toContain("CC BY 4.0");
  });

  it("loads left STLs, mirrors right crowns with consistent winding, and produces silhouettes and 3D meshes", () => {
    loadSyntheticNaturalLibrary();
    expect(isNaturalLibraryReady()).toBe(true);

    const left21 = naturalCrownForm(21)!;
    const right11 = naturalCrownForm(11)!;
    const leftVol = signedVolume(left21.vertices, left21.triangles);
    const rightVol = signedVolume(right11.vertices, right11.triangles);
    // Mirroring reverses triangle winding so signed volume matches the left mesh's orientation
    expect(Math.abs(leftVol)).toBeGreaterThan(10);
    expect(rightVol).toBeCloseTo(leftVol, 2);

    for (const fdi of UPPER_FDIS) {
      const form = naturalCrownForm(fdi);
      expect(form).not.toBeNull();
      expect(isNaturalCrownFormId(form!.id)).toBe(true);
      expect(form!.triangles.length).toBeGreaterThan(20);
      expect(form!.outline.length).toBeGreaterThanOrEqual(8);

      const placedMesh = createPlacedCrownMesh(fdi, {
        form: toNaturalCrownFormRecord(form!),
        pose3d: { "source<-tooth": IDENTITY_4 },
      });
      expect(placedMesh).not.toBeNull();
      expect(placedMesh!.indices.length).toBe(form!.triangles.length * 3);
    }

    const resized = resizeNaturalCrownForm(right11, { widthMm: 9.0, lengthMm: 11.2, depthMm: 7.1 });
    expect(resized.parameters.widthMm).toBeCloseTo(9.0, 2);
    expect(resized.parameters.lengthMm).toBeCloseTo(11.2, 2);
    expect(resized.vertices.length).toBe(right11.vertices.length);
  });

  it("regenerates Natural incisal corners and labial relief locally while retaining the source and paired geometry", () => {
    loadSyntheticNaturalLibrary();
    const source = naturalCrownForm(13)!;
    const vertices = source.vertices.map(v => [...v]);
    const plan = proposeDemoPlan({ name: "demo.png", url: "blob:test", widthPx: 1000, heightPx: 800 });
    const edited = morphSingleTooth(plan, 13, { incisalRoundness: 0.92, labialConvexity: 0.85 }, undefined, true);
    for (const fdi of [13,23] as const) {
      const original = plan.teeth.find(t => t.fdi === fdi)!;
      const changed = edited.teeth.find(t => t.fdi === fdi)!;
      expect(changed.outline).not.toEqual(original.outline);
      const before = naturalCrownForm(fdi, original.form)!;
      const after = naturalCrownForm(fdi, changed.form)!;
      const yDeltas = after.vertices.map((p,i) => p[1] - before.vertices[i]![1]);
      const zDeltas = after.vertices.map((p,i) => p[2] - before.vertices[i]![2]);
      expect(Math.min(...yDeltas)).toBeLessThan(-0.02);
      expect(Math.min(...zDeltas)).toBeLessThan(-0.02);
      expect(yDeltas.filter(d => Math.abs(d) < 1e-8).length).toBeGreaterThan(yDeltas.length / 4);
      expect(after.triangles).toBe(before.triangles);
      expect(changed.pose3d).toBe(original.pose3d);
      const reopened = naturalCrownForm(fdi, JSON.parse(JSON.stringify(changed.form)))!;
      expect(reopened.vertices).toEqual(after.vertices);
      const mesh = createPlacedCrownMesh(fdi, { form: changed.form!, pose3d: { "source<-tooth": IDENTITY_4 } })!;
      expect(mesh.positions[0]).toBeCloseTo(after.vertices[0]![0], 6);
      expect(Array.from(mesh.positions)).toEqual(after.vertices.flat());
    }
    const left = naturalCrownForm(23, edited.teeth.find(t => t.fdi === 23)!.form)!;
    const right = naturalCrownForm(13, edited.teeth.find(t => t.fdi === 13)!.form)!;
    for (let i = 0; i < right.vertices.length; i += 17) {
      const [x,y,z] = right.vertices[i]!, [lx,ly,lz] = left.vertices[i]!;
      expect(x).toBeCloseTo(-lx, 8); expect(y).toBeCloseTo(ly, 8); expect(z).toBeCloseTo(lz, 8);
    }
    expect(source.vertices).toEqual(vertices);
    expect(edited.teeth.find(t => t.fdi === 12)).toBe(plan.teeth.find(t => t.fdi === 12));
    const relief = morphSingleTooth(plan, 13, { labialConvexity: 0.1 });
    expect(relief.teeth.find(t => t.fdi === 13)!.outline).toBe(plan.teeth.find(t => t.fdi === 13)!.outline);
  });

  it("becomes the default proposal and keeps tooth position, width, and length within 0.1 mm across library switches", () => {
    loadSyntheticNaturalLibrary();
    const base = proposeDemoPlan({ name: "demo.png", url: "blob:test", widthPx: 1200, heightPx: 900 });
    expect(isNaturalLibraryPlan(base)).toBe(true);
    expect(base.teeth.every((t) => isNaturalTooth(t))).toBe(true);

    const eyes = base.lines.find((line) => line.key === "interpupillary")!.points;
    const mmPerPx = 63 / Math.hypot(eyes[1]!.x - eyes[0]!.x, eyes[1]!.y - eyes[0]!.y);
    const baseFrames = new Map(base.teeth.map((t) => [t.fdi, toothFrame(t.outline)]));

    const switchedToCollection = applyCrownCollection(base, CROWN_COLLECTIONS[0]!);
    expect(isNaturalLibraryPlan(switchedToCollection)).toBe(false);

    const switchedToFamily = applyCrownLibrary(switchedToCollection, "square");
    expect(isNaturalLibraryPlan(switchedToFamily)).toBe(false);

    const backToNatural = applyNaturalCrownLibrary(switchedToFamily);
    expect(isNaturalLibraryPlan(backToNatural)).toBe(true);

    const collections = CROWN_COLLECTIONS.map((library) => applyCrownCollection(base, library));
    for (const candidate of [...collections, switchedToFamily, backToNatural]) {
      for (const tooth of candidate.teeth) {
        const before = baseFrames.get(tooth.fdi)!;
        const after = toothFrame(tooth.outline);
        expect(Math.abs(after.width - before.width) * mmPerPx).toBeLessThan(0.1);
        expect(Math.abs(after.length - before.length) * mmPerPx).toBeLessThan(0.1);
        expect(Math.hypot(after.centre.x - before.centre.x, after.centre.y - before.centre.y) * mmPerPx).toBeLessThan(drawnAsBody(tooth.fdi) ? 0.25 : 0.1); // a side tooth drawn as a body: another set's crown is another body, its sides on the place's
      }
    }

    // Single-tooth natural switch with mirror twin
    const single = applySingleNaturalCrown(switchedToCollection, 11, undefined, true);
    expect(isNaturalTooth(single.teeth.find((t) => t.fdi === 11)!)).toBe(true);
    expect(isNaturalTooth(single.teeth.find((t) => t.fdi === 21)!)).toBe(true);
    expect(isNaturalTooth(single.teeth.find((t) => t.fdi === 12)!)).toBe(false);
  });
  it("keeps the crowns of every built-in set apart and names the set in the record", () => {
    loadSyntheticNaturalLibrary();
    loadSyntheticNaturalLibrary("natural-2", "square");

    const a = naturalCrownForm(21)!;
    const b = naturalCrownForm(21, undefined, "natural-2")!;
    expect(a.id).toBe("natural-crown-21");
    expect(b.id).toBe("natural-2-crown-21");
    expect(naturalSetOfFormId(b.id)).toBe("natural-2");
    expect(naturalCrownFdiFromId(b.id)).toBe(21);
    expect(b.outline).not.toEqual(a.outline);

    // a record reopens with the crowns of its own set, whichever set is active
    expect(naturalCrownForm(21, toNaturalCrownFormRecord(b))!.id).toBe("natural-2-crown-21");
    const right = naturalCrownForm(11, undefined, "natural-2")!;
    expect(naturalCrownForm(11, toNaturalCrownFormRecord(right))!.id).toBe("natural-2-crown-11");
    setActiveNaturalSet("natural-2");
    expect(naturalCrownForm(21)!.id).toBe("natural-2-crown-21");
    expect(isNaturalCrownFormId("natural-4-crown-21")).toBe(false);
    resetNaturalLibraryCache();
    expect(activeNaturalSet()).toBe("natural");
  });
});
