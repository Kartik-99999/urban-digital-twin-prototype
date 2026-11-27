import test from "node:test";
import assert from "node:assert/strict";
import { createSyntheticGrid, createSyntheticDrains } from "../src/model.js";
import { runRainfallScenario } from "../src/scenario.js";
import { createSyntheticRenderResult, validateSimulationResult } from "../src/simulation-result.js";
import { WGS84_LOCAL_FRAME_ID, WGS84_LOCAL_FRAME_TRANSFORM } from "../src/geodesy.js";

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
  assert.equal(result.version, 2);
  assert.equal(result.spatialReference.horizontal.id, WGS84_LOCAL_FRAME_ID);
  assert.equal(result.spatialReference.horizontal.transform, WGS84_LOCAL_FRAME_TRANSFORM);
  assert.equal(result.spatialReference.horizontal.anchorWgs84.ellipsoidHeightM, 0);
  assert.equal(result.quality.classification, "synthetic-screening-output");
  assert.ok(result.quality.warnings.some((warning) => /timestep sensitivity/.test(warning)));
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

test("renderer contract rejects version-one coordinates with ambiguous approximate transforms", async () => {
  const { result } = await makeResult();
  const legacy = structuredClone(result);
  legacy.version = 1;
  legacy.spatialReference.horizontal.id = "LOCAL:APPROX-ROYAPURAM-ENU";
  legacy.spatialReference.horizontal.transform = "Approximate local plane using fixed metres-per-degree; not a survey CRS transform.";
  delete legacy.spatialReference.horizontal.anchorWgs84.ellipsoidHeightM;
  assert.throws(() => validateSimulationResult(legacy), /Unsupported simulation result format or version/);
});
