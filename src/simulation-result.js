import { STUDY } from "./model.js";
import { WGS84_LOCAL_FRAME_ID, WGS84_LOCAL_FRAME_TRANSFORM } from "./geodesy.js";

export const SIMULATION_RESULT_FORMAT = "urban-simulation-result";
export const SIMULATION_RESULT_VERSION = 2;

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

/**
 * Convert the current synthetic screening model to the versioned renderer boundary.
 * No hydraulic quantities are added here: only values emitted by the model are copied.
 */
export function createSyntheticRenderResult(output, manifest) {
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
    for (const value of waterDepthM) maximumWaterDepthM = Math.max(maximumWaterDepthM, value);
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
      waterDepth: { units: "m", location: "cell-center", source: "model-output" },
    },
    frames,
    statistics: {
      maximumWaterDepthM,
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
  return deepFreeze(validateSimulationResult(renderResult));
}

/** Validate and return a renderer-safe result without coercing units or coordinate metadata. */
export function validateSimulationResult(result) {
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
  const expectedValues = rows * columns;
  let priorTime = -Infinity;
  let maximumWaterDepthM = 0;
  result.frames.forEach((frame, index) => {
    assertObject(frame, `simulation result.frames[${index}]`);
    if (frame.index !== index) throw new RangeError("Simulation frame indices must be contiguous and ordered.");
    const timeSeconds = finite(frame.timeSeconds, `simulation result.frames[${index}].timeSeconds`);
    if (timeSeconds < 0 || timeSeconds <= priorTime) throw new RangeError("Simulation frame times must increase strictly.");
    priorTime = timeSeconds;
    const depths = finiteArray(frame.waterDepthM, expectedValues, `simulation result.frames[${index}].waterDepthM`, { nonNegative: true });
    for (const depth of depths) maximumWaterDepthM = Math.max(maximumWaterDepthM, depth);
  });
  if (result.fields?.waterDepth?.units !== "m" || result.fields.waterDepth.location !== "cell-center") {
    throw new TypeError("Water depth must declare metres and cell-center values.");
  }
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
  return result;
}
