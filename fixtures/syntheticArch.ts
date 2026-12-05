/** Synthetic crowns in a translated source coordinate system, with no scan data. */
export function syntheticArch(): string {
  const segments = 20;
  const rings = 12;
  const teeth = 10;
  const lines: string[] = [];
  let first = 1;
  for (let tooth = 0; tooth < teeth; tooth++) {
    const angle = -1.17 + (2.34 * tooth) / (teeth - 1);
    const center = {
      x: 120 + 24 * Math.sin(angle),
      y: -70 + 22 * Math.cos(angle),
      z: 910,
    };
    lines.push(`v ${center.x} ${center.y} ${center.z + 5}`);
    for (let row = 1; row < rings; row++) {
      const polar = (Math.PI * row) / rings;
      for (let column = 0; column < segments; column++) {
        const azimuth = (2 * Math.PI * column) / segments;
        const u = 3.2 * Math.pow(Math.sin(polar), 0.72) * Math.cos(azimuth);
        const v = 3.9 * Math.pow(Math.sin(polar), 0.72) * Math.sin(azimuth);
        const z = 5 * Math.cos(polar) + 0.4 * Math.cos(2 * azimuth) * Math.sin(polar);
        const x = center.x + Math.cos(angle) * u + Math.sin(angle) * v;
        const y = center.y - Math.sin(angle) * u + Math.cos(angle) * v;
        lines.push(`v ${x} ${y} ${center.z + z}`);
      }
    }
    const bottom = first + (rings - 1) * segments + 1;
    lines.push(`v ${center.x} ${center.y} ${center.z - 5}`);
    for (let column = 0; column < segments; column++) {
      const next = (column + 1) % segments;
      lines.push(`f ${first} ${first + 1 + column} ${first + 1 + next}`);
      for (let row = 0; row < rings - 2; row++) {
        const offset = first + 1 + row * segments;
        lines.push(`f ${offset + column} ${offset + column + segments} ${offset + next + segments}`);
        lines.push(`f ${offset + column} ${offset + next + segments} ${offset + next}`);
      }
      lines.push(`f ${bottom} ${bottom - segments + next} ${bottom - segments + column}`);
    }
    first = bottom + 1;
  }
  return lines.join("\n");
}
