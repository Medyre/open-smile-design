import { measureCrownFrame } from "./rowBands.mjs";

const natural = (tooth) => /^natural-crown-\d{2}$/.test(tooth.form?.id ?? "");

export async function measureLibraries(page, initial, readGeometry) {
  const teeth = Object.entries(initial.teeth ?? {});
  const eyes = initial.lines?.interpupillary?.points;
  const result = { natural: teeth.length === 10 && teeth.every(([, tooth]) => natural(tooth)),
    credit: false, switches: 0, comparisons: 0, positionMm: 0, widthMm: 0, lengthMm: 0 };
  if (!result.natural || eyes?.length !== 2) return result;
  const mm = 63 / Math.hypot(eyes[1].x - eyes[0].x, eyes[1].y - eyes[0].y);
  await page.getByRole("button", { name: "Crown library", exact: true }).click();
  const library = page.getByRole("dialog", { name: "Crown library" });
  result.credit = await library.getByText(/University of Dundee.*CC BY 4\.0/).isVisible();
  try {
    for (const target of [/Dominant Crisp/, /^Natural 1\s+Default/]) {
      await library.getByRole("button", { name: target }).click();
      const wantNatural = result.switches === 1;
      const deadline = Date.now() + 5000;
      let changed;
      while (Date.now() < deadline) {
        const geom = await readGeometry();
        if (geom && teeth.every(([id]) => {
          const tooth = geom.teeth[id];
          return tooth?.form && (wantNatural ? natural(tooth) : tooth.form.params.collection === 1);
        })) {
          changed = geom;
          break;
        }
        await page.waitForTimeout(50);
      }
      if (!changed) break;
      result.switches++;
      for (const [id, tooth] of teeth) {
        const a = measureCrownFrame(tooth.points), b = measureCrownFrame(changed.teeth[id].points);
        result.positionMm = Math.max(result.positionMm, mm * Math.hypot(a.center.x - b.center.x, a.center.y - b.center.y));
        result.widthMm = Math.max(result.widthMm, mm * Math.abs(a.width - b.width));
        result.lengthMm = Math.max(result.lengthMm, mm * Math.abs(a.length - b.length));
        result.comparisons++;
      }
    }
  } finally {
    await library.getByRole("button", { name: "Done", exact: true }).click();
  }
  return result;
}

export function summarizeLibraries(rows) {
  return {
    photos: rows.length,
    naturalDefault: rows.filter((r) => r.natural).length,
    creditVisible: rows.filter((r) => r.credit).length,
    comparisons: rows.reduce((n, r) => n + r.comparisons, 0),
    allTeethWithinTolerance: rows.filter((r) => r.switches === 2 && r.comparisons === 20 &&
      Math.max(r.positionMm, r.widthMm, r.lengthMm) <= 0.1).length,
    maxPositionMm: Math.max(...rows.map((r) => r.positionMm)),
    maxWidthMm: Math.max(...rows.map((r) => r.widthMm)),
    maxLengthMm: Math.max(...rows.map((r) => r.lengthMm)),
  };
}
