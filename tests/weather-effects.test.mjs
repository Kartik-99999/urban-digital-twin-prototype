import test from "node:test";
import assert from "node:assert/strict";
import { RAINFALL_PATTERNS } from "../src/model.js";
import { rainfallIntensityMmHr } from "../src/weather-effects.js";

test("uniform six-interval rainfall preserves the event mean intensity", () => {
  const forcing = { totalMm: 150, durationMinutes: 180, weights: [1, 1, 1, 1, 1, 1] };
  for (const minute of [0, 29.9, 30, 89.9, 150]) {
    assert.equal(rainfallIntensityMmHr(forcing, minute), 50);
  }
  assert.equal(rainfallIntensityMmHr(forcing, 180), 0);
});

test("weighted intensity follows the selected event interval and integrates to total rainfall", () => {
  const forcing = { totalMm: 96, durationMinutes: 60, weights: [0, 1, 2, 3, 2, 0] };
  const intensities = forcing.weights.map((_, index) => rainfallIntensityMmHr(forcing, index * 10));
  assert.deepEqual(intensities, [0, 72, 144, 216, 144, 0]);
  const recoveredRainfallMm = intensities.reduce((sum, intensity) => sum + intensity / 6, 0);
  assert.ok(Math.abs(recoveredRainfallMm - forcing.totalMm) < 1e-12);
});

test("all built-in hyetographs conserve their event rainfall in the display forcing", () => {
  const totalMm = 127.3;
  const durationMinutes = 73;
  const intervalMinutes = durationMinutes / 6;
  for (const [name, pattern] of Object.entries(RAINFALL_PATTERNS)) {
    const rainfallMm = pattern.weights.reduce((sum, weight, index) => (
      sum + rainfallIntensityMmHr({ totalMm, durationMinutes, weights: pattern.weights }, index * intervalMinutes) * intervalMinutes / 60
    ), 0);
    assert.ok(Math.abs(rainfallMm - totalMm) < 1e-10, `${name} rainfall total was ${rainfallMm} mm`);
  }
});

test("rainfall forcing rejects invalid inputs and returns zero after the event", () => {
  const forcing = { totalMm: 40, durationMinutes: 60, weights: [1, 1, 1, 1, 1, 1] };
  assert.equal(rainfallIntensityMmHr(forcing, 60), 0);
  assert.throws(() => rainfallIntensityMmHr({ ...forcing, weights: [1, 1] }, 5), /contain 6/);
  assert.throws(() => rainfallIntensityMmHr({ ...forcing, weights: [0, 0, 0, 0, 0, 0] }, 5), /At least one/);
  assert.throws(() => rainfallIntensityMmHr(forcing, -1), /cannot be negative/);
  assert.throws(() => rainfallIntensityMmHr({ ...forcing, durationMinutes: 0 }, 5), /greater than zero/);
});
