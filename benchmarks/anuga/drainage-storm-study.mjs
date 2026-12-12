import { spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  buildDrainageStormAlternative, drainageParetoFrontier, DRAINAGE_OBJECTIVES, DRAINAGE_OPTIONS, DRAINAGE_PROBE, readCompletedRun,
} from "./evaluate-drainage-options.mjs";
import {
  inspectOfflineDrainageCase, readStudyBytes, runOfflineDrainageCase, STUDY_CASE_LIMIT, STUDY_REPORT_LIMIT,
} from "./robust-drainage-study.mjs";
import { RAINFALL_PATTERNS } from "../../src/model.js";
import { buildPilotSolverCases } from "../../src/pilot-solver-cases.js";
import { canonicalJson } from "../../src/scenario.js";
import { MAX_SOLVER_RESULT_BYTES } from "../../src/solver-results.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const R2 = 2;
const STORMS = Object.freeze({
  "uniform-120": Object.freeze({ rainfallMm: 120, durationHours: 3, rainfallPattern: "uniform" }),
  "uniform-150": Object.freeze({ rainfallMm: 150, durationHours: 3, rainfallPattern: "uniform" }),
  "early-burst-120": Object.freeze({ rainfallMm: 120, durationHours: 3, rainfallPattern: "earlyBurst" }),
});
const PILOT = "baseline-150mm-3h-uniform";
const PILOT_CASE = join(ROOT, "benchmarks/anuga/pilot-cases", PILOT + ".json");
const PILOT_RESULT = join(ROOT, "data/solver-results/anuga-pilot", PILOT + ".json");
const PREVIOUS_R2_SOURCE = "verified-prior-r2";
const PREVIOUS_PILOT_SOURCE = "verified-prior-pilot-r2";
const FRESH_SOURCE = "fresh-pinned-offline";
const HASH = /^sha256:[0-9a-f]{64}$/;
const json = (value) => JSON.stringify(value, null, 2) + "\n";

function requireEvidence(condition, message) {
  if (!condition) throw new Error(message);
}

function registeredCase(stormId, option) {
  requireEvidence(Object.hasOwn(STORMS, stormId) && DRAINAGE_OPTIONS.includes(option),
    "Select a registered storm and drainage option.");
  return STORMS[stormId];
}

function usesPilotCase(stormId, option) {
  return stormId === "uniform-150" && option === "baseline";
}

export async function buildStormAlternative(stormId, option) {
  const event = registeredCase(stormId, option);
  const choice = await buildDrainageStormAlternative(option, event);
  if (stormId !== "uniform-150") return choice;
  const [baseline] = await buildPilotSolverCases();
  if (option !== "baseline") {
    return { ...choice, input: { ...choice.input, parentCaseId: baseline.caseId } };
  }
  requireEvidence(choice.input.solverCaseKey === baseline.solverCaseKey, "Canonical 150 mm baseline identity changed.");
  return { ...choice, input: baseline };
}

function requireRuntime(solver) {
  requireEvidence(solver?.solver === "ANUGA" && solver.solverVersion === "4.2.0" && solver.flowAlgorithm === "DE0"
    && solver.refinement === R2 && solver.triangles === 16384
    && solver.pythonVersion === "3.12.14" && solver.numpyVersion === "2.5.5"
    && /^Linux-.*-x86_64-with-/.test(solver.platform),
  "Storm comparison requires the pinned Linux ANUGA refinement-2 runtime.");
}

async function writePacket(folder, files) {
  await mkdir(folder, { recursive: true });
  for (const [name, bytes] of files) await writeFile(join(folder, name), bytes, { flag: "wx" });
}

async function copyPacket(folder, source, names) {
  for (const [name, limit] of names) {
    await writeFile(join(folder, name), await readStudyBytes(join(source, name), limit), { flag: "wx" });
  }
}

async function comparePinnedPilot(folder) {
  const caseBytes = await readStudyBytes(join(folder, "case.json"), STUDY_CASE_LIMIT);
  requireEvidence(caseBytes.equals(await readStudyBytes(PILOT_CASE, STUDY_CASE_LIMIT)),
    "The reused pilot run requires the exact checked-in baseline case.");
  const output = spawnSync(process.env.ANUGA_PYTHON || "python3", [
    join(ROOT, "benchmarks/anuga/compare_pilot_results.py"), PILOT_RESULT, join(folder, "result.json"),
  ], { cwd: ROOT, timeout: 20_000, maxBuffer: 32_768 });
  requireEvidence(output.status === 0, "Prior Linux pilot result did not reproduce the committed baseline. "
    + (output.error?.message || output.stderr?.toString().trim() || output.stdout?.toString().trim() || ""));
}

async function readUniformWorker(folder, option) {
  const verified = await readCompletedRun(dirname(folder), option, undefined, folder);
  requireRuntime(verified.solver);
  return {
    option, refinement: R2, intervention: verified.intervention, source: PREVIOUS_R2_SOURCE,
    solver: verified.solver, caseKey: verified.evidence.caseKey, gridFingerprint: verified.evidence.gridFingerprint,
    inputSha256: verified.evidence.workerCaseSha256, resultSha256: verified.evidence.resultSha256,
    resultBytes: verified.evidence.resultBytes, seconds: verified.evidence.workerSeconds, metrics: verified.metrics,
  };
}

async function run(stormId, option, folder) {
  const alternative = await buildStormAlternative(stormId, option);
  const input = usesPilotCase(stormId, option) ? { inputBytes: await readStudyBytes(PILOT_CASE, STUDY_CASE_LIMIT) } : {};
  const verified = await runOfflineDrainageCase(folder, option, R2, alternative, { ...input, timeoutMs: 15 * 60_000 });
  requireRuntime(verified.solver);
  process.stdout.write(json(verified));
}

async function reuse(stormId, option, archive, folder) {
  registeredCase(stormId, option);
  if (stormId === "uniform-120") {
    const verified = await readUniformWorker(archive, option);
    await mkdir(folder, { recursive: true });
    await copyPacket(folder, archive, [["case.json", STUDY_CASE_LIMIT], ["worker-case.json", STUDY_CASE_LIMIT],
      ["result.json", MAX_SOLVER_RESULT_BYTES], ["evidence.json", STUDY_CASE_LIMIT]]);
    process.stdout.write(json(verified));
    return;
  }
  requireEvidence(usesPilotCase(stormId, option), "No registered archive is available for this storm and option.");
  requireEvidence(JSON.parse(await readStudyBytes(join(archive, "comparison.json"), STUDY_REPORT_LIMIT)).passed === true,
    "Prior Linux pilot archive did not finish its original comparison.");
  await writePacket(folder, [["case.json", await readStudyBytes(PILOT_CASE, STUDY_CASE_LIMIT)]]);
  await copyPacket(folder, archive, [["report.json", STUDY_REPORT_LIMIT], ["result.json", MAX_SOLVER_RESULT_BYTES]]);
  const verified = await inspectOfflineDrainageCase(folder, option, R2, await buildStormAlternative(stormId, option), {
    source: PREVIOUS_PILOT_SOURCE,
  });
  requireRuntime(verified.solver);
  await comparePinnedPilot(folder);
  await writeFile(join(folder, "evidence.json"), json(verified), { flag: "wx" });
  process.stdout.write(json(verified));
}

async function readScenario(folder, stormId, option) {
  registeredCase(stormId, option);
  const receipt = JSON.parse(await readStudyBytes(join(folder, "evidence.json"), STUDY_CASE_LIMIT));
  if (receipt.source === "on-demand") {
    requireEvidence(stormId === "uniform-120", "Prior worker archive is registered only for the 120 mm uniform storm.");
    return { stormId, ...await readUniformWorker(folder, option) };
  }
  requireEvidence(receipt.source === FRESH_SOURCE || (receipt.source === PREVIOUS_PILOT_SOURCE && usesPilotCase(stormId, option)),
    "Unrecognised case evidence source.");
  const verified = await inspectOfflineDrainageCase(folder, option, R2, await buildStormAlternative(stormId, option), {
    receipt, source: receipt.source,
  });
  requireRuntime(verified.solver);
  if (receipt.source === PREVIOUS_PILOT_SOURCE) await comparePinnedPilot(folder);
  return { stormId, ...verified };
}

async function replay(stormId, option, archive, folder) {
  const verified = await readScenario(archive, stormId, option);
  const files = [["case.json", STUDY_CASE_LIMIT], ["result.json", MAX_SOLVER_RESULT_BYTES],
    ["evidence.json", STUDY_CASE_LIMIT]];
  files.push(verified.source === PREVIOUS_R2_SOURCE
    ? ["worker-case.json", STUDY_CASE_LIMIT] : ["report.json", STUDY_REPORT_LIMIT]);
  await mkdir(folder, { recursive: true });
  await copyPacket(folder, archive, files);
  process.stdout.write(json(verified));
}

function caseMetrics(row, baseline) {
  return {
    deltaFromBaseline: Object.fromEntries(Object.entries(row.metrics).map(([key, value]) => [
      key, value - baseline.metrics[key],
    ])),
    relativeObjectiveChangePercent: Object.fromEntries(DRAINAGE_OBJECTIVES.map((key) => [
      key, baseline.metrics[key] > 0 ? 100 * (row.metrics[key] - baseline.metrics[key]) / baseline.metrics[key] : null,
    ])),
  };
}

export function analyzeStormSensitivity(results) {
  const stormIds = Object.keys(STORMS);
  const expected = stormIds.length * DRAINAGE_OPTIONS.length;
  requireEvidence(Array.isArray(results) && results.length === expected, "All twelve registered option and storm pairs are required.");
  for (const row of results) {
    registeredCase(row.stormId, row.option);
    requireRuntime(row.solver);
    requireEvidence(row.refinement === R2 && [row.caseKey, row.resultSha256, row.gridFingerprint].every((value) => HASH.test(value)),
      "Missing verified case, grid or result identity.");
    requireEvidence(Number.isFinite(row.metrics?.finalInletCaptureM3) && row.metrics.finalInletCaptureM3 >= 0
      && Number.isFinite(row.metrics.finalResidualM3) && Math.abs(row.metrics.finalResidualM3) <= 0.001,
    "Final volume evidence is missing or does not close.");
  }
  requireEvidence(new Set(results.map(({ caseKey }) => caseKey)).size === expected
    && new Set(results.map(({ resultSha256 }) => resultSha256)).size === expected
    && new Set(results.map(({ gridFingerprint }) => gridFingerprint)).size === 1,
  "Each storm and option needs a distinct verified case and result on the same grid.");
  for (const option of DRAINAGE_OPTIONS) {
    requireEvidence(new Set(results.filter((row) => row.option === option).map((row) => canonicalJson(row.intervention))).size === 1,
      "A candidate must keep its intervention across storms.");
  }
  const storms = stormIds.map((id) => {
    const event = STORMS[id];
    const candidates = DRAINAGE_OPTIONS.map((option) => {
      const matches = results.filter((row) => row.stormId === id && row.option === option);
      requireEvidence(matches.length === 1, "Missing or duplicated storm and option pair.");
      return matches[0];
    });
    const frontier = drainageParetoFrontier(candidates);
    const baseline = candidates[0];
    return {
      stormId: id, ...event,
      intervalWeights: RAINFALL_PATTERNS[event.rainfallPattern].weights,
      nondominated: frontier.filter((row) => row.nondominated).map((row) => row.option),
      options: candidates.map((candidate, index) => ({
        ...candidate, ...frontier[index], ...caseMetrics(candidate, baseline),
        exactObjectiveRanks: Object.fromEntries(DRAINAGE_OBJECTIVES.map((key) => [
          key, 1 + candidates.filter((other) => other.metrics[key] < candidate.metrics[key]).length,
        ])),
      })),
    };
  });
  const pairwise = DRAINAGE_OPTIONS.flatMap((first, index) => DRAINAGE_OPTIONS.slice(index + 1).map((second) => ({
    first, second,
    objectives: Object.fromEntries(DRAINAGE_OBJECTIVES.map((key) => {
      const values = storms.map(({ stormId, options }) => ({
        stormId, firstMinusSecond: options.find((row) => row.option === first).metrics[key]
          - options.find((row) => row.option === second).metrics[key],
      }));
      const differences = values.map(({ firstMinusSecond }) => firstMinusSecond);
      return [key, {
        values, minimum: Math.min(...differences), maximum: Math.max(...differences),
        reversesSign: differences.some((value) => value < 0) && differences.some((value) => value > 0),
      }];
    })),
  })));
  return {
    format: "urban-drainage-storm-study", version: 1,
    basis: { refinement: R2, depthThresholdM: 0.05, probe: DRAINAGE_PROBE, frameTimeSeconds: 10_800 },
    objectives: DRAINAGE_OBJECTIVES, storms, pairwise,
    stableFrontier: storms.every(({ nondominated }) => canonicalJson(nondominated) === canonicalJson(storms[0].nondominated)),
    limitations: "Three registered synthetic forcings and four options at one mesh. Spreads describe forcing sensitivity within this test set. The separate mesh study informs numerical sensitivity. These results provide no forecast, construction recommendation or estimate of general optimality.",
  };
}

async function compare(root) {
  const runs = [];
  for (const stormId of Object.keys(STORMS)) {
    for (const option of DRAINAGE_OPTIONS) {
      runs.push(await readScenario(join(root, `storm-${stormId}-${option}`), stormId, option));
    }
  }
  const comparison = json(analyzeStormSensitivity(runs));
  await writeFile(join(root, "storm-comparison.json"), comparison, { flag: "wx" });
  process.stdout.write(comparison);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [command, ...args] = process.argv.slice(2);
  if (command === "run" && args.length === 3) await run(args[0], args[1], resolve(args[2]));
  else if (command === "reuse" && args.length === 4) await reuse(args[0], args[1], resolve(args[2]), resolve(args[3]));
  else if (command === "replay" && args.length === 4) await replay(args[0], args[1], resolve(args[2]), resolve(args[3]));
  else if (command === "compare" && args.length === 1) await compare(resolve(args[0]));
  else throw new Error("Use run STORM OPTION DIRECTORY, reuse or replay STORM OPTION ARCHIVE DIRECTORY, or compare ROOT.");
}
