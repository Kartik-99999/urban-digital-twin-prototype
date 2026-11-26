import { RAINFALL_PATTERNS, STUDY, simulateRainfall } from "./model.js";

export const MODEL_VERSION = "synthetic-runoff-screen-0.2.0";
export const MANIFEST_VERSION = "urban-run-manifest-1.0";

function canonicalValue(value) {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalValue(value[key])]));
  }
  if (typeof value === "number" && !Number.isFinite(value)) throw new TypeError("Run inputs must contain only finite numbers.");
  return value;
}

export function canonicalJson(value) {
  return JSON.stringify(canonicalValue(value));
}

async function sha256(value) {
  if (!globalThis.crypto || !globalThis.crypto.subtle) {
    throw new Error("This browser does not provide Web Crypto SHA-256; run from localhost in a current browser.");
  }
  const bytes = new TextEncoder().encode(typeof value === "string" ? value : canonicalJson(value));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function verifyRunManifest(manifest) {
  if (!manifest || manifest.manifestVersion !== MANIFEST_VERSION
      || !manifest.scenarioDefinition || !manifest.inputs || !manifest.model) return false;
  if (manifest.scenarioName !== manifest.scenarioDefinition.name
      || manifest.parentRunId !== manifest.scenarioDefinition.parentRunId) return false;
  const scenarioId = "scenario-" + (await sha256(manifest.scenarioDefinition)).slice(0, 16);
  const digest = await sha256({
    scenarioId,
    scenarioDefinition: manifest.scenarioDefinition,
    inputs: manifest.inputs,
    model: manifest.model,
  });
  return manifest.scenarioId === scenarioId
    && manifest.inputFingerprint === "sha256:" + digest
    && manifest.runId === "run-" + digest.slice(0, 20);
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const child of Object.values(value)) deepFreeze(child);
  return value;
}

function freezeDrainInputs(drains) {
  return drains.map((drain) => ({
    id: drain.id,
    kind: drain.kind,
    local_position_m: { east: drain.x, north: drain.y },
    capacity_m3_per_s: drain.capacityM3s,
    provenance: {
      status: drain.provenance.status,
      source: drain.provenance.source,
      accuracy: drain.provenance.accuracy,
      verified: drain.provenance.verified,
    },
  })).sort((a, b) => a.id.localeCompare(b.id));
}

export async function createRunManifest({
  scenarioName,
  parentRunId = null,
  rainfallMm,
  durationHours,
  rainfallPattern = "uniform",
  hyetographWeights = RAINFALL_PATTERNS[rainfallPattern]?.weights,
  drains,
  changes = [],
  timeStepMinutes = 5,
}) {
  const scenarioDefinition = {
    name: scenarioName,
    parentRunId,
    changes,
  };
  const scenarioId = "scenario-" + (await sha256(scenarioDefinition)).slice(0, 16);
  const inputs = {
    rainfall: {
      total_mm: rainfallMm,
      duration_hours: durationHours,
      temporal_pattern: rainfallPattern,
      hyetograph_interval_weights: [...hyetographWeights],
      spatial_distribution: "uniform across synthetic grid",
      temporal_distribution: "six equal-duration intervals normalized to the event total",
      provenance_status: "user_entered_scenario_input",
    },
    grid: {
      generator: "deterministic-synthetic-grid-v1",
      provenance_status: "synthetic",
      center_approximate: { latitude: STUDY.centerLat, longitude: STUDY.centerLon },
      cols: STUDY.cols,
      rows: STUDY.rows,
      cell_size_m: STUDY.cellSizeM,
      local_extent_m: STUDY.extentM,
      coordinate_units: "local east/north metres; approximate plane",
    },
    drainage: {
      network_model: "capacity sink at inlet cells; no pipe-network hydraulics",
      provenance_status: "synthetic",
      inlets: freezeDrainInputs(drains),
    },
  };
  const model = {
    id: "synthetic-grid-runoff-screen",
    version: MODEL_VERSION,
    manifest_version: MANIFEST_VERSION,
    time_step_minutes: timeStepMinutes,
    flow_method: "coarse explicit Manning-style surface routing",
    infiltration_method: "fixed synthetic per-cell capacity",
    boundary_condition: "closed synthetic domain",
    validation_status: "not calibrated or validated against field observations",
  };
  const content = {
    scenarioId,
    scenarioDefinition,
    inputs,
    model,
  };
  const digest = await sha256(content);
  const manifest = {
    manifestVersion: MANIFEST_VERSION,
    scenarioId,
    runId: "run-" + digest.slice(0, 20),
    inputFingerprint: "sha256:" + digest,
    parentRunId,
    scenarioName,
    createdAt: new Date().toISOString(),
    scenarioDefinition,
    inputs,
    model,
  };
  return deepFreeze(manifest);
}

export async function runRainfallScenario({
  scenarioName,
  parentRunId = null,
  rainfallMm,
  durationHours,
  rainfallPattern = "uniform",
  hyetographWeights = RAINFALL_PATTERNS[rainfallPattern]?.weights,
  cells,
  drains,
  changes = [],
}) {
  const timeStepMinutes = 5;
  const manifest = await createRunManifest({
    scenarioName,
    parentRunId,
    rainfallMm,
    durationHours,
    rainfallPattern,
    hyetographWeights,
    drains,
    changes,
    timeStepMinutes,
  });
  const output = simulateRainfall({
    rainfallMm,
    durationHours,
    rainfallPattern,
    hyetographWeights,
    cells,
    drains,
    timeStepMinutes,
  });
  return Object.freeze({ manifest, output });
}
