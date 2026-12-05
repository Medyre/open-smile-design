import { expect, it } from "vitest";
import { traceGingivalMargin } from "./gingivalMargin";
import { sampleRetractedGingiva } from "./retractedObservations";

const width = 120, height = 120;
const marginY = (x: number) => 30 + ((x - 59) / 17) ** 2;
const span = { left: 24, right: 96, neck: { x: 59, y: 30 }, crownHeight: 70, upper: true };

function photo({ mirror = false, tissue = true } = {}) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const relative = (mirror ? height - 1 - y : y) - Math.floor(marginY(x));
    const color = relative >= 14 && relative <= 18 ? [94, 89, 81]
      : relative === -1 ? [105, 72, 71]
      : relative < 0 && tissue ? [166, 106, 103] : [205, 192, 170];
    rgba.set([...color, 255], (y * width + x) * 4);
  }
  return rgba;
}

it("traces a scalloped tissue boundary and its narrow shadow on both arches", () => {
  for (const upper of [true, false]) {
    const y = (value: number) => upper ? value : height - 1 - value;
    const trace = traceGingivalMargin(photo({ mirror: !upper }), width, height, { ...span, upper, neck: { x: 59, y: y(30) } });
    expect(trace.length).toBeGreaterThan(12);
    for (const point of trace) expect(Math.abs(point.margin.y - y(marginY(point.margin.x)))).toBeLessThan(3);
    expect(trace.filter((point) => point.shadow).length).toBeGreaterThan(trace.length / 2);
  }
});

it("rejects dark enamel lines with no sustained gingival colour transition", () => {
  expect(traceGingivalMargin(photo({ tissue: false }), width, height, span)).toEqual([]);
});

it("follows the gingiva above a sharp restoration rim despite a deeper enamel-band seed", () => {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const depth = y - Math.round(marginY(x));
    let rgb = [204, 190, 169];
    if (depth < 0) rgb = [181, 100, 92];
    if (depth >= -13 && depth <= -8 && x > 48 && x < 70) rgb = [217, 190, 184];
    if (depth >= 0 && depth <= 11) rgb = [189, 154, 122];
    if (depth >= 12 && depth <= 16) rgb = [144, 83, 55];
    rgba.set([...rgb, 255], (y * width + x) * 4);
  }
  const trace = traceGingivalMargin(rgba, width, height, { ...span, neck: { x: 59, y: 46 } });
  expect(trace.length).toBeGreaterThan(15);
  for (const point of trace) expect(Math.abs(point.margin.y - marginY(point.margin.x))).toBeLessThan(3);
});

it("samples the attached gingiva rather than the dark sulcus or enamel", () => {
  const rgba = photo();
  const prefix = "observed-retracted-fdi-11-";
  const marks = Array.from({ length: 19 }, (_, i) => {
    const x = 32 + i * 3;
    return { id: prefix + "gingival-margin-" + i, point: { x, y: Math.round(marginY(x)) }, origin: "detected" as const };
  });
  marks.push({ id: prefix + "cervical", point: { x: 59, y: 30 }, origin: "detected" });
  marks.push({ id: prefix + "incisal", point: { x: 59, y: 91 }, origin: "detected" });
  const sample = sampleRetractedGingiva(rgba, width, height, marks);
  expect(sample?.gingiva).toEqual([166 / 255, 106 / 255, 103 / 255]);
  expect(sample?.enamel).toEqual([205 / 255, 192 / 255, 170 / 255]);
  expect(sampleRetractedGingiva(rgba, width, height, [])).toBeUndefined();
});
