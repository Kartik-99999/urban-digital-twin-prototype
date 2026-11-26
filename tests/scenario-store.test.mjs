import test from "node:test";
import assert from "node:assert/strict";
import { makeScenarioSetRecord } from "../src/scenario-store.js";

test("saved scenario records retain the run lineage and state that they stay local", () => {
  const baseline = { manifest: { runId: "run-baseline" }, output: { frames: [] } };
  const branch = { manifest: { runId: "run-branch", parentRunId: "run-baseline" }, output: { frames: [] } };
  const record = makeScenarioSetRecord({ baseline, branch }, "branch", "2026-11-26T00:00:00.000Z");
  assert.equal(record.baselineRunId, "run-baseline");
  assert.equal(record.activeScenario, "branch");
  assert.equal(record.branch.manifest.parentRunId, record.baselineRunId);
  assert.equal(record.storage.uploaded, false);
});

test("a branch cannot be saved as active when the run set has no branch", () => {
  const resultSet = { baseline: { manifest: { runId: "run-baseline" }, output: {} }, branch: null };
  assert.throws(() => makeScenarioSetRecord(resultSet, "branch"), /no branch run exists/);
});
