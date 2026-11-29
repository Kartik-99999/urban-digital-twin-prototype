#!/usr/bin/env node
// Fingerprint precomputed solver results and write their browser catalogue.
//   node scripts/build-solver-catalog.mjs          write data/solver-results/anuga-pilot/catalog.json
//   node scripts/build-solver-catalog.mjs --check  fail if the catalogue is stale or a result is inconsistent
import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const resultDir = join(root, "data", "solver-results", "anuga-pilot");
const caseDir = join(root, "benchmarks", "anuga", "pilot-cases");
const catalogPath = join(resultDir, "catalog.json");
const check = process.argv.includes("--check");

const sha256 = (bytes) => "sha256:" + createHash("sha256").update(bytes).digest("hex");
const files = (await readdir(resultDir)).filter((name) => name.endsWith(".json") && name !== "catalog.json").sort();
const entries = [];
const problems = [];
for (const file of files) {
  const bytes = await readFile(join(resultDir, file));
  const payload = JSON.parse(bytes.toString("utf8"));
  const caseBytes = await readFile(join(caseDir, payload.caseId + ".json"));
  const solverCase = JSON.parse(caseBytes.toString("utf8"));
  if (file !== payload.caseId + ".json") problems.push(`${file}: file name does not match caseId ${payload.caseId}`);
  if (payload.caseFileSha256 !== sha256(caseBytes)) problems.push(`${file}: computed from a different case file than the committed one`);
  if (payload.solverCaseKey !== solverCase.solverCaseKey) problems.push(`${file}: solver case key differs from its case`);
  if (payload.gridFingerprint !== solverCase.grid.gridFingerprint) problems.push(`${file}: grid fingerprint differs from its case`);
  if (payload.passed !== true) problems.push(`${file}: solver checks did not pass`);
  const last = payload.accounting.ledger[payload.accounting.ledger.length - 1];
  entries.push({
    caseId: payload.caseId,
    title: solverCase.title,
    parentCaseId: solverCase.parentCaseId,
    solverCaseKey: payload.solverCaseKey,
    file,
    bytes: bytes.byteLength,
    sha256: sha256(bytes),
    solver: payload.solver,
    passed: payload.passed,
    checks: payload.checks,
    lakeAtRestPassed: payload.lakeAtRest?.passed === true,
    finalStorageM3: last.storageM3,
    inletCaptureM3: last.inletCaptureM3,
  });
}
const catalog = {
  format: "urban-external-solver-catalog",
  version: 1,
  description: "Precomputed ANUGA 2D surface results for browser scenarios whose physical inputs match exactly. All inputs are synthetic.",
  producedBy: "benchmarks/anuga/pilot_surface.py --refinement 2",
  refinementReport: "benchmarks/reports/anuga-pilot-refinement-2026-11-29.json",
  entries,
};
const text = JSON.stringify(catalog, null, 1) + "\n";
if (problems.length) {
  for (const problem of problems) console.error(problem);
  process.exit(1);
}
if (check) {
  let existing = null;
  try { existing = await readFile(catalogPath, "utf8"); } catch { existing = null; }
  if (existing !== text) {
    console.error("data/solver-results/anuga-pilot/catalog.json is stale; run scripts/build-solver-catalog.mjs");
    process.exit(1);
  }
  console.log(`${entries.length} catalogued solver results are consistent with their committed cases.`);
} else {
  await writeFile(catalogPath, text);
  console.log(`wrote ${entries.length} entries to ${catalogPath}`);
}
