import test from "node:test";
import assert from "node:assert/strict";
import { createSyntheticGrid, createSyntheticDrains } from "../src/model.js";
import { runRainfallScenario } from "../src/scenario.js";
import { createSyntheticRenderResult, validateSimulationResult } from "../src/simulation-result.js";

async function makeResult() {
  const run = await runRainfallScenario({
    scenarioName: "Render contract test",
    rainfallMm: 10,
    durationHours: 0.25,
    cells: createSyntheticGrid(),
    drains: createSyntheticDrains(false),
  });
  return { run, result: createSyntheticRenderResult(run.output, run.manifest) };
}

test("synthetic output maps to a versioned, explicit raster/time contract", async () => {
  const { run, result } = await makeResult();
  assert.equal(result.run.runId, run.manifest.runId);
  assert.equal(result.grid.rows, 32);
  assert.equal(result.grid.columns, 32);
  assert.equal(result.frames.length, run.output.steps + 1);
  assert.equal(result.frames.at(-1).timeSeconds, run.output.durationHours * 3600);
  assert.ok(Math.abs(result.statistics.maximumWaterDepthM - run.output.metrics.peakDepthM) < 1e-7);
  assert.equal(result.quality.classification, "synthetic-screening-output");
  assert.ok(Object.isFrozen(result.frames[0].waterDepthM));
});

test("renderer contract rejects frame shapes, negative depths, and dishonest summary maxima", async () => {
  const { result } = await makeResult();
  const wrongShape = structuredClone(result);
  wrongShape.frames[0].waterDepthM.pop();
  assert.throws(() => validateSimulationResult(wrongShape), /must contain 1024 values/);

  const negative = structuredClone(result);
  negative.frames[0].waterDepthM[0] = -0.1;
  assert.throws(() => validateSimulationResult(negative), /cannot be negative/);

  const falseMaximum = structuredClone(result);
  falseMaximum.statistics.maximumWaterDepthM += 1;
  assert.throws(() => validateSimulationResult(falseMaximum), /does not match/);
});

test("renderer contract rejects an undeclared raster row orientation", async () => {
  const { result } = await makeResult();
  const invalid = structuredClone(result);
  invalid.grid.rowOrder = "unknown";
  assert.throws(() => validateSimulationResult(invalid), /row order/);
});
