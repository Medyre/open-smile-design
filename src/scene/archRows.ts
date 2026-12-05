import { CROWN_FDIS } from "../teeth/parameters";
import type { ToothDesign } from "../core/view";

export function contiguousCrownRows(teeth: readonly ToothDesign[]): ToothDesign[][] {
  const teethByFdi = new Map(teeth.map((tooth) => [tooth.fdi, tooth]));
  const rows: ToothDesign[][] = [];
  let row: ToothDesign[] = [];
  for (const fdi of CROWN_FDIS) {
    const tooth = teethByFdi.get(fdi);
    if (!tooth || fdi === 47) {
      if (row.length) rows.push(row);
      row = [];
    }
    if (tooth) row.push(tooth);
  }
  if (row.length) rows.push(row);
  return rows;
}
