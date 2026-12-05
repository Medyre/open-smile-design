import { describe, expect, it } from "vitest";
import { createFaceFromUprightPhoto } from "../core/frames";
import { createSmilePlan, validateSmilePlan, type PhotoRecord, type PlanSnapshot } from "../core/plan";
import { commitRevision } from "../core/revisions";
import { isToothShade } from "../core/view";
import {
  applyArchShade,
  applyArchSurface,
  applyCrownCollection,
  applySingleToothCollection,
  crownCollectionOf,
  morphArch,
  morphSingleTooth,
  readToothMorph,
  toothCollectionOf,
} from "../scene/designCrowns";
import { proposeDemoPlan } from "../scene/propose";
import { toothFrame } from "../scene/teeth2d";
import {
  CROWN_COLLECTIONS,
  createCollectionCrownForm,
  createCrownFormFromRecord,
  crownCollectionById,
  crownCollectionByIndex,
  readSurfaceCharacter,
  toCrownFormRecord,
  type CrownFdi,
} from "./index";

const UPPER_FDIS: readonly CrownFdi[] = [15, 14, 13, 12, 11, 21, 22, 23, 24, 25];

describe("curated clean-room crown collections", () => {
  it("provides nine distinct, closed manifold collections across every upper tooth", () => {
    expect(CROWN_COLLECTIONS).toHaveLength(9);
    const signatures = new Set<string>();

    for (const collection of CROWN_COLLECTIONS) {
      expect(crownCollectionById(collection.id)).toBe(collection);
      const central = createCollectionCrownForm(11, collection);
      // Signature captures distinct shape and surface personality
      signatures.add([
        collection.family,
        central.parameters.cervicalFullness.toFixed(2),
        central.parameters.incisalRoundness.toFixed(2),
        central.parameters.distalEmbrasure.toFixed(2),
        collection.surface.lobeRelief.toFixed(2),
      ].join(":"));

      for (const fdi of UPPER_FDIS) {
        const form = createCollectionCrownForm(fdi, collection);
        expect(form.vertices.length).toBeGreaterThan(20);
        expect(form.triangles.length).toBeGreaterThan(20);
        expect(form.outline.length).toBeGreaterThan(16);

        // Verify Euler characteristic V - E + F = 2 (closed manifold)
        const edges = new Set<string>();
        for (const [a, b, c] of form.triangles) {
          for (const [u, v] of [[a, b], [b, c], [c, a]] as const) {
            edges.add(u < v ? `${u}:${v}` : `${v}:${u}`);
          }
        }
        expect(form.vertices.length - edges.size + form.triangles.length).toBe(2);
      }
    }

    expect(signatures.size).toBe(CROWN_COLLECTIONS.length);
  });

  it("round-trips collection metadata and surface character through smile-plan/1 records", () => {
    const collection = crownCollectionById("youthful-textured")!;
    const form = createCollectionCrownForm(11, collection);
    const record = toCrownFormRecord(form, { collection });

    expect(crownCollectionByIndex(record.params.collection)).toBe(collection);
    const surface = readSurfaceCharacter(record.params, collection.family);
    expect(surface).toEqual(collection.surface);

    const restored = createCrownFormFromRecord(11, record);
    expect(restored).not.toBeNull();
    expect(restored!.family).toBe(collection.family);
    expect(restored!.parameters.incisalRoundness).toBeCloseTo(form.parameters.incisalRoundness, 6);
    expect(restored!.parameters.cervicalFullness).toBeCloseTo(form.parameters.cervicalFullness, 6);

    // Must pass strict smile-plan/1 JSON schema validation including shade presets
    const photo: PhotoRecord = {
      name: "portrait.png",
      sha256: "a".repeat(64),
      widthPx: 800,
      heightPx: 600,
      exifOrientation: 1,
    };
    const start = createSmilePlan({ photo });
    const snapshot: PlanSnapshot = {
      records: { photo },
      frames: { ...start.frames, "face<-photo": createFaceFromUprightPhoto({ x: 300, y: 200 }, { x: 500, y: 200 }, null) },
      face: {
        landmarks: [],
        lines: {},
        mouthOpening: {
          frame: "photo",
          points: [{ x: 330, y: 360 }, { x: 470, y: 360 }, { x: 470, y: 420 }, { x: 330, y: 420 }],
          origin: "detected",
        },
      },
      teeth: {
        11: {
          state: "designed",
          outline2d: {
            frame: "face",
            points: form.outline.map(({ x, y }) => ({ x: 400 + x * 4, y: 370 + y * 4 })),
          },
          form: record,
          shade: "bleach-1",
          origin: "proposed",
        },
      },
    };
    const plan = commitRevision(start, snapshot);
    expect(() => validateSmilePlan(plan)).not.toThrow();
  });

  it("switches collections cleanly with zero dimension drift and keeps preserved teeth intact", () => {
    const base = proposeDemoPlan({ name: "demo.png", url: "blob:test", widthPx: 1000, heightPx: 800 });
    const withKept = {
      ...base,
      teeth: base.teeth.map((t) => (t.fdi === 13 ? { ...t, state: "kept" as const } : t)),
    };
    const keptOutlineBefore = withKept.teeth.find((t) => t.fdi === 13)!.outline;

    const first = applyCrownCollection(withKept, CROWN_COLLECTIONS[0]!);
    const second = applyCrownCollection(first, CROWN_COLLECTIONS[1]!);
    const third = applyCrownCollection(second, CROWN_COLLECTIONS[2]!);
    const backToFirst = applyCrownCollection(third, CROWN_COLLECTIONS[0]!);

    expect(crownCollectionOf(first)?.id).toBe(CROWN_COLLECTIONS[0]!.id);
    expect(crownCollectionOf(second)?.id).toBe(CROWN_COLLECTIONS[1]!.id);
    expect(crownCollectionOf(backToFirst)?.id).toBe(CROWN_COLLECTIONS[0]!.id);

    // Zero multiplicative drift in tooth dimensions when cycling through collections and returning
    const frameFirst = toothFrame(first.teeth.find((t) => t.fdi === 11)!.outline);
    const frameBack = toothFrame(backToFirst.teeth.find((t) => t.fdi === 11)!.outline);
    expect(frameBack.width).toBeCloseTo(frameFirst.width, 1);
    expect(frameBack.length).toBeCloseTo(frameFirst.length, 1);

    // Distinct silhouette shape between Natural Soft and Dominant Crisp while keeping position, width, and length
    const toothFirst = first.teeth.find((t) => t.fdi === 11)!;
    const toothSecond = second.teeth.find((t) => t.fdi === 11)!;
    const frameSecond = toothFrame(toothSecond.outline);
    expect(Math.abs(frameSecond.width - frameFirst.width)).toBeLessThan(0.5);
    expect(Math.abs(frameSecond.length - frameFirst.length)).toBeLessThan(0.5);
    expect(Math.hypot(frameSecond.centre.x - frameFirst.centre.x, frameSecond.centre.y - frameFirst.centre.y)).toBeLessThan(0.5);
    const maxPointDiff = Math.max(
      ...toothFirst.outline.map((p, i) => {
        const q = toothSecond.outline[i % toothSecond.outline.length]!;
        return Math.hypot(p.x - q.x, p.y - q.y);
      }),
    );
    expect(maxPointDiff).toBeGreaterThan(0.5);

    // Kept teeth are untouched by collection, shade, and surface changes
    const shaded = applyArchShade(second, "light");
    const textured = applyArchSurface(shaded, { lobeRelief: 0.85, microTexture: 0.75 });
    const keptTooth = textured.teeth.find((t) => t.fdi === 13)!;
    expect(keptTooth.outline).toEqual(keptOutlineBefore);
    expect(keptTooth.shade).toBeUndefined();

    const designedTooth = textured.teeth.find((t) => t.fdi === 11)!;
    expect(designedTooth.shade).toBe("light");
    expect(isToothShade(designedTooth.shade)).toBe(true);
    expect(readSurfaceCharacter(designedTooth.form?.params).lobeRelief).toBeCloseTo(0.85, 5);
  });

  it("keeps saved surface edits across replacement shapes and leaves the other teeth alone", () => {
    const soft = crownCollectionById("natural-soft")!, crisp = crownCollectionById("dominant-crisp")!;
    const base = applyCrownCollection(
      proposeDemoPlan({ name: "demo.png", url: "blob:test", widthPx: 1000, heightPx: 800 }), soft,
    );
    const patch = { lobeRelief: 0.8, microTexture: 0.72, gloss: crisp.surface.gloss, translucency: 0.79, highlightStrength: 0.31 };
    const authored = applyArchSurface(base, patch, 11);
    const find = (plan: typeof base, fdi: number) => plan.teeth.find((tooth) => tooth.fdi === fdi)!;
    expect(find(authored, 21)).toBe(find(base, 21));
    expect(applyArchSurface(authored, patch, 11)).toBe(authored);
    const replacement = applySingleToothCollection(authored, 11, crisp);
    expect(toothCollectionOf(find(replacement, 11))?.id).toBe(crisp.id);
    expect(find(replacement, 11).outline).not.toEqual(find(authored, 11).outline);
    expect(readSurfaceCharacter(find(replacement, 11).form?.params)).toMatchObject(patch);
    // Gloss happens to equal the intermediate collection's default. It still belongs to the edit.
    const returned = applySingleToothCollection(replacement, 11, soft);
    expect(readSurfaceCharacter(find(returned, 11).form?.params)).toMatchObject(patch);
    const untouched = applySingleToothCollection(base, 11, crisp);
    expect(readSurfaceCharacter(find(untouched, 11).form?.params)).toMatchObject(crisp.surface);

    // A file from before edit tracking also keeps its texture.
    const legacy = { ...base, teeth: base.teeth.map((tooth) => tooth.fdi !== 11 || !tooth.form ? tooth : {
      ...tooth, form: { ...tooth.form, params: { ...tooth.form.params, lobeRelief: 0.8, microTexture: 0.72 } },
    }) };
    const opened = applySingleToothCollection(legacy, 11, crisp);
    expect(readSurfaceCharacter(find(opened, 11).form?.params)).toMatchObject({ lobeRelief: 0.8, microTexture: 0.72 });
  });

  it("supports single-tooth form picking, mirror-twin symmetry, and live length/width/edge morphing", () => {
    const base = applyCrownCollection(
      proposeDemoPlan({ name: "demo.png", url: "blob:test", widthPx: 1000, heightPx: 800 }),
      crownCollectionById("natural-soft")!,
    );
    const crisp = crownCollectionById("dominant-crisp")!;
    const solo = applySingleToothCollection(base, 11, crisp, undefined, false);
    expect(toothCollectionOf(solo.teeth.find((t) => t.fdi === 11)!)?.id).toBe("dominant-crisp");
    expect(toothCollectionOf(solo.teeth.find((t) => t.fdi === 21)!)?.id).toBe("natural-soft");

    const mirrored = applySingleToothCollection(base, 11, crisp, undefined, true);
    expect(toothCollectionOf(mirrored.teeth.find((t) => t.fdi === 11)!)?.id).toBe("dominant-crisp");
    expect(toothCollectionOf(mirrored.teeth.find((t) => t.fdi === 21)!)?.id).toBe("dominant-crisp");

    const before11 = mirrored.teeth.find((t) => t.fdi === 11)!;
    const beforeFrame = toothFrame(before11.outline);
    const morphed = morphSingleTooth(
      mirrored,
      11,
      { lengthFactor: 1.08, widthFactor: 0.94, incisalRoundness: 0.82, distalEmbrasure: 0.76, cervicalFullness: 0.35 },
      undefined,
      true,
    );
    const after11 = morphed.teeth.find((t) => t.fdi === 11)!;
    const after21 = morphed.teeth.find((t) => t.fdi === 21)!;
    const afterFrame = toothFrame(after11.outline);
    expect(afterFrame.length).toBeGreaterThan(beforeFrame.length * 1.05);
    expect(afterFrame.width).toBeLessThan(beforeFrame.width * 0.97);
    expect(readToothMorph(after11)?.parameters.incisalRoundness).toBeCloseTo(0.82, 4);
    expect(readToothMorph(after21)?.parameters.incisalRoundness).toBeCloseTo(0.82, 4);
    expect(readToothMorph(after11)?.parameters.distalEmbrasure).toBeCloseTo(0.76, 4);

    // Whole-arch morphing updates width, length, and edges across designed teeth while sparing kept teeth
    const withKept = {
      ...morphed,
      teeth: morphed.teeth.map((t) => (t.fdi === 13 ? { ...t, state: "kept" as const } : t)),
    };
    const kept13Before = withKept.teeth.find((t) => t.fdi === 13)!.outline;
    const archMorphed = morphArch(withKept, { widthFactor: 1.05, incisalRoundness: 0.16 });
    expect(archMorphed.teeth.find((t) => t.fdi === 13)!.outline).toEqual(kept13Before);
    expect(readToothMorph(archMorphed.teeth.find((t) => t.fdi === 12)!)?.parameters.incisalRoundness).toBeCloseTo(0.16, 4);
  });
});

describe("the line angles' controls on a crown's surface", () => {
  it("are read from a crown's record, absent from an older one, and keep the older fields' places", async () => {
    const { readSurfaceCharacter, SURFACE_FIELDS } = await import("./collections");
    // The edit mask records fields by place: the new ones come last.
    expect(SURFACE_FIELDS.slice(0, 9)).toEqual([
      "lobeRelief", "microTexture", "translucency", "gloss", "translucencyZone", "lineAngleWidth", "cervicalChroma", "veneer", "highlightStrength",
    ]);
    expect(SURFACE_FIELDS.slice(9, 11)).toEqual(["lineAngleTaper", "lineAngleSharpness"]);
    const older = readSurfaceCharacter({ lobeRelief: 0.3, lineAngleWidth: 0.4 });
    expect(older.lineAngleTaper).toBeUndefined();
    expect(older.lineAngleSharpness).toBeUndefined();
    const set = readSurfaceCharacter({ lineAngleTaper: -3, lineAngleSharpness: 1.4 });
    expect(set.lineAngleTaper).toBe(-1);
    expect(set.lineAngleSharpness).toBe(1);
  });

  it("are set on the row and on one tooth, and marked as the hand's", () => {
    const plan = proposeDemoPlan({ name: "demo.png", url: "blob:test", widthPx: 1000, heightPx: 800 });
    const one = applyArchSurface(plan, { lineAngleTaper: 0.9, lineAngleSharpness: 0.2 }, 11);
    const t11 = one.teeth.find((t) => t.fdi === 11)!, t21 = one.teeth.find((t) => t.fdi === 21)!;
    expect(t11.form!.params.lineAngleTaper).toBe(0.9);
    expect(t11.form!.params.lineAngleSharpness).toBe(0.2);
    expect(t21.form?.params.lineAngleTaper).toBeUndefined();
    expect((t11.form!.params["surface.edits"]! >> 9) & 3).toBe(3);
  });
});

describe("the colour of the thirds and the incisal optics on a crown's surface", () => {
  it("come after every older field (the edit mask records fields by place), within the mask's 31 bits", async () => {
    const { SURFACE_FIELDS } = await import("./collections");
    expect(SURFACE_FIELDS.slice(11)).toEqual([
      "cervicalLightness", "cervicalHue", "incisalLightness", "incisalChroma", "incisalHue",
      "opalescenceType", "opalescence", "halo", "haloSpikes", "wornRim",
      "intensive", "intensiveShape", "intensiveSize", "cracks", "crackTint", "mamelonTint", "characterSeed",
    ]);
    expect(SURFACE_FIELDS.length).toBeLessThanOrEqual(31);
    expect(new Set(SURFACE_FIELDS).size).toBe(SURFACE_FIELDS.length);
  });

  it("are absent from an older record, which draws with the defaults; set, they are held to their ranges and kinds to whole values", async () => {
    const { readSurfaceCharacter } = await import("./collections");
    const { OPTICS_DEFAULTS, OPTICS_RANGES, opticsOf } = await import("./optics");
    const older = readSurfaceCharacter({ lobeRelief: 0.3, cervicalChroma: 0.6 });
    for (const key of Object.keys(OPTICS_DEFAULTS)) expect(older[key as keyof typeof older], key).toBeUndefined();
    expect(opticsOf(older)).toEqual(OPTICS_DEFAULTS);
    const set = readSurfaceCharacter({ opalescenceType: 4.6, cracks: 7, halo: 1.4, cervicalHue: -40, mamelonTint: -0.3, intensiveShape: 1.2 });
    expect(set.opalescenceType).toBe(5);
    expect(set.cracks).toBe(OPTICS_RANGES.cracks[1]);
    expect(set.halo).toBe(1);
    expect(set.cervicalHue).toBe(OPTICS_RANGES.cervicalHue[0]);
    expect(set.mamelonTint).toBe(-0.3);
    expect(set.intensiveShape).toBe(1);
    // Defaults within their ranges; the characterisations off (less is more), three mamelons as before.
    for (const [key, value] of Object.entries(OPTICS_DEFAULTS)) {
      const [lo, hi] = OPTICS_RANGES[key as keyof typeof OPTICS_RANGES];
      expect(value, key).toBeGreaterThanOrEqual(lo);
      expect(value, key).toBeLessThanOrEqual(hi);
    }
    expect(OPTICS_DEFAULTS.intensive).toBe(0);
    expect(OPTICS_DEFAULTS.cracks).toBe(0);
    expect(OPTICS_DEFAULTS.mamelonTint).toBe(0);
    expect(OPTICS_DEFAULTS.opalescenceType).toBe(1);
    // The opalescent zone has three forms, kept under the numbers the five types before them had: a record of the split
    // or many mamelons (2, 3) reads as the lobes', the nearest by look; a straight band and the sides as they were; any
    // other number as the nearest form, none as the lobes'.
    const opal = (v: number) => readSurfaceCharacter({ opalescenceType: v }).opalescenceType;
    expect([1, 2, 3, 4, 5].map(opal)).toEqual([1, 1, 1, 4, 5]);
    expect([-3, 0, 1.4, 2.6, 3.5, 3.6, 4.4, 7, 99].map(opal)).toEqual([1, 1, 1, 1, 4, 4, 4, 5, 5]);
    expect(opticsOf({ opalescenceType: 2 }).opalescenceType).toBe(1);
    expect(opticsOf({ opalescenceType: 3 }).opalescenceType).toBe(1);
    expect(opticsOf({}).opalescenceType).toBe(1);
    expect(opticsOf({ opalescenceType: Number.NaN }).opalescenceType).toBe(1);
    // The pattern of the characterisations: the tooth's own unless varied, a whole number.
    expect(OPTICS_DEFAULTS.characterSeed).toBe(0);
    expect(readSurfaceCharacter({ characterSeed: 3.4, cracks: 4 })).toMatchObject({ characterSeed: 3, cracks: 4 });
  });

  it("are set on one tooth and marked as the hand's, each in its own bit", () => {
    const plan = proposeDemoPlan({ name: "demo.png", url: "blob:test", widthPx: 1000, heightPx: 800 });
    const one = applyArchSurface(plan, { opalescenceType: 4, halo: 0.7, mamelonTint: -1 }, 21);
    const t21 = one.teeth.find((t) => t.fdi === 21)!, t11 = one.teeth.find((t) => t.fdi === 11)!;
    expect(t21.form!.params.opalescenceType).toBe(4);
    expect(t11.form?.params.opalescenceType).toBeUndefined();
    const mask = t21.form!.params["surface.edits"]!;
    for (const [bit, set] of [[16, 1], [18, 1], [26, 1], [17, 0], [11, 0]] as const) expect((mask >> bit) & 1, String(bit)).toBe(set);
    // Another pattern ("Vary") is the hand's too.
    const varied = applyArchSurface(one, { characterSeed: 2 }, 21);
    expect((varied.teeth.find((t) => t.fdi === 21)!.form!.params["surface.edits"]! >> 27) & 1).toBe(1);
  });
});
