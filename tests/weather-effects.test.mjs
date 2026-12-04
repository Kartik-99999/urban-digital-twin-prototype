import test from "node:test";
import assert from "node:assert/strict";
import { RAINFALL_PATTERNS } from "../src/model.js";
import { RainOverlay, rainfallIntensityMmHr } from "../src/weather-effects.js";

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

test("decorative wet film accumulates, decays across dry intervals and replays without frame history", async () => {
  const { rainfallSurfaceExposureMmHr } = await import("../src/weather-effects.js");
  const forcing = { totalMm: 48, durationMinutes: 60, weights: [0, 1, 0, 1, 0, 0] };
  assert.equal(rainfallSurfaceExposureMmHr(forcing, 10), 0);
  const firstPulse = rainfallSurfaceExposureMmHr(forcing, 20);
  assert.ok(Math.abs(firstPulse - 144 * (1 - Math.exp(-10 / 12))) < 1e-10);
  assert.equal(rainfallIntensityMmHr(forcing, 20), 0);
  assert.ok(rainfallSurfaceExposureMmHr(forcing, 25) < firstPulse);
  assert.ok(rainfallSurfaceExposureMmHr(forcing, 25) > 0);
  assert.ok(rainfallSurfaceExposureMmHr(forcing, 80) < rainfallSurfaceExposureMmHr(forcing, 60));
  assert.equal(rainfallSurfaceExposureMmHr(forcing, 20), firstPulse);
  assert.equal(rainfallSurfaceExposureMmHr({ ...forcing, totalMm: 0 }, 80), 0);
});

function rainHarness(t, reducedMotion = false) {
  const previousWindow = globalThis.window;
  t.after(() => { globalThis.window = previousWindow; });
  const raf = new Map();
  let id = 0;
  globalThis.window = {
    matchMedia: () => ({ matches: reducedMotion }),
    addEventListener() {},
    removeEventListener() {},
    requestAnimationFrame(callback) {
      raf.set(++id, callback);
      return id;
    },
    cancelAnimationFrame: (handle) => raf.delete(handle),
  };
  const calls = { clear: 0, veil: 0, strokes: 0 };
  const context = {
    setTransform() {},
    createLinearGradient: () => ({ addColorStop() {} }),
    clearRect: () => { calls.clear++; },
    fillRect: () => { calls.veil++; },
    moveTo() {},
    lineTo() {},
    beginPath() {},
    stroke: () => { calls.strokes++; },
  };
  const overlay = new RainOverlay({ clientWidth: 640, clientHeight: 400, getContext: () => context });
  return {
    calls, overlay, raf,
    step(time) {
      const next = raf.entries().next().value;
      assert.ok(next, "a rain frame is pending");
      const [handle, callback] = next;
      raf.delete(handle);
      callback(time);
    },
  };
}

test("animated rain eases in and out using batched streaks and a cinematic-only veil", (t) => {
  const { overlay, calls, raf, step } = rainHarness(t);
  overlay.setState({ active: true, intensityMmHr: 100, cinematic: true });
  step(0);
  assert.equal(overlay.strength, 0);
  step(40);
  assert.ok(overlay.strength > 0 && overlay.strength < 0.8);
  assert.equal(calls.strokes, 2);
  assert.equal(calls.veil, 1);
  const beforeTail = overlay.strength;
  overlay.setState({ active: true, intensityMmHr: 0, cinematic: false });
  step(80);
  assert.ok(overlay.strength < beforeTail && overlay.strength > 0);
  assert.equal(calls.veil, 1);
  for (let time = 120; raf.size && time < 2_001; time += 40) step(time);
  assert.equal(overlay.strength, 0);
  assert.equal(raf.size, 0);
  overlay.destroy();
});

test("reduced motion paints a single static storm and clears immediately outside the water view", (t) => {
  const { overlay, calls, raf } = rainHarness(t, true);
  overlay.setState({ active: true, intensityMmHr: 100, cinematic: true, night: true });
  assert.equal(calls.veil, 1);
  assert.equal(calls.strokes, 2);
  assert.equal(raf.size, 0);
  overlay.setState({ active: false, intensityMmHr: 100, cinematic: true });
  assert.equal(overlay.strength, 0);
  assert.equal(calls.veil, 1);
  overlay.destroy();
});
