import test from "node:test";
import assert from "node:assert/strict";
import {
  SYNTHETIC_DRAIN_BLOCKAGE_GROUPS,
  applyDrainageInterventions,
  createSyntheticDrains,
  createSyntheticGrid,
} from "../src/model.js";
import { runRainfallScenario } from "../src/scenario.js";
import { exportScenarioBundle, importScenarioBundle } from "../src/scenario-bundle.js";
import { createSyntheticRenderResult } from "../src/simulation-result.js";
import { createConsequenceGraph } from "../src/consequence-engine.js";

test("applyDrainageInterventions handles blockage, derating, and bounded custom virtual inlets", () => {
  const baseline = createSyntheticDrains(false);
  assert.equal(baseline.length, 12);
  assert.deepEqual(
    SYNTHETIC_DRAIN_BLOCKAGE_GROUPS["southern-corridor"].inletIds,
    ["existing-synthetic-1", "existing-synthetic-2", "existing-synthetic-3", "existing-synthetic-4"],
  );

  const clogged = applyDrainageInterventions(baseline, {
    blockedInletIds: SYNTHETIC_DRAIN_BLOCKAGE_GROUPS["central-crossing"].inletIds,
    blockageFraction: 1,
    addedInlets: [{ id: "custom-a", x: 300, y: -42.34, capacityM3s: 0.015 }],
  });
  assert.equal(clogged.length, 13);
  const central = clogged.find((item) => item.id === "existing-synthetic-6");
  assert.equal(central.capacityM3s, 0);
  assert.equal(central.baselineCapacityM3s, 0.008);
  assert.equal(central.kind, "blocked synthetic inlet");

  const custom = clogged.find((item) => item.id === "custom-a");
  assert.equal(custom.x, 124);
  assert.equal(custom.y, -42.3);
  assert.equal(custom.capacityM3s, 0.015);
  assert.equal(custom.kind, "virtual scenario inlet");

  const derated = applyDrainageInterventions(baseline, {
    blockedInletIds: ["existing-synthetic-1"],
    blockageFraction: 0.5,
  });
  const first = derated.find((item) => item.id === "existing-synthetic-1");
  assert.equal(first.capacityM3s, 0.004);
  assert.equal(first.kind, "derated synthetic inlet");
});

test("scenario bundles replay combined blockage and custom virtual drain interventions and reject tampered metadata", async () => {
  const cells = createSyntheticGrid();
  const baseDrains = createSyntheticDrains(false);
  const baseline = await runRainfallScenario({
    scenarioName: "Baseline",
    rainfallMm: 160,
    durationHours: 2,
    cells,
    drains: baseDrains,
  });
  const branchDrains = applyDrainageInterventions(baseDrains, {
    blockedInletIds: SYNTHETIC_DRAIN_BLOCKAGE_GROUPS["southern-corridor"].inletIds,
    blockageFraction: 0.5,
    addedInlets: [{ id: "custom-virtual-1", x: 12, y: -36, capacityM3s: 0.014 }],
  });
  const branch = await runRainfallScenario({
    scenarioName: "+1 virtual inlet · 50% blocked ×4",
    parentRunId: baseline.manifest.runId,
    rainfallMm: 160,
    durationHours: 2,
    cells,
    drains: branchDrains,
    changes: [
      { type: "add_virtual_drains", count: 1, provenance_status: "synthetic" },
      { type: "block_synthetic_inlets", count: 4, blockage_fraction: 0.5, provenance_status: "synthetic" },
    ],
  });

  const text = await exportScenarioBundle({
    baselineRunId: baseline.manifest.runId,
    createdAt: "2026-11-27T12:00:00.000Z",
    activeScenario: "branch",
    baseline,
    branch,
  });
  const imported = await importScenarioBundle(text);
  assert.equal(imported.branch.manifest.runId, branch.manifest.runId);
  assert.equal(imported.branch.inputs?.drainage?.inlets?.length ?? imported.branch.manifest.inputs.drainage.inlets.length, 13);

  const parsed = JSON.parse(text);
  const invalidFraction = structuredClone(parsed);
  invalidFraction.branch.manifest.scenarioDefinition.changes[1].blockage_fraction = 1.5;
  await assert.rejects(() => importScenarioBundle(JSON.stringify(invalidFraction)), /blockage fraction|unsupported intervention/i);

  const nonSyntheticChange = structuredClone(parsed);
  nonSyntheticChange.branch.manifest.scenarioDefinition.changes[1].provenance_status = "surveyed";
  await assert.rejects(() => importScenarioBundle(JSON.stringify(nonSyntheticChange)), /synthetic|unsupported intervention/i);
});

test("consequence graph traces synthetic inlet blockage capacity drop and non-negative corridor depth change", async () => {
  const cells = createSyntheticGrid();
  const baseDrains = createSyntheticDrains(false);
  const baseline = await runRainfallScenario({
    scenarioName: "Baseline",
    rainfallMm: 220,
    durationHours: 2,
    cells,
    drains: baseDrains,
  });
  const blockedDrains = applyDrainageInterventions(baseDrains, {
    blockedInletIds: SYNTHETIC_DRAIN_BLOCKAGE_GROUPS["all-synthetic"].inletIds,
    blockageFraction: 1,
  });
  const branch = await runRainfallScenario({
    scenarioName: "100% blocked ×12",
    parentRunId: baseline.manifest.runId,
    rainfallMm: 220,
    durationHours: 2,
    cells,
    drains: blockedDrains,
    changes: [{ type: "block_synthetic_inlets", count: 12, blockage_fraction: 1, provenance_status: "synthetic" }],
  });

  assert.ok(branch.output.metrics.storedVolumeM3 > baseline.output.metrics.storedVolumeM3);
  const graph = createConsequenceGraph({
    baseline,
    baselineRenderResult: createSyntheticRenderResult(baseline.output, baseline.manifest, { cells }),
    branch,
    branchRenderResult: createSyntheticRenderResult(branch.output, branch.manifest, { cells }),
  });

  assert.equal(graph.riskScoringDisabled, true);
  const interventionNode = graph.nodes.find((node) => node.id === "branch-virtual-intervention");
  assert.ok(interventionNode);
  assert.equal(interventionNode.supportingData.branchCapacityM3s, 0);
  assert.ok(interventionNode.value < 0);
  assert.ok(graph.branchComparisons.some((item) => item.peakDepthDeltaM > 0));
});
