import test from 'node:test';
import assert from 'node:assert/strict';
import { createSyntheticDrains, createSyntheticGrid } from '../src/model.js';
import { runRainfallScenario } from '../src/scenario.js';
import { createHydrologyEvidenceGraph, HYDROLOGY_EVIDENCE_GRAPH_FORMAT } from '../src/hydrology-evidence.js';

async function makeRuns() {
  const common = {
    rainfallMm: 150,
    durationHours: 3,
    cells: createSyntheticGrid(),
  };
  const baseline = await runRainfallScenario({
    ...common,
    scenarioName: 'Evidence baseline',
    drains: createSyntheticDrains(false),
  });
  const branch = await runRainfallScenario({
    ...common,
    scenarioName: 'Evidence branch',
    parentRunId: baseline.manifest.runId,
    drains: createSyntheticDrains(true),
    changes: [{ type: 'add_virtual_drains', count: 2, provenance_status: 'synthetic' }],
  });
  return { baseline, branch };
}

test('evidence graph traces recorded inputs, balance terms, spatial metrics, and unmodeled effects', async () => {
  const { baseline } = await makeRuns();
  const graph = createHydrologyEvidenceGraph({ baseline });
  assert.equal(graph.format, HYDROLOGY_EVIDENCE_GRAPH_FORMAT);
  assert.equal(graph.version, 1);
  assert.equal(graph.nodes.find((node) => node.id === 'baseline-rainfall-input').value, 150);
  assert.equal(graph.nodes.find((node) => node.id === 'baseline-rainfallVolumeM3').value, baseline.output.metrics.rainfallVolumeM3);
  assert.equal(graph.nodes.find((node) => node.id === 'baseline-drainedVolumeM3').evidence[0].path, 'output.metrics.drainedVolumeM3');
  assert.ok(graph.nodes.find((node) => node.id === 'baseline-rainfallVolumeM3').evidence.some((entry) => entry.path === 'manifest.inputs.grid.cell_size_m'));
  assert.ok(graph.nodes.find((node) => node.id === 'baseline-peakAffectedAreaM2').evidence.some((entry) => entry.path === 'output.metrics.thresholdDepthM'));
  assert.ok(graph.edges.some((edge) => edge.relation === 'water-balance-accounting'));
  assert.equal(graph.scenarioComparison.length, 0);
  assert.ok(graph.notEvaluated.some((item) => item.topic === 'Road access and traffic' && item.status === 'not-modeled'));
  assert.match(graph.limitations.join(' '), /not proof of calibrated physical cause/);
});

test('branch comparisons are exact branch-minus-baseline values with both run references', async () => {
  const { baseline, branch } = await makeRuns();
  const graph = createHydrologyEvidenceGraph({ baseline, branch });
  const drainageDelta = graph.scenarioComparison.find((item) => item.metric === 'drainedVolumeM3');
  assert.equal(drainageDelta.difference, branch.output.metrics.drainedVolumeM3 - baseline.output.metrics.drainedVolumeM3);
  assert.equal(drainageDelta.baseline.runId, baseline.manifest.runId);
  assert.equal(drainageDelta.branch.runId, branch.manifest.runId);
  assert.match(drainageDelta.interpretation, /not a calibrated or real-world causal effect/);
  assert.ok(graph.nodes.some((node) => node.id === 'branch-peakDepthM'));
});

test('evidence graph rejects mismatched rainfall volumes, balance terms, and branch lineage', async () => {
  const { baseline, branch } = await makeRuns();
  const rainfallMismatch = {
    ...baseline,
    output: { ...baseline.output, metrics: { ...baseline.output.metrics, rainfallVolumeM3: 1 } },
  };
  assert.throws(() => createHydrologyEvidenceGraph({ baseline: rainfallMismatch }), /does not match its rainfall and grid inputs/);

  const residualMismatch = {
    ...baseline,
    output: { ...baseline.output, metrics: { ...baseline.output.metrics, massBalanceErrorM3: 1 } },
  };
  assert.throws(() => createHydrologyEvidenceGraph({ baseline: residualMismatch }), /residual does not match/);

  const overdraw = {
    ...baseline,
    output: {
      ...baseline.output,
      metrics: {
        ...baseline.output.metrics,
        infiltrationVolumeM3: baseline.output.metrics.rainfallVolumeM3 + 1,
        drainedVolumeM3: 0,
        storedVolumeM3: 0,
        massBalanceErrorM3: -1,
      },
    },
  };
  assert.throws(() => createHydrologyEvidenceGraph({ baseline: overdraw }), /exceed gross rainfall input/);

  const orphanBranch = {
    ...branch,
    manifest: { ...branch.manifest, parentRunId: 'run-unrelated' },
  };
  assert.throws(() => createHydrologyEvidenceGraph({ baseline, branch: orphanBranch }), /parent run ID/);
});
