import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDrainageAlternative, drainageParetoFrontier } from "../benchmarks/anuga/evaluate-drainage-options.mjs";

test("the four fixed cases vary only the location of one added synthetic capacity sink", async () => {
  const baseline = await buildDrainageAlternative("baseline");
  const coordinates = { west: [-36, -52, 299], center: [-4, -52, 303], east: [28, -52, 307] };
  const alternatives = await Promise.all(Object.keys(coordinates).map(buildDrainageAlternative));
  const cases = [baseline, ...alternatives].map(({ input }) => input);
  assert.equal(new Set(cases.map(({ solverCaseKey }) => solverCaseKey)).size, 4);
  assert.deepEqual(baseline.input.keyInputs.rainfall.hyetograph_interval_weights, [1, 1, 1, 1, 1, 1]);
  assert.equal(baseline.input.rainfall.totalMm, 120);
  assert.deepEqual(baseline.input.output, { intervalSeconds: 300, finalTimeSeconds: 10800 });
  assert.equal(baseline.intervention, null);

  for (const [index, [name, [eastM, northM, cellIndex]]] of Object.entries(coordinates).entries()) {
    const { input, browserRecord, intervention } = alternatives[index];
    assert.deepEqual(intervention, { id: "custom-virtual-1", eastM, northM, capacityM3s: 0.012, cellIndex }, name);
    assert.equal(browserRecord.manifest.parentRunId, baseline.browserRecord.manifest.runId, name);
    assert.equal(input.parentCaseId, baseline.input.caseId, name);
    assert.deepEqual(input.grid, baseline.input.grid, name);
    assert.deepEqual(input.rainfall, baseline.input.rainfall, name);
    assert.deepEqual(input.output, baseline.input.output, name);
    assert.equal(input.boundary, baseline.input.boundary, name);
    assert.deepEqual(input.inlets.filter(({ id }) => id !== intervention.id), baseline.input.inlets, name);
    assert.equal(input.inlets.length, baseline.input.inlets.length + 1, name);
  }
  await assert.rejects(buildDrainageAlternative("different"), /Unknown drainage option/);
});

test("Pareto comparison retains competing trade-offs and exact ties", () => {
  const option = (label, finalStorageM3, finalInundatedAreaM2, finalProbeDepthM) => ({
    option: label, metrics: { finalStorageM3, finalInundatedAreaM2, finalProbeDepthM },
  });
  const values = [option("A", 3, 2, 1), option("B", 1, 2, 3), option("C", 3, 2, 1), option("D", 3, 3, 4)];
  assert.deepEqual(drainageParetoFrontier(values), [
    { option: "A", nondominated: true, dominatedBy: [] },
    { option: "B", nondominated: true, dominatedBy: [] },
    { option: "C", nondominated: true, dominatedBy: [] },
    { option: "D", nondominated: false, dominatedBy: ["A", "B", "C"] },
  ]);
});

test("Pareto comparison refuses ambiguous option IDs and invalid physical metrics", () => {
  const row = { option: "A", metrics: { finalStorageM3: 2, finalInundatedAreaM2: 5, finalProbeDepthM: 2 } };
  assert.throws(() => drainageParetoFrontier([row, row]), /unique/);
  assert.throws(() => drainageParetoFrontier([{ ...row, metrics: { ...row.metrics, finalProbeDepthM: Infinity } }]), /nonnegative/);
  assert.throws(() => drainageParetoFrontier([{ ...row, metrics: { ...row.metrics, finalStorageM3: -1 } }]), /nonnegative/);
});
