import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/**
 * Where a browser test leaves its pictures: under `test-results/evidence/`, or `evidence/` with `SMILE_EVIDENCE=1`
 * (pictures for a handoff, `AGENTS.md`). Neither folder is kept in the repository.
 */
export function evidenceDir(lane: string): string {
  const dir = path.join(ROOT, process.env.SMILE_EVIDENCE ? "evidence" : "test-results/evidence", lane);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
