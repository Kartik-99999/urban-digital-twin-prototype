// Reproduce the bounded pilot drainage experiment with the pinned loopback service.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildDrainagePlan } from "../../src/drainage-plan.js";
import { compareVerifiedDrainage } from "../../src/drainage-comparison.js";
import { solveLocalPilotCase } from "../../src/local-solver-client.js";
import { createSyntheticDrains, createSyntheticGrid, worldToCell } from "../../src/model.js";
import { buildPilotSolverCase } from "../../src/pilot-solver-cases.js";
import { canonicalJson, runRainfallScenario } from "../../src/scenario.js";
import { sampleSimulationFieldAtLocal } from "../../src/simulation-result.js";
import { jsonEqualWithin } from "../../src/solver-cases.js";
import {
  MAX_SOLVER_RESULT_BYTES, createMatchedSolverRunRecord, createSolverRenderResult, createSolverRunRecord,
  parseVerifiedSolverPayload,
} from "../../src/solver-results.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const WORKER = "http://127.0.0.1:8787";
const BROWSER_ORIGIN = "http://127.0.0.1:4179";
const EVENT = Object.freeze({ rainfallMm: 120, durationHours: 3, rainfallPattern: "uniform" });
const PROBE = Object.freeze({ eastM: -4, northM: -76 });
const PLACEMENTS = Object.freeze({
  baseline: null,
  west: Object.freeze({ eastM: -36, northM: -52 }),
  center: Object.freeze({ eastM: -4, northM: -52 }),
  east: Object.freeze({ eastM: 28, northM: -52 }),
});
const CAPACITY_M3S = 0.012;
const DEPTH_THRESHOLD_M = 0.05;
const FINAL_SECONDS = 10_800;
const FRAME_COUNT = 37;
const LEDGER_TOLERANCE_M3 = 0.001;
const CASE_BYTES_LIMIT = 128 * 1024;
const EVIDENCE_BYTES_LIMIT = 16 * 1024;
const SHA256 = /^sha256:[a-f0-9]{64}$/;
const SOLVER = Object.freeze({ solver: "ANUGA", solverVersion: "4.2.0", flowAlgorithm: "DE0", refinement: 2, triangles: 16384 });
const OBJECTIVES = Object.freeze(["finalStorageM3", "finalInundatedAreaM2", "finalProbeDepthM"]);
export const DRAINAGE_OPTIONS = Object.freeze(Object.keys(PLACEMENTS));
export { OBJECTIVES as DRAINAGE_OBJECTIVES, PROBE as DRAINAGE_PROBE };
const LIMITATIONS = Object.freeze([
  "Terrain, rainfall, infiltration, roughness and inlet placements are synthetic. The results do not forecast flooding in Chennai.",
  "An inlet extracts water from its containing 8 m cell up to the supplied capacity. The model has no pipe network, surcharge or outfall hydraulics.",
  "All four cases use refinement 2. The separate 150 mm pilot study found inlet capture did not converge across refinements 1, 2 and 4. Mesh sensitivity was not measured for these 120 mm cases.",
  "The Pareto comparison covers these four fixed cases and the saved end-of-event metrics. It provides neither a global optimum nor a construction recommendation.",
]);

const sha256 = (bytes) => "sha256:" + createHash("sha256").update(bytes).digest("hex");
const jsonBytes = (value) => Buffer.from(JSON.stringify(value, null, 2) + "\n");

function requireEvidence(condition, message) {
  if (!condition) throw new Error(message);
}

export function buildDrainageAlternative(option) {
  return buildDrainageStormAlternative(option, EVENT);
}

export async function buildDrainageStormAlternative(option, event) {
  requireEvidence(Object.hasOwn(PLACEMENTS, option), "Unknown drainage option.");
  const cells = createSyntheticGrid();
  const baseDrains = createSyntheticDrains(false);
  const baseline = await runRainfallScenario({
    scenarioName: `Synthetic ${event.rainfallMm} mm baseline`, cells, drains: baseDrains, ...event,
  });
  const baselineInput = await buildPilotSolverCase({ manifest: baseline.manifest, cells });
  const point = PLACEMENTS[option];
  if (!point) return { cells, browserRecord: baseline, input: baselineInput, intervention: null };

  const { eastM, northM } = point;
  const id = "custom-virtual-1";
  const plan = buildDrainagePlan({ baseDrains, customVirtualDrains: [{ id, x: eastM, y: northM, capacityM3s: CAPACITY_M3S }] });
  const browserRecord = await runRainfallScenario({
    scenarioName: `Synthetic ${event.rainfallMm} mm event · ${option} inlet`, parentRunId: baseline.manifest.runId,
    cells, drains: plan.drains, changes: plan.changes, ...event,
  });
  return {
    cells, browserRecord,
    input: await buildPilotSolverCase({ manifest: browserRecord.manifest, cells, parentCaseId: baselineInput.caseId }),
    intervention: { id, eastM, northM, capacityM3s: CAPACITY_M3S, cellIndex: worldToCell(eastM, northM) },
  };
}

/** True ties remain on the frontier. Comparison uses reported physical values without weights. */
export function drainageParetoFrontier(options) {
  requireEvidence(options.length > 0 && new Set(options.map(({ option }) => option)).size === options.length,
    "Drainage comparison needs unique options.");
  for (const { metrics } of options) {
    requireEvidence(OBJECTIVES.every((metric) => Number.isFinite(metrics?.[metric]) && metrics[metric] >= 0),
      "Drainage objectives must be finite nonnegative quantities.");
  }
  return options.map((target) => {
    const dominatedBy = options.filter((candidate) => candidate !== target
      && OBJECTIVES.every((metric) => candidate.metrics[metric] <= target.metrics[metric])
      && OBJECTIVES.some((metric) => candidate.metrics[metric] < target.metrics[metric]))
      .map(({ option }) => option);
    return { option: target.option, nondominated: dominatedBy.length === 0, dominatedBy };
  });
}

function normalizedWorkerCase(requestBytes, resultBytes = null) {
  const code = [
    "import sys",
    "from services.solver.case_validation import PilotCaseValidator, canonical_json",
    "from services.solver.jobs import verify_result",
    "parts = sys.stdin.buffer.read().split(bytes(1), 1)",
    "case = PilotCaseValidator().validate(parts[0])",
    "raw = canonical_json(case).encode('utf-8') + b'\\n'",
    "if len(parts) > 1: verify_result(parts[1], case, raw)",
    "sys.stdout.buffer.write(raw)",
  ].join("\n");
  const input = resultBytes ? Buffer.concat([requestBytes, Buffer.from([0]), resultBytes]) : requestBytes;
  const result = spawnSync(process.env.ANUGA_PYTHON || "python3", ["-c", code],
    { cwd: ROOT, input, maxBuffer: CASE_BYTES_LIMIT, timeout: 20_000 });
  requireEvidence(!result.error && result.status === 0,
    `Pinned worker input or result could not be verified. ${result.error?.message || result.stderr?.toString().trim() || ""}`);
  return result.stdout;
}

async function readBoundedFile(file, maximum) {
  const { size } = await stat(file);
  requireEvidence(size > 0 && size <= maximum, `Unexpected artifact size for ${file}.`);
  const bytes = await readFile(file);
  requireEvidence(bytes.length === size, `Artifact changed while reading ${file}.`);
  return bytes;
}

function workerFetch(url, init) {
  requireEvidence(new URL(url).origin === WORKER, "Unexpected solver origin.");
  const headers = new Headers(init?.headers);
  headers.set("Origin", BROWSER_ORIGIN);
  return fetchWithoutOrigin(url, { ...init, headers });
}

const fetchWithoutOrigin = globalThis.fetch;

async function readExactResult(entry) {
  const response = await workerFetch(`${WORKER}/cases/${entry.solverCaseKey}/result`, {
    headers: { "X-Urban-Twin-Solver": "1" }, redirect: "error", signal: AbortSignal.timeout(20_000),
  });
  requireEvidence(response.ok && response.body && Number(response.headers.get("Content-Length")) === entry.bytes,
    "The worker did not return the complete result bytes.");
  const bytes = Buffer.alloc(entry.bytes);
  let offset = 0;
  for await (const chunk of response.body) {
    requireEvidence(offset + chunk.length <= bytes.length, "Worker result exceeded its declared size.");
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  requireEvidence(offset === bytes.length, "Worker result ended before its declared size.");
  return bytes;
}

async function verifiedRun(alternative, entry, resultBytes, workerBytes, baseline) {
  const { input, cells, browserRecord } = alternative;
  const payload = await parseVerifiedSolverPayload(resultBytes, entry);
  requireEvidence(payload.caseFileSha256 === sha256(workerBytes), "Result does not identify the exact worker case.");
  requireEvidence(payload.gridFingerprint === input.grid.gridFingerprint, "Result grid differs from the submitted grid.");
  requireEvidence(Object.entries(SOLVER).every(([key, value]) => payload.solver[key] === value),
    "Result solver or mesh differs from the fixed experimental basis.");
  const renderResult = await createSolverRenderResult(payload, entry, { cells, source: entry.source });
  const run = { payload, renderResult, browserRecord };
  // A worker records its independent receipt. Comparison binds the verified pair after downloading both results.
  const record = baseline === undefined ? createSolverRunRecord(run) : await createMatchedSolverRunRecord(run, baseline);
  requireEvidence(renderResult.frames.length === FRAME_COUNT && renderResult.frames.at(-1).timeSeconds === FINAL_SECONDS
    && record.output.metrics.thresholdDepthM === DEPTH_THRESHOLD_M,
  "The verified frames or reporting threshold differ from the experiment.");
  requireEvidence(Math.abs(record.output.metrics.massBalanceErrorM3) <= LEDGER_TOLERANCE_M3,
    "Verified run did not close the end-of-event volume balance.");
  const sample = sampleSimulationFieldAtLocal(renderResult, FRAME_COUNT - 1, PROBE.eastM, PROBE.northM);
  requireEvidence(sample.inBounds && sample.cellIndex === worldToCell(PROBE.eastM, PROBE.northM),
    "The fixed probe did not resolve to its declared source cell.");
  return {
    record, solver: payload.solver,
    metrics: {
      finalStorageM3: record.output.final.storedVolumeM3,
      finalInundatedAreaM2: record.output.final.affectedAreaM2,
      finalProbeDepthM: sample.waterDepthM,
      finalInletCaptureM3: record.output.metrics.drainedVolumeM3,
      finalResidualM3: record.output.metrics.massBalanceErrorM3,
    },
  };
}

async function solve(option, directory) {
  const alternative = await buildDrainageAlternative(option);
  const caseBytes = jsonBytes(alternative.input);
  const workerBytes = normalizedWorkerCase(caseBytes);
  const started = performance.now();
  const seen = new Set();
  let computed;
  globalThis.fetch = workerFetch;
  try {
    computed = await solveLocalPilotCase(WORKER, alternative.input, { onStatus: (status) => seen.add(status) });
  } finally {
    globalThis.fetch = fetchWithoutOrigin;
  }
  const { entry, workerSeconds } = computed;
  requireEvidence(entry.source === "on-demand" && Number.isFinite(workerSeconds) && workerSeconds > 0
    && (seen.has("queued") || seen.has("running")), "Each drainage option requires a fresh worker calculation.");
  const resultBytes = await readExactResult(entry);
  const run = await verifiedRun(alternative, entry, resultBytes, workerBytes);
  const evidence = {
    option, source: entry.source, observedStatuses: [...seen], workerSeconds,
    elapsedSeconds: (performance.now() - started) / 1000,
    solver: run.solver, runId: run.record.manifest.runId,
    caseKey: entry.solverCaseKey, gridFingerprint: alternative.input.grid.gridFingerprint,
    requestSha256: sha256(caseBytes), workerCaseSha256: sha256(workerBytes),
    resultSha256: entry.sha256, resultBytes: entry.bytes, intervention: alternative.intervention,
    metrics: run.metrics,
  };
  await mkdir(directory, { recursive: true });
  for (const [name, bytes] of [["case.json", caseBytes], ["worker-case.json", workerBytes],
    ["result.json", resultBytes], ["evidence.json", jsonBytes(evidence)]]) {
    await writeFile(join(directory, name), bytes, { flag: "wx" });
  }
  process.stdout.write(jsonBytes(evidence));
}

export async function readCompletedRun(directory, option, baseline, folder = join(directory, option)) {
  const alternative = await buildDrainageAlternative(option);
  const [receipt, caseBytes, workerBytes, resultBytes] = await Promise.all([
    readBoundedFile(join(folder, "evidence.json"), EVIDENCE_BYTES_LIMIT),
    readBoundedFile(join(folder, "case.json"), CASE_BYTES_LIMIT),
    readBoundedFile(join(folder, "worker-case.json"), CASE_BYTES_LIMIT),
    readBoundedFile(join(folder, "result.json"), MAX_SOLVER_RESULT_BYTES),
  ]);
  const evidence = JSON.parse(receipt);
  const { grid: submittedGrid, ...submitted } = JSON.parse(caseBytes);
  const { grid: fixedGrid, ...fixed } = alternative.input;
  requireEvidence(canonicalJson(submitted) === canonicalJson(fixed) && jsonEqualWithin(submittedGrid, fixedGrid),
    `Submitted inputs for ${option} differ from the fixed experiment.`);
  requireEvidence(evidence.option === option && evidence.source === "on-demand" && Number.isFinite(evidence.workerSeconds)
    && evidence.workerSeconds > 0 && Array.isArray(evidence.observedStatuses)
    && evidence.observedStatuses.some((status) => status === "queued" || status === "running"),
  `Missing fresh-worker evidence for ${option}.`);
  requireEvidence(evidence.caseKey === alternative.input.solverCaseKey
    && evidence.gridFingerprint === alternative.input.grid.gridFingerprint
    && evidence.requestSha256 === sha256(caseBytes) && evidence.workerCaseSha256 === sha256(workerBytes)
    && SHA256.test(evidence.resultSha256) && evidence.resultBytes === resultBytes.length,
  `Artifact identity does not match for ${option}.`);
  const entry = {
    caseId: alternative.input.caseId, title: alternative.input.title, solverCaseKey: evidence.caseKey,
    sha256: evidence.resultSha256, bytes: evidence.resultBytes, source: evidence.source,
  };
  const run = await verifiedRun(alternative, entry, resultBytes, workerBytes, baseline);
  requireEvidence(workerBytes.equals(normalizedWorkerCase(caseBytes, resultBytes)), `Worker inputs did not replay for ${option}.`);
  requireEvidence(evidence.runId === run.record.manifest.runId
    && canonicalJson(evidence.intervention) === canonicalJson(alternative.intervention)
    && canonicalJson(evidence.solver) === canonicalJson(run.solver)
    && canonicalJson(evidence.metrics) === canonicalJson(run.metrics),
  `Recorded summary does not match independently verified output for ${option}.`);
  return { option, ...run, evidence, intervention: alternative.intervention };
}

async function compare(directory) {
  const baseline = await readCompletedRun(directory, "baseline", null);
  const alternatives = await Promise.all(Object.keys(PLACEMENTS).slice(1)
    .map((option) => readCompletedRun(directory, option, baseline.record)));
  const runs = [baseline, ...alternatives];
  requireEvidence(new Set(runs.map(({ evidence }) => evidence.caseKey)).size === runs.length,
    "Drainage experiment requires four distinct physical cases.");
  for (const { option, record, solver } of alternatives) {
    const pair = compareVerifiedDrainage(baseline.record, record);
    requireEvidence(pair.status === "ready", `Incompatible ${option} result. ${pair.reason || ""}`);
    requireEvidence(["pythonVersion", "numpyVersion"].every((key) => solver[key] === baseline.solver[key]),
      `Computational dependency versions differ for ${option}.`);
  }
  const frontier = drainageParetoFrontier(runs);
  const comparison = {
    format: "urban-drainage-alternative-evaluation",
    version: 1, scope: "synthetic pilot, four fixed alternatives",
    basis: {
      rainfallMm: EVENT.rainfallMm, pattern: EVENT.rainfallPattern, fromSeconds: 0, toSeconds: FINAL_SECONDS,
      frames: FRAME_COUNT, outputIntervalSeconds: FINAL_SECONDS / (FRAME_COUNT - 1), reportingThresholdM: DEPTH_THRESHOLD_M,
      probe: { ...PROBE, cellIndex: worldToCell(PROBE.eastM, PROBE.northM) },
      gridFingerprint: baseline.evidence.gridFingerprint, boundaries: "reflective (closed)",
      initialCondition: "dry surface, no initial discharge", solver: SOLVER,
    },
    objectives: OBJECTIVES,
    nondominated: frontier.filter(({ nondominated }) => nondominated).map(({ option }) => option),
    options: runs.map(({ option, solver, metrics, intervention, evidence }, index) => ({
      ...frontier[index], intervention, solver, runId: evidence.runId, solverCaseKey: evidence.caseKey,
      workerCaseSha256: evidence.workerCaseSha256, resultSha256: evidence.resultSha256,
      resultBytes: evidence.resultBytes, workerSeconds: evidence.workerSeconds, metrics,
      deltaFromBaseline: Object.fromEntries(Object.entries(metrics).map(([key, value]) => [key, value - baseline.metrics[key]])),
    })),
    meshSensitivityReference: "benchmarks/reports/anuga-pilot-refinement-2026-11-29.json",
    limitations: LIMITATIONS,
  };
  const result = jsonBytes(comparison);
  await writeFile(join(directory, "comparison.json"), result, { flag: "wx" });
  process.stdout.write(result);
}

async function main(args) {
  const [task, first, second] = args;
  if (task === "solve" && args.length === 3) return solve(first, resolve(second));
  if (task === "compare" && args.length === 2) return compare(resolve(first));
  throw new Error("Usage: evaluate-drainage-options.mjs solve <baseline|west|center|east> <output-dir> | compare <root-dir>");
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  await main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
