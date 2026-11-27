import { RAINFALL_PATTERNS, STUDY, createSyntheticGrid } from "./model.js";
import { MANIFEST_VERSION, MODEL_VERSION, canonicalJson, runRainfallScenario, verifyRunManifest } from "./scenario.js";

export const SCENARIO_BUNDLE_FORMAT = "urban-digital-twin-scenario-bundle";
export const SCENARIO_BUNDLE_VERSION = 1;
export const MAX_SCENARIO_BUNDLE_CHARS = 25 * 1024 * 1024;

const MANIFEST_KEYS = ["manifestVersion", "scenarioId", "runId", "inputFingerprint", "parentRunId", "scenarioName", "createdAt", "scenarioDefinition", "inputs", "model"];
const RUN_KEYS = ["manifest", "output"];
const OUTPUT_KEYS = ["rainfallMm", "intensityMmHr", "rainfallPattern", "hyetographWeights", "durationHours", "timeStepMinutes", "steps", "frames", "final", "metrics", "model"];
const METRIC_KEYS = ["peakDepthM", "peakAffectedAreaM2", "rainfallVolumeM3", "infiltrationVolumeM3", "drainedVolumeM3", "storedVolumeM3", "massBalanceErrorM3", "drainCount", "thresholdDepthM"];

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function assert(condition, message) {
  if (!condition) throw new TypeError(message);
}

function exactKeys(value, keys, label) {
  assert(isRecord(value), `${label} must be an object.`);
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  assert(actual.length === expected.length && actual.every((key, index) => key === expected[index]), `${label} has missing or unsupported fields.`);
}

function finiteNumber(value, label, { min = -Infinity, max = Infinity } = {}) {
  assert(typeof value === "number" && Number.isFinite(value) && value >= min && value <= max, `${label} must be a finite number in range.`);
}

function jsonSafe(value) {
  if (ArrayBuffer.isView(value)) return Array.from(value, jsonSafe);
  if (Array.isArray(value)) return value.map(jsonSafe);
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, jsonSafe(child)]));
  return value;
}

function portableRun(run) {
  exactKeys(run, RUN_KEYS, "Run record");
  return { manifest: jsonSafe(run.manifest), output: jsonSafe(run.output) };
}

function assertManifestShape(manifest, label) {
  exactKeys(manifest, MANIFEST_KEYS, `${label} manifest`);
  assert(manifest.manifestVersion === MANIFEST_VERSION, `${label} uses an unsupported manifest version.`);
  assert(typeof manifest.scenarioName === "string" && manifest.scenarioName.length > 0, `${label} has no scenario name.`);
  assert(typeof manifest.createdAt === "string" && Number.isFinite(Date.parse(manifest.createdAt)), `${label} has an invalid creation date.`);
  assert(/^scenario-[a-f0-9]{16}$/.test(manifest.scenarioId), `${label} has an invalid scenario ID.`);
  assert(/^run-[a-f0-9]{20}$/.test(manifest.runId), `${label} has an invalid run ID.`);
  assert(/^sha256:[a-f0-9]{64}$/.test(manifest.inputFingerprint), `${label} has an invalid input fingerprint.`);
  assert(manifest.parentRunId === null || /^run-[a-f0-9]{20}$/.test(manifest.parentRunId), `${label} has an invalid parent run ID.`);

  exactKeys(manifest.scenarioDefinition, ["name", "parentRunId", "changes"], `${label} scenario definition`);
  assert(Array.isArray(manifest.scenarioDefinition.changes), `${label} changes must be an array.`);
  assert(manifest.scenarioDefinition.changes.length <= 8, `${label} has too many scenario changes.`);
  for (const change of manifest.scenarioDefinition.changes) {
    assert(isRecord(change), `${label} change must be an object.`);
    exactKeys(change, [
      "type",
      ...(Object.hasOwn(change, "count") ? ["count"] : []),
      ...(Object.hasOwn(change, "blockage_fraction") ? ["blockage_fraction"] : []),
      ...(Object.hasOwn(change, "provenance_status") ? ["provenance_status"] : []),
    ], `${label} change`);
    assert(typeof change.type === "string" && change.type.length > 0, `${label} change type is invalid.`);
    if (Object.hasOwn(change, "count")) assert(Number.isInteger(change.count) && change.count >= 0, `${label} change count is invalid.`);
    if (Object.hasOwn(change, "blockage_fraction")) finiteNumber(change.blockage_fraction, `${label} blockage fraction`, { min: 0, max: 1 });
    if (Object.hasOwn(change, "provenance_status")) assert(change.provenance_status === "synthetic", `${label} changes must remain synthetic.`);
  }

  exactKeys(manifest.inputs, ["rainfall", "grid", "drainage"], `${label} inputs`);
  const rainfall = manifest.inputs.rainfall;
  exactKeys(rainfall, ["total_mm", "duration_hours", "temporal_pattern", "hyetograph_interval_weights", "spatial_distribution", "temporal_distribution", "provenance_status"], `${label} rainfall inputs`);
  finiteNumber(rainfall.total_mm, `${label} rainfall total`, { min: 0, max: 500 });
  finiteNumber(rainfall.duration_hours, `${label} rainfall duration`, { min: Number.MIN_VALUE, max: 24 });
  assert(Object.hasOwn(RAINFALL_PATTERNS, rainfall.temporal_pattern), `${label} rainfall pattern is unsupported.`);
  assert(canonicalJson(rainfall.hyetograph_interval_weights) === canonicalJson(RAINFALL_PATTERNS[rainfall.temporal_pattern].weights), `${label} rainfall weights do not match its named profile.`);
  assert(rainfall.spatial_distribution === "uniform across synthetic grid", `${label} spatial rainfall distribution is unsupported.`);
  assert(rainfall.temporal_distribution === "six equal-duration intervals normalized to the event total", `${label} temporal rainfall distribution is unsupported.`);
  assert(rainfall.provenance_status === "user_entered_scenario_input", `${label} rainfall provenance is invalid.`);

  const grid = manifest.inputs.grid;
  exactKeys(grid, ["generator", "provenance_status", "center_approximate", "cols", "rows", "cell_size_m", "local_extent_m", "coordinate_units"], `${label} grid`);
  assert(grid.generator === "deterministic-synthetic-grid-v1" && grid.provenance_status === "synthetic", `${label} grid source is unsupported.`);
  assert(grid.cols === STUDY.cols && grid.rows === STUDY.rows && grid.cell_size_m === STUDY.cellSizeM && grid.local_extent_m === STUDY.extentM, `${label} grid dimensions do not match this prototype.`);
  assert(canonicalJson(grid.center_approximate) === canonicalJson({ latitude: STUDY.centerLat, longitude: STUDY.centerLon }), `${label} grid location does not match this prototype.`);
  assert(grid.coordinate_units === "local east/north metres; approximate plane", `${label} coordinate system is unsupported.`);

  const drainage = manifest.inputs.drainage;
  exactKeys(drainage, ["network_model", "provenance_status", "inlets"], `${label} drainage inputs`);
  assert(drainage.provenance_status === "synthetic" && drainage.network_model === "capacity sink at inlet cells; no pipe-network hydraulics", `${label} drainage model is unsupported.`);
  assert(Array.isArray(drainage.inlets) && drainage.inlets.length <= 64, `${label} inlet list is invalid.`);
  const ids = new Set();
  for (const inlet of drainage.inlets) {
    exactKeys(inlet, ["id", "kind", "local_position_m", "capacity_m3_per_s", "provenance"], `${label} inlet`);
    assert(typeof inlet.id === "string" && inlet.id.length > 0 && !ids.has(inlet.id), `${label} has an invalid or repeated inlet ID.`);
    ids.add(inlet.id);
    assert(typeof inlet.kind === "string" && inlet.kind.length > 0, `${label} inlet kind is invalid.`);
    exactKeys(inlet.local_position_m, ["east", "north"], `${label} inlet position`);
    finiteNumber(inlet.local_position_m.east, `${label} inlet east`, { min: -STUDY.extentM / 2, max: STUDY.extentM / 2 });
    finiteNumber(inlet.local_position_m.north, `${label} inlet north`, { min: -STUDY.extentM / 2, max: STUDY.extentM / 2 });
    finiteNumber(inlet.capacity_m3_per_s, `${label} inlet capacity`, { min: 0, max: 1 });
    exactKeys(inlet.provenance, ["status", "source", "accuracy", "verified"], `${label} inlet provenance`);
    assert(inlet.provenance.status === "synthetic" && inlet.provenance.verified === false, `${label} inlet provenance must be synthetic and unverified.`);
    assert(typeof inlet.provenance.source === "string" && typeof inlet.provenance.accuracy === "string", `${label} inlet provenance details are invalid.`);
  }

  const model = manifest.model;
  exactKeys(model, ["id", "version", "manifest_version", "time_step_minutes", "flow_method", "infiltration_method", "boundary_condition", "validation_status"], `${label} model`);
  assert(model.id === "synthetic-grid-runoff-screen" && model.version === MODEL_VERSION && model.manifest_version === MANIFEST_VERSION, `${label} model version is not supported by this importer.`);
  assert(model.time_step_minutes === 5, `${label} time step is not supported by this importer.`);
  for (const key of ["flow_method", "infiltration_method", "boundary_condition", "validation_status"]) assert(typeof model[key] === "string", `${label} model metadata is invalid.`);
}

function assertOutputShape(output, manifest, label) {
  exactKeys(output, OUTPUT_KEYS, `${label} output`);
  const rainfall = manifest.inputs.rainfall;
  assert(output.rainfallMm === rainfall.total_mm && output.durationHours === rainfall.duration_hours, `${label} output rainfall does not match its inputs.`);
  assert(output.rainfallPattern === rainfall.temporal_pattern, `${label} output profile does not match its inputs.`);
  assert(canonicalJson(output.hyetographWeights) === canonicalJson(rainfall.hyetograph_interval_weights), `${label} output weights do not match its inputs.`);
  finiteNumber(output.intensityMmHr, `${label} mean rainfall intensity`, { min: 0 });
  assert(output.intensityMmHr === rainfall.total_mm / rainfall.duration_hours, `${label} mean rainfall intensity does not match its inputs.`);
  assert(output.timeStepMinutes === manifest.model.time_step_minutes, `${label} time step does not match its model manifest.`);
  assert(Number.isInteger(output.steps) && output.steps >= 1 && output.steps <= 1440, `${label} output step count is invalid.`);
  assert(Array.isArray(output.frames) && output.frames.length === output.steps + 1 && output.frames.length <= 1441, `${label} frame list is invalid.`);
  const cellCount = STUDY.cols * STUDY.rows;
  const frameStep = output.timeStepMinutes;
  for (let index = 0; index < output.frames.length; index += 1) {
    const frame = output.frames[index];
    exactKeys(frame, ["minute", "depths"], `${label} frame ${index}`);
    const expectedMinute = Math.min(index * frameStep, output.durationHours * 60);
    assert(frame.minute === expectedMinute, `${label} frame ${index} has an unexpected timestamp.`);
    assert(Array.isArray(frame.depths) && frame.depths.length === cellCount, `${label} frame ${index} has an invalid grid shape.`);
    for (const depth of frame.depths) finiteNumber(depth, `${label} frame depth`, { min: 0, max: 20 });
  }
  exactKeys(output.final, ["maxDepthM", "affectedAreaM2", "storedVolumeM3"], `${label} final metrics`);
  finiteNumber(output.final.maxDepthM, `${label} final maximum depth`, { min: 0, max: 20 });
  finiteNumber(output.final.affectedAreaM2, `${label} final affected area`, { min: 0, max: cellCount * STUDY.cellSizeM ** 2 });
  finiteNumber(output.final.storedVolumeM3, `${label} final stored volume`, { min: 0, max: cellCount * STUDY.cellSizeM ** 2 * 20 });
  exactKeys(output.metrics, METRIC_KEYS, `${label} metrics`);
  for (const key of METRIC_KEYS) finiteNumber(output.metrics[key], `${label} metric ${key}`, { min: key === "massBalanceErrorM3" ? -Infinity : 0, max: Infinity });
  assert(Number.isInteger(output.metrics.drainCount) && output.metrics.drainCount === manifest.inputs.drainage.inlets.length, `${label} drain count does not match its manifest.`);
  exactKeys(output.model, ["name", "resolutionM", "boundaryCondition", "rainfallDistribution", "infiltration", "drainage", "flow"], `${label} model output`);
  for (const value of Object.values(output.model)) assert(typeof value === "string" || typeof value === "number", `${label} model output metadata is invalid.`);
}

function drainsFromManifest(manifest) {
  return manifest.inputs.drainage.inlets.map((inlet) => ({
    id: inlet.id,
    kind: inlet.kind,
    x: inlet.local_position_m.east,
    y: inlet.local_position_m.north,
    capacityM3s: inlet.capacity_m3_per_s,
    provenance: { ...inlet.provenance },
  }));
}

async function validateAndReplayRun(run, label, expectedParentRunId, cells) {
  exactKeys(run, RUN_KEYS, `${label} run`);
  assertManifestShape(run.manifest, label);
  assert(run.manifest.parentRunId === expectedParentRunId, `${label} parent run does not match the scenario bundle lineage.`);
  if (expectedParentRunId === null) {
    assert(run.manifest.scenarioDefinition.changes.length === 0, "The baseline run cannot contain scenario changes.");
  } else {
    const changes = run.manifest.scenarioDefinition.changes;
    assert(changes.length >= 1, "The imported branch contains an unsupported intervention.");
    for (const change of changes) {
      assert(change.provenance_status === "synthetic", "The imported branch contains an unsupported intervention.");
      if (change.type === "add_virtual_drains") {
        assert(Number.isInteger(change.count) && change.count >= 1 && change.count <= 32, "The imported branch contains an unsupported intervention.");
      } else if (change.type === "block_synthetic_inlets") {
        assert(Number.isInteger(change.count) && change.count >= 1 && change.count <= 64, "The imported branch contains an unsupported intervention.");
        if (Object.hasOwn(change, "blockage_fraction")) {
          assert(change.blockage_fraction > 0 && change.blockage_fraction <= 1, "The imported branch contains an unsupported intervention.");
        }
      } else {
        throw new TypeError("The imported branch contains an unsupported intervention.");
      }
    }
  }
  if (!(await verifyRunManifest(run.manifest))) throw new TypeError(`${label} input fingerprint does not match its manifest.`);
  assertOutputShape(run.output, run.manifest, label);
  const rainfall = run.manifest.inputs.rainfall;
  const replay = await runRainfallScenario({
    scenarioName: run.manifest.scenarioName,
    parentRunId: run.manifest.parentRunId,
    rainfallMm: rainfall.total_mm,
    durationHours: rainfall.duration_hours,
    rainfallPattern: rainfall.temporal_pattern,
    hyetographWeights: rainfall.hyetograph_interval_weights,
    cells,
    drains: drainsFromManifest(run.manifest),
    changes: run.manifest.scenarioDefinition.changes,
  });
  assert(replay.manifest.runId === run.manifest.runId, `${label} inputs cannot be reproduced by this model version.`);
  assert(canonicalJson(jsonSafe(replay.output)) === canonicalJson(run.output), `${label} output does not match a replay of its manifest inputs.`);
  return { manifest: run.manifest, output: { ...run.output, frames: run.output.frames.map((frame) => ({ minute: frame.minute, depths: Float32Array.from(frame.depths) })) } };
}

async function validateBundleObject(bundle) {
  exactKeys(bundle, ["format", "bundleVersion", "exportedAt", "baselineRunId", "activeScenario", "baseline", "branch", "notice"], "Scenario bundle");
  assert(bundle.format === SCENARIO_BUNDLE_FORMAT && bundle.bundleVersion === SCENARIO_BUNDLE_VERSION, "This scenario bundle format or version is unsupported.");
  assert(typeof bundle.exportedAt === "string" && Number.isFinite(Date.parse(bundle.exportedAt)), "Scenario bundle export date is invalid.");
  assert(bundle.activeScenario === "baseline" || bundle.activeScenario === "branch", "Scenario bundle active scenario is invalid.");
  assert(typeof bundle.notice === "string", "Scenario bundle notice is invalid.");
  const cells = createSyntheticGrid();
  const baseline = await validateAndReplayRun(bundle.baseline, "Baseline", null, cells);
  assert(bundle.baselineRunId === baseline.manifest.runId, "Scenario bundle baseline ID does not match its baseline run.");
  assert(bundle.branch === null || isRecord(bundle.branch), "Scenario bundle branch must be a run or null.");
  let branch = null;
  if (bundle.branch) {
    branch = await validateAndReplayRun(bundle.branch, "Branch", baseline.manifest.runId, cells);
    assert(canonicalJson(branch.manifest.inputs.rainfall) === canonicalJson(baseline.manifest.inputs.rainfall), "Branch rainfall inputs must match its baseline.");
    assert(canonicalJson(branch.manifest.inputs.grid) === canonicalJson(baseline.manifest.inputs.grid), "Branch grid inputs must match its baseline.");
  } else {
    assert(bundle.activeScenario === "baseline", "A scenario bundle without a branch cannot activate a branch.");
  }
  return { baseline, branch };
}

export async function exportScenarioBundle(record) {
  assert(isRecord(record), "A saved scenario set is required for export.");
  const bundle = {
    format: SCENARIO_BUNDLE_FORMAT,
    bundleVersion: SCENARIO_BUNDLE_VERSION,
    exportedAt: new Date().toISOString(),
    baselineRunId: record.baselineRunId,
    activeScenario: record.activeScenario,
    baseline: portableRun(record.baseline),
    branch: record.branch ? portableRun(record.branch) : null,
    notice: "Portable scenario data is user-editable. Input fingerprints and current-model replay are checked on import; there is no digital signature or engineering validation.",
  };
  await validateBundleObject(bundle);
  const text = JSON.stringify(bundle, null, 2);
  assert(text.length <= MAX_SCENARIO_BUNDLE_CHARS, "The scenario bundle is too large to export from this browser.");
  return text;
}

export async function importScenarioBundle(text) {
  assert(typeof text === "string" && text.length > 0, "Choose a scenario bundle file first.");
  assert(text.length <= MAX_SCENARIO_BUNDLE_CHARS, "The scenario bundle is too large to import (25 MB limit).");
  let bundle;
  try {
    bundle = JSON.parse(text);
  } catch {
    throw new TypeError("The selected file is not valid JSON.");
  }
  const resultSet = await validateBundleObject(bundle);
  return {
    baselineRunId: resultSet.baseline.manifest.runId,
    createdAt: new Date().toISOString(),
    activeScenario: bundle.activeScenario,
    baseline: resultSet.baseline,
    branch: resultSet.branch,
    storage: {
      location: "browser IndexedDB",
      uploaded: false,
      recordsAreSynthetic: true,
      importedFromBundle: true,
      bundleVersion: SCENARIO_BUNDLE_VERSION,
    },
  };
}
