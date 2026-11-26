import test from "node:test";
import assert from "node:assert/strict";
import {
  checkExcavation,
  createSyntheticDrains,
  createSyntheticGrid,
  RAINFALL_PATTERNS,
  simulateRainfall,
} from "../src/model.js";

test("the generated grid has the declared synthetic extent", () => {
  const cells = createSyntheticGrid();
  assert.equal(cells.length, 32 * 32);
  assert.ok(cells.every((cell) => Number.isFinite(cell.elevationM)));
  assert.ok(cells.some((cell) => cell.landCover === "synthetic pervious"));
});

test("zero rainfall produces no stored water", () => {
  const result = simulateRainfall({ rainfallMm: 0, durationHours: 1 });
  assert.equal(result.metrics.rainfallVolumeM3, 0);
  assert.equal(result.metrics.storedVolumeM3, 0);
  assert.equal(result.metrics.peakDepthM, 0);
  assert.equal(result.metrics.massBalanceErrorM3, 0);
});

test("rainfall routing closes the water balance within floating point tolerance", () => {
  const result = simulateRainfall({ rainfallMm: 150, durationHours: 3 });
  assert.ok(Math.abs(result.metrics.massBalanceErrorM3) < 1e-7);
  assert.ok(result.metrics.storedVolumeM3 > 0);
  assert.ok(result.metrics.infiltrationVolumeM3 > 0);
  assert.ok(result.metrics.drainedVolumeM3 > 0);
  assert.equal(result.frames.length, result.steps + 1);
});

test("excavation check identifies a crossing in synthetic records", () => {
  const result = checkExcavation({ x: 0, y: -42, widthM: 2, lengthM: 20, depthM: 2 });
  assert.equal(result.status, "potential-conflict");
  assert.ok(result.direct.some((asset) => asset.type === "Water"));
});

test("rotated excavation geometry does not use its oversized axis-aligned bounds", () => {
  const asset = {
    id: "outside-corner",
    name: "Line beyond rotated trench",
    type: "Test",
    depthTopM: 0.5,
    depthBottomM: 1,
    coordinates: [[3.8, -3.8], [4, -3.6]],
  };
  const result = checkExcavation({ x: 0, y: 0, widthM: 2, lengthM: 10, depthM: 2, angleDeg: 45 }, [asset]);
  assert.equal(result.status, "no-recorded-conflict");
  assert.equal(result.direct.length, 0);
});

test("trial drains are marked as virtual and only add synthetic assets", () => {
  const baseline = createSyntheticDrains(false);
  const withTrial = createSyntheticDrains(true);
  assert.equal(withTrial.length, baseline.length + 2);
  assert.ok(withTrial.slice(-2).every((drain) => drain.kind === "virtual scenario inlet"));
  assert.ok(withTrial.every((drain) => drain.provenance.status === "synthetic"));
});

test("the trial drain branch changes the model output and preserves water balance", () => {
  const cells = createSyntheticGrid();
  const baseline = simulateRainfall({ rainfallMm: 150, durationHours: 3, cells, drains: createSyntheticDrains(false) });
  const trial = simulateRainfall({ rainfallMm: 150, durationHours: 3, cells, drains: createSyntheticDrains(true) });
  assert.ok(trial.metrics.drainedVolumeM3 > baseline.metrics.drainedVolumeM3);
  assert.ok(trial.metrics.storedVolumeM3 < baseline.metrics.storedVolumeM3);
  assert.ok(Math.abs(trial.metrics.massBalanceErrorM3) < 1e-7);
});

test("hyetograph timing changes early frames while preserving total rainfall mass", () => {
  const cells = createSyntheticGrid();
  const drains = createSyntheticDrains(false);
  const uniform = simulateRainfall({ rainfallMm: 60, durationHours: 3, cells, drains });
  const early = simulateRainfall({
    rainfallMm: 60,
    durationHours: 3,
    cells,
    drains,
    rainfallPattern: "earlyBurst",
    hyetographWeights: RAINFALL_PATTERNS.earlyBurst.weights,
  });
  const firstFrameVolume = (result) => Array.from(result.frames[1].depths).reduce((sum, depth) => sum + depth, 0) * 64;
  assert.ok(firstFrameVolume(early) > firstFrameVolume(uniform));
  assert.ok(Math.abs(early.metrics.rainfallVolumeM3 - uniform.metrics.rainfallVolumeM3) < 1e-8);
  assert.ok(Math.abs(early.metrics.massBalanceErrorM3) < 1e-7);
  assert.equal(early.rainfallPattern, "earlyBurst");
});

test("each built-in rainfall profile is consumed and keeps the event total", () => {
  const cells = createSyntheticGrid();
  const drains = createSyntheticDrains(false);
  const firstFrameVolume = (result) => Array.from(result.frames[1].depths).reduce((sum, depth) => sum + depth, 0) * 64;
  const results = Object.entries(RAINFALL_PATTERNS).map(([rainfallPattern, pattern]) => simulateRainfall({
    rainfallMm: 60,
    durationHours: 3,
    cells,
    drains,
    rainfallPattern,
    hyetographWeights: pattern.weights,
  }));

  for (const result of results) {
    assert.ok(Math.abs(result.metrics.rainfallVolumeM3 - 60 / 1000 * 32 * 32 * 64) < 1e-8);
    assert.ok(Math.abs(result.metrics.massBalanceErrorM3) < 1e-7);
  }
  assert.equal(new Set(results.map(firstFrameVolume)).size, results.length);
});
