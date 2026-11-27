import test from "node:test";
import assert from "node:assert/strict";
import { RenderPassMetrics } from "../src/render-metrics.js";

function createEvent() {
  const listeners = new Set();
  return {
    listeners,
    addEventListener(listener) { listeners.add(listener); },
    removeEventListener(listener) { listeners.delete(listener); },
    raiseEvent() { for (const listener of [...listeners]) listener(); },
  };
}

function createScene() {
  return { preRender: createEvent(), postRender: createEvent() };
}

test("render pass metrics report bounded main-thread duration samples, not FPS", () => {
  const scene = createScene();
  let now = 0;
  const metrics = new RenderPassMetrics({ scene, clock: () => now, sampleWindow: 3 });
  for (const duration of [3, 1, 4, 2]) {
    scene.preRender.raiseEvent();
    now += duration;
    scene.postRender.raiseEvent();
  }
  const summary = metrics.snapshot();
  assert.equal(summary.totalPasses, 4);
  assert.equal(summary.retainedSamples, 3);
  assert.equal(summary.minimumMs, 1);
  assert.equal(summary.medianMs, 2);
  assert.equal(summary.p95Ms, 4);
  assert.equal(summary.maximumMs, 4);
  assert.equal(summary.meanMs, 7 / 3);
  assert.equal(summary.gpuTimeIncluded, false);
  assert.equal(summary.endToEndFrameTime, false);
  assert.equal(summary.fps, false);
  assert.ok(Object.isFrozen(summary));
  metrics.destroy();
});

test("render pass metrics ignore unmatched or invalid intervals and detach cleanly", () => {
  const scene = createScene();
  const times = [1, 3, Number.NaN, 5, 4];
  const metrics = new RenderPassMetrics({ scene, clock: () => times.shift() });
  scene.postRender.raiseEvent();
  scene.preRender.raiseEvent();
  scene.postRender.raiseEvent();
  scene.preRender.raiseEvent();
  scene.postRender.raiseEvent();
  scene.preRender.raiseEvent();
  scene.postRender.raiseEvent();
  assert.equal(metrics.snapshot().totalPasses, 1);
  metrics.destroy();
  metrics.destroy();
  assert.equal(scene.preRender.listeners.size, 0);
  assert.equal(scene.postRender.listeners.size, 0);
  assert.equal(metrics.snapshot().retainedSamples, 0);
});

test("render pass metrics reject invalid scenes and sample windows", () => {
  assert.throws(() => new RenderPassMetrics({ scene: {} }), /preRender and postRender/);
  assert.throws(() => new RenderPassMetrics({ scene: createScene(), sampleWindow: 0 }), /positive integer/);
});
