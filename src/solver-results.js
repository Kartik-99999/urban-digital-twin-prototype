// Load externally computed 2D surface-solver results for exactly matching runs.
// Results are produced outside the browser (benchmarks/anuga/pilot_surface.py),
// fingerprinted in a catalogue, verified byte-for-byte here, and decoded into the
// existing urban-simulation-result v2 contract. Nothing is interpolated, rescaled
// or recomputed: unmatched runs simply have no solver result.
import { STUDY } from "./model.js";
import { WGS84_LOCAL_FRAME_ID, WGS84_LOCAL_FRAME_TRANSFORM } from "./geodesy.js";
import { SIMULATION_RESULT_FORMAT, SIMULATION_RESULT_VERSION, freezeVerifiedSimulationResult } from "./simulation-result.js";
import { computeGridFingerprint, computeSolverCaseKey } from "./solver-cases.js";

export const SOLVER_CATALOG_FORMAT = "urban-external-solver-catalog";
export const SOLVER_RESULT_FORMAT = "urban-external-solver-result";
export const DEFAULT_SOLVER_CATALOG_URL = "./data/solver-results/anuga-pilot/catalog.json";
export const SOLVER_MODEL_ID = "anuga-2d-shallow-water";
export const SOLVER_RUN_MANIFEST_VERSION = "urban-external-solver-run-1.0";
export const MAX_SOLVER_RESULT_BYTES = 4_000_000;
const MAX_SOLVER_CATALOG_BYTES = 128 * 1024;
const REPORTING_THRESHOLD_M = 0.05;
const FETCH_TIMEOUT_MS = 20_000;
const checkedPayloadDigests = new WeakMap();
const checkedRenderPayloads = new WeakMap();
const checkedRunRecords = new WeakSet();

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const child of Object.values(value)) deepFreeze(child);
  return value;
}

async function sha256Bytes(bytes) {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return "sha256:" + Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function validateSolverCatalog(catalog) {
  if (!catalog || catalog.format !== SOLVER_CATALOG_FORMAT || catalog.version !== 1 || !Array.isArray(catalog.entries)) {
    throw new TypeError("Unsupported external solver catalogue.");
  }
  for (const entry of catalog.entries) {
    if (typeof entry.caseId !== "string" || !/^sha256:[0-9a-f]{64}$/.test(entry.solverCaseKey || "")
        || !/^sha256:[0-9a-f]{64}$/.test(entry.sha256 || "") || typeof entry.file !== "string"
        || !/^[a-z0-9-]+\.json$/.test(entry.file) || !Number.isInteger(entry.bytes)
        || entry.bytes <= 0 || entry.bytes > MAX_SOLVER_RESULT_BYTES) {
      throw new TypeError("External solver catalogue entry is malformed.");
    }
    if (typeof entry.title !== "string" || !entry.title.trim()) throw new TypeError("External solver catalogue entry needs a title.");
  }
  const keys = new Set(catalog.entries.map((entry) => entry.solverCaseKey));
  const files = new Set(catalog.entries.map((entry) => entry.file));
  if (keys.size !== catalog.entries.length || files.size !== catalog.entries.length) {
    throw new TypeError("External solver catalogue entries must have unique case keys and files.");
  }
  return catalog;
}

// Revalidate with the server and abort if headers or body take longer than the limit.
async function fetchFreshBytes(url, label, byteLimit, signal) {
  signal?.throwIfAborted();
  const controller = new AbortController();
  const requestSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await globalThis.fetch(url, { cache: "no-cache", signal: requestSignal });
    if (!response.ok) throw new Error(`${label} unavailable (${response.status}).`);
    if (Number(response.headers.get("Content-Length")) > byteLimit) {
      await response.body?.cancel().catch(() => {});
      throw new SolverIntegrityError(`${label} exceeds its size limit.`);
    }
    const reader = response.body?.getReader();
    if (!reader) throw new SolverIntegrityError(`${label} is empty.`);
    const bytes = new Uint8Array(byteLimit);
    let offset = 0;
    try {
      while (true) {
        requestSignal.throwIfAborted();
        const { done, value } = await reader.read();
        if (done) break;
        if (offset + value.byteLength > byteLimit) {
          await reader.cancel().catch(() => {});
          throw new SolverIntegrityError(`${label} exceeds its size limit.`);
        }
        bytes.set(value, offset);
        offset += value.byteLength;
      }
      requestSignal.throwIfAborted();
      return bytes.subarray(0, offset);
    } finally {
      reader.releaseLock();
    }
  } catch (error) {
    signal?.throwIfAborted();
    if (error?.name === "AbortError") throw new Error(`Request timed out after ${FETCH_TIMEOUT_MS / 1000} s.`);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function loadSolverCatalog(url = DEFAULT_SOLVER_CATALOG_URL, { signal } = {}) {
  const bytes = await fetchFreshBytes(url, "Solver catalogue", MAX_SOLVER_CATALOG_BYTES, signal);
  const catalog = validateSolverCatalog(JSON.parse(new TextDecoder().decode(bytes)));
  return deepFreeze({ ...catalog, baseUrl: new URL(".", new URL(url, globalThis.location?.href || "http://localhost/")).href });
}

/** Return the catalogue entry for this run's physical inputs, or null. */
export async function findSolverEntry(catalog, manifest) {
  if (!catalog) return null;
  const key = await computeSolverCaseKey(manifest);
  return catalog.entries.find((entry) => entry.solverCaseKey === key) || null;
}

/** Fetch a catalogued result and refuse it unless its bytes match the catalogue. */
export async function fetchVerifiedSolverPayload(catalog, entry, { signal } = {}) {
  if (!Number.isInteger(entry.bytes) || entry.bytes <= 0 || entry.bytes > MAX_SOLVER_RESULT_BYTES) {
    throw new SolverIntegrityError("Solver catalogue entry declares an invalid result size.");
  }
  const bytes = await fetchFreshBytes(
    new URL(entry.file, catalog.baseUrl).href, `Solver result ${entry.caseId}`, entry.bytes, signal,
  );
  const payload = await parseVerifiedSolverPayload(bytes, entry);
  signal?.throwIfAborted();
  return payload;
}

export async function parseVerifiedSolverPayload(bytes, entry) {
  if (bytes.byteLength !== entry.bytes) throw new SolverIntegrityError(`Solver result ${entry.caseId} has an unexpected size.`);
  const view = ArrayBuffer.isView(bytes) ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : new Uint8Array(bytes);
  const captured = view.slice();
  const digest = await sha256Bytes(captured);
  if (digest !== entry.sha256) throw new SolverIntegrityError(`Solver result ${entry.caseId} does not match its catalogue fingerprint.`);
  const payload = JSON.parse(new TextDecoder().decode(captured));
  if (payload.format !== SOLVER_RESULT_FORMAT || payload.version !== 1) throw new TypeError("Unsupported external solver result.");
  if (payload.caseId !== entry.caseId || payload.solverCaseKey !== entry.solverCaseKey) {
    throw new TypeError("Solver result does not describe its catalogue case.");
  }
  if (payload.passed !== true) throw new Error(`Solver result ${entry.caseId} did not pass its own verification checks.`);
  validatePayloadShape(payload);
  deepFreeze(payload);
  checkedPayloadDigests.set(payload, digest);
  return payload;
}

function positiveScale(encoding, key) {
  const scale = encoding?.[key]?.scale;
  if (encoding?.[key]?.type !== "integer-quantized" || typeof scale !== "number" || !Number.isFinite(scale) || scale <= 0) {
    throw new TypeError(`Solver result encoding.${key} must declare a positive integer-quantized scale.`);
  }
  return scale;
}

/** Bytes that differ from their catalogue entry: the signature of a redeploy under a stale catalogue. */
export class SolverIntegrityError extends Error {}

export function solverSourceLabel(source) {
  if (source === "on-demand") return "computed on demand";
  if (source === "on-demand-cache") return "verified on-demand cache";
  return "precomputed";
}

// The named checks benchmarks/anuga/pilot_surface.py emits; each must be present and true.
export const REQUIRED_SOLVER_CHECKS = Object.freeze([
  "sampledEveryOutputTime",
  "appliedRainMatchesForcing",
  "closedBoundary",
  "volumeLedgerCloses",
  "operatorsMatchSolverIntegral",
  "inletsWithinCapacity",
  "infiltrationWithinCapacity",
  "nonNegativeSolverDepths",
]);

// Every field the interface reads is checked here, before any view switches.
function validatePayloadShape(payload) {
  positiveScale(payload.encoding, "waterDepthM");
  positiveScale(payload.encoding, "velocityEastMps");
  positiveScale(payload.encoding, "velocityNorthMps");
  const ledger = payload.accounting?.ledger;
  if (!Array.isArray(ledger) || ledger.length === 0) throw new TypeError("Solver result must include its volume ledger.");
  for (const key of ["rainfallAppliedM3", "infiltrationM3", "inletCaptureM3", "boundaryNetInflowM3", "storageM3", "residualM3"]) {
    if (!Number.isFinite(ledger[ledger.length - 1][key])) throw new TypeError(`Solver ledger is missing ${key}.`);
  }
  if (!Array.isArray(payload.accounting.inletSinks) || !Array.isArray(payload.accounting.infiltrationClasses)
      || !payload.accounting.inletSinks.every((sink) => Number.isFinite(sink?.capacityM3s) && Number.isFinite(sink?.capturedM3))
      || !payload.accounting.infiltrationClasses.every((item) => Number.isFinite(item?.rateMmHr) && Number.isFinite(item?.infiltratedM3))) {
    throw new TypeError("Solver result must list its inlet sinks and infiltration classes with finite volumes.");
  }
  const aggregation = payload.aggregation;
  if (typeof aggregation?.waterDepth !== "string" || typeof aggregation.velocity !== "string"
      || !Number.isFinite(aggregation.velocityOutputDepthThresholdM) || aggregation.velocityOutputDepthThresholdM < 0) {
    throw new TypeError("Solver result must describe its depth and velocity aggregation.");
  }
  if (!payload.checks || typeof payload.checks !== "object"
      || !REQUIRED_SOLVER_CHECKS.every((name) => payload.checks[name] === true)
      || !Object.values(payload.checks).every((value) => value === true)) {
    throw new TypeError("Solver result checks must all be present and true.");
  }
  if (payload.lakeAtRest?.passed !== true) throw new TypeError("Solver result must record a passed lake-at-rest check.");
  const solver = payload.solver;
  if (!solver || typeof solver.solver !== "string" || typeof solver.solverVersion !== "string"
      || typeof solver.flowAlgorithm !== "string" || !Number.isInteger(solver.triangles) || !Number.isInteger(solver.refinement)) {
    throw new TypeError("Solver result must identify its solver, version, algorithm and mesh.");
  }
  if (!Array.isArray(payload.frames) || payload.frames.length < 2) throw new TypeError("Solver result must contain timed frames.");
  const times = payload.frames.map((frame) => frame?.timeSeconds);
  const step = times[1] - times[0];
  if (times[0] !== 0 || !(step > 0)
      || times.some((time, index) => !Number.isFinite(time) || (index > 0 && Math.abs(time - times[index - 1] - step) > 1e-6))) {
    throw new TypeError("Solver frame times must start at 0 s and advance by one fixed output interval.");
  }
}

function decode(values, scale, expected, label) {
  if (!Array.isArray(values) || values.length !== expected) throw new RangeError(`${label} must contain ${expected} values.`);
  return values.map((value) => {
    if (!Number.isInteger(value)) throw new TypeError(`${label} must contain integer-quantized values.`);
    return value * scale;
  });
}

/**
 * Decode a verified payload into a frozen urban-simulation-result v2 object.
 * The browser's own synthetic grid must match the solver input fingerprint.
 */
export async function createSolverRenderResult(payload, entry, { cells, source = "precomputed" }) {
  const fingerprint = await computeGridFingerprint(cells);
  if (fingerprint !== payload.gridFingerprint) {
    throw new Error("The current synthetic grid differs from the grid this solver result was computed on.");
  }
  const cellCount = STUDY.rows * STUDY.cols;
  const depthScale = positiveScale(payload.encoding, "waterDepthM");
  const eastScale = positiveScale(payload.encoding, "velocityEastMps");
  const northScale = positiveScale(payload.encoding, "velocityNorthMps");
  let maximumWaterDepthM = 0;
  let maximumSpeedMps = 0;
  let minimumStageM = Infinity;
  let maximumStageM = -Infinity;
  const bedElevationM = cells.map((cell) => cell.elevationM);
  const frames = payload.frames.map((frame, index) => {
    const waterDepthM = decode(frame.waterDepthM, depthScale, cellCount, `frames[${index}].waterDepthM`);
    const velocityEastMps = decode(frame.velocityEastMps, eastScale, cellCount, `frames[${index}].velocityEastMps`);
    const velocityNorthMps = decode(frame.velocityNorthMps, northScale, cellCount, `frames[${index}].velocityNorthMps`);
    for (let cell = 0; cell < cellCount; cell += 1) {
      if (waterDepthM[cell] < 0) throw new RangeError("Solver depths cannot be negative.");
      maximumWaterDepthM = Math.max(maximumWaterDepthM, waterDepthM[cell]);
      maximumSpeedMps = Math.max(maximumSpeedMps, Math.hypot(velocityEastMps[cell], velocityNorthMps[cell]));
      const stage = bedElevationM[cell] + waterDepthM[cell];
      if (stage < minimumStageM) minimumStageM = stage;
      if (stage > maximumStageM) maximumStageM = stage;
    }
    return { index, timeSeconds: frame.timeSeconds, waterDepthM, velocityEastMps, velocityNorthMps };
  });
  const solver = payload.solver;
  const result = {
    format: SIMULATION_RESULT_FORMAT,
    version: SIMULATION_RESULT_VERSION,
    run: {
      runId: "solver-" + entry.sha256.slice(7, 27),
      scenarioId: entry.caseId,
      scenarioName: entry.title,
      modelId: SOLVER_MODEL_ID,
      modelVersion: solver.solverVersion,
      producerKind: "external-solver",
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
        description: "Synthetic relative elevation shared with the browser grid; not referenced to a surveyed vertical datum.",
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
      nominalStepSeconds: frames.length > 1 ? frames[1].timeSeconds - frames[0].timeSeconds : 300,
    },
    fields: {
      waterDepth: {
        available: true,
        units: "m",
        location: "cell-center",
        source: "external-solver-output",
        aggregation: payload.aggregation.waterDepth,
        wetDryThresholdM: payload.aggregation.velocityOutputDepthThresholdM,
        reportingThresholdM: REPORTING_THRESHOLD_M,
        thresholdBasis: `Velocity is reported where cell-mean depth ≥ ${payload.aggregation.velocityOutputDepthThresholdM} m; impact-area reporting uses 0.05 m; both differ from the renderer display cutoff.`,
      },
      bedElevation: {
        available: true,
        units: "m",
        location: "cell-center",
        source: "synthetic-grid",
        verticalDatum: "unknown-relative-synthetic",
      },
      waterSurfaceStage: {
        available: true,
        units: "m",
        location: "cell-center",
        source: "derived-from-bed-plus-depth",
        formula: "staticFields.bedElevationM + frame.waterDepthM (bed is constant within each solver input cell)",
        verticalDatum: "unknown-relative-synthetic",
      },
      velocity: {
        available: true,
        units: "m/s",
        location: "cell-center",
        components: ["east", "north"],
        source: "external-solver-output",
        aggregation: payload.aggregation.velocity,
      },
    },
    staticFields: { bedElevationM },
    frames,
    statistics: {
      maximumWaterDepthM,
      maximumSpeedMps,
      minimumWaterSurfaceStageM: minimumStageM,
      maximumWaterSurfaceStageM: maximumStageM,
      source: "maximum decoded value across emitted solver frames",
    },
    quality: {
      classification: "external-2d-solver-output-on-synthetic-inputs",
      validationStatus: "solver-accounting-and-well-balancing-checked; not calibrated or field-validated",
      uncertainty: "Numerical: see the mesh-refinement report. Physical: not quantified; all terrain, roughness, infiltration and inlet inputs are synthetic.",
      warnings: [
        `${solver.solver} ${solver.solverVersion} (${solver.flowAlgorithm}, ${solver.triangles.toLocaleString("en-IN")} triangles) solved the shallow-water equations on synthetic inputs outside the browser.`,
        "Inlets are capacity sinks on 8 m cells; no pipe network, surcharge or outfall is modeled in this result.",
        "Terrain, land cover, roughness and infiltration are synthetic; this is not a flood prediction for any real place.",
        `Values are quantized to ${depthScale} m depth and ${eastScale} m/s velocity for transport.`,
      ],
    },
    provenance: {
      caseId: entry.caseId,
      resultSha256: entry.sha256,
      caseFileSha256: payload.caseFileSha256,
      solverCaseKey: payload.solverCaseKey,
      gridFingerprint: payload.gridFingerprint,
      solver,
      precomputed: source === "precomputed",
      source,
    },
  };
  const validated = freezeVerifiedSimulationResult(result);
  if (checkedPayloadDigests.get(payload) === entry.sha256) checkedRenderPayloads.set(validated, payload);
  return validated;
}

/**
 * Express a solver result in the run-record shape the report and consequence
 * engine already read. Inputs are copied verbatim from the matching browser run;
 * every output metric comes from the solver's own accounting or decoded frames.
 */
export function createSolverRunRecord({ payload, renderResult, browserRecord, parentRunId = null }) {
  const ledger = payload.accounting.ledger;
  const final = ledger[ledger.length - 1];
  const cellAreaM2 = STUDY.cellSizeM * STUDY.cellSizeM;
  const affectedAreasM2 = renderResult.frames.map((frame) =>
    frame.waterDepthM.reduce((count, depth) => count + (depth >= REPORTING_THRESHOLD_M ? 1 : 0), 0) * cellAreaM2);
  const frames = renderResult.frames.map((frame) => ({ minute: frame.timeSeconds / 60, depths: frame.waterDepthM }));
  const lastFrame = renderResult.frames[renderResult.frames.length - 1];
  const browserOutput = browserRecord.output;
  const intervalSeconds = browserRecord.manifest.model.time_step_minutes * 60;
  if (Math.abs(renderResult.time.nominalStepSeconds - intervalSeconds) > 1e-6 || renderResult.frames.length !== browserOutput.frames.length) {
    throw new RangeError("Solver frames do not cover the matched run's output interval and duration.");
  }
  const solver = payload.solver;
  const manifest = {
    // Not an urban-run-manifest: its run ID and lineage point at the solver result.
    manifestVersion: SOLVER_RUN_MANIFEST_VERSION,
    scenarioId: browserRecord.manifest.scenarioId,
    runId: renderResult.run.runId,
    solverCaseKey: payload.solverCaseKey,
    parentRunId,
    scenarioName: browserRecord.manifest.scenarioName,
    scenarioDefinition: { ...browserRecord.manifest.scenarioDefinition, parentRunId },
    inputs: browserRecord.manifest.inputs,
    model: {
      id: SOLVER_MODEL_ID,
      version: solver.solverVersion,
      time_step_minutes: renderResult.time.nominalStepSeconds / 60,
      flow_method: `${solver.solver} ${solver.flowAlgorithm} finite-volume shallow-water solver`,
      infiltration_method: "constant-rate extraction per synthetic land-cover class, limited by available water",
      boundary_condition: "reflective (closed) on all edges",
      validation_status: renderResult.quality.validationStatus,
      producer: {
        kind: "external-solver",
        solver: solver.solver,
        solverVersion: solver.solverVersion,
        flowAlgorithm: solver.flowAlgorithm,
        refinement: solver.refinement,
        triangles: solver.triangles,
        caseId: payload.caseId,
        resultSha256: renderResult.provenance.resultSha256,
        source: renderResult.provenance.source,
        matchedBrowserRunId: browserRecord.manifest.runId,
        matchedBrowserParentRunId: browserRecord.manifest.parentRunId,
      },
    },
  };
  const metrics = {
    peakDepthM: renderResult.statistics.maximumWaterDepthM,
    peakAffectedAreaM2: Math.max(...affectedAreasM2),
    rainfallVolumeM3: final.rainfallAppliedM3,
    infiltrationVolumeM3: final.infiltrationM3,
    drainedVolumeM3: final.inletCaptureM3,
    storedVolumeM3: final.storageM3,
    // Same sign convention as the screening model: sources − losses − storage.
    massBalanceErrorM3: -final.residualM3,
    boundaryNetInflowM3: final.boundaryNetInflowM3,
    drainCount: browserOutput.metrics.drainCount,
    thresholdDepthM: REPORTING_THRESHOLD_M,
    capturedBySink: payload.accounting.inletSinks,
    infiltrationByClass: payload.accounting.infiltrationClasses,
    infiltrationCheckM3: payload.accounting.infiltrationClasses.reduce((sum, item) => sum + item.infiltratedM3, 0),
  };
  const output = {
    rainfallMm: browserOutput.rainfallMm,
    intensityMmHr: browserOutput.intensityMmHr,
    rainfallPattern: browserOutput.rainfallPattern,
    hyetographWeights: browserOutput.hyetographWeights,
    durationHours: browserOutput.durationHours,
    timeStepMinutes: renderResult.time.nominalStepSeconds / 60,
    steps: frames.length - 1,
    frames,
    final: {
      maxDepthM: Math.max(...lastFrame.waterDepthM),
      affectedAreaM2: affectedAreasM2[affectedAreasM2.length - 1],
      storedVolumeM3: final.storageM3,
    },
    metrics,
    model: {
      name: `${solver.solver} ${solver.solverVersion} 2D shallow-water surface solver (${solverSourceLabel(renderResult.provenance.source)})`,
      resolutionM: STUDY.cellSizeM,
      boundaryCondition: "Closed (reflective) synthetic domain",
      rainfallDistribution: "Uniform over space; same six-interval hyetograph as the browser run",
      infiltration: "Constant synthetic per-class rate, limited by available water",
      drainage: "Capacity sink over each inlet's 8 m cell; no network hydraulics",
      flow: `${solver.flowAlgorithm} finite-volume shallow-water equations on ${solver.triangles} triangles`,
    },
  };
  return deepFreeze({ manifest, output, renderResult, solverChecks: payload.checks, lakeAtRest: payload.lakeAtRest });
}

export async function createMatchedSolverRunRecord(options, baseline = null) {
  const { payload, renderResult, browserRecord } = options;
  if ((baseline && !checkedRunRecords.has(baseline))
      || browserRecord.manifest.parentRunId !== (baseline?.manifest.model.producer.matchedBrowserRunId ?? null)) {
    throw new Error("The verified solver output belongs to a different browser baseline.");
  }
  if (checkedRenderPayloads.get(renderResult) !== payload
      || await computeSolverCaseKey(browserRecord.manifest) !== payload.solverCaseKey) {
    throw new Error("The verified solver output does not match the selected scenario inputs.");
  }
  const record = createSolverRunRecord({ ...options, parentRunId: baseline?.manifest.runId ?? null });
  checkedRunRecords.add(record);
  return record;
}

export function isVerifiedSolverRunRecord(record) {
  return checkedRunRecords.has(record);
}

/** Side-by-side metrics for the same inputs; differences are reported, never reconciled. */
export function compareProducers(screeningRecord, solverRecord) {
  const keys = [
    ["peakDepthM", "Peak cell depth", "m"],
    ["peakAffectedAreaM2", "Peak area ≥ 5 cm", "m²"],
    ["rainfallVolumeM3", "Rainfall applied", "m³"],
    ["infiltrationVolumeM3", "Infiltration", "m³"],
    ["drainedVolumeM3", "Inlet capture", "m³"],
    ["storedVolumeM3", "Final surface storage", "m³"],
    ["massBalanceErrorM3", "Volume residual", "m³"],
  ];
  return keys.map(([key, label, unit]) => {
    const screening = screeningRecord.output.metrics[key];
    const solver = solverRecord.output.metrics[key];
    const difference = solver - screening;
    return Object.freeze({
      key, label, unit, screening, solver, difference,
      relativeDifference: Math.abs(screening) > 1e-9 ? difference / Math.abs(screening) : null,
    });
  });
}
