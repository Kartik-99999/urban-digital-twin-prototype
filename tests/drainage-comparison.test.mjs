import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { compareVerifiedDrainage } from "../src/drainage-comparison.js";
import { createSyntheticGrid } from "../src/model.js";
import { buildPilotSolverCases } from "../src/pilot-solver-cases.js";
import { runRainfallScenario } from "../src/scenario.js";
import { createMatchedSolverRunRecord, createSolverRenderResult, parseVerifiedSolverPayload } from "../src/solver-results.js";

const root = new URL("../data/solver-results/anuga-pilot/", import.meta.url);
const catalogue = JSON.parse(await readFile(new URL("catalog.json", root)));
const cases = await buildPilotSolverCases();
const cells = createSyntheticGrid();

async function run(index, { baseline = null, browserParentId = baseline?.manifest.model.producer.matchedBrowserRunId ?? null,
  rainfallMm = 150, scenarioName = cases[index].title } = {}) {
  const item = cases[index];
  const entry = catalogue.entries.find(({ caseId }) => caseId === item.caseId);
  const bytes = await readFile(new URL(entry.file, root));
  const payload = await parseVerifiedSolverPayload(bytes, entry);
  const browserRecord = await runRainfallScenario({
    scenarioName,
    parentRunId: browserParentId,
    rainfallMm,
    durationHours: 3,
    cells,
    drains: item.keyInputs.drainage.inlets.map(({ id, kind, local_position_m, capacity_m3_per_s, provenance }) => ({
      id, kind, x: local_position_m.east, y: local_position_m.north, capacityM3s: capacity_m3_per_s, provenance,
    })),
  });
  const renderResult = await createSolverRenderResult(payload, entry, { cells });
  return createMatchedSolverRunRecord({ payload, renderResult, browserRecord }, baseline);
}

test("verified pilot drainage results expose aligned metrics, true deltas and actual inlet changes", async () => {
  const baseline = await run(0);
  const options = await Promise.all([1, 2].map((index) => run(index, { baseline })));
  const [added, blocked] = options.map((branch) => compareVerifiedDrainage(baseline, branch));
  assert.equal(added.status, "ready");
  assert.equal(blocked.status, "ready");
  assert.deepEqual(added.period, { startSeconds: 0, endSeconds: 10_800, frameCount: 37 });
  assert.equal(added.depthThresholdM, 0.05);
  assert.deepEqual(added.intervention.added, ["trial-synthetic-1", "trial-synthetic-2"]);
  assert.ok(added.intervention.inlets.every(({ original, proposed }) => !original && proposed.capacityM3s > 0));
  assert.equal(blocked.intervention.changed.length, 2);
  assert.ok(blocked.intervention.inlets.every(({ original, proposed }) => original.capacityM3s > 0 && proposed.capacityM3s === 0));
  assert.equal(blocked.producer.solver, "ANUGA");
  assert.equal(blocked.original.status, "verified");
  assert.equal(blocked.proposal.runId, options[1].manifest.runId);
  assert.notEqual(blocked.original.resultSha256, blocked.proposal.resultSha256);
  const [original, proposal] = [baseline, options[1]].map((record) => record.output.metrics.drainedVolumeM3);
  const capture = blocked.rows.find(({ key }) => key === "drainedVolumeM3");
  assert.deepEqual([capture.original, capture.proposed, capture.delta], [original, proposal, proposal - original]);
  const extent = blocked.rows.find(({ key }) => key === "affectedAreaM2");
  assert.equal(extent.proposed, options[1].output.final.affectedAreaM2);
  assert.ok(blocked.rows.every(({ original: a, proposed: b, delta }) => delta === b - a));
});

test("unverified, stale and unchanged runs yield reasons without numeric deltas", async () => {
  const baseline = await run(0);
  const branch = await run(2, { baseline });
  const samePhysicsOtherLineage = await run(0, { scenarioName: "Separate baseline scenario" });
  assert.equal(samePhysicsOtherLineage.manifest.runId, baseline.manifest.runId);
  assert.match(compareVerifiedDrainage(samePhysicsOtherLineage, branch).reason, /different baseline/);
  const duplicate = await run(0, { baseline });
  for (const [record, pattern] of [
    [{ ...branch }, /need verified/], [duplicate, /same inlet/],
  ]) {
    const result = compareVerifiedDrainage(baseline, record);
    assert.equal(result.status, "incompatible");
    assert.match(result.reason, pattern);
    assert.ok(!Object.hasOwn(result, "rows"));
  }
});

test("byte verification cannot bind a solver result to a different physical case", async () => {
  await assert.rejects(run(1, { rainfallMm: 120 }), /does not match the selected scenario inputs/);
  await assert.rejects(run(1, { baseline: await run(0), browserParentId: "another-scenario" }), /different browser baseline/);
});
