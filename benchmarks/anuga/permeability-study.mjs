import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { WGS84_LOCAL_FRAME_ID } from "../../src/geodesy.js";
import { STUDY, createSyntheticDrains, createSyntheticGrid } from "../../src/model.js";
import { buildPilotSolverCase } from "../../src/pilot-solver-cases.js";
import { canonicalJson, createRunManifest } from "../../src/scenario.js";
import { computeGridFingerprint } from "../../src/solver-cases.js";
import { MAX_SOLVER_RESULT_BYTES, parseVerifiedSolverPayload } from "../../src/solver-results.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const ID = "synthetic-permeability-experiment";
const VERSION = 1;
const EVENT = Object.freeze({ rainfallMm: 10, durationHours: 0.25, rainfallPattern: "uniform" });
const SOURCE_RATE_MM_HR = 1.8;
const PROPOSED_RATE_MM_HR = 12;
const SOURCE_CLASS = "synthetic impervious";
const PROPOSED_CLASS = "synthetic-high-infiltration-v1";
const CLASSIFICATION = "synthetic-experiment";
const CASE_LIMIT = 128 * 1024;
const REPORT_LIMIT = 1024 * 1024;
const REFINEMENT = 2;
const PINNED_RUNTIME = Object.freeze({ pythonVersion: "3.12.14", numpyVersion: "2.5.5" });
const VOLUME_TOLERANCE_M3 = 0.001;
const OPERATOR_TOLERANCE_M3 = 0.000001;
const PATCH_KEYS = ["eastM", "northM", "southM", "westM"];

export const DEFAULT_PERMEABILITY_PATCH = Object.freeze({ westM: -8, southM: -32, eastM: 8, northM: -16 });

const digest = (bytes) => "sha256:" + createHash("sha256").update(bytes).digest("hex");
const json = (value) => JSON.stringify(value, null, 2) + "\n";

function requireEvidence(condition, message) {
  if (!condition) throw new Error(message);
}

function freeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

function readPatch(source) {
  requireEvidence(source && Object.getPrototypeOf(source) === Object.prototype, "Use a plain synthetic patch rectangle.");
  const fields = Object.getOwnPropertyDescriptors(source);
  requireEvidence(Reflect.ownKeys(fields).length === PATCH_KEYS.length && PATCH_KEYS.every((key) =>
    Object.hasOwn(fields, key) && Object.hasOwn(fields[key], "value") && Number.isFinite(fields[key].value)),
  "Patch requires four finite ENU boundaries.");
  const patch = Object.fromEntries(PATCH_KEYS.map((key) => [key, fields[key].value]));
  const { cellSizeM, extentM } = STUDY;
  const edgeM = extentM / 2;
  requireEvidence(Object.values(patch).every((value) =>
    Math.abs(value) <= edgeM && Number.isInteger((value + edgeM) / cellSizeM)),
  "Patch boundaries must lie on the modeled eight-metre cell lattice.");
  requireEvidence(patch.eastM - patch.westM === 2 * cellSizeM && patch.northM - patch.southM === 2 * cellSizeM,
    "Use one patch covering exactly two by two model cells.");
  return patch;
}

export async function buildPermeabilityExperiment(rectangle = DEFAULT_PERMEABILITY_PATCH) {
  const patch = readPatch(rectangle);
  const originalCells = createSyntheticGrid();
  const selected = originalCells.flatMap((cell, cellIndex) =>
    cell.x >= patch.westM && cell.x < patch.eastM && cell.y >= patch.southM && cell.y < patch.northM
      ? [{ ...cell, cellIndex }] : []);
  requireEvidence(selected.length === 4 && selected.every(({ infiltrationMmHr, landCover }) =>
    infiltrationMmHr === SOURCE_RATE_MM_HR && landCover === SOURCE_CLASS),
  "The patch must cover four cells of the declared original synthetic infiltration class.");
  const indices = new Set(selected.map(({ cellIndex }) => cellIndex));
  const proposalCells = originalCells.map((cell, index) =>
    indices.has(index) ? { ...cell, infiltrationMmHr: PROPOSED_RATE_MM_HR } : cell);

  const manifest = await createRunManifest({ ...EVENT, scenarioName: "Bounded synthetic infiltration experiment", drains: createSyntheticDrains(false) });
  const originalPilot = await buildPilotSolverCase({ manifest, cells: originalCells });
  const makeOfflineCase = async (name, cells, parentCaseId = null) => {
    const gridFingerprint = await computeGridFingerprint(cells);
    const input = await buildPilotSolverCase({
      manifest: {
        ...manifest,
        inputs: {
          ...manifest.inputs,
          grid: {
            ...manifest.inputs.grid,
            offline_experiment: { id: ID, version: VERSION, gridFingerprint },
          },
        },
      },
      cells, caseId: `permeability-v${VERSION}-${name}`, title: `Offline synthetic infiltration · ${name}`, parentCaseId,
    });
    return {
      ...input,
      provenance: {
        status: CLASSIFICATION,
        generator: "benchmarks/anuga/permeability-study.mjs",
        note: "Bounded infiltration capacity experiment for a synthetic pilot grid. Offline ANUGA only.",
      },
    };
  };
  const original = await makeOfflineCase("original", originalCells);
  const proposal = await makeOfflineCase("proposal", proposalCells, original.caseId);
  requireEvidence(new Set([originalPilot.solverCaseKey, original.solverCaseKey, proposal.solverCaseKey]).size === 3
    && original.grid.gridFingerprint !== proposal.grid.gridFingerprint,
  "The experimental cases need distinct, grid-bound physical identities.");

  return freeze({
    format: ID, version: VERSION, classification: CLASSIFICATION,
    originalPilot: { solverCaseKey: originalPilot.solverCaseKey, gridFingerprint: originalPilot.grid.gridFingerprint },
    intervention: {
      position: patch, horizontalFrame: WGS84_LOCAL_FRAME_ID, horizontalUnits: "m",
      verticalDatum: original.grid.verticalDatum,
      cells: selected.map(({ cellIndex, row, col }) => ({ cellIndex, row, column: col })),
      areaM2: selected.length * STUDY.cellSizeM ** 2,
      originalClass: SOURCE_CLASS, proposedClass: PROPOSED_CLASS,
      originalInfiltrationMmHr: SOURCE_RATE_MM_HR, proposedInfiltrationMmHr: PROPOSED_RATE_MM_HR,
    },
    basis: {
      ...EVENT, solver: "ANUGA 4.2.0 DE0", refinement: REFINEMENT,
      runtime: PINNED_RUNTIME,
      volumeToleranceM3: VOLUME_TOLERANCE_M3, operatorToleranceM3: OPERATOR_TOLERANCE_M3,
    },
    cases: { original, proposal },
  });
}

async function bytes(path, limit) {
  const stat = await lstat(path);
  requireEvidence(stat.isFile() && stat.size > 0 && stat.size <= limit, "Invalid artifact size for " + path);
  const contents = await readFile(path);
  requireEvidence(contents.length === stat.size, "Artifact size changed during read: " + path);
  return contents;
}

async function prepare(directory) {
  const experiment = await buildPermeabilityExperiment();
  const { cases, ...manifest } = experiment;
  await mkdir(directory, { recursive: true });
  await Promise.all([
    writeFile(join(directory, "experiment.json"), json(manifest), { flag: "wx" }),
    ...Object.entries(cases).map(([name, value]) => writeFile(join(directory, name + "-case.json"), json(value), { flag: "wx" })),
  ]);
}

const VERIFY = [
  "import json, sys",
  "from services.solver.jobs import verify_result",
  "case_bytes, result_bytes = sys.stdin.buffer.read().split(bytes(1), 1)",
  "verify_result(result_bytes, json.loads(case_bytes), case_bytes)",
].join("\n");

async function verifiedInput(directory, name, expected) {
  const caseBytes = await bytes(join(directory, name + "-case.json"), CASE_LIMIT);
  requireEvidence(caseBytes.equals(Buffer.from(json(expected))),
    "Archived input differs from the resolved " + name + " case.");
  return { name, expected, caseBytes };
}

async function checkedExperiment(directory) {
  const { cases, ...experiment } = await buildPermeabilityExperiment();
  const archived = await bytes(join(directory, "experiment.json"), CASE_LIMIT);
  requireEvidence(archived.equals(Buffer.from(json(experiment))), "Archived experiment does not resolve to the registered inputs.");
  const inputs = await Promise.all(Object.entries(cases).map(([name, expected]) => verifiedInput(directory, name, expected)));
  return { experiment, inputs };
}

async function revalidate(directory, { name, expected, caseBytes }, patch) {
  const [resultBytes, reportBytes] = await Promise.all([
    bytes(join(directory, name + "-result.json"), MAX_SOLVER_RESULT_BYTES),
    bytes(join(directory, name + "-report.json"), REPORT_LIMIT),
  ]);
  const verified = spawnSync(process.env.ANUGA_PYTHON || "python3", ["-B", "-c", VERIFY], {
    cwd: ROOT, input: Buffer.concat([caseBytes, Buffer.from([0]), resultBytes]), timeout: 20_000, maxBuffer: CASE_LIMIT,
  });
  requireEvidence(!verified.error && verified.status === 0, "Independent result verification failed for " + name + ". "
    + (verified.error?.message ?? verified.stderr?.toString().trim() ?? ""));
  const resultSha256 = digest(resultBytes);
  const payload = await parseVerifiedSolverPayload(resultBytes, {
    caseId: expected.caseId, solverCaseKey: expected.solverCaseKey, bytes: resultBytes.length, sha256: resultSha256,
  });
  const report = JSON.parse(reportBytes);
  const caseSha256 = digest(caseBytes);
  requireEvidence(report.passed === true && report.caseId === expected.caseId && report.caseFileSha256 === caseSha256
    && report.solverCaseKey === expected.solverCaseKey && report.refinement === REFINEMENT
    && Object.entries(payload.solver).every(([key, value]) => report[key] === value)
    && Number.isFinite(report.wallClockSeconds) && report.wallClockSeconds > 0
    && canonicalJson(report.ledger) === canonicalJson(payload.accounting.ledger)
    && canonicalJson(report.checks) === canonicalJson(payload.checks)
    && canonicalJson(report.lakeAtRest) === canonicalJson(payload.lakeAtRest),
  "Runner report does not match the independently verified raw result.");
  requireEvidence(Object.entries(PINNED_RUNTIME).every(([key, value]) => payload.solver[key] === value),
    "The result does not identify the pinned numerical runtime.");

  const final = payload.accounting.ledger.at(-1);
  const frame = payload.frames.at(-1);
  const scale = payload.encoding.waterDepthM.scale;
  return {
    caseId: expected.caseId, solverCaseKey: expected.solverCaseKey, gridFingerprint: expected.grid.gridFingerprint,
    caseSha256, resultSha256, reportSha256: digest(reportBytes),
    solver: payload.solver, seconds: report.wallClockSeconds,
    checks: payload.checks, lakeAtRest: payload.lakeAtRest,
    outputFrameTimesSeconds: payload.frames.map(({ timeSeconds }) => timeSeconds),
    maximumLedgerResidualM3: Math.max(...payload.accounting.ledger.map(({ residualM3 }) => Math.abs(residualM3))),
    proposalClass: payload.accounting.infiltrationClasses.find(({ rateMmHr }) => rateMmHr === PROPOSED_RATE_MM_HR) ?? null,
    metrics: {
      rainfallAppliedM3: final.rainfallAppliedM3, storedM3: final.storageM3,
      infiltrationM3: final.infiltrationM3, inletCaptureM3: final.inletCaptureM3,
      netBoundaryInflowM3: final.boundaryNetInflowM3, residualM3: final.residualM3,
      meanPatchDepthM: patch.cells.reduce((sum, { cellIndex }) => sum + frame.waterDepthM[cellIndex], 0) * scale / patch.cells.length,
    },
  };
}

async function compare(directory) {
  const { experiment, inputs } = await checkedExperiment(directory);
  const [original, proposal] = await Promise.all(inputs.map((input) => revalidate(directory, input, experiment.intervention)));

  const capacityM3 = PROPOSED_RATE_MM_HR / 1000 * experiment.intervention.areaM2 * EVENT.durationHours;
  const { proposalClass } = proposal;
  requireEvidence(!original.proposalClass && proposalClass?.areaM2 === experiment.intervention.areaM2
    && proposalClass.infiltratedM3 > 0 && proposalClass.infiltratedM3 <= capacityM3 + OPERATOR_TOLERANCE_M3,
  "The new class operator does not match its isolated patch area and capacity.");

  const delta = Object.fromEntries(Object.keys(original.metrics).map((key) => [key, proposal.metrics[key] - original.metrics[key]]));
  requireEvidence(Math.abs(delta.rainfallAppliedM3) <= VOLUME_TOLERANCE_M3,
    "Paired cases received different rainfall volume.");
  const closureDifferenceM3 = delta.storedM3
    - (delta.rainfallAppliedM3 - delta.infiltrationM3 - delta.inletCaptureM3 + delta.netBoundaryInflowM3 + delta.residualM3);
  requireEvidence(Math.abs(closureDifferenceM3) <= VOLUME_TOLERANCE_M3, "The paired water budget does not reconcile.");
  const evidence = {
    ...experiment, original, proposal, delta, closureDifferenceM3,
    proposedPatchNominalCapacityM3: capacityM3,
    source: "pinned-offline-anuga",
    limitations: "Short synthetic storm and one fixed mesh. Results characterize the stated constant-rate infiltration experiment. Physical permeability, field performance and mesh convergence are outside this experiment.",
  };
  await writeFile(join(directory, "permeability-comparison.json"), json(evidence), { flag: "wx" });
  process.stdout.write(json(evidence));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [command, directory, ...extra] = process.argv.slice(2);
  const operations = { prepare, "check-inputs": checkedExperiment, compare };
  if (!directory || extra.length || !Object.hasOwn(operations, command)) {
    throw new Error("Use prepare DIRECTORY, check-inputs DIRECTORY, or compare DIRECTORY.");
  }
  await operations[command](resolve(directory));
}
