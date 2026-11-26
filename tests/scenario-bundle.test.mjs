import test from "node:test";
import assert from "node:assert/strict";
import { createSyntheticDrains, createSyntheticGrid } from "../src/model.js";
import { runRainfallScenario } from "../src/scenario.js";
import { exportScenarioBundle, importScenarioBundle, MAX_SCENARIO_BUNDLE_CHARS } from "../src/scenario-bundle.js";

async function makeRunSet(withBranch = true) {
  const cells = createSyntheticGrid();
  const baseline = await runRainfallScenario({
    scenarioName: "Bundle test baseline",
    rainfallMm: 45,
    durationHours: 1,
    cells,
    drains: createSyntheticDrains(false),
  });
  const branch = withBranch ? await runRainfallScenario({
    scenarioName: "Bundle test virtual drains",
    parentRunId: baseline.manifest.runId,
    rainfallMm: 45,
    durationHours: 1,
    cells,
    drains: createSyntheticDrains(true),
    changes: [{ type: "add_virtual_drains", count: 2, provenance_status: "synthetic" }],
  }) : null;
  return {
    baselineRunId: baseline.manifest.runId,
    activeScenario: branch ? "branch" : "baseline",
    baseline,
    branch,
  };
}

test("portable scenario bundle round trips a baseline, branch, and typed result frames", async () => {
  const source = await makeRunSet(true);
  const bundleText = await exportScenarioBundle(source);
  const restored = await importScenarioBundle(bundleText);
  assert.equal(restored.baselineRunId, source.baselineRunId);
  assert.equal(restored.activeScenario, "branch");
  assert.equal(restored.branch.manifest.parentRunId, restored.baselineRunId);
  assert.ok(restored.baseline.output.frames[0].depths instanceof Float32Array);
  assert.equal(restored.storage.uploaded, false);
  assert.equal(restored.storage.importedFromBundle, true);
});

test("bundle import rejects an edited output even when its JSON shape is valid", async () => {
  const source = await makeRunSet(false);
  const bundle = JSON.parse(await exportScenarioBundle(source));
  bundle.baseline.output.frames[1].depths[0] += 0.25;
  await assert.rejects(importScenarioBundle(JSON.stringify(bundle)), /output does not match a replay/);
});

test("bundle import rejects a broken parent link and a modified input fingerprint", async () => {
  const source = await makeRunSet(true);
  const bundle = JSON.parse(await exportScenarioBundle(source));
  bundle.branch.manifest.parentRunId = null;
  await assert.rejects(importScenarioBundle(JSON.stringify(bundle)), /parent run/);

  const modified = JSON.parse(await exportScenarioBundle(source));
  modified.baseline.manifest.inputs.rainfall.total_mm += 1;
  await assert.rejects(importScenarioBundle(JSON.stringify(modified)), /fingerprint/);
});

test("bundle import enforces the size limit and JSON syntax", async () => {
  await assert.rejects(importScenarioBundle(" ".repeat(MAX_SCENARIO_BUNDLE_CHARS + 1)), /25 MB limit/);
  await assert.rejects(importScenarioBundle("{broken"), /not valid JSON/);
});
