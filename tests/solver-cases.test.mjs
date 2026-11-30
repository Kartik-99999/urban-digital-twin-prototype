import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createSyntheticDrains, createSyntheticGrid, RAINFALL_PATTERNS } from "../src/model.js";
import { buildDrainagePlan, trialPresetInlets } from "../src/drainage-plan.js";
import { createRunManifest } from "../src/scenario.js";
import { computeGridFingerprint, computeSolverCaseKey, solverCaseKeyMaterial } from "../src/solver-cases.js";
import { buildPilotSolverCases } from "../src/pilot-solver-cases.js";

const run = promisify(execFile);

async function manifestFor({ scenarioName = "Baseline rainfall", drains = createSyntheticDrains(false), changes = [], rainfallMm = 150, pattern = "uniform" } = {}) {
  return createRunManifest({
    scenarioName,
    rainfallMm,
    durationHours: 3,
    rainfallPattern: pattern,
    hyetographWeights: RAINFALL_PATTERNS[pattern].weights,
    drains,
    changes,
  });
}

test("drainage plan returns null for an unchanged baseline and names the two-drain preset", () => {
  const baseDrains = createSyntheticDrains(false);
  assert.equal(buildDrainagePlan({ baseDrains }), null);
  const plan = buildDrainagePlan({ baseDrains, trialDrains: true });
  assert.equal(plan.scenarioName, "Two virtual drains");
  assert.deepEqual(plan.changes, [{ type: "add_virtual_drains", count: 2, provenance_status: "synthetic" }]);
  assert.deepEqual(plan.drains.slice(-2).map((drain) => drain.id), trialPresetInlets().map((inlet) => inlet.id));
  assert.equal(plan.drains.length, 14);
});

test("drainage plan blocks a named group and rejects out-of-range fractions as full blockage", () => {
  const baseDrains = createSyntheticDrains(false);
  const plan = buildDrainagePlan({ baseDrains, blockGroupKey: "central-crossing", blockageFraction: 7 });
  assert.equal(plan.scenarioName, "100% blocked ×2");
  const blocked = plan.drains.filter((drain) => drain.capacityM3s === 0).map((drain) => drain.id);
  assert.deepEqual(blocked, ["existing-synthetic-6", "existing-synthetic-7"]);
  const derated = buildDrainagePlan({ baseDrains, blockGroupKey: "central-crossing", blockageFraction: 0.5 });
  assert.equal(derated.drains.find((drain) => drain.id === "existing-synthetic-6").capacityM3s, 0.004);
});

test("solver case key ignores names and lineage but changes with physical inputs", async () => {
  const a = await manifestFor();
  const b = await manifestFor({ scenarioName: "Renamed baseline" });
  assert.notEqual(a.runId, b.runId);
  assert.equal(await computeSolverCaseKey(a), await computeSolverCaseKey(b));
  const wetter = await manifestFor({ rainfallMm: 155 });
  assert.notEqual(await computeSolverCaseKey(a), await computeSolverCaseKey(wetter));
  const burst = await manifestFor({ pattern: "earlyBurst" });
  assert.notEqual(await computeSolverCaseKey(a), await computeSolverCaseKey(burst));
  const plan = buildDrainagePlan({ baseDrains: createSyntheticDrains(false), trialDrains: true });
  const branch = await manifestFor({ drains: plan.drains, changes: plan.changes, scenarioName: plan.scenarioName });
  assert.notEqual(await computeSolverCaseKey(a), await computeSolverCaseKey(branch));
  assert.equal(solverCaseKeyMaterial(a).outputIntervalSeconds, 300);
  assert.throws(() => solverCaseKeyMaterial({ inputs: {} }), TypeError);
});

test("grid fingerprint tolerates last-bit engine differences but not real changes", async () => {
  const cells = createSyntheticGrid();
  const first = await computeGridFingerprint(cells);
  assert.equal(first, await computeGridFingerprint(createSyntheticGrid()));
  // Chrome 158 computes cell 335 one unit in the last place lower than Node 24.
  const lastBit = cells.map((cell, index) => (index === 335 ? { ...cell, elevationM: 7.906704154946289 } : cell));
  assert.equal(cells[335].elevationM, 7.90670415494629);
  assert.equal(first, await computeGridFingerprint(lastBit));
  const altered = cells.map((cell, index) => (index === 500 ? { ...cell, elevationM: cell.elevationM + 1e-5 } : cell));
  assert.notEqual(first, await computeGridFingerprint(altered));
  await assert.rejects(() => computeGridFingerprint(cells.slice(1)), RangeError);
});

test("exported pilot cases match the keys of runs built through the interface's planner", async () => {
  const cases = await buildPilotSolverCases();
  assert.deepEqual(cases.map((item) => item.caseId), [
    "baseline-150mm-3h-uniform",
    "two-virtual-drains-150mm-3h-uniform",
    "central-crossing-blocked-150mm-3h-uniform",
  ]);
  const baseline = await manifestFor();
  assert.equal(cases[0].solverCaseKey, await computeSolverCaseKey(baseline));
  for (const solverCase of cases) {
    const volume = solverCase.rainfall.intervals.reduce((sum, item) => sum + item.depthMm, 0);
    assert.ok(Math.abs(volume - 150) < 1e-9);
    assert.equal(solverCase.grid.elevationM.length, 1024);
    assert.equal(solverCase.provenance.status, "synthetic");
  }
  const blocked = cases[2].inlets.filter((inlet) => inlet.capacityM3s === 0).map((inlet) => inlet.id);
  assert.deepEqual(blocked, ["existing-synthetic-6", "existing-synthetic-7"]);
});

test("committed solver case files are current with the browser model", async () => {
  const { stdout } = await run(process.execPath, [fileURLToPath(new URL("../scripts/export-pilot-solver-cases.mjs", import.meta.url)), "--check"]);
  assert.match(stdout, /3 committed solver cases match/);
  const committed = JSON.parse(await readFile(new URL("../benchmarks/anuga/pilot-cases/baseline-150mm-3h-uniform.json", import.meta.url), "utf8"));
  assert.equal(committed.grid.gridFingerprint, await computeGridFingerprint(createSyntheticGrid()));
});

test("case freshness tolerates last-bit engine differences but not real changes", async () => {
  const { jsonEqualWithin } = await import("../src/solver-cases.js");
  const committed = { caseId: "c", grid: { elevationM: [10.25, 3.1, -0.5] }, keys: ["a", "b"] };
  const oneUlp = structuredClone(committed);
  oneUlp.grid.elevationM[1] = 3.1 + 8.9e-16;
  assert.ok(jsonEqualWithin(committed, oneUlp));
  const moved = structuredClone(committed);
  moved.grid.elevationM[1] = 3.1 + 1e-6;
  assert.equal(jsonEqualWithin(committed, moved), false);
  assert.equal(jsonEqualWithin(committed, { ...committed, caseId: "d" }), false);
  assert.equal(jsonEqualWithin(committed, { ...committed, extra: 1 }), false);
  assert.equal(jsonEqualWithin(committed, { ...committed, keys: ["a"] }), false);
});
