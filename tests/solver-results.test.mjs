import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createSyntheticDrains, createSyntheticGrid, RAINFALL_PATTERNS } from "../src/model.js";
import { runRainfallScenario } from "../src/scenario.js";
import { computeGridFingerprint, computeSolverCaseKey } from "../src/solver-cases.js";
import {
  compareProducers,
  createSolverRenderResult,
  createSolverRunRecord,
  findSolverEntry,
  parseVerifiedSolverPayload,
  validateSolverCatalog,
} from "../src/solver-results.js";
import { REQUIRED_SOLVER_CHECKS, SolverIntegrityError } from "../src/solver-results.js";
import { createConsequenceGraph, describeConsequenceProducer } from "../src/consequence-engine.js";
import { createSyntheticRenderResult, sampleSimulationFieldAtLocal } from "../src/simulation-result.js";
import { extractVelocityArrows } from "../src/water-grid-renderer.js";

const cells = createSyntheticGrid();
const resultDir = new URL("../data/solver-results/anuga-pilot/", import.meta.url);

async function browserBaseline() {
  return runRainfallScenario({
    scenarioName: "Baseline rainfall",
    rainfallMm: 150,
    durationHours: 3,
    rainfallPattern: "uniform",
    hyetographWeights: RAINFALL_PATTERNS.uniform.weights,
    cells,
    drains: createSyntheticDrains(false),
  });
}

// A hand-built fixture shaped like pilot_surface.py output. Its numbers are
// arbitrary test values, not results from any solver.
async function fixturePayload(record, { passed = true } = {}) {
  const frames = record.output.frames.map((frame, index) => ({
    timeSeconds: frame.minute * 60,
    waterDepthM: Array.from(frame.depths, (depth) => Math.round(depth * 1.1 / 1e-5)),
    velocityEastMps: Array.from(frame.depths, (_, cell) => (cell === 300 && index > 0 ? 2500 : 0)),
    velocityNorthMps: Array.from(frame.depths, (_, cell) => (cell === 300 && index > 0 ? -1200 : 0)),
  }));
  return {
    format: "urban-external-solver-result",
    version: 1,
    caseId: "fixture-case",
    caseFileSha256: "sha256:" + "0".repeat(64),
    solverCaseKey: await computeSolverCaseKey(record.manifest),
    gridFingerprint: await computeGridFingerprint(cells),
    solver: { solver: "ANUGA", solverVersion: "4.2.0", flowAlgorithm: "DE0", triangles: 16384, refinement: 2, internalSteps: 10 },
    aggregation: { waterDepth: "fixture", velocity: "fixture", velocityOutputDepthThresholdM: 0.001 },
    encoding: {
      waterDepthM: { type: "integer-quantized", scale: 1e-5 },
      velocityEastMps: { type: "integer-quantized", scale: 1e-4 },
      velocityNorthMps: { type: "integer-quantized", scale: 1e-4 },
    },
    accounting: {
      expectedRainfallVolumeM3: 9830.4,
      ledger: [{ timeSeconds: 10800, rainfallAppliedM3: 9830.4, infiltrationM3: 1081.7, inletCaptureM3: 1010.7,
        boundaryNetInflowM3: 0, storageM3: 7738, residualM3: 1e-10 }],
      inletSinks: [],
      infiltrationClasses: [{ rateMmHr: 1.8, areaM2: 1, infiltratedM3: 1081.7 }],
    },
    checks: Object.fromEntries(REQUIRED_SOLVER_CHECKS.map((name) => [name, true])),
    lakeAtRest: { passed: true },
    passed,
    frames,
  };
}

async function entryFor(payload) {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  return {
    bytes,
    entry: {
      caseId: payload.caseId,
      title: "Fixture case",
      solverCaseKey: payload.solverCaseKey,
      file: "fixture-case.json",
      bytes: bytes.byteLength,
      sha256: "sha256:" + createHash("sha256").update(bytes).digest("hex"),
    },
  };
}

test("catalogue validation and exact key matching", async () => {
  const record = await browserBaseline();
  const payload = await fixturePayload(record);
  const { entry } = await entryFor(payload);
  const catalog = validateSolverCatalog({ format: "urban-external-solver-catalog", version: 1, entries: [entry] });
  assert.equal((await findSolverEntry(catalog, record.manifest)).caseId, "fixture-case");
  const other = await runRainfallScenario({
    scenarioName: "Other", rainfallMm: 120, durationHours: 3, rainfallPattern: "uniform",
    hyetographWeights: RAINFALL_PATTERNS.uniform.weights, cells, drains: createSyntheticDrains(false),
  });
  assert.equal(await findSolverEntry(catalog, other.manifest), null);
  assert.throws(() => validateSolverCatalog({ format: "x", version: 1, entries: [] }), TypeError);
  assert.throws(() => validateSolverCatalog({ format: "urban-external-solver-catalog", version: 1, entries: [{ ...entry, file: "../escape.json" }] }), TypeError);
});

test("payload verification rejects altered bytes, wrong size, mismatched case and failed checks", async () => {
  const record = await browserBaseline();
  const payload = await fixturePayload(record);
  const { bytes, entry } = await entryFor(payload);
  const ok = await parseVerifiedSolverPayload(bytes, entry);
  assert.equal(ok.caseId, "fixture-case");
  assert.throws(() => { ok.accounting.ledger[0].storageM3 = 0; }, TypeError);
  const tampered = bytes.slice();
  tampered[tampered.length - 5] = tampered[tampered.length - 5] === 49 ? 50 : 49;
  await assert.rejects(() => parseVerifiedSolverPayload(tampered, entry), /fingerprint/);
  await assert.rejects(() => parseVerifiedSolverPayload(bytes.slice(1), entry), /size/);
  const wrongKey = await entryFor({ ...payload, solverCaseKey: "sha256:" + "1".repeat(64) });
  await assert.rejects(() => parseVerifiedSolverPayload(wrongKey.bytes, { ...wrongKey.entry, solverCaseKey: payload.solverCaseKey }), /catalogue case/);
  const failed = await entryFor(await fixturePayload(record, { passed: false }));
  await assert.rejects(() => parseVerifiedSolverPayload(failed.bytes, failed.entry), /did not pass/);
  // Only byte/size mismatches mark a possible redeploy; the app refetches the catalogue for those alone.
  await assert.rejects(() => parseVerifiedSolverPayload(tampered, entry), SolverIntegrityError);
  await assert.rejects(() => parseVerifiedSolverPayload(bytes.slice(1), entry), SolverIntegrityError);
  await assert.rejects(() => parseVerifiedSolverPayload(failed.bytes, failed.entry), (error) => !(error instanceof SolverIntegrityError));
});

test("verification decodes the same bytes it fingerprinted", async () => {
  const payload = await fixturePayload(await browserBaseline());
  const { bytes, entry } = await entryFor(payload);
  const result = parseVerifiedSolverPayload(bytes, entry);
  const altered = new TextEncoder().encode(new TextDecoder().decode(bytes).replace('"storageM3":7738', '"storageM3":7739'));
  assert.equal(altered.length, bytes.length);
  bytes.set(altered);
  assert.equal((await result).accounting.ledger[0].storageM3, 7738);
});

test("decoded solver result is a validated v2 render result with solver velocity", async () => {
  const record = await browserBaseline();
  const payload = await fixturePayload(record);
  const { entry } = await entryFor(payload);
  const result = await createSolverRenderResult(payload, entry, { cells });
  assert.equal(result.run.producerKind, "external-solver");
  assert.equal(result.fields.velocity.available, true);
  assert.equal(result.frames.length, 37);
  const sample = sampleSimulationFieldAtLocal(result, 10, result.grid.originEastM + 12 * 8 + 4, result.grid.originNorthM + 9 * 8 + 4);
  assert.equal(sample.cellIndex, 300);
  assert.ok(Math.abs(sample.velocityEastMps - 0.25) < 1e-12);
  assert.ok(Math.abs(sample.velocityNorthMps + 0.12) < 1e-12);
  assert.ok(sample.waterSurfaceStageM >= sample.bedElevationM);
  assert.ok(extractVelocityArrows(result, 10, { stride: 1 }).some((arrow) => arrow.row === 9 && arrow.column === 12));
  assert.ok(Object.isFrozen(result.frames[0].waterDepthM));
  const shifted = cells.map((cell, index) => (index === 0 ? { ...cell, elevationM: cell.elevationM + 0.5 } : cell));
  await assert.rejects(() => createSolverRenderResult(payload, entry, { cells: shifted }), /different from the grid|differs/);
});

test("solver run record carries solver accounting into the consequence graph with solver wording", async () => {
  const record = await browserBaseline();
  const payload = await fixturePayload(record);
  const { entry } = await entryFor(payload);
  const renderResult = await createSolverRenderResult(payload, entry, { cells });
  const solverRecord = createSolverRunRecord({ payload, renderResult, browserRecord: record });
  const coarse = { ...renderResult, frames: renderResult.frames.filter((_, index) => index % 2 === 0), time: { ...renderResult.time, nominalStepSeconds: 600 } };
  assert.throws(() => createSolverRunRecord({ payload, renderResult: coarse, browserRecord: record }), /output interval and duration/);
  assert.equal(solverRecord.manifest.runId, renderResult.run.runId);
  assert.equal(solverRecord.manifest.inputs, record.manifest.inputs);
  assert.equal(solverRecord.output.metrics.drainedVolumeM3, 1010.7);
  assert.equal(solverRecord.output.metrics.storedVolumeM3, 7738);
  assert.equal(solverRecord.output.steps, 36);
  assert.equal(describeConsequenceProducer(solverRecord).kind, "external-solver");
  assert.equal(describeConsequenceProducer(record).kind, "synthetic");

  const graph = createConsequenceGraph({ baseline: solverRecord, baselineRenderResult: renderResult });
  assert.equal(graph.baselineRunId, renderResult.run.runId);
  const storage = graph.nodes.find((node) => node.id === "baseline-surface-storage");
  assert.match(storage.explanation, /^ANUGA 4\.2\.0 surface solver retained/);
  assert.ok(graph.limitations.some((line) => line.includes("ANUGA 4.2.0 results computed on synthetic inputs")));
  const depthNodes = graph.nodes.filter((node) => node.id.endsWith("-peak-depth"));
  assert.ok(depthNodes.every((node) => typeof node.supportingData.peakSolverSpeedMps === "number"));
  const assumptions = graph.nodes.find((node) => node.category === "unverified-assumption");
  assert.ok(assumptions.supportingData.assumptions.some((line) => line.includes("ANUGA 4.2.0 2D shallow-water results")));

  const screeningGraph = createConsequenceGraph({
    baseline: record,
    baselineRenderResult: createSyntheticRenderResult(record.output, record.manifest, { cells }),
  });
  const screeningDepth = screeningGraph.nodes.filter((node) => node.id.endsWith("-peak-depth"));
  assert.ok(screeningDepth.every((node) => node.supportingData.peakSolverSpeedMps === undefined));
  assert.match(screeningGraph.nodes.find((node) => node.id === "baseline-surface-storage").explanation, /^Synthetic model retained/);

  const rows = compareProducers(record, solverRecord);
  const capture = rows.find((row) => row.key === "drainedVolumeM3");
  assert.ok(Math.abs(capture.difference - (1010.7 - record.output.metrics.drainedVolumeM3)) < 1e-9);
});

test("committed ANUGA catalogue verifies, decodes and matches runs built through the interface planner", async () => {
  const { readFile } = await import("node:fs/promises");
  const { buildDrainagePlan } = await import("../src/drainage-plan.js");
  const catalog = validateSolverCatalog(JSON.parse(await readFile(new URL("catalog.json", resultDir), "utf8")));
  assert.equal(catalog.entries.length, 3);
  const baseline = await browserBaseline();
  const plan = buildDrainagePlan({ baseDrains: createSyntheticDrains(false), blockGroupKey: "central-crossing", blockageFraction: 1 });
  const branch = await runRainfallScenario({
    scenarioName: plan.scenarioName, parentRunId: baseline.manifest.runId, rainfallMm: 150, durationHours: 3,
    rainfallPattern: "uniform", hyetographWeights: RAINFALL_PATTERNS.uniform.weights, cells,
    drains: plan.drains, changes: plan.changes,
  });
  const baselineEntry = await findSolverEntry(catalog, baseline.manifest);
  const branchEntry = await findSolverEntry(catalog, branch.manifest);
  assert.equal(baselineEntry.caseId, "baseline-150mm-3h-uniform");
  assert.equal(branchEntry.caseId, "central-crossing-blocked-150mm-3h-uniform");

  const load = async (entry) => {
    const payload = await parseVerifiedSolverPayload(new Uint8Array(await readFile(new URL(entry.file, resultDir))), entry);
    return { payload, result: await createSolverRenderResult(payload, entry, { cells }) };
  };
  const base = await load(baselineEntry);
  const blocked = await load(branchEntry);
  const baseRecord = createSolverRunRecord({ payload: base.payload, renderResult: base.result, browserRecord: baseline });
  const branchRecord = createSolverRunRecord({
    payload: blocked.payload, renderResult: blocked.result, browserRecord: branch, parentRunId: baseRecord.manifest.runId,
  });
  for (const record of [baseRecord, branchRecord]) {
    const m = record.output.metrics;
    assert.ok(Math.abs(m.rainfallVolumeM3 - 9830.4) < 1e-6);
    assert.ok(Math.abs(m.massBalanceErrorM3) < 1e-6);
    assert.ok(Math.abs(m.rainfallVolumeM3 - m.infiltrationVolumeM3 - m.drainedVolumeM3 - m.storedVolumeM3) < 1e-6);
    assert.equal(record.output.frames.length, baseline.output.frames.length);
    assert.equal(record.renderResult.fields.velocity.available, true);
  }
  // Blocking two inlets can only lower capture and raise retained storage.
  assert.ok(branchRecord.output.metrics.drainedVolumeM3 < baseRecord.output.metrics.drainedVolumeM3);
  assert.ok(branchRecord.output.metrics.storedVolumeM3 > baseRecord.output.metrics.storedVolumeM3);
  const graph = createConsequenceGraph({
    baseline: baseRecord, baselineRenderResult: base.result, branch: branchRecord, branchRenderResult: blocked.result,
  });
  assert.equal(graph.branchRunId, branchRecord.manifest.runId);
  assert.ok(graph.branchComparisons.length >= 3);
  // ANUGA capacity-sink capture does not converge under mesh refinement; the chain must say so.
  const sinkChange = graph.nodes.find((node) => node.title === "Modeled inlet sink change");
  assert.match(sinkChange.explanation, /not mesh-converged/);
  // Solver views print a speed, so the threshold caveat must not claim velocity is excluded from view.
  const corridorAssumptions = graph.nodes.flatMap((node) => node.supportingData?.assumptions || []);
  assert.ok(corridorAssumptions.some((line) => /speed is shown but not used/.test(line)));
  assert.ok(!corridorAssumptions.some((line) => /velocity, and traffic behavior are excluded/.test(line)));
});

test("solver catalogue is current with the committed result and case files", async () => {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const { stdout } = await promisify(execFile)(process.execPath, [fileURLToPath(new URL("../scripts/build-solver-catalog.mjs", import.meta.url)), "--check"]);
  assert.match(stdout, /3 catalogued solver results are consistent/);
});

test("payload shape and decoding guards reject each malformed field", async () => {
  const record = await browserBaseline();
  const parseWith = async (mutate) => {
    const payload = await fixturePayload(record);
    mutate(payload);
    const { bytes, entry } = await entryFor(payload);
    return parseVerifiedSolverPayload(bytes, entry);
  };
  await assert.rejects(() => parseWith((p) => { delete p.lakeAtRest; }), /lake-at-rest/);
  await assert.rejects(() => parseWith((p) => { p.accounting.ledger = []; }), /volume ledger/);
  await assert.rejects(() => parseWith((p) => { delete p.accounting.ledger[0].storageM3; }), /storageM3/);
  await assert.rejects(() => parseWith((p) => { p.checks.volumeLedgerCloses = false; }), /checks/);
  await assert.rejects(() => parseWith((p) => { p.checks = {}; }), /checks/);
  await assert.rejects(() => parseWith((p) => { delete p.checks.nonNegativeSolverDepths; }), /checks/);
  await assert.rejects(() => parseWith((p) => { p.frames[0].timeSeconds = 60; }), /frame times/);
  await assert.rejects(() => parseWith((p) => { p.frames[5].timeSeconds = p.frames[4].timeSeconds; }), /frame times/);
  await assert.rejects(() => parseWith((p) => { p.frames[5].timeSeconds += 10; }), /frame times/);
  await assert.rejects(() => parseWith((p) => { p.frames[2].timeSeconds = null; }), /frame times/);
  await assert.rejects(() => parseWith((p) => { p.encoding.velocityNorthMps.scale = 0; }), /velocityNorthMps/);
  const renamed = await fixturePayload(record);
  renamed.caseId = "other-case";
  const renamedFile = await entryFor(renamed);
  await assert.rejects(() => parseVerifiedSolverPayload(renamedFile.bytes, { ...renamedFile.entry, caseId: "fixture-case" }), /catalogue case/);
  await assert.rejects(() => parseWith((p) => { delete p.solver.solverVersion; }), /solver/);
  await assert.rejects(() => parseWith((p) => { delete p.solver.refinement; }), /solver/);
  await assert.rejects(() => parseWith((p) => { delete p.aggregation.velocityOutputDepthThresholdM; }), /aggregation/);
  await assert.rejects(() => parseWith((p) => { p.accounting.infiltrationClasses[0].infiltratedM3 = null; }), /finite volumes/);

  const decodeWith = async (mutate) => {
    const payload = await fixturePayload(record);
    mutate(payload);
    const { entry } = await entryFor(payload);
    return createSolverRenderResult(payload, entry, { cells });
  };
  await assert.rejects(() => decodeWith((p) => { p.frames[3].waterDepthM[7] = -1; }), /negative/);
  await assert.rejects(() => decodeWith((p) => { p.frames[3].waterDepthM[7] = 1.5; }), /integer-quantized/);
  await assert.rejects(() => decodeWith((p) => { p.frames[3].velocityEastMps.pop(); }), /must contain 1024/);
  const catalogEntry = { caseId: "x", title: "X", solverCaseKey: "sha256:" + "a".repeat(64), sha256: "sha256:" + "b".repeat(64), file: "x.json", bytes: 10 };
  const catalogWith = (entries) => ({ format: "urban-external-solver-catalog", version: 1, entries });
  assert.equal(validateSolverCatalog(catalogWith([catalogEntry])).entries.length, 1);
  assert.throws(() => validateSolverCatalog(catalogWith([{ ...catalogEntry, bytes: 5_000_000 }])), TypeError);
  assert.throws(() => validateSolverCatalog(catalogWith([{ ...catalogEntry, title: "" }])), /title/);
  assert.throws(() => validateSolverCatalog(catalogWith([catalogEntry, { ...catalogEntry, file: "y.json" }])), /unique/);
});

test("north velocity uses its own declared scale", async () => {
  const record = await browserBaseline();
  const payload = await fixturePayload(record);
  payload.encoding.velocityNorthMps.scale = 2e-4;
  const { entry } = await entryFor(payload);
  const result = await createSolverRenderResult(payload, entry, { cells });
  assert.ok(Math.abs(result.frames[10].velocityNorthMps[300] - (-1200 * 2e-4)) < 1e-12);
  assert.ok(Math.abs(result.frames[10].velocityEastMps[300] - 2500 * 1e-4) < 1e-12);
});

test("solver residual uses the screening model's sign convention", async () => {
  const record = await browserBaseline();
  const payload = await fixturePayload(record);
  payload.accounting.ledger[0].residualM3 = 0.25;
  const { entry } = await entryFor(payload);
  const renderResult = await createSolverRenderResult(payload, entry, { cells });
  const solverRecord = createSolverRunRecord({ payload, renderResult, browserRecord: record });
  assert.equal(solverRecord.output.metrics.massBalanceErrorM3, -0.25);
  assert.equal(solverRecord.manifest.manifestVersion, "urban-external-solver-run-1.0");
  assert.equal(solverRecord.manifest.solverCaseKey, payload.solverCaseKey);
  assert.equal(solverRecord.manifest.inputFingerprint, undefined);
});
