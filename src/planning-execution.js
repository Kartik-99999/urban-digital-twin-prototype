import { compareVerifiedDrainage } from "./drainage-comparison.js";
import { buildDrainagePlan } from "./drainage-plan.js";
import { localSolverOrigin, solveLocalPilotCase } from "./local-solver-client.js";
import {
  RAINFALL_PATTERNS, STUDY, SYNTHETIC_DRAIN_BLOCKAGE_GROUPS, createSyntheticDrains, createSyntheticGrid, worldToCell,
} from "./model.js";
import { buildPilotSolverCase } from "./pilot-solver-cases.js";
import { validatePlanningIntent } from "./planning-intent.js";
import { canonicalJson, createRunManifest } from "./scenario.js";
import { sampleSimulationFieldAtLocal } from "./simulation-result.js";
import {
  createMatchedSolverRunRecord, createSolverRenderResult, fetchVerifiedSolverPayload, findSolverEntry, loadSolverCatalog,
} from "./solver-results.js";

const FIXED_PROBE = Object.freeze({ eastM: -4, northM: -76 });
const OUTPUT_STEP_MINUTES = 5;
const BUDGET = Object.freeze({ maximumCases: 4, concurrentCases: 1, maximumObservationMinutes: 20 });
const MODEL = Object.freeze({ solver: "ANUGA", solverVersion: "4.2.0", flowAlgorithm: "DE0", refinement: 2, triangles: 16384 });
const OBJECTIVES = Object.freeze(["storedVolumeM3", "affectedAreaM2", "finalProbeDepthM"]);
const LIMITATIONS = Object.freeze([
  "This experiment uses synthetic terrain, land cover, and inlet geometry. Its quantities describe the modelled pilot only.",
  "Inlets act as cell-scale capacity sinks. Pipe hydraulics, surcharge and outfalls are outside the model.",
  "The separate 150 mm pilot study found that inlet capture varies with mesh refinement. The planning experiment uses refinement 2.",
  "The Pareto comparison applies to the reviewed alternatives and the three listed objectives.",
]);

function freeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

function cellDescriptor(index) {
  return { index, row: Math.floor(index / STUDY.cols), column: index % STUDY.cols };
}

function resolveIntervention(alternative, baseDrains) {
  if (alternative.type === "addSyntheticInlet") {
    const { eastM, northM, capacityM3s } = alternative;
    const bound = STUDY.extentM / 2 - STUDY.cellSizeM / 2;
    if (Math.abs(eastM) > bound || Math.abs(northM) > bound) {
      throw new RangeError("Added inlet must lie inside the pilot inlet bounds.");
    }
    const plan = buildDrainagePlan({
      baseDrains,
      customVirtualDrains: [{ id: "custom-virtual-1", x: eastM, y: northM, capacityM3s }],
    });
    const inlet = plan.drains.at(-1);
    const rounded = inlet.x !== eastM || inlet.y !== northM || inlet.capacityM3s !== capacityM3s;
    return {
      plan,
      intervention: {
        type: alternative.type, eastM: inlet.x, northM: inlet.y, capacityM3s: inlet.capacityM3s,
        ...(rounded ? { requested: alternative } : {}),
      },
      affectedCells: [cellDescriptor(worldToCell(inlet.x, inlet.y))],
    };
  }
  const group = SYNTHETIC_DRAIN_BLOCKAGE_GROUPS[alternative.group];
  const inletSet = new Set(group.inletIds);
  const inlets = baseDrains.filter(({ id }) => inletSet.has(id));
  if (inlets.length === 0 || inlets.length !== inletSet.size) {
    throw new Error("The selected group is unavailable in the synthetic inlet registry.");
  }
  return {
    plan: buildDrainagePlan({ baseDrains, blockGroupKey: group.id, blockageFraction: alternative.blockedFraction }),
    intervention: { ...alternative, inletCount: inlets.length },
    affectedCells: Array.from(new Set(inlets.map(({ x, y }) => worldToCell(x, y))), cellDescriptor),
  };
}

// ANUGA combines capacity for all inlets in a cell and ignores their subcell
// position. Keep distinct reviewed case identities, but refuse equivalent physics.
function cellCapacitySignature(inlets) {
  const capacities = new Map();
  for (const { cellIndex, capacityM3s } of inlets) {
    const microunits = Math.round(capacityM3s * 1_000_000);
    if (microunits > 0) capacities.set(cellIndex, (capacities.get(cellIndex) ?? 0) + microunits);
  }
  return canonicalJson([...capacities].sort(([a], [b]) => a - b));
}

async function buildReview(intent, baselineIdentity, cells) {
  const baseDrains = createSyntheticDrains(false);
  const rainfall = {
    rainfallMm: intent.rainfall.totalMm,
    durationHours: intent.rainfall.durationMinutes / 60,
    rainfallPattern: intent.rainfall.pattern,
    hyetographWeights: RAINFALL_PATTERNS[intent.rainfall.pattern].weights,
  };
  const definitions = [
    { id: "baseline", label: "Baseline", intervention: null, affectedCells: [], plan: null },
    ...intent.alternatives.map((alternative, index) => ({
      id: "alternative-" + (index + 1), label: "Alternative " + (index + 1),
      ...resolveIntervention(alternative, baseDrains),
    })),
  ];
  const cases = [];
  const signatures = new Map();
  for (const { id, label, intervention, affectedCells, plan } of definitions) {
    const baseline = cases[0];
    const manifest = await createRunManifest({
      ...rainfall, scenarioName: label,
      parentRunId: baseline?.manifest.runId ?? null, drains: plan?.drains ?? baseDrains,
      changes: plan?.changes ?? [], timeStepMinutes: OUTPUT_STEP_MINUTES,
    });
    const solverCase = await buildPilotSolverCase({
      manifest, cells, parentCaseId: baseline?.solverCase.caseId ?? null,
    });
    const signature = cellCapacitySignature(solverCase.inlets);
    const duplicate = signatures.get(signature);
    if (duplicate) {
      throw new RangeError(label + " has the same modeled cell capacities as " + duplicate + ". Change its cells or capacity.");
    }
    signatures.set(signature, label);
    const row = {
      id, label, intervention, affectedCells, caseId: solverCase.caseId, solverCaseKey: solverCase.solverCaseKey,
      browserRunId: manifest.runId, inputs: manifest.inputs, gridFingerprint: solverCase.grid.gridFingerprint,
    };
    cases.push({ row, manifest, solverCase });
  }
  return freeze({
    cases,
    publicReview: {
      intent, baselineIdentity, cases: cases.map(({ row }) => row),
      model: MODEL, budget: BUDGET, probe: FIXED_PROBE, limitations: LIMITATIONS,
    },
  });
}

// The solver record builder needs the approved forcing and output schedule to
// match its shape. Planning does not run a separate screening simulation.
function browserInputRecord(manifest, durationMinutes) {
  const rainfall = manifest.inputs.rainfall;
  const interval = manifest.model.time_step_minutes;
  return {
    manifest,
    output: {
      frames: Array.from({ length: durationMinutes / interval + 1 }, (_, i) => ({ minute: i * interval })),
      rainfallMm: rainfall.total_mm,
      intensityMmHr: rainfall.total_mm / rainfall.duration_hours,
      rainfallPattern: rainfall.temporal_pattern,
      hyetographWeights: rainfall.hyetograph_interval_weights,
      durationHours: rainfall.duration_hours,
      metrics: { drainCount: manifest.inputs.drainage.inlets.length },
    },
  };
}

function testApprovedSolver(payload) {
  if (Object.entries(MODEL).some(([key, value]) => payload.solver[key] !== value)) {
    throw new Error("Verified result uses a different solver or mesh from the reviewed experiment.");
  }
}

function probeAtFinalFrame(record) {
  const result = record.renderResult;
  const sample = sampleSimulationFieldAtLocal(result, result.frames.length - 1, FIXED_PROBE.eastM, FIXED_PROBE.northM);
  return sample.inBounds ? {
    ...FIXED_PROBE, cellIndex: sample.cellIndex, timeSeconds: sample.timeSeconds, depthM: sample.waterDepthM,
  } : null;
}

function compare(baseline, record) {
  const comparison = compareVerifiedDrainage(baseline, record);
  if (comparison.status !== "ready") return comparison;
  const original = probeAtFinalFrame(baseline);
  const proposed = probeAtFinalFrame(record);
  if (!original || !proposed) return comparison;
  return {
    ...comparison, probe: { original, proposed },
    rows: [...comparison.rows, {
      key: "finalProbeDepthM", label: "Fixed probe depth at event end", unit: "m",
      original: original.depthM, proposed: proposed.depthM, delta: proposed.depthM - original.depthM,
    }],
  };
}

function finalObjectives(outcome) {
  const probe = probeAtFinalFrame(outcome.record);
  return {
    id: outcome.id, label: outcome.label, runId: outcome.record.manifest.runId,
    resultSha256: outcome.record.manifest.model.producer.resultSha256,
    metrics: {
      storedVolumeM3: outcome.record.output.final.storedVolumeM3,
      affectedAreaM2: outcome.record.output.final.affectedAreaM2,
      finalProbeDepthM: probe?.depthM,
    },
  };
}

function pareto(outcomes) {
  if (outcomes.some((outcome) => outcome.status !== "verified"
      || (outcome.id !== "baseline" && outcome.comparison?.status !== "ready"))) return null;
  const rows = outcomes.map(finalObjectives);
  if (rows.some(({ metrics }) => OBJECTIVES.some((key) => !Number.isFinite(metrics[key])))) return null;
  const alternatives = rows.map((target) => {
    const dominatedBy = rows.filter((candidate) => candidate !== target
      && OBJECTIVES.every((key) => candidate.metrics[key] <= target.metrics[key])
      && OBJECTIVES.some((key) => candidate.metrics[key] < target.metrics[key]))
      .map(({ id }) => id);
    return { ...target, nondominated: dominatedBy.length === 0, dominatedBy };
  });
  return {
    objectives: OBJECTIVES,
    objectiveUnits: { storedVolumeM3: "m³", affectedAreaM2: "m²", finalProbeDepthM: "m" },
    direction: "minimize",
    frameTimeSeconds: outcomes[0].record.renderResult.frames.at(-1).timeSeconds,
    depthThresholdM: outcomes[0].record.output.metrics.thresholdDepthM,
    probe: FIXED_PROBE,
    alternatives,
    nondominated: alternatives.filter((option) => option.nondominated).map(({ id }) => id),
  };
}

function resultEvidence(record) {
  const producer = record.manifest.model.producer;
  const provenance = record.renderResult.provenance;
  const metrics = record.output.metrics;
  return {
    runId: record.manifest.runId,
    caseId: producer.caseId,
    solverCaseKey: record.manifest.solverCaseKey,
    resultSha256: provenance.resultSha256,
    caseFileSha256: provenance.caseFileSha256,
    gridFingerprint: provenance.gridFingerprint,
    producer,
    verification: { checks: record.solverChecks, lakeAtRest: record.lakeAtRest },
    forcing: record.manifest.inputs.rainfall,
    frames: {
      timeSeconds: record.renderResult.frames.map(({ timeSeconds }) => timeSeconds),
      reportingThresholdM: metrics.thresholdDepthM,
    },
    metrics: {
      peakDepthM: metrics.peakDepthM,
      storedVolumeM3: record.output.final.storedVolumeM3,
      affectedAreaM2: record.output.final.affectedAreaM2,
      drainedVolumeM3: metrics.drainedVolumeM3,
      massBalanceErrorM3: metrics.massBalanceErrorM3,
    },
    metricUnits: {
      peakDepthM: "m", storedVolumeM3: "m³", affectedAreaM2: "m²", drainedVolumeM3: "m³", massBalanceErrorM3: "m³",
    },
    probe: probeAtFinalFrame(record),
    modelSettings: record.output.model,
  };
}

function browserBaselineIdentity(getBaselineIdentity) {
  const identity = getBaselineIdentity();
  if (identity !== null && (typeof identity !== "string" || identity.length > 160)) {
    throw new TypeError("The planning view has an invalid baseline identity.");
  }
  return identity;
}

// Stop this experiment's wait even when the app's ordinary display shares a
// catalogue request. An independently owned request also receives the signal.
async function waitForCatalogue(getCatalog, signal) {
  signal.throwIfAborted();
  let rejectAborted;
  const aborted = new Promise((_, reject) => { rejectAborted = reject; });
  const onAbort = () => rejectAborted(signal.reason);
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    return await Promise.race([Promise.resolve().then(() => {
      signal.throwIfAborted();
      return getCatalog(signal);
    }), aborted]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

/**
 * Keep review and execution in application code. Only the exact issued review
 * object can authorize one execution, and only while its baseline is current.
 * An invalidation stops browser observation, never an already submitted worker.
 */
export function createPlanningExecution({
  solverOrigin = null,
  pageLocation = globalThis.location,
  getBaselineIdentity = () => null,
  getCatalog = (signal) => loadSolverCatalog(undefined, { signal }),
} = {}) {
  const localOrigin = pageLocation ? localSolverOrigin(solverOrigin, pageLocation) : null;
  const cells = freeze(createSyntheticGrid());
  let generation = 0;
  let approvedReview = null;
  let active = null;

  function invalidate() {
    generation += 1;
    approvedReview = null;
    active?.abort(new DOMException("The experiment review is no longer current.", "AbortError"));
  }

  async function review(intent) {
    invalidate();
    const token = generation;
    const baselineIdentity = browserBaselineIdentity(getBaselineIdentity);
    const resolved = await buildReview(validatePlanningIntent(intent), baselineIdentity, cells);
    if (token !== generation || baselineIdentity !== browserBaselineIdentity(getBaselineIdentity)) {
      throw new DOMException("The experiment review is no longer current.", "AbortError");
    }
    approvedReview = resolved;
    return resolved.publicReview;
  }

  async function confirm(requestedReview, { onStatus } = {}) {
    const reviewed = approvedReview;
    if (!reviewed || requestedReview !== reviewed.publicReview
        || reviewed.publicReview.baselineIdentity !== browserBaselineIdentity(getBaselineIdentity)) {
      throw new Error("Review the current experiment before confirming.");
    }
    if (active) throw new Error("An earlier experiment is still releasing its browser request.");
    approvedReview = null;
    const controller = new AbortController();
    active = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(BUDGET.maximumObservationMinutes * 60_000)]);
    const durationMinutes = reviewed.publicReview.intent.rainfall.durationMinutes;

    const assertCurrent = () => {
      if (reviewed.publicReview.baselineIdentity !== browserBaselineIdentity(getBaselineIdentity)) invalidate();
      signal.throwIfAborted();
    };
    const emit = (status, row) => {
      assertCurrent();
      onStatus?.({ status, ...(row ? { caseId: row.id, label: row.label } : {}) });
      assertCurrent();
    };
    try {
      emit("approved");
      const catalog = await waitForCatalogue(getCatalog, signal).catch(() => null);
      assertCurrent();
      const outcomes = [];
      let baseline = null;
      for (const { row, manifest, solverCase } of reviewed.cases) {
        if (row.id !== "baseline" && !baseline) {
          outcomes.push({ id: row.id, label: row.label, status: "not-run", reason: "The baseline could not be verified." });
          continue;
        }
        try {
          const catalogEntry = await findSolverEntry(catalog, manifest);
          assertCurrent();
          let entry;
          let payload;
          if (catalogEntry) {
            entry = catalogEntry;
            emit("verifying", row);
            payload = await fetchVerifiedSolverPayload(catalog, entry, { signal });
          } else {
            if (!localOrigin) throw new Error("This case needs the opt-in loopback solver. No matching catalogue result is available.");
            emit("submitting", row);
            ({ entry, payload } = await solveLocalPilotCase(localOrigin, solverCase, {
              signal, onStatus: (status) => emit(status, row),
            }));
          }
          assertCurrent();
          testApprovedSolver(payload);
          const renderResult = await createSolverRenderResult(payload, entry, { cells, source: entry.source ?? "precomputed" });
          assertCurrent();
          const browserRecord = browserInputRecord(manifest, durationMinutes);
          const record = await createMatchedSolverRunRecord({ payload, renderResult, browserRecord }, baseline);
          const comparison = baseline ? compare(baseline, record) : null;
          emit("verified", row);
          outcomes.push({ id: row.id, label: row.label, status: "verified", record, comparison });
          if (row.id === "baseline") baseline = record;
        } catch (error) {
          assertCurrent();
          emit("failed", row);
          const reason = error instanceof Error ? error.message.slice(0, 300) : "Result verification failed.";
          outcomes.push({ id: row.id, label: row.label, status: "failed", reason });
        }
      }
      assertCurrent();
      const allComparable = baseline && outcomes.every(
        (outcome) => outcome.id === "baseline" || outcome.comparison?.status === "ready",
      );
      const status = allComparable ? "verified" : baseline ? "partial" : "failed";
      const evidence = {
        format: "urban-verified-planning-experiment", version: 1, status,
        approved: reviewed.publicReview,
        outcomes: outcomes.map(({ record, ...outcome }) => ({
          ...outcome, ...(record ? { result: resultEvidence(record) } : {}),
        })),
        pareto: pareto(outcomes),
      };
      return freeze({ status, outcomes, evidence });
    } finally {
      if (active === controller) active = null;
    }
  }

  return Object.freeze({ review, confirm, invalidate });
}
