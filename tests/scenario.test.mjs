import test from "node:test";
import assert from "node:assert/strict";
import { RAINFALL_PATTERNS, createSyntheticDrains, createSyntheticGrid } from "../src/model.js";
import { canonicalJson, runRainfallScenario } from "../src/scenario.js";

test("canonical JSON sorts object keys and keeps array order", () => {
  assert.equal(canonicalJson({ z: 1, a: { d: 4, b: 2 }, list: [3, 1] }), "{\"a\":{\"b\":2,\"d\":4},\"list\":[3,1],\"z\":1}");
});

test("identical scenario inputs produce a stable, frozen run manifest", async () => {
  const input = {
    scenarioName: "Baseline rainfall",
    rainfallMm: 75,
    durationHours: 2,
    cells: createSyntheticGrid(),
    drains: createSyntheticDrains(false),
  };
  const first = await runRainfallScenario(input);
  const second = await runRainfallScenario(input);
  assert.equal(first.manifest.runId, second.manifest.runId);
  assert.match(first.manifest.inputFingerprint, /^sha256:[a-f0-9]{64}$/);
  assert.equal(first.manifest.parentRunId, null);
  assert.equal(first.manifest.inputs.drainage.provenance_status, "synthetic");
  assert.ok(Object.isFrozen(first.manifest));
  assert.ok(Object.isFrozen(first.manifest.inputs.drainage.inlets));
});

test("the run fingerprint changes when the hyetograph changes", async () => {
  const baseInput = {
    scenarioName: "Pattern test",
    rainfallMm: 75,
    durationHours: 2,
    cells: createSyntheticGrid(),
    drains: createSyntheticDrains(false),
  };
  const uniform = await runRainfallScenario(baseInput);
  const burst = await runRainfallScenario({
    ...baseInput,
    rainfallPattern: "earlyBurst",
    hyetographWeights: RAINFALL_PATTERNS.earlyBurst.weights,
  });
  assert.notEqual(uniform.manifest.runId, burst.manifest.runId);
  assert.equal(burst.manifest.inputs.rainfall.temporal_pattern, "earlyBurst");
  assert.deepEqual(burst.manifest.inputs.rainfall.hyetograph_interval_weights, RAINFALL_PATTERNS.earlyBurst.weights);
});

test("a virtual drain run records its baseline parent and distinct inputs", async () => {
  const cells = createSyntheticGrid();
  const baseline = await runRainfallScenario({
    scenarioName: "Baseline rainfall",
    rainfallMm: 75,
    durationHours: 2,
    cells,
    drains: createSyntheticDrains(false),
  });
  const branch = await runRainfallScenario({
    scenarioName: "Two virtual drains",
    parentRunId: baseline.manifest.runId,
    rainfallMm: 75,
    durationHours: 2,
    cells,
    drains: createSyntheticDrains(true),
    changes: [{ type: "add_virtual_drains", count: 2, provenance_status: "synthetic" }],
  });
  assert.equal(branch.manifest.parentRunId, baseline.manifest.runId);
  assert.notEqual(branch.manifest.runId, baseline.manifest.runId);
  assert.equal(branch.manifest.scenarioDefinition.changes[0].count, 2);
  assert.ok(branch.output.metrics.drainedVolumeM3 > baseline.output.metrics.drainedVolumeM3);
});
