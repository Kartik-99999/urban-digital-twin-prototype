import test from "node:test";
import assert from "node:assert/strict";
import { createSyntheticGrid, createSyntheticDrains } from "../src/model.js";
import { runRainfallScenario } from "../src/scenario.js";
import {
  createComparisonRenderDelta,
  createSyntheticRenderResult,
  describeSampleVelocity,
  describeSampleWetness,
  sampleComparisonDeltaAtLocal,
  sampleSimulationFieldAtLocal,
  validateSimulationResult,
} from "../src/simulation-result.js";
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

test("render contract exposes bed elevation, derived stage, explicit thresholds, and cell sampling", async () => {
  const cells = createSyntheticGrid();
  const run = await runRainfallScenario({
    scenarioName: "Multi-field synthetic test",
    rainfallMm: 50,
    durationHours: 0.5,
    cells,
    drains: createSyntheticDrains(false),
  });
  const result = createSyntheticRenderResult(run.output, run.manifest, { cells });
  assert.equal(result.fields.bedElevation.available, true);
  assert.equal(result.fields.waterSurfaceStage.available, true);
  assert.equal(result.fields.waterSurfaceStage.source, "derived-from-bed-plus-depth");
  assert.equal(result.fields.velocity.available, false);
  assert.equal(result.staticFields.bedElevationM.length, 1024);

  const centerSample = sampleSimulationFieldAtLocal(result, result.frames.length - 1, 4, 4);
  assert.equal(centerSample.inBounds, true);
  assert.equal(centerSample.column, 16);
  assert.equal(centerSample.row, 16);
  assert.equal(centerSample.cellCenterEastM, 4);
  assert.equal(centerSample.cellCenterNorthM, 4);
  assert.ok(Math.abs(centerSample.waterSurfaceStageM - (centerSample.bedElevationM + centerSample.waterDepthM)) < 1e-12);
  assert.equal(centerSample.velocityEastMps, null);
  assert.equal(centerSample.speedMps, null);
  assert.equal(centerSample.solverWetThresholdM, 0.0001);
  assert.equal(centerSample.displayThresholdM, 0.004);

  const outside = sampleSimulationFieldAtLocal(result, 0, 500, 0);
  assert.deepEqual(outside, { inBounds: false, eastM: 500, northM: 0 });
});

test("render contract validates external-style stage/velocity payloads and rejects inconsistent fields", () => {
  const payload = {
    format: "urban-simulation-result",
    version: 2,
    run: { runId: "run-1", scenarioId: "scen-1", scenarioName: "Solver check", modelId: "test-2d", modelVersion: "1.0", producerKind: "solver-test" },
    spatialReference: {
      horizontal: { id: WGS84_LOCAL_FRAME_ID, axisOrder: ["east", "north"], units: "m", anchorWgs84: { longitudeDeg: 80.265, latitudeDeg: 13.075, ellipsoidHeightM: 0 }, transform: WGS84_LOCAL_FRAME_TRANSFORM },
      vertical: { datum: "MSL-test", units: "m", description: "Test datum" },
    },
    grid: { kind: "regular-raster", rows: 2, columns: 2, cellSizeM: 10, originEastM: 0, originNorthM: 0, rowOrder: "north-to-south", cellValueLocation: "cell-center" },
    time: { unit: "s", epoch: "relative-to-simulation-start", frameCount: 1, nominalStepSeconds: 60 },
    fields: {
      waterDepth: { available: true, units: "m", location: "cell-center", wetDryThresholdM: 0.001 },
      bedElevation: { available: true, units: "m", location: "cell-center", verticalDatum: "MSL-test" },
      waterSurfaceStage: { available: true, units: "m", location: "cell-center", source: "model-output", verticalDatum: "MSL-test" },
      velocity: { available: true, units: "m/s", location: "cell-center", components: ["east", "north"] },
    },
    staticFields: { bedElevationM: [5, 5, 4, 4] },
    frames: [{
      index: 0,
      timeSeconds: 0,
      waterDepthM: [0.002, 0.05, 0, 0.1],
      waterSurfaceStageM: [5.002, 5.05, 4, 4.1],
      velocityEastMps: [0, 0.3, 0, 0],
      velocityNorthMps: [0, 0.4, 0, -0.5],
    }],
    statistics: { maximumWaterDepthM: 0.1, maximumSpeedMps: 0.5 },
    quality: { classification: "test-payload", validationStatus: "unvalidated", warnings: [] },
  };
  const valid = validateSimulationResult(payload);
  const topLeft = sampleSimulationFieldAtLocal(valid, 0, 5, 15);
  assert.equal(topLeft.row, 0);
  assert.equal(topLeft.column, 0);
  assert.equal(topLeft.wetBySolverThreshold, true);
  assert.equal(topLeft.visibleInRenderer, false);

  const topRight = sampleSimulationFieldAtLocal(valid, 0, 15, 15);
  assert.ok(Math.abs(topRight.speedMps - 0.5) < 1e-12);
  assert.ok(Math.abs(topRight.flowAzimuthDeg - Math.atan2(0.3, 0.4) * 180 / Math.PI) < 1e-9);

  const belowBed = structuredClone(payload);
  belowBed.frames[0].waterSurfaceStageM[0] = 4.5;
  assert.throws(() => validateSimulationResult(belowBed), /below bed elevation/);

  const badSpeedMax = structuredClone(payload);
  badSpeedMax.statistics.maximumSpeedMps = 9.9;
  assert.throws(() => validateSimulationResult(badSpeedMax), /maximum velocity speed/);

  const missingVelocityComponent = structuredClone(payload);
  delete missingVelocityComponent.frames[0].velocityNorthMps;
  assert.throws(() => validateSimulationResult(missingVelocityComponent), /must be a numeric array/);
});

test("comparison render delta aligns frames and cells without extrapolating outside bounds", () => {
  const makePairPayload = (runId, frames) => ({
    format: "urban-simulation-result",
    version: 2,
    run: { runId, scenarioId: "scen-delta", scenarioName: runId, modelId: "m", modelVersion: "1", producerKind: "synthetic" },
    spatialReference: {
      horizontal: {
        id: WGS84_LOCAL_FRAME_ID,
        axisOrder: ["east", "north"],
        units: "m",
        anchorWgs84: { longitudeDeg: 80.265, latitudeDeg: 13.075, ellipsoidHeightM: 0 },
        transform: WGS84_LOCAL_FRAME_TRANSFORM,
      },
      vertical: { datum: "unknown-relative-synthetic", units: "m", description: "Relative" },
    },
    grid: { kind: "regular-raster", rows: 1, columns: 2, cellSizeM: 10, originEastM: -10, originNorthM: -5, rowOrder: "south-to-north", cellValueLocation: "cell-center" },
    time: { unit: "s", epoch: "relative-to-simulation-start", frameCount: frames.length, nominalStepSeconds: 60 },
    fields: { waterDepth: { available: true, units: "m", location: "cell-center", wetDryThresholdM: 0.0001 } },
    frames,
    statistics: { maximumWaterDepthM: Math.max(...frames.flatMap((frame) => frame.waterDepthM)) },
    quality: { classification: "synthetic-screening-output", validationStatus: "not-calibrated-or-field-validated", warnings: [] },
  });

  const baseline = makePairPayload("base-1", [
    { index: 0, timeSeconds: 0, waterDepthM: [0.02, 0.05] },
    { index: 1, timeSeconds: 60, waterDepthM: [0.06, 0.04] },
  ]);
  const branch = makePairPayload("branch-1", [
    { index: 0, timeSeconds: 0, waterDepthM: [0.02, 0.03] },
    { index: 1, timeSeconds: 60, waterDepthM: [0.02, 0.09] },
  ]);

  const delta = createComparisonRenderDelta(baseline, branch);
  assert.equal(delta.format, "urban-simulation-comparison-delta");
  assert.equal(delta.baselineRunId, "base-1");
  assert.equal(delta.branchRunId, "branch-1");
  assert.ok(Math.abs(delta.statistics.maximumIncreaseM - 0.05) < 1e-6);
  assert.ok(Math.abs(delta.statistics.maximumDecreaseM + 0.04) < 1e-6);
  assert.ok(Math.abs(delta.statistics.maximumAbsDeltaM - 0.05) < 1e-6);

  const westSample = sampleComparisonDeltaAtLocal(delta, 1, -5, 0, { baselineResult: baseline, branchResult: branch });
  assert.equal(westSample.inBounds, true);
  assert.ok(Math.abs(westSample.depthDeltaM + 0.04) < 1e-6);
  assert.equal(westSample.baselineDepthM, 0.06);
  assert.equal(westSample.branchDepthM, 0.02);

  const eastSample = sampleComparisonDeltaAtLocal(delta, 1, 5, 0, { baselineResult: baseline, branchResult: branch });
  assert.ok(Math.abs(eastSample.depthDeltaM - 0.05) < 1e-6);
  assert.deepEqual(sampleComparisonDeltaAtLocal(delta, 1, 99, 0), { inBounds: false, eastM: 99, northM: 0 });

  const mismatchedGrid = structuredClone(branch);
  mismatchedGrid.grid.columns = 3;
  mismatchedGrid.frames = [
    { index: 0, timeSeconds: 0, waterDepthM: [0.02, 0.03, 0] },
    { index: 1, timeSeconds: 60, waterDepthM: [0.02, 0.09, 0] },
  ];
  assert.throws(() => createComparisonRenderDelta(baseline, mismatchedGrid), /grids must match/);

  const mismatchedTime = structuredClone(branch);
  mismatchedTime.frames[1].timeSeconds = 120;
  assert.throws(() => createComparisonRenderDelta(baseline, mismatchedTime), /timestamp mismatch/);
});

test("a shallow-frozen external payload is revalidated after a nested frame changes", async () => {
  const { result } = await makeResult();
  const external = Object.freeze(structuredClone(result));
  validateSimulationResult(external);
  external.frames[0].waterDepthM[0] = -1;
  assert.throws(() => sampleSimulationFieldAtLocal(external, 0, 0, 0), /cannot be negative/);
});

test("probe wording names the threshold its own producer applies", () => {
  const base = { displayThresholdM: 0.004, visibleInRenderer: false, speedMps: null, flowAzimuthDeg: null };
  const solverShallow = { ...base, producerKind: "external-solver", solverWetThresholdM: 0.001, wetBySolverThreshold: false, speedMps: 0, flowAzimuthDeg: null };
  assert.equal(describeSampleWetness(solverShallow), "below 1 mm solver velocity-output depth");
  assert.equal(describeSampleVelocity(solverShallow), "speed 0.00 m/s");
  const screeningDry = { ...base, producerKind: "synthetic", solverWetThresholdM: 0.0001, wetBySolverThreshold: false };
  assert.equal(describeSampleWetness(screeningDry), "dry (< 0.1 mm routing cutoff)");
  assert.equal(describeSampleVelocity(screeningDry), "velocity not emitted");
  assert.equal(describeSampleWetness({ ...screeningDry, wetBySolverThreshold: true, visibleInRenderer: true }), "wet (above 4 mm display)");
  assert.equal(describeSampleWetness({ ...base, solverWetThresholdM: null, wetBySolverThreshold: null }), "wet/dry threshold not reported");
  assert.equal(describeSampleVelocity({ ...base, speedMps: 0.256, flowAzimuthDeg: 91.6 }), "speed 0.26 m/s @ 92°");
});
