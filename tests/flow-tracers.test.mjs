import test from "node:test";
import assert from "node:assert/strict";
import { createSyntheticGrid, createSyntheticDrains, RAINFALL_PATTERNS } from "../src/model.js";
import { runRainfallScenario } from "../src/scenario.js";
import { createSyntheticRenderResult } from "../src/simulation-result.js";
import { FlowTracers, sampleFlowVelocity } from "../src/flow-tracers.js";

// A 4 x 4 velocity-bearing fixture: uniform eastward flow except one dry column.
function fixtureResult({ dryColumn = 3, velocity = true } = {}) {
  const cells = 16;
  const depth = Array.from({ length: cells }, (_, index) => (index % 4 === dryColumn ? 0 : 0.2));
  const frame = { index: 0, timeSeconds: 0, waterDepthM: depth };
  if (velocity) {
    frame.velocityEastMps = depth.map((d) => (d > 0 ? 0.5 : 0));
    frame.velocityNorthMps = depth.map(() => 0);
  }
  return {
    run: { producerKind: velocity ? "external-solver" : "synthetic" },
    grid: { rows: 4, columns: 4, cellSizeM: 8, originEastM: 0, originNorthM: 0, rowOrder: "south-to-north" },
    fields: { velocity: { available: velocity } },
    frames: [frame],
  };
}

test("velocity sampling interpolates wet cell centres and never extrapolates", () => {
  const result = fixtureResult();
  const centre = sampleFlowVelocity(result, 0, 12, 12);
  assert.ok(Math.abs(centre.eastMps - 0.5) < 1e-12);
  assert.equal(centre.northMps, 0);
  assert.equal(sampleFlowVelocity(result, 0, -1, 12), null, "outside the raster");
  assert.equal(sampleFlowVelocity(result, 0, 33, 12), null, "outside the raster");
  // Point inside the dry column but next to wet cells: only wet neighbours contribute.
  const nearDry = sampleFlowVelocity(result, 0, 26, 12);
  assert.ok(Math.abs(nearDry.eastMps - 0.5) < 1e-12);
  const allDry = fixtureResult({ dryColumn: -1 });
  allDry.frames[0].waterDepthM.fill(0);
  assert.equal(sampleFlowVelocity(allDry, 0, 12, 12), null, "no wet neighbour, no vector");
  assert.equal(sampleFlowVelocity(fixtureResult({ velocity: false }), 0, 12, 12), null);
});

test("tracers stay inactive for results without solver velocity, including the screening model", async () => {
  const cells = createSyntheticGrid();
  const record = await runRainfallScenario({
    scenarioName: "Baseline rainfall", rainfallMm: 150, durationHours: 3, rainfallPattern: "uniform",
    hyetographWeights: RAINFALL_PATTERNS.uniform.weights, cells, drains: createSyntheticDrains(false),
  });
  const synthetic = createSyntheticRenderResult(record.output, record.manifest, { cells });
  const tracers = new FlowTracers();
  assert.equal(tracers.setField(synthetic, 36), false);
  assert.equal(tracers.active, false);
  tracers.step(0.05);
  assert.deepEqual(tracers.trails(), []);
});

test("tracers advect downstream, respect the time-lapse factor and are deterministic", () => {
  const result = fixtureResult();
  const a = new FlowTracers({ count: 40, trailPoints: 4 });
  const b = new FlowTracers({ count: 40, trailPoints: 4 });
  assert.equal(a.setField(result, 0), true);
  b.setField(result, 0);
  a.settle(3, 0.1);
  b.settle(3, 0.1);
  assert.deepEqual(a.trails().map((t) => t.trail), b.trails().map((t) => t.trail));
  for (const tracer of a.trails()) {
    const first = tracer.trail[0];
    const last = tracer.trail[tracer.trail.length - 1];
    const expected = 0.5 * 0.1 * a.settings.timeScale * (tracer.trail.length - 1);
    assert.ok(Math.abs((last[0] - first[0]) - expected) < 1e-9, "eastward displacement equals u·dt·timeScale");
    assert.ok(Math.abs(last[1] - first[1]) < 1e-12);
    assert.ok(first[0] < 32 && last[0] <= 32);
  }
  // Between sample intervals the head advances without adding trail points.
  const c = new FlowTracers({ count: 5, trailPoints: 4 });
  c.setField(result, 0);
  c.settle(1, 0.1);
  const lengths = c.trails().map((t) => t.trail.length);
  c.step(0.02);
  assert.deepEqual(c.trails().map((t) => t.trail.length), lengths.slice(0, c.trails().length));
  // Re-binding the same result at the same frame keeps the particles running.
  const before = a.particles;
  a.setField(result, 0);
  assert.equal(a.particles, before);
});

test("trail resampling returns a fixed count of distinct, evenly spaced points", async () => {
  const { resampleTrail } = await import("../src/flow-tracers.js");
  const points = resampleTrail([[0, 0], [3, 0], [3, 4]], 8);
  assert.equal(points.length, 8);
  assert.deepEqual(points[0], [0, 0]);
  assert.deepEqual(points[7], [3, 4]);
  const steps = points.slice(1).map((point, index) => Math.hypot(point[0] - points[index][0], point[1] - points[index][1]));
  for (const step of steps) assert.ok(Math.abs(step - 1) < 1e-9, "7 m path in 7 equal steps");
  assert.equal(resampleTrail([[1, 1]], 8), null);
  assert.equal(resampleTrail([[1, 1], [1, 1]], 8), null);
});

test("allocation-free resampling matches resampleTrail and reuses its buffers", async () => {
  const { resampleTrail, resampleTrailInto } = await import("../src/flow-tracers.js");
  const trail = [[0, 0], [2, 1], [2, 5], [7, 5], [7.5, 9]];
  const out = new Float64Array(16);
  const scratch = { cumulative: new Float64Array(2) };
  assert.equal(resampleTrailInto(trail, 8, out, scratch), true);
  assert.deepEqual(Array.from({ length: 8 }, (_, i) => [out[2 * i], out[2 * i + 1]]), resampleTrail(trail, 8));
  const grown = scratch.cumulative;
  assert.ok(grown.length >= trail.length, "scratch grows to the trail length");
  assert.equal(resampleTrailInto(trail.slice(0, 3), 8, out, scratch), true);
  assert.equal(scratch.cumulative, grown, "a shorter trail reuses the same buffer");
  assert.equal(resampleTrailInto([[1, 1], [1, 1]], 8, out, scratch), false);
});
