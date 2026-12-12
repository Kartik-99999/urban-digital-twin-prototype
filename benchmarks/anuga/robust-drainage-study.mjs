import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  buildDrainageAlternative, drainageParetoFrontier, DRAINAGE_OBJECTIVES, DRAINAGE_OPTIONS, DRAINAGE_PROBE,
  readCompletedRun,
} from "./evaluate-drainage-options.mjs";
import { canonicalJson } from "../../src/scenario.js";
import { jsonEqualWithin } from "../../src/solver-cases.js";
import { sampleSimulationFieldAtLocal } from "../../src/simulation-result.js";
import {
  createSolverRenderResult, createSolverRunRecord, MAX_SOLVER_RESULT_BYTES, parseVerifiedSolverPayload,
} from "../../src/solver-results.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const OPTIONS = DRAINAGE_OPTIONS;
const REFINEMENTS = [1, 2, 4];
const OBJECTIVES = DRAINAGE_OBJECTIVES;
const PROBE = DRAINAGE_PROBE;
const LEDGER_TOLERANCE_M3 = 0.001;
const CASE_LIMIT = 128 * 1024;
const REPORT_LIMIT = 1 * 1024 * 1024;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const CASE_COUNT = OPTIONS.length * REFINEMENTS.length;

const digest = (bytes) => "sha256:" + createHash("sha256").update(bytes).digest("hex");
const json = (value) => JSON.stringify(value, null, 2) + "\n";

function requireEvidence(test, message) {
  if (!test) throw new Error(message);
}

function checkCase(option, refinement) {
  requireEvidence(OPTIONS.includes(option) && REFINEMENTS.includes(refinement), "Unknown option or mesh.");
}

async function bytes(path, limit) {
  const status = await lstat(path);
  requireEvidence(status.isFile() && status.size > 0 && status.size <= limit, "Invalid artifact size for " + path);
  const content = await readFile(path);
  requireEvidence(content.length === status.size, "Artifact changed while reading " + path);
  return content;
}

export { bytes as readStudyBytes, CASE_LIMIT as STUDY_CASE_LIMIT, REPORT_LIMIT as STUDY_REPORT_LIMIT };

function checkInput(raw, expected) {
  const { grid: actualGrid, ...actual } = JSON.parse(raw);
  const { grid, ...other } = expected;
  requireEvidence(canonicalJson(actual) === canonicalJson(other) && jsonEqualWithin(actualGrid, grid),
    "The saved case differs from the fixed storm, candidate, or synthetic grid.");
}

function verifyAccounting(inputBytes, resultBytes, refinement) {
  const program = [
    "import sys",
    "from services.solver.case_validation import PilotCaseValidator, json_object",
    "from services.solver.jobs import verify_result",
    "case_bytes, result = sys.stdin.buffer.read().split(bytes(1), 1)",
    "PilotCaseValidator().validate(case_bytes)",
    "# The offline runner uses the validated file's original case ID and inlet order.",
    "case = json_object(case_bytes)",
    "verify_result(result, case, case_bytes, expected_refinement=int(sys.argv[1]))",
  ].join("\n");
  const output = spawnSync(process.env.ANUGA_PYTHON || "python3", ["-c", program, String(refinement)], {
    cwd: ROOT, input: Buffer.concat([inputBytes, Buffer.from([0]), resultBytes]), timeout: 20_000, maxBuffer: 32_768,
  });
  requireEvidence(output.status === 0,
    "Independent solver accounting verification failed. " + (output.error?.message ?? output.stderr?.toString().trim() ?? ""));
}

export async function inspectOfflineDrainageCase(folder, option, refinement, alternative, {
  receipt = null, source = "fresh-pinned-offline",
} = {}) {
  checkCase(option, refinement);
  const { input, cells, browserRecord, intervention } = alternative;
  const [inputBytes, reportBytes, resultBytes] = await Promise.all([
    bytes(join(folder, "case.json"), CASE_LIMIT),
    bytes(join(folder, "report.json"), REPORT_LIMIT),
    bytes(join(folder, "result.json"), MAX_SOLVER_RESULT_BYTES),
  ]);
  checkInput(inputBytes, input);
  verifyAccounting(inputBytes, resultBytes, refinement);
  const report = JSON.parse(reportBytes);
  const entry = {
    caseId: input.caseId, title: input.title, solverCaseKey: input.solverCaseKey,
    bytes: resultBytes.length, sha256: digest(resultBytes),
  };
  const payload = await parseVerifiedSolverPayload(resultBytes, entry);
  const solver = payload.solver;
  requireEvidence(payload.caseFileSha256 === digest(inputBytes) && payload.gridFingerprint === input.grid.gridFingerprint,
    "Result does not match its exact saved input and grid.");
  requireEvidence(solver.solver === "ANUGA" && solver.solverVersion === "4.2.0" && solver.flowAlgorithm === "DE0"
    && solver.refinement === refinement && solver.triangles === 4096 * refinement ** 2,
  "Unexpected runtime or mesh resolution.");
  requireEvidence(report.passed === true && report.caseId === input.caseId && report.caseFileSha256 === payload.caseFileSha256
    && report.solverCaseKey === input.solverCaseKey && report.refinement === refinement
    && canonicalJson(report.ledger) === canonicalJson(payload.accounting.ledger)
    && report.ledger.every(({ residualM3 }) => Math.abs(residualM3) <= LEDGER_TOLERANCE_M3)
    && Number.isFinite(report.wallClockSeconds) && report.wallClockSeconds > 0,
  "Runner ledger, case identity or execution evidence failed verification.");
  const renderResult = await createSolverRenderResult(payload, entry, { cells });
  const record = createSolverRunRecord({ payload, renderResult, browserRecord });
  const lastFrame = renderResult.frames.length - 1;
  const probeDepth = sampleSimulationFieldAtLocal(renderResult, lastFrame, PROBE.eastM, PROBE.northM);
  requireEvidence(lastFrame === 36 && renderResult.frames[lastFrame].timeSeconds === 10_800
    && record.output.metrics.thresholdDepthM === 0.05 && probeDepth.inBounds,
  "The archived result does not have the declared output schedule, threshold or probe.");

  const evidence = {
    option, refinement, intervention, source,
    solver, caseKey: input.solverCaseKey, gridFingerprint: input.grid.gridFingerprint,
    inputSha256: digest(inputBytes), reportSha256: digest(reportBytes), resultSha256: entry.sha256,
    resultBytes: entry.bytes, seconds: report.wallClockSeconds,
    metrics: {
      finalStorageM3: record.output.final.storedVolumeM3,
      finalInundatedAreaM2: record.output.final.affectedAreaM2,
      finalProbeDepthM: probeDepth.waterDepthM,
      finalInletCaptureM3: record.output.metrics.drainedVolumeM3,
      finalResidualM3: record.output.metrics.massBalanceErrorM3,
    },
  };
  if (receipt) requireEvidence(canonicalJson(receipt) === canonicalJson(evidence), "Offline receipt failed independent replay.");
  return evidence;
}

export async function runOfflineDrainageCase(folder, option, refinement, alternative, {
  inputBytes = json(alternative.input), timeoutMs = 48 * 60_000,
} = {}) {
  checkCase(option, refinement);
  checkInput(inputBytes, alternative.input);
  await mkdir(folder, { recursive: true });
  const inputFile = join(folder, "case.json");
  await writeFile(inputFile, inputBytes, { flag: "wx" });
  const runner = spawnSync(process.env.ANUGA_PYTHON || "python3", [
    join(ROOT, "benchmarks/anuga/pilot_surface.py"), inputFile, join(folder, "report.json"),
    "--refinement", String(refinement), "--result", join(folder, "result.json"),
  ], { cwd: ROOT, stdio: "inherit", timeout: timeoutMs });
  requireEvidence(runner.status === 0, "Pinned ANUGA solve did not pass. " + (runner.error?.message ?? ""));
  const evidence = await inspectOfflineDrainageCase(folder, option, refinement, alternative);
  await writeFile(join(folder, "evidence.json"), json(evidence), { flag: "wx" });
  return evidence;
}

async function run(option, refinement, folder) {
  checkCase(option, refinement);
  const evidence = await runOfflineDrainageCase(folder, option, refinement, await buildDrainageAlternative(option));
  process.stdout.write(json(evidence));
}

async function reuse(option, archiveRoot, folder) {
  checkCase(option, 2);
  // This is the full verifier for the original four-option service study.
  const run = await readCompletedRun(archiveRoot, option);
  await mkdir(folder, { recursive: true });
  for (const [name, limit] of [["case.json", CASE_LIMIT], ["worker-case.json", CASE_LIMIT],
    ["result.json", MAX_SOLVER_RESULT_BYTES], ["evidence.json", CASE_LIMIT]]) {
    const data = await bytes(join(archiveRoot, option, name), limit);
    await writeFile(join(folder, name), data, { flag: "wx" });
  }
  await writeFile(join(folder, "reused.json"), json({ source: "verified-prior-r2" }), { flag: "wx" });
  process.stdout.write(json({ option, resultSha256: run.evidence.resultSha256, source: "verified-prior-r2" }));
}

async function recorded(root, option, refinement) {
  const name = "r" + refinement + "-" + option;
  const folder = join(root, name);
  const marker = await lstat(join(folder, "reused.json")).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!marker) {
    const receipt = JSON.parse(await bytes(join(folder, "evidence.json"), CASE_LIMIT));
    return inspectOfflineDrainageCase(folder, option, refinement, await buildDrainageAlternative(option), { receipt });
  }
  requireEvidence(refinement === 2, "Prior service evidence is valid for refinement 2.");
  const complete = await readCompletedRun(root, option, undefined, folder);
  return {
    option, refinement, intervention: complete.intervention, source: "verified-prior-r2",
    solver: complete.solver, caseKey: complete.evidence.caseKey, gridFingerprint: complete.evidence.gridFingerprint,
    inputSha256: complete.evidence.workerCaseSha256, resultSha256: complete.evidence.resultSha256,
    resultBytes: complete.evidence.resultBytes, seconds: complete.evidence.workerSeconds,
    metrics: complete.metrics,
  };
}

async function audit(option, refinement, archiveRoot, folder) {
  checkCase(option, refinement);
  const verified = await recorded(archiveRoot, option, refinement);
  const archive = join(archiveRoot, "r" + refinement + "-" + option);
  const names = verified.source === "verified-prior-r2"
    ? [["worker-case.json", CASE_LIMIT], ["reused.json", CASE_LIMIT]] : [["report.json", REPORT_LIMIT]];
  await mkdir(folder, { recursive: true });
  for (const [name, limit] of [...names, ["case.json", CASE_LIMIT],
    ["evidence.json", CASE_LIMIT], ["result.json", MAX_SOLVER_RESULT_BYTES]]) {
    await writeFile(join(folder, name), await bytes(join(archive, name), limit), { flag: "wx" });
  }
  process.stdout.write(json(verified));
}

/** Report the exact frontiers and observed ranges. A three-mesh spread is descriptive evidence. */
export function analyzeMeshSensitivity(runs) {
  requireEvidence(Array.isArray(runs) && runs.length === CASE_COUNT, "All twelve validated option/mesh pairs are required.");
  for (const run of runs) {
    checkCase(run.option, run.refinement);
    requireEvidence(DIGEST.test(run.caseKey) && DIGEST.test(run.resultSha256) && DIGEST.test(run.gridFingerprint),
      "Every option/mesh pair needs verified identities.");
  }
  requireEvidence(new Set(runs.map(({ resultSha256 }) => resultSha256)).size === CASE_COUNT
      && new Set(runs.map(({ gridFingerprint }) => gridFingerprint)).size === 1,
    "A verified result must belong to one unique option and resolution on the declared grid.");
  for (const version of ["pythonVersion", "numpyVersion"]) {
    requireEvidence(runs.every(({ solver }) => typeof solver?.[version] === "string")
      && new Set(runs.map(({ solver }) => solver[version])).size === 1,
    "Runtime versions differ across the study. " + version);
  }
  const meshes = REFINEMENTS.map((refinement) => {
    const candidates = OPTIONS.map((option) => {
      const matches = runs.filter((entry) => entry.refinement === refinement && entry.option === option);
      requireEvidence(matches.length === 1, "Missing or duplicated option at refinement " + refinement);
      return matches[0];
    });
    const frontier = drainageParetoFrontier(candidates);
    const baseline = candidates[0];
    return {
      refinement, nondominated: frontier.filter((row) => row.nondominated).map((row) => row.option),
      options: candidates.map((candidate, i) => ({
        ...candidate, ...frontier[i],
        deltaFromBaseline: Object.fromEntries(Object.entries(candidate.metrics).map(([key, value]) =>
          [key, value - baseline.metrics[key]])),
      })),
    };
  });
  for (const option of OPTIONS) {
    requireEvidence(new Set(runs.filter((entry) => entry.option === option).map(({ caseKey }) => caseKey)).size === 1,
      "An option must keep its forcing and physics case identity across meshes.");
  }
  requireEvidence(new Set(meshes[0].options.map(({ caseKey }) => caseKey)).size === OPTIONS.length,
    "The study needs four distinct physics cases.");
  const pairwise = OPTIONS.flatMap((first, i) => OPTIONS.slice(i + 1).map((second) => ({
    first, second,
    objectives: Object.fromEntries(OBJECTIVES.map((metric) => {
      const values = meshes.map(({ refinement, options }) => ({
        refinement, firstMinusSecond: options.find((x) => x.option === first).metrics[metric]
          - options.find((x) => x.option === second).metrics[metric],
      }));
      const differences = values.map((value) => value.firstMinusSecond);
      return [metric, {
        values, minimum: Math.min(...differences), maximum: Math.max(...differences),
        reversesSign: differences.some((value) => value < 0) && differences.some((value) => value > 0),
      }];
    })),
  })));
  const optionSpreads = OPTIONS.map((option) => ({
    option,
    objectives: Object.fromEntries(OBJECTIVES.map((metric) => {
      const values = meshes.map(({ options }) => options.find((row) => row.option === option).metrics[metric]);
      return [metric, { minimum: Math.min(...values), maximum: Math.max(...values), spread: Math.max(...values) - Math.min(...values) }];
    })),
  }));
  return {
    format: "urban-drainage-refinement-study", version: 1,
    basis: { rainfallMm: 120, durationMinutes: 180, pattern: "uniform", thresholdM: 0.05, probe: PROBE },
    objectives: OBJECTIVES, meshes, pairwise, optionSpreads,
    stableFrontier: meshes.every(({ nondominated }) => canonicalJson(nondominated) === canonicalJson(meshes[0].nondominated)),
    limitations: "Observed three-mesh spreads describe numerical sensitivity in the tested synthetic cases. They provide no statistical error bound, global optimum, or flood calibration.",
  };
}

async function compare(root) {
  const runs = [];
  for (const refinement of REFINEMENTS) {
    for (const option of OPTIONS) runs.push(await recorded(root, option, refinement));
  }
  const evidence = analyzeMeshSensitivity(runs);
  await writeFile(join(root, "refinement-comparison.json"), json(evidence), { flag: "wx" });
  process.stdout.write(json(evidence));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [command, ...args] = process.argv.slice(2);
  if (command === "run" && args.length === 3) await run(args[0], Number(args[1]), resolve(args[2]));
  else if (command === "reuse" && args.length === 3) await reuse(args[0], resolve(args[1]), resolve(args[2]));
  else if (command === "audit" && args.length === 4) await audit(args[0], Number(args[1]), resolve(args[2]), resolve(args[3]));
  else if (command === "compare" && args.length === 1) await compare(resolve(args[0]));
  else throw new Error("Use run OPTION REFINEMENT DIRECTORY, reuse OPTION ARCHIVE_ROOT DIRECTORY, or compare ROOT.");
}
