#!/usr/bin/env node
// Export the browser's synthetic pilot inputs as solver-neutral case files.
//   node scripts/export-pilot-solver-cases.mjs           write benchmarks/anuga/pilot-cases/*.json
//   node scripts/export-pilot-solver-cases.mjs --check   fail if committed cases differ
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildPilotSolverCases } from "../src/pilot-solver-cases.js";
import { jsonEqualWithin } from "../src/solver-cases.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outputDir = join(root, "benchmarks", "anuga", "pilot-cases");
const check = process.argv.includes("--check");

const cases = await buildPilotSolverCases();
let stale = 0;
if (!check) await mkdir(outputDir, { recursive: true });
for (const solverCase of cases) {
  const path = join(outputDir, solverCase.caseId + ".json");
  const text = JSON.stringify(solverCase, null, 1) + "\n";
  if (check) {
    let existing = null;
    try { existing = await readFile(path, "utf8"); } catch { existing = null; }
    // The committed bytes stay authoritative (results pin their SHA-256); a last-bit engine
    // difference in the synthetic grid is not a stale case.
    if (existing !== text && !(existing !== null && jsonEqualWithin(JSON.parse(existing), JSON.parse(text)))) {
      stale += 1;
      console.error(`stale or missing: ${path}`);
    }
  } else {
    await writeFile(path, text);
    console.log(`${solverCase.caseId}  ${solverCase.solverCaseKey}`);
  }
}
if (stale) {
  console.error(`${stale} case file(s) differ from the current browser model. Re-run without --check.`);
  process.exit(1);
}
if (check) console.log(`${cases.length} committed solver cases match the browser model.`);
