import { STUDY } from "./model.js";
import { WGS84_LOCAL_FRAME_ID, WGS84_LOCAL_FRAME_TRANSFORM } from "./geodesy.js";

export const SIMULATION_RESULT_FORMAT = "urban-simulation-result";
export const SIMULATION_RESULT_VERSION = 2;
export const DEFAULT_RENDERER_VISIBILITY_THRESHOLD_M = 0.004;
const SYNTHETIC_ROUTING_WET_THRESHOLD_M = 0.0001;
const SYNTHETIC_REPORTING_THRESHOLD_M = 0.05;

// Only objects built, validated and recursively frozen in this module qualify.
const verifiedSnapshots = new WeakSet();

function assertObject(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${label} must be an object.`);
  }
}

function finite(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`${label} must be a finite number.`);
  }
  return value;
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const child of Object.values(value)) deepFreeze(child);
  return value;
}

function finiteArray(value, expectedLength, label, { nonNegative = false } = {}) {
  if (!Array.isArray(value) && (!ArrayBuffer.isView(value) || value instanceof DataView)) {
    throw new TypeError(`${label} must be a numeric array.`);
  }
  if (value.length !== expectedLength) {
    throw new RangeError(`${label} must contain ${expectedLength} values; received ${value.length}.`);
  }
  for (let index = 0; index < value.length; index += 1) {
    const item = finite(value[index], `${label}[${index}]`);
    if (nonNegative && item < 0) throw new RangeError(`${label}[${index}] cannot be negative.`);
  }
  return value;
}

function extractBedElevationArray(cells, expectedCells) {
  if (cells === undefined || cells === null) return null;
  if (!Array.isArray(cells) || cells.length !== expectedCells) {
    throw new RangeError(`cells must contain ${expectedCells} grid cells to populate bedElevationM.`);
  }
  return cells.map((cell, index) => finite(cell?.elevationM, `cells[${index}].elevationM`));
}

/**
 * Convert the current synthetic screening model to the versioned renderer boundary.
 * No hydraulic quantities are invented here: only values emitted by the model and
 * explicitly declared static grid elevations (when supplied) are exposed.
 */
export function createSyntheticRenderResult(output, manifest, { cells = null } = {}) {
  assertObject(output, "output");
  assertObject(manifest, "manifest");
  const expectedCells = STUDY.rows * STUDY.cols;
  if (!Array.isArray(output.frames) || output.frames.length < 1) {
    throw new TypeError("output.frames must contain at least one model frame.");
  }
  if (!Number.isInteger(output.steps) || output.steps < 1 || output.frames.length !== output.steps + 1) {
    throw new RangeError("The synthetic result must include its initial frame and every timestep.");
  }
  finite(output.timeStepMinutes, "output.timeStepMinutes");
  if (output.timeStepMinutes <= 0) throw new RangeError("output.timeStepMinutes must be greater than zero.");

  const bedElevationM = extractBedElevationArray(cells, expectedCells);
  let minimumStageM = Infinity;
  let maximumStageM = -Infinity;
  let maximumWaterDepthM = 0;
  const frames = output.frames.map((frame, index) => {
    assertObject(frame, `output.frames[${index}]`);
    const minute = finite(frame.minute, `output.frames[${index}].minute`);
    if (minute < 0) throw new RangeError(`output.frames[${index}].minute cannot be negative.`);
    if (index === 0 && minute !== 0) throw new RangeError("The initial synthetic result frame must be at elapsed time zero.");
    if (index > 0 && minute <= output.frames[index - 1].minute) {
      throw new RangeError("Synthetic result frame times must be strictly increasing.");
    }
    const waterDepthM = Array.from(finiteArray(frame.depths, expectedCells, `output.frames[${index}].depths`, { nonNegative: true }));
    for (let cellIndex = 0; cellIndex < waterDepthM.length; cellIndex += 1) {
      const depthM = waterDepthM[cellIndex];
      maximumWaterDepthM = Math.max(maximumWaterDepthM, depthM);
      if (bedElevationM) {
        const stageM = bedElevationM[cellIndex] + depthM;
        if (stageM < minimumStageM) minimumStageM = stageM;
        if (stageM > maximumStageM) maximumStageM = stageM;
      }
    }
    return Object.freeze({
      index,
      timeSeconds: minute * 60,
      waterDepthM: Object.freeze(waterDepthM),
    });
  });

  const renderResult = {
    format: SIMULATION_RESULT_FORMAT,
    version: SIMULATION_RESULT_VERSION,
    run: {
      runId: manifest.runId,
      scenarioId: manifest.scenarioId,
      scenarioName: manifest.scenarioName,
      modelId: manifest.model?.id,
      modelVersion: manifest.model?.version,
      producerKind: "synthetic",
    },
    spatialReference: {
      horizontal: {
        id: WGS84_LOCAL_FRAME_ID,
        axisOrder: ["east", "north"],
        units: "m",
        anchorWgs84: { longitudeDeg: STUDY.centerLon, latitudeDeg: STUDY.centerLat, ellipsoidHeightM: 0 },
        transform: WGS84_LOCAL_FRAME_TRANSFORM,
      },
      vertical: {
        datum: "unknown-relative-synthetic",
        units: "m",
        description: "Synthetic relative elevation; not referenced to a surveyed vertical datum.",
      },
    },
    grid: {
      kind: "regular-raster",
      rows: STUDY.rows,
      columns: STUDY.cols,
      cellSizeM: STUDY.cellSizeM,
      originEastM: -STUDY.extentM / 2,
      originNorthM: -STUDY.extentM / 2,
      rowOrder: "south-to-north",
      cellValueLocation: "cell-center",
    },
    time: {
      unit: "s",
      epoch: "relative-to-simulation-start",
      frameCount: frames.length,
      nominalStepSeconds: output.timeStepMinutes * 60,
    },
    fields: {
      waterDepth: {
        available: true,
        units: "m",
        location: "cell-center",
        source: "model-output",
        wetDryThresholdM: SYNTHETIC_ROUTING_WET_THRESHOLD_M,
        reportingThresholdM: SYNTHETIC_REPORTING_THRESHOLD_M,
        thresholdBasis: "Routing dry cutoff is 0.0001 m; impact-area reporting threshold is 0.05 m; both are distinct from the renderer display visibility cutoff.",
      },
      bedElevation: bedElevationM
        ? {
            available: true,
            units: "m",
            location: "cell-center",
            source: "synthetic-grid",
            verticalDatum: "unknown-relative-synthetic",
          }
        : {
            available: false,
            units: "m",
            location: "cell-center",
            reason: "Static bed elevation grid was not supplied to this render result.",
          },
      waterSurfaceStage: bedElevationM
        ? {
            available: true,
            units: "m",
            location: "cell-center",
            source: "derived-from-bed-plus-depth",
            formula: "staticFields.bedElevationM + frame.waterDepthM",
            verticalDatum: "unknown-relative-synthetic",
          }
        : {
            available: false,
            units: "m",
            location: "cell-center",
            reason: "Water-surface stage requires either solver stage output or a matching bed-elevation array.",
          },
      velocity: {
        available: false,
        units: "m/s",
        location: "cell-center",
        components: null,
        reason: "The synthetic runoff screening model does not emit depth-averaged velocity vectors.",
      },
    },
    ...(bedElevationM ? { staticFields: { bedElevationM: Object.freeze(bedElevationM) } } : {}),
    frames,
    statistics: {
      maximumWaterDepthM,
      ...(bedElevationM ? { minimumWaterSurfaceStageM: minimumStageM, maximumWaterSurfaceStageM: maximumStageM } : {}),
      source: "maximum sampled value across emitted model frames",
    },
    quality: {
      classification: "synthetic-screening-output",
      validationStatus: "not-calibrated-or-field-validated",
      uncertainty: "Not quantified; all geometry and parameter inputs are synthetic.",
      warnings: [
        "Horizontal coordinates use a WGS 84 local ENU transform; the pilot geometry and vertical reference remain synthetic and unsurveyed.",
        "Water depth is a coarse screening-model output, not a calibrated flood prediction.",
        "A controlled planar-slope test shows material timestep sensitivity in surface routing; this result is not suitable as a physical flood prediction.",
        "No flow velocity or direction field is emitted by this model.",
      ],
    },
  };
  deepFreeze(validateSimulationResult(renderResult));
  verifiedSnapshots.add(renderResult);
  return renderResult;
}

/**
 * Validate an externally produced result once, then freeze and register it so
 * later probes reuse the verified snapshot instead of rescanning every frame.
 * Frame arrays must be plain arrays; they are frozen in place.
 */
export function freezeVerifiedSimulationResult(result) {
  validateSimulationResult(result);
  deepFreeze(result);
  verifiedSnapshots.add(result);
  return result;
}

function validateOptionalFieldDescriptors(result, expectedValues) {
  const bedDescriptor = result.fields.bedElevation;
  let bedElevationM = null;
  if (bedDescriptor?.available) {
    if (bedDescriptor.units !== "m" || bedDescriptor.location !== "cell-center" || typeof bedDescriptor.verticalDatum !== "string") {
      throw new TypeError("Available bedElevation field must declare metre units, cell-center location, and verticalDatum.");
    }
    bedElevationM = finiteArray(result.staticFields?.bedElevationM, expectedValues, "simulation result.staticFields.bedElevationM");
  } else if (result.staticFields?.bedElevationM !== undefined) {
    throw new TypeError("staticFields.bedElevationM requires fields.bedElevation.available to be true.");
  }

  const stageDescriptor = result.fields.waterSurfaceStage;
  if (stageDescriptor?.available) {
    if (stageDescriptor.units !== "m" || stageDescriptor.location !== "cell-center" || typeof stageDescriptor.verticalDatum !== "string") {
      throw new TypeError("Available waterSurfaceStage field must declare metre units, cell-center location, and verticalDatum.");
    }
    if (stageDescriptor.verticalDatum !== result.spatialReference.vertical.datum) {
      throw new TypeError("waterSurfaceStage verticalDatum must match spatialReference.vertical.datum.");
    }
  }

  const velocityDescriptor = result.fields.velocity;
  if (velocityDescriptor?.available) {
    if (velocityDescriptor.units !== "m/s"
        || velocityDescriptor.location !== "cell-center"
        || !Array.isArray(velocityDescriptor.components)
        || velocityDescriptor.components.join(",") !== "east,north") {
      throw new TypeError("Available velocity field must declare m/s units, cell-center location, and east,north components.");
    }
  }

  return {
    bedElevationM,
    hasStageField: Boolean(stageDescriptor?.available),
    hasVelocityField: Boolean(velocityDescriptor?.available),
  };
}

/** Validate and return a renderer-safe result without coercing units or coordinate metadata. */
export function validateSimulationResult(result) {
  if (verifiedSnapshots.has(result)) return result;
  assertObject(result, "simulation result");
  if (result.format !== SIMULATION_RESULT_FORMAT || result.version !== SIMULATION_RESULT_VERSION) {
    throw new TypeError("Unsupported simulation result format or version.");
  }
  assertObject(result.run, "simulation result.run");
  for (const key of ["runId", "scenarioId", "modelId", "modelVersion", "producerKind"]) {
    if (typeof result.run[key] !== "string" || !result.run[key].trim()) {
      throw new TypeError(`simulation result.run.${key} must be a non-empty string.`);
    }
  }
  assertObject(result.spatialReference, "simulation result.spatialReference");
  assertObject(result.spatialReference.horizontal, "simulation result.spatialReference.horizontal");
  assertObject(result.spatialReference.vertical, "simulation result.spatialReference.vertical");
  if (typeof result.spatialReference.horizontal.id !== "string"
      || !Array.isArray(result.spatialReference.horizontal.axisOrder)
      || result.spatialReference.horizontal.axisOrder.length !== 2
      || typeof result.spatialReference.horizontal.units !== "string"
      || typeof result.spatialReference.horizontal.transform !== "string"
      || typeof result.spatialReference.vertical.datum !== "string"
      || typeof result.spatialReference.vertical.units !== "string") {
    throw new TypeError("Simulation result must declare horizontal axes, units, transform, and vertical datum.");
  }
  assertObject(result.grid, "simulation result.grid");
  if (result.grid.kind !== "regular-raster") throw new TypeError("Unsupported simulation grid kind.");
  const rows = finite(result.grid.rows, "simulation result.grid.rows");
  const columns = finite(result.grid.columns, "simulation result.grid.columns");
  const cellSizeM = finite(result.grid.cellSizeM, "simulation result.grid.cellSizeM");
  if (!Number.isInteger(rows) || rows < 1 || !Number.isInteger(columns) || columns < 1 || cellSizeM <= 0) {
    throw new RangeError("Simulation grid dimensions and cell size are invalid.");
  }
  finite(result.grid.originEastM, "simulation result.grid.originEastM");
  finite(result.grid.originNorthM, "simulation result.grid.originNorthM");
  if (!["south-to-north", "north-to-south"].includes(result.grid.rowOrder)
      || result.grid.cellValueLocation !== "cell-center") {
    throw new TypeError("Simulation raster must declare a supported row order and cell-center values.");
  }
  assertObject(result.time, "simulation result.time");
  if (result.time.unit !== "s" || result.time.epoch !== "relative-to-simulation-start") {
    throw new TypeError("Simulation time must use elapsed SI seconds from the declared start.");
  }
  const nominalStepSeconds = finite(result.time.nominalStepSeconds, "simulation result.time.nominalStepSeconds");
  if (nominalStepSeconds <= 0) throw new RangeError("Simulation nominal timestep must be greater than zero.");
  if (!Array.isArray(result.frames) || result.frames.length === 0 || result.time.frameCount !== result.frames.length) {
    throw new RangeError("Simulation frame count does not match the result frames.");
  }
  if (result.fields?.waterDepth?.units !== "m" || result.fields.waterDepth.location !== "cell-center") {
    throw new TypeError("Water depth must declare metres and cell-center values.");
  }
  if (result.fields.waterDepth.wetDryThresholdM !== undefined) {
    const threshold = finite(result.fields.waterDepth.wetDryThresholdM, "fields.waterDepth.wetDryThresholdM");
    if (threshold < 0) throw new RangeError("fields.waterDepth.wetDryThresholdM cannot be negative.");
  }
  if (result.fields.waterDepth.reportingThresholdM !== undefined) {
    const reporting = finite(result.fields.waterDepth.reportingThresholdM, "fields.waterDepth.reportingThresholdM");
    if (reporting < 0) throw new RangeError("fields.waterDepth.reportingThresholdM cannot be negative.");
  }

  const expectedValues = rows * columns;
  const { bedElevationM, hasStageField, hasVelocityField } = validateOptionalFieldDescriptors(result, expectedValues);
  const stageIsDerived = hasStageField && result.fields.waterSurfaceStage.source === "derived-from-bed-plus-depth";
  if (stageIsDerived && !bedElevationM) {
    throw new TypeError("Derived waterSurfaceStage requires staticFields.bedElevationM.");
  }

  let priorTime = -Infinity;
  let maximumWaterDepthM = 0;
  let maximumSpeedMps = 0;
  result.frames.forEach((frame, index) => {
    assertObject(frame, `simulation result.frames[${index}]`);
    if (frame.index !== index) throw new RangeError("Simulation frame indices must be contiguous and ordered.");
    const timeSeconds = finite(frame.timeSeconds, `simulation result.frames[${index}].timeSeconds`);
    if (timeSeconds < 0 || timeSeconds <= priorTime) throw new RangeError("Simulation frame times must increase strictly.");
    priorTime = timeSeconds;
    const depths = finiteArray(frame.waterDepthM, expectedValues, `simulation result.frames[${index}].waterDepthM`, { nonNegative: true });
    for (const depth of depths) maximumWaterDepthM = Math.max(maximumWaterDepthM, depth);

    if (hasStageField && !stageIsDerived) {
      const stages = finiteArray(frame.waterSurfaceStageM, expectedValues, `simulation result.frames[${index}].waterSurfaceStageM`);
      if (bedElevationM) {
        for (let cell = 0; cell < expectedValues; cell += 1) {
          if (stages[cell] < bedElevationM[cell] - 1e-5) {
            throw new RangeError(`simulation result.frames[${index}].waterSurfaceStageM[${cell}] is below bed elevation.`);
          }
        }
      }
    } else if (frame.waterSurfaceStageM !== undefined) {
      throw new TypeError("frame.waterSurfaceStageM requires an emitted waterSurfaceStage field descriptor.");
    }

    if (hasVelocityField) {
      const vx = finiteArray(frame.velocityEastMps, expectedValues, `simulation result.frames[${index}].velocityEastMps`);
      const vy = finiteArray(frame.velocityNorthMps, expectedValues, `simulation result.frames[${index}].velocityNorthMps`);
      for (let cell = 0; cell < expectedValues; cell += 1) {
        maximumSpeedMps = Math.max(maximumSpeedMps, Math.hypot(vx[cell], vy[cell]));
      }
    } else if (frame.velocityEastMps !== undefined || frame.velocityNorthMps !== undefined) {
      throw new TypeError("Velocity frame arrays require fields.velocity.available to be true.");
    }
  });

  assertObject(result.quality, "simulation result.quality");
  if (typeof result.quality.classification !== "string" || typeof result.quality.validationStatus !== "string"
      || !Array.isArray(result.quality.warnings)) {
    throw new TypeError("Simulation quality classification, validation status, and warnings are required.");
  }
  assertObject(result.statistics, "simulation result.statistics");
  const declaredMaximum = finite(result.statistics.maximumWaterDepthM, "simulation result.statistics.maximumWaterDepthM");
  if (declaredMaximum < 0 || Math.abs(declaredMaximum - maximumWaterDepthM) > 1e-7) {
    throw new RangeError("Declared maximum water depth does not match the emitted frames.");
  }
  if (hasVelocityField && result.statistics.maximumSpeedMps !== undefined) {
    const declaredSpeedMax = finite(result.statistics.maximumSpeedMps, "simulation result.statistics.maximumSpeedMps");
    if (declaredSpeedMax < 0 || Math.abs(declaredSpeedMax - maximumSpeedMps) > 1e-7) {
      throw new RangeError("Declared maximum velocity speed does not match the emitted frames.");
    }
  }
  return result;
}

function locateLocalGridCell(grid, eastM, northM) {
  const maxEastM = grid.originEastM + grid.columns * grid.cellSizeM;
  const maxNorthM = grid.originNorthM + grid.rows * grid.cellSizeM;
  if (eastM < grid.originEastM || eastM > maxEastM || northM < grid.originNorthM || northM > maxNorthM) {
    return { inBounds: false, eastM, northM };
  }
  const column = Math.min(grid.columns - 1, Math.floor((eastM - grid.originEastM) / grid.cellSizeM));
  const southwardRow = Math.min(grid.rows - 1, Math.floor((northM - grid.originNorthM) / grid.cellSizeM));
  const row = grid.rowOrder === "south-to-north" ? southwardRow : grid.rows - southwardRow - 1;
  return {
    inBounds: true,
    row,
    column,
    cellIndex: row * grid.columns + column,
    cellCenterEastM: grid.originEastM + (column + 0.5) * grid.cellSizeM,
    cellCenterNorthM: grid.originNorthM + (southwardRow + 0.5) * grid.cellSizeM,
  };
}

/**
 * Sample exact source-frame field quantities at one local ENU location.
 * Never extrapolates outside the grid and never fabricates missing fields.
 */
function formatMillimetres(depthM) {
  return `${Number((depthM * 1000).toFixed(2))} mm`;
}

/** Wet/dry wording for a field sample, naming the threshold its own producer applies. */
export function describeSampleWetness(sample) {
  if (sample.wetBySolverThreshold === null || sample.wetBySolverThreshold === undefined) return "wet/dry threshold not reported";
  if (sample.wetBySolverThreshold) {
    return `wet (${sample.visibleInRenderer ? "above" : "below"} ${formatMillimetres(sample.displayThresholdM)} display)`;
  }
  // ANUGA reports depth below this threshold but does not output a velocity there; the screening model treats it as dry.
  return sample.producerKind === "external-solver"
    ? `below ${formatMillimetres(sample.solverWetThresholdM)} solver velocity-output depth`
    : `dry (< ${formatMillimetres(sample.solverWetThresholdM)} routing cutoff)`;
}

/** Speed and direction wording; a zero velocity has no direction. */
export function describeSampleVelocity(sample) {
  if (sample.speedMps === null || sample.speedMps === undefined) return "velocity not emitted";
  const speed = `speed ${sample.speedMps.toFixed(2)} m/s`;
  return sample.flowAzimuthDeg === null || sample.flowAzimuthDeg === undefined ? speed : `${speed} @ ${Math.round(sample.flowAzimuthDeg)}°`;
}

export function sampleSimulationFieldAtLocal(
  result,
  frameIndex,
  eastM,
  northM,
  { displayThresholdM = DEFAULT_RENDERER_VISIBILITY_THRESHOLD_M } = {},
) {
  const validated = validateSimulationResult(result);
  if (!Number.isInteger(frameIndex) || frameIndex < 0 || frameIndex >= validated.frames.length) {
    throw new RangeError("Simulation frame index is out of range.");
  }
  finite(eastM, "eastM");
  finite(northM, "northM");
  finite(displayThresholdM, "displayThresholdM");

  const located = locateLocalGridCell(validated.grid, eastM, northM);
  if (!located.inBounds) {
    return Object.freeze(located);
  }

  const { row, column, cellIndex, cellCenterEastM, cellCenterNorthM } = located;
  const frame = validated.frames[frameIndex];
  const waterDepthM = frame.waterDepthM[cellIndex];

  const bedElevationM = validated.fields.bedElevation?.available
    ? validated.staticFields.bedElevationM[cellIndex]
    : null;
  let waterSurfaceStageM = null;
  let stageSource = null;
  if (validated.fields.waterSurfaceStage?.available) {
    if (validated.fields.waterSurfaceStage.source === "derived-from-bed-plus-depth" && bedElevationM !== null) {
      waterSurfaceStageM = bedElevationM + waterDepthM;
      stageSource = "derived-from-bed-plus-depth";
    } else if (frame.waterSurfaceStageM) {
      waterSurfaceStageM = frame.waterSurfaceStageM[cellIndex];
      stageSource = validated.fields.waterSurfaceStage.source || "model-output";
    }
  }

  const hasVelocity = Boolean(validated.fields.velocity?.available);
  const velocityEastMps = hasVelocity ? frame.velocityEastMps[cellIndex] : null;
  const velocityNorthMps = hasVelocity ? frame.velocityNorthMps[cellIndex] : null;
  const speedMps = hasVelocity ? Math.hypot(velocityEastMps, velocityNorthMps) : null;
  const flowAzimuthDeg = hasVelocity && speedMps > 0
    ? ((Math.atan2(velocityEastMps, velocityNorthMps) * 180 / Math.PI) + 360) % 360
    : null;

  const solverWetThresholdM = validated.fields.waterDepth.wetDryThresholdM ?? null;
  const reportingThresholdM = validated.fields.waterDepth.reportingThresholdM ?? null;

  return Object.freeze({
    inBounds: true,
    runId: validated.run.runId,
    producerKind: validated.run.producerKind,
    classification: validated.quality.classification,
    validationStatus: validated.quality.validationStatus,
    verticalDatum: validated.spatialReference.vertical.datum,
    frameIndex,
    timeSeconds: frame.timeSeconds,
    row,
    column,
    cellIndex,
    cellCenterEastM,
    cellCenterNorthM,
    waterDepthM,
    bedElevationM,
    waterSurfaceStageM,
    stageSource,
    velocityEastMps,
    velocityNorthMps,
    speedMps,
    flowAzimuthDeg,
    solverWetThresholdM,
    wetBySolverThreshold: solverWetThresholdM !== null ? waterDepthM >= solverWetThresholdM : null,
    reportingThresholdM,
    aboveReportingThreshold: reportingThresholdM !== null ? waterDepthM >= reportingThresholdM : null,
    displayThresholdM,
    visibleInRenderer: waterDepthM >= displayThresholdM,
  });
}

/**
 * Compute an exact cell-by-cell before-and-after depth delta (branch - baseline)
 * over spatially aligned and time-aligned simulation results.
 */
export function createComparisonRenderDelta(baselineResult, branchResult) {
  const baseline = validateSimulationResult(baselineResult);
  const branch = validateSimulationResult(branchResult);

  if (JSON.stringify(baseline.spatialReference.horizontal) !== JSON.stringify(branch.spatialReference.horizontal)) {
    throw new TypeError("Baseline and branch horizontal spatial references must match to compute spatial delta.");
  }
  const gA = baseline.grid;
  const gB = branch.grid;
  if (gA.rows !== gB.rows || gA.columns !== gB.columns || gA.cellSizeM !== gB.cellSizeM
      || gA.originEastM !== gB.originEastM || gA.originNorthM !== gB.originNorthM || gA.rowOrder !== gB.rowOrder) {
    throw new TypeError("Baseline and branch grids must match exactly to compute spatial delta.");
  }
  if (baseline.frames.length !== branch.frames.length) {
    throw new RangeError("Baseline and branch results must contain identical frame counts to compute spatial delta.");
  }

  let maximumIncreaseM = 0;
  let maximumDecreaseM = 0;
  let maximumAbsDeltaM = 0;
  const cellCount = gA.rows * gA.columns;
  const frames = baseline.frames.map((baseFrame, index) => {
    const branchFrame = branch.frames[index];
    if (Math.abs(branchFrame.timeSeconds - baseFrame.timeSeconds) > 1e-6) {
      throw new RangeError(`Frame ${index} timestamp mismatch between baseline (${baseFrame.timeSeconds} s) and branch (${branchFrame.timeSeconds} s).`);
    }
    const deltaDepthM = new Float32Array(cellCount);
    let frameMaxIncreaseM = 0;
    let frameMaxDecreaseM = 0;
    let frameMaxAbsDeltaM = 0;
    for (let cell = 0; cell < cellCount; cell += 1) {
      const diff = branchFrame.waterDepthM[cell] - baseFrame.waterDepthM[cell];
      deltaDepthM[cell] = diff;
      if (diff > frameMaxIncreaseM) frameMaxIncreaseM = diff;
      if (diff < frameMaxDecreaseM) frameMaxDecreaseM = diff;
      const absDiff = Math.abs(diff);
      if (absDiff > frameMaxAbsDeltaM) frameMaxAbsDeltaM = absDiff;
    }
    maximumIncreaseM = Math.max(maximumIncreaseM, frameMaxIncreaseM);
    maximumDecreaseM = Math.min(maximumDecreaseM, frameMaxDecreaseM);
    maximumAbsDeltaM = Math.max(maximumAbsDeltaM, frameMaxAbsDeltaM);
    return Object.freeze({
      index,
      timeSeconds: baseFrame.timeSeconds,
      deltaDepthM,
      maximumIncreaseM: frameMaxIncreaseM,
      maximumDecreaseM: frameMaxDecreaseM,
      maximumAbsDeltaM: frameMaxAbsDeltaM,
    });
  });

  return Object.freeze({
    format: "urban-simulation-comparison-delta",
    version: 1,
    baselineRunId: baseline.run.runId,
    branchRunId: branch.run.runId,
    grid: Object.freeze({ ...gA }),
    time: Object.freeze({ ...baseline.time }),
    frames: Object.freeze(frames),
    statistics: Object.freeze({
      maximumIncreaseM,
      maximumDecreaseM,
      maximumAbsDeltaM,
      source: "exact frame-aligned branch minus baseline waterDepthM",
    }),
  });
}

/** Sample exact branch-minus-baseline depth delta at one local ENU location without extrapolating. */
export function sampleComparisonDeltaAtLocal(
  comparisonDelta,
  frameIndex,
  eastM,
  northM,
  { baselineResult = null, branchResult = null } = {},
) {
  assertObject(comparisonDelta, "comparisonDelta");
  if (comparisonDelta.format !== "urban-simulation-comparison-delta" || comparisonDelta.version !== 1) {
    throw new TypeError("Unsupported simulation comparison delta payload.");
  }
  if (!Number.isInteger(frameIndex) || frameIndex < 0 || frameIndex >= comparisonDelta.frames.length) {
    throw new RangeError("Comparison frame index is out of range.");
  }
  finite(eastM, "eastM");
  finite(northM, "northM");

  const located = locateLocalGridCell(comparisonDelta.grid, eastM, northM);
  if (!located.inBounds) {
    return Object.freeze(located);
  }
  const frame = comparisonDelta.frames[frameIndex];
  const depthDeltaM = frame.deltaDepthM[located.cellIndex];
  const baselineDepthM = baselineResult?.frames?.[frameIndex]?.waterDepthM?.[located.cellIndex] ?? null;
  const branchDepthM = branchResult?.frames?.[frameIndex]?.waterDepthM?.[located.cellIndex] ?? null;
  return Object.freeze({
    inBounds: true,
    baselineRunId: comparisonDelta.baselineRunId,
    branchRunId: comparisonDelta.branchRunId,
    frameIndex,
    timeSeconds: frame.timeSeconds,
    row: located.row,
    column: located.column,
    cellIndex: located.cellIndex,
    cellCenterEastM: located.cellCenterEastM,
    cellCenterNorthM: located.cellCenterNorthM,
    depthDeltaM,
    baselineDepthM,
    branchDepthM,
  });
}
