import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { buildPermeabilityExperiment, DEFAULT_PERMEABILITY_PATCH } from "../benchmarks/anuga/permeability-study.mjs";
import { createSyntheticGrid } from "../src/model.js";
import { canonicalJson } from "../src/scenario.js";
import { REQUIRED_SOLVER_CHECKS } from "../src/solver-results.js";

const run = promisify(execFile);
const script = fileURLToPath(new URL("../benchmarks/anuga/permeability-study.mjs", import.meta.url));

// Manufacture a closed ledger to exercise the interchange format with no solver dependency.
async function writeInterchangeFixture(directory, name, { reportVersion = "4.2.0", numpyVersion = "2.5.5" } = {}) {
  const raw = await readFile(join(directory, name + "-case.json"));
  const input = JSON.parse(raw);
  const { grid } = input;
  const cellArea = grid.cellSizeM ** 2;
  const count = grid.rows * grid.columns;
  const zeros = Array(count).fill(0);
  const scale = 1e-5;
  const infiltrationClasses = [...new Set(grid.infiltrationMmHr)].sort((a, b) => a - b).map((rateMmHr) => {
    const areaM2 = grid.infiltrationMmHr.filter((rate) => rate === rateMmHr).length * cellArea;
    return { rateMmHr, areaM2, infiltratedM3: rateMmHr === 12 ? areaM2 * 0.003 : 0 };
  });
  const byCell = new Map();
  for (const { cellIndex, id, capacityM3s } of input.inlets) {
    const entry = byCell.get(cellIndex) ?? { cellIndex, inletIds: [], capacityM3s: 0, capturedM3: 0 };
    entry.inletIds.push(id);
    entry.capacityM3s += capacityM3s;
    byCell.set(cellIndex, entry);
  }
  const inletSinks = [...byCell.values()].filter(({ capacityM3s }) => capacityM3s > 0)
    .sort((a, b) => a.cellIndex - b.cellIndex);
  const frames = [];
  const ledger = [];
  const finalRain = input.rainfall.totalMm / 1000 * cellArea * count;
  const finalInfiltration = infiltrationClasses.reduce((sum, row) => sum + row.infiltratedM3, 0);
  for (let timeSeconds = 0; timeSeconds <= input.output.finalTimeSeconds; timeSeconds += input.output.intervalSeconds) {
    const fraction = timeSeconds / input.output.finalTimeSeconds;
    const waterDepthM = grid.infiltrationMmHr.map((rate) => Math.round((rate === 12 ? 700 : 1000) * fraction));
    const rain = finalRain * fraction;
    const infiltration = finalInfiltration * fraction;
    frames.push({ timeSeconds, waterDepthM, velocityEastMps: zeros, velocityNorthMps: zeros });
    ledger.push({
      timeSeconds, rainfallAppliedM3: rain, infiltrationM3: infiltration, inletCaptureM3: 0, storageM3: rain - infiltration,
      boundaryNetInflowM3: 0, fractionalStepIntegralM3: rain - infiltration, residualM3: 0,
      maxCellDepthM: 0.01 * fraction, maxCellSpeedMps: 0,
    });
  }
  const solver = {
    solver: "ANUGA", solverVersion: "4.2.0", flowAlgorithm: "DE0", refinement: 2, triangles: 16384,
    pythonVersion: "3.12.14", numpyVersion, platform: "interchange test fixture", internalSteps: 3,
  };
  const identity = {
    caseId: input.caseId, solverCaseKey: input.solverCaseKey,
    caseFileSha256: "sha256:" + createHash("sha256").update(raw).digest("hex"),
  };
  const checks = Object.fromEntries(REQUIRED_SOLVER_CHECKS.map((check) => [check, true]));
  const lakeAtRest = { passed: true };
  const encoding = Object.fromEntries(Object.entries({ waterDepthM: scale, velocityEastMps: 1e-4, velocityNorthMps: 1e-4 })
    .map(([field, unit]) => [field, { type: "integer-quantized", scale: unit }]));
  const result = {
    format: "urban-external-solver-result", version: 1, ...identity, gridFingerprint: grid.gridFingerprint, solver,
    aggregation: { waterDepth: "fixture", velocity: "fixture", velocityOutputDepthThresholdM: 1e-3 },
    encoding: { ...encoding, maximumQuantizationErrorM: scale / 2 },
    accounting: { expectedRainfallVolumeM3: finalRain, ledger, inletSinks, infiltrationClasses },
    checks, passed: true, frames, peakDepthM: frames.at(-1).waterDepthM, lakeAtRest,
  };
  const report = { ...identity, ...solver, solverVersion: reportVersion, ledger, passed: true, checks, lakeAtRest, wallClockSeconds: 1 };
  await Promise.all([
    writeFile(join(directory, name + "-result.json"), JSON.stringify(result)),
    writeFile(join(directory, name + "-report.json"), JSON.stringify(report)),
  ]);
}

test("the scoped adapter changes only the four declared synthetic infiltration rates", async () => {
  const before = createSyntheticGrid();
  const experiment = await buildPermeabilityExperiment();
  const { original, proposal } = experiment.cases;
  assert.deepEqual(experiment.intervention.position, DEFAULT_PERMEABILITY_PATCH);
  assert.equal(experiment.classification, "synthetic-experiment");
  assert.equal(experiment.intervention.areaM2, 256);
  assert.equal(experiment.intervention.horizontalFrame, "LOCAL:WGS84-ENU");
  assert.deepEqual(experiment.intervention.cells.map(({ cellIndex }) => cellIndex), [399, 400, 431, 432]);
  const changed = original.grid.infiltrationMmHr.flatMap((rate, index) =>
    proposal.grid.infiltrationMmHr[index] === rate ? [] : [index]);
  assert.deepEqual(changed, [399, 400, 431, 432]);
  assert.ok(changed.every((index) => original.grid.infiltrationMmHr[index] === 1.8 && proposal.grid.infiltrationMmHr[index] === 12));
  for (const field of ["elevationM", "manningN", "originEastM", "originNorthM", "cellSizeM", "verticalDatum"]) {
    assert.deepEqual(proposal.grid[field], original.grid[field]);
  }
  for (const field of ["rainfall", "inlets", "output", "boundary"]) assert.deepEqual(proposal[field], original[field]);
  assert.equal(proposal.parentCaseId, original.caseId);
  assert.deepEqual(createSyntheticGrid(), before);
  assert.throws(() => { original.grid.infiltrationMmHr[399] = 12; }, TypeError);
});

test("each offline case carries an independently reconstructible key bound to its grid", async () => {
  const first = await buildPermeabilityExperiment();
  const second = await buildPermeabilityExperiment();
  assert.deepEqual(first, second);
  const { original, proposal } = first.cases;
  assert.equal(original.grid.gridFingerprint, first.originalPilot.gridFingerprint);
  assert.notEqual(proposal.grid.gridFingerprint, first.originalPilot.gridFingerprint);
  assert.equal(new Set([first.originalPilot.solverCaseKey, original.solverCaseKey, proposal.solverCaseKey]).size, 3);
  for (const item of [original, proposal]) {
    const material = canonicalJson({ ...item.keyInputs, keyVersion: "urban-solver-case-key-1" });
    assert.equal(item.solverCaseKey, "sha256:" + createHash("sha256").update(material).digest("hex"));
    assert.equal(item.keyInputs.grid.offline_experiment.gridFingerprint, item.grid.gridFingerprint);
    assert.equal(item.keyInputs.grid.offline_experiment.version, 1);
    assert.match(item.caseId, /^permeability-v1-/);
    assert.equal(item.provenance.status, "synthetic-experiment");
  }
});

test("the adapter refuses out-of-grid, misaligned, wrong-size and unsupported source patches", async () => {
  await assert.rejects(buildPermeabilityExperiment({ westM: -136, southM: -32, eastM: -120, northM: -16 }), /lattice/);
  await assert.rejects(buildPermeabilityExperiment({ westM: -4, southM: -32, eastM: 12, northM: -16 }), /lattice/);
  await assert.rejects(buildPermeabilityExperiment({ ...DEFAULT_PERMEABILITY_PATCH, eastM: 16 }), /two by two/);
  await assert.rejects(buildPermeabilityExperiment({ westM: 0, southM: 0, eastM: 16, northM: 16 }), /original synthetic infiltration/);
  await assert.rejects(buildPermeabilityExperiment({ ...DEFAULT_PERMEABILITY_PATCH, realInfrastructure: true }), /four finite/);
});

test("archived input must match the registered case byte for byte", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "permeability-input-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await run(process.execPath, [script, "prepare", directory]);
  await run(process.execPath, [script, "check-inputs", directory]);
  const path = join(directory, "proposal-case.json");
  const input = JSON.parse(await readFile(path, "utf8"));
  input.grid.elevationM[0] += 1e-10;
  await writeFile(path, JSON.stringify(input, null, 2) + "\n");
  await assert.rejects(run(process.execPath, [script, "check-inputs", directory]), /Archived input differs from the resolved proposal case/);
});

test("the collector rejects a report that contradicts its verified result identity", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "permeability-interchange-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await run(process.execPath, [script, "prepare", directory]);
  await Promise.all([
    writeInterchangeFixture(directory, "original"),
    writeInterchangeFixture(directory, "proposal", { reportVersion: "0.0.0" }),
  ]);
  await assert.rejects(run(process.execPath, [script, "compare", directory]), /Runner report does not match/);
  await writeInterchangeFixture(directory, "proposal", { numpyVersion: "2.4.0" });
  await assert.rejects(run(process.execPath, [script, "compare", directory]), /pinned numerical runtime/);
  await writeInterchangeFixture(directory, "proposal");
  await run(process.execPath, [script, "compare", directory]);
  const evidence = JSON.parse(await readFile(join(directory, "permeability-comparison.json"), "utf8"));
  assert.deepEqual(evidence.proposal.outputFrameTimesSeconds, [0, 300, 600, 900]);
  assert.equal(evidence.proposal.proposalClass.infiltratedM3, 0.768);
  assert.equal(evidence.original.proposalClass, null);
  assert.ok(Math.abs(evidence.closureDifferenceM3) < 1e-12);
});
