export const HYDROLOGY_EVIDENCE_GRAPH_FORMAT = "urban-hydrology-evidence-graph";
export const HYDROLOGY_EVIDENCE_GRAPH_VERSION = 1;

const METRIC_DEFINITIONS = Object.freeze([
  { key: "peakDepthM", title: "Peak sampled water depth", unit: "m", group: "spatial-output" },
  { key: "peakAffectedAreaM2", title: "Area at or above depth threshold", unit: "m²", group: "spatial-output" },
  { key: "rainfallVolumeM3", title: "Gross rainfall input volume", unit: "m³", group: "water-balance" },
  { key: "infiltrationVolumeM3", title: "Fixed synthetic infiltration", unit: "m³", group: "water-balance" },
  { key: "drainedVolumeM3", title: "Synthetic inlet sink volume", unit: "m³", group: "water-balance" },
  { key: "storedVolumeM3", title: "Final surface storage", unit: "m³", group: "water-balance" },
  { key: "massBalanceErrorM3", title: "Water balance residual", unit: "m³", group: "water-balance" },
]);

const NOT_EVALUATED = Object.freeze([
  {
    topic: "Real drainage performance",
    reason: "The model removes water through capacity sinks at synthetic inlet cells. It has no pipe network, inlet capture law, surcharge, or measured drainage capacity.",
  },
  {
    topic: "Road access and traffic",
    reason: "No road graph, vehicle model, or water-depth accessibility criterion is connected to this run.",
  },
  {
    topic: "Groundwater and soil response",
    reason: "Infiltration is a fixed synthetic per-cell rate; groundwater, soil layers, saturation, and stability are not modeled.",
  },
  {
    topic: "Downstream infrastructure and services",
    reason: "No dependency model connects this hydrology output to utilities, buildings, emergency services, or affected communities.",
  },
]);

function object(value, label) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${label} must be an object.`);
  }
  return value;
}

function finite(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new TypeError(`${label} must be a finite number.`);
  return value;
}

function nonNegative(value, label) {
  const result = finite(value, label);
  if (result < 0) throw new RangeError(`${label} cannot be negative.`);
  return result;
}

function validateRun(run, label) {
  object(run, label);
  const manifest = object(run.manifest, `${label}.manifest`);
  const output = object(run.output, `${label}.output`);
  const model = object(manifest.model, `${label}.manifest.model`);
  const inputs = object(manifest.inputs, `${label}.manifest.inputs`);
  const rainfall = object(inputs.rainfall, `${label}.manifest.inputs.rainfall`);
  const grid = object(inputs.grid, `${label}.manifest.inputs.grid`);
  const drainage = object(inputs.drainage, `${label}.manifest.inputs.drainage`);
  const metrics = object(output.metrics, `${label}.output.metrics`);
  if (typeof manifest.runId !== "string" || !manifest.runId.trim()) throw new TypeError(`${label} is missing its run ID.`);
  if (model.id !== "synthetic-grid-runoff-screen") throw new TypeError(`${label} uses a model this evidence graph does not support.`);
  if (typeof model.id !== "string" || typeof model.version !== "string") throw new TypeError(`${label} is missing model identity.`);
  if (typeof rainfall.spatial_distribution !== "string" || typeof drainage.network_model !== "string") {
    throw new TypeError(`${label} is missing rainfall or drainage model declarations.`);
  }
  if (!Array.isArray(drainage.inlets)) throw new TypeError(`${label} drainage inlets must be an array.`);

  const totalMm = nonNegative(rainfall.total_mm, `${label} rainfall total`);
  const durationHours = nonNegative(rainfall.duration_hours, `${label} rainfall duration`);
  if (durationHours <= 0) throw new RangeError(`${label} rainfall duration must be greater than zero.`);
  const rows = nonNegative(grid.rows, `${label} grid rows`);
  const columns = nonNegative(grid.cols, `${label} grid columns`);
  const cellSizeM = nonNegative(grid.cell_size_m, `${label} grid cell size`);
  if (!Number.isInteger(rows) || !Number.isInteger(columns) || rows < 1 || columns < 1 || cellSizeM <= 0) {
    throw new RangeError(`${label} grid dimensions are invalid.`);
  }
  const scalarMetrics = {};
  for (const definition of METRIC_DEFINITIONS) {
    const value = finite(metrics[definition.key], `${label} metric ${definition.key}`);
    if (definition.key !== "massBalanceErrorM3" && value < 0) {
      throw new RangeError(`${label} metric ${definition.key} cannot be negative.`);
    }
    scalarMetrics[definition.key] = value;
  }
  const thresholdDepthM = nonNegative(metrics.thresholdDepthM, `${label} thresholdDepthM`);
  const expectedRainfallVolumeM3 = totalMm / 1000 * rows * columns * cellSizeM ** 2;
  const rainfallToleranceM3 = Math.max(1e-7, expectedRainfallVolumeM3 * 1e-10);
  if (Math.abs(scalarMetrics.rainfallVolumeM3 - expectedRainfallVolumeM3) > rainfallToleranceM3) {
    throw new RangeError(`${label} rainfall volume does not match its rainfall and grid inputs.`);
  }
  const reconciledResidualM3 = scalarMetrics.rainfallVolumeM3 - scalarMetrics.infiltrationVolumeM3 -
    scalarMetrics.drainedVolumeM3 - scalarMetrics.storedVolumeM3;
  const balanceToleranceM3 = Math.max(1e-7, scalarMetrics.rainfallVolumeM3 * 1e-10);
  if (reconciledResidualM3 < -balanceToleranceM3) {
    throw new RangeError(`${label} reported water-balance terms exceed gross rainfall input.`);
  }
  if (Math.abs(scalarMetrics.massBalanceErrorM3 - reconciledResidualM3) > balanceToleranceM3) {
    throw new RangeError(`${label} water balance residual does not match the reported terms.`);
  }
  if (scalarMetrics.peakAffectedAreaM2 > rows * columns * cellSizeM ** 2 + 1e-7) {
    throw new RangeError(`${label} affected area exceeds the modeled grid area.`);
  }

  return {
    manifest,
    output,
    model,
    rainfall,
    grid,
    drainage,
    metrics: scalarMetrics,
    thresholdDepthM,
  };
}

function metricNode(runLabel, run, key) {
  const definition = METRIC_DEFINITIONS.find((item) => item.key === key);
  const evidence = [{
    runId: run.manifest.runId,
    path: `output.metrics.${key}`,
    value: run.metrics[key],
    unit: definition.unit,
    sourceClass: "synthetic-model-output",
    modelId: run.model.id,
    modelVersion: run.model.version,
  }];
  if (key === "rainfallVolumeM3") {
    evidence.push(
      { runId: run.manifest.runId, path: "manifest.inputs.rainfall.total_mm", value: run.rainfall.total_mm, unit: "mm", sourceClass: "user-entered-scenario-input" },
      { runId: run.manifest.runId, path: "manifest.inputs.grid.rows", value: run.grid.rows, unit: "cells", sourceClass: "synthetic-grid-input" },
      { runId: run.manifest.runId, path: "manifest.inputs.grid.cols", value: run.grid.cols, unit: "cells", sourceClass: "synthetic-grid-input" },
      { runId: run.manifest.runId, path: "manifest.inputs.grid.cell_size_m", value: run.grid.cell_size_m, unit: "m", sourceClass: "synthetic-grid-input" },
    );
  }
  if (key === "peakAffectedAreaM2") {
    evidence.push({ runId: run.manifest.runId, path: "output.metrics.thresholdDepthM", value: run.thresholdDepthM, unit: "m", sourceClass: "synthetic-model-parameter" });
  }
  if (key === "drainedVolumeM3") {
    evidence.push({ runId: run.manifest.runId, path: "manifest.inputs.drainage.network_model", value: run.drainage.network_model, unit: "", sourceClass: "synthetic-model-declaration" });
  }
  if (key === "infiltrationVolumeM3") {
    evidence.push({ runId: run.manifest.runId, path: "manifest.model.infiltration_method", value: run.model.infiltration_method, unit: "", sourceClass: "synthetic-model-declaration" });
  }
  return {
    id: `${runLabel}-${key}`,
    runId: run.manifest.runId,
    group: definition.group,
    title: definition.title,
    value: run.metrics[key],
    unit: definition.unit,
    explanation: key === "massBalanceErrorM3"
      ? "Rainfall input minus infiltration, synthetic inlet sink volume, and final surface storage. Numerical accounting only; it does not validate hydraulic accuracy."
      : key === "peakAffectedAreaM2"
        ? `Largest per-timestep area with cell depth at or above ${run.thresholdDepthM} m; this is not a union over time.`
        : key === "peakDepthM"
          ? "Maximum sampled cell depth across emitted model timesteps."
          : key === "drainedVolumeM3"
            ? run.drainage.network_model
            : key === "infiltrationVolumeM3"
              ? run.model.infiltration_method
              : key === "storedVolumeM3"
                ? "Water remaining in the synthetic surface grid at the final model timestep."
                : "Model-reported rainfall volume over the declared synthetic grid.",
    evidence,
  };
}

function nodesForRun(runLabel, run) {
  const runId = run.manifest.runId;
  const nodes = [
    {
      id: `${runLabel}-rainfall-input`,
      runId,
      group: "input",
      title: "Rainfall scenario input",
      value: run.rainfall.total_mm,
      unit: "mm",
      detailValue: run.rainfall.duration_hours,
      detailUnit: "h",
      explanation: `User-entered event with ${run.rainfall.temporal_pattern} temporal pattern; ${run.rainfall.spatial_distribution}.`,
      evidence: [
        { runId, path: "manifest.inputs.rainfall.total_mm", value: run.rainfall.total_mm, unit: "mm", sourceClass: "user-entered-scenario-input" },
        { runId, path: "manifest.inputs.rainfall.duration_hours", value: run.rainfall.duration_hours, unit: "h", sourceClass: "user-entered-scenario-input" },
        { runId, path: "manifest.inputs.rainfall.temporal_pattern", value: run.rainfall.temporal_pattern, unit: "", sourceClass: "user-entered-scenario-input" },
      ],
    },
    {
      id: `${runLabel}-model-run`,
      runId,
      group: "execution",
      title: "Calculation used",
      value: run.model.id,
      unit: run.model.version,
      explanation: run.model.validation_status || "Validation status not supplied in this run manifest.",
      evidence: [
        { runId, path: "manifest.model.id", value: run.model.id, unit: "", sourceClass: "run-manifest" },
        { runId, path: "manifest.model.version", value: run.model.version, unit: "", sourceClass: "run-manifest" },
      ],
    },
    metricNode(runLabel, run, "rainfallVolumeM3"),
    metricNode(runLabel, run, "infiltrationVolumeM3"),
    metricNode(runLabel, run, "drainedVolumeM3"),
    metricNode(runLabel, run, "storedVolumeM3"),
    metricNode(runLabel, run, "massBalanceErrorM3"),
    metricNode(runLabel, run, "peakDepthM"),
    metricNode(runLabel, run, "peakAffectedAreaM2"),
  ];
  return nodes;
}

function edgesForRun(runLabel) {
  return [
    { from: `${runLabel}-rainfall-input`, to: `${runLabel}-model-run`, relation: "scenario-input" },
    ...METRIC_DEFINITIONS.map(({ key }) => ({ from: `${runLabel}-model-run`, to: `${runLabel}-${key}`, relation: "reported-model-output" })),
    ...["infiltrationVolumeM3", "drainedVolumeM3", "storedVolumeM3", "massBalanceErrorM3"].map((key) => ({
      from: `${runLabel}-rainfallVolumeM3`,
      to: `${runLabel}-${key}`,
      relation: "water-balance-accounting",
    })),
  ];
}

function comparisonMetric(baseline, branch, key, unit) {
  const baselineValue = baseline.metrics[key];
  const branchValue = branch.metrics[key];
  return {
    metric: key,
    unit,
    difference: branchValue - baselineValue,
    interpretation: "Branch value minus baseline value for these two synthetic runs; the difference is not a calibrated or real-world causal effect.",
    baseline: {
      runId: baseline.manifest.runId,
      path: `output.metrics.${key}`,
      value: baselineValue,
    },
    branch: {
      runId: branch.manifest.runId,
      path: `output.metrics.${key}`,
      value: branchValue,
    },
  };
}

export function createHydrologyEvidenceGraph({ baseline, branch = null }) {
  const baselineRun = validateRun(baseline, "baseline");
  const branchRun = branch ? validateRun(branch, "branch") : null;
  if (branchRun && branchRun.manifest.parentRunId !== baselineRun.manifest.runId) {
    throw new TypeError("Branch parent run ID does not match the baseline run.");
  }

  const nodes = nodesForRun("baseline", baselineRun);
  const edges = edgesForRun("baseline");
  if (branchRun) {
    nodes.push(...nodesForRun("branch", branchRun));
    edges.push(...edgesForRun("branch"));
  }
  return {
    format: HYDROLOGY_EVIDENCE_GRAPH_FORMAT,
    version: HYDROLOGY_EVIDENCE_GRAPH_VERSION,
    graphType: "evidence-linked model output and water-balance trace; not a city-wide consequence prediction",
    nodes,
    edges,
    scenarioComparison: branchRun ? [
      comparisonMetric(baselineRun, branchRun, "peakDepthM", "m"),
      comparisonMetric(baselineRun, branchRun, "peakAffectedAreaM2", "m²"),
      comparisonMetric(baselineRun, branchRun, "drainedVolumeM3", "m³"),
      comparisonMetric(baselineRun, branchRun, "storedVolumeM3", "m³"),
    ] : [],
    notEvaluated: NOT_EVALUATED.map((item) => ({ ...item, status: "not-modeled" })),
    limitations: [
      "Every computed value in this graph comes from the synthetic screening model and its run manifest; synthetic inputs are not municipal measurements.",
      "Water-balance edges represent accounting dependencies, not proof of calibrated physical cause or field accuracy.",
      "No road accessibility, pipe hydraulics, downstream service impacts, or infrastructure safety conclusions are computed.",
    ],
  };
}
