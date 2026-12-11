// The small catalogue of browser scenarios that are also run through an
// external 2D surface solver. Each case is generated from the same functions
// the interface calls, so its key matches the run a user builds in the app.
import { RAINFALL_PATTERNS, STUDY, createSyntheticDrains, createSyntheticGrid, worldToCell } from "./model.js";
import { buildDrainagePlan } from "./drainage-plan.js";
import { createRunManifest } from "./scenario.js";
import {
  SOLVER_CASE_FORMAT,
  SOLVER_CASE_VERSION,
  computeGridFingerprint,
  computeSolverCaseKey,
  gridArrays,
  solverCaseKeyMaterial,
} from "./solver-cases.js";

const EVENT = Object.freeze({ rainfallMm: 150, durationHours: 3, rainfallPattern: "uniform" });

export const PILOT_SOLVER_CASE_DEFINITIONS = Object.freeze([
  Object.freeze({
    caseId: "baseline-150mm-3h-uniform",
    title: "Baseline · 150 mm over 3 h, uniform",
    parentCaseId: null,
    plan: null,
  }),
  Object.freeze({
    caseId: "two-virtual-drains-150mm-3h-uniform",
    title: "Two virtual drains · 150 mm over 3 h, uniform",
    parentCaseId: "baseline-150mm-3h-uniform",
    plan: Object.freeze({ trialDrains: true }),
  }),
  Object.freeze({
    caseId: "central-crossing-blocked-150mm-3h-uniform",
    title: "Central crossing inlets blocked · 150 mm over 3 h, uniform",
    parentCaseId: "baseline-150mm-3h-uniform",
    plan: Object.freeze({ blockGroupKey: "central-crossing", blockageFraction: 1 }),
  }),
]);

function hyetograph(rainfallMm, durationHours, weights) {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const intervalSeconds = durationHours * 3600 / weights.length;
  return weights.map((weight, index) => ({
    startSeconds: index * intervalSeconds,
    endSeconds: (index + 1) * intervalSeconds,
    depthMm: rainfallMm * weight / total,
    rateMmHr: rainfallMm * weight / total / (intervalSeconds / 3600),
  }));
}

export async function buildPilotSolverCase({ manifest, cells, caseId, title, parentCaseId = null, orderedDrains }) {
  const { rainfall, grid, drainage, outputIntervalSeconds } = solverCaseKeyMaterial(manifest);
  const { total_mm: totalMm, duration_hours: durationHours, hyetograph_interval_weights: weights } = rainfall;
  const durationSeconds = durationHours * 3600;
  const solverCaseKey = await computeSolverCaseKey(manifest);
  const drains = orderedDrains ?? drainage.inlets.map(({ id, kind, local_position_m, capacity_m3_per_s }) => ({
    id, kind, x: local_position_m.east, y: local_position_m.north, capacityM3s: capacity_m3_per_s,
  }));
  return {
    format: SOLVER_CASE_FORMAT,
    version: SOLVER_CASE_VERSION,
    caseId: caseId ?? `live-${solverCaseKey.slice(7)}`,
    title: title ?? manifest.scenarioName,
    parentCaseId,
    scenarioChanges: manifest.scenarioDefinition.changes,
    solverCaseKey,
    keyInputs: { rainfall, grid, drainage, outputIntervalSeconds },
    provenance: {
      status: "synthetic",
      generator: "src/pilot-solver-cases.js using the browser model's createSyntheticGrid, createSyntheticDrains and buildDrainagePlan",
      note: "Terrain, land cover, roughness, infiltration and inlet positions are synthetic. No survey, municipal record or observed storm is used.",
    },
    grid: {
      rows: STUDY.rows,
      columns: STUDY.cols,
      cellSizeM: STUDY.cellSizeM,
      originEastM: -STUDY.extentM / 2,
      originNorthM: -STUDY.extentM / 2,
      rowOrder: "south-to-north",
      verticalDatum: "unknown-relative-synthetic",
      gridFingerprint: await computeGridFingerprint(cells),
      ...gridArrays(cells),
    },
    rainfall: {
      totalMm,
      durationSeconds,
      spatialDistribution: "uniform",
      intervals: hyetograph(totalMm, durationHours, weights),
    },
    inlets: drains.map((drain) => ({
      id: drain.id,
      kind: drain.kind,
      eastM: drain.x,
      northM: drain.y,
      cellIndex: worldToCell(drain.x, drain.y),
      capacityM3s: drain.capacityM3s,
      representation: "capacity sink over the containing 8 m cell; no pipe network",
    })),
    boundary: "closed (reflective) on all four edges, matching the browser model",
    output: { intervalSeconds: outputIntervalSeconds, finalTimeSeconds: durationSeconds },
  };
}

export async function buildPilotSolverCases() {
  const cells = createSyntheticGrid();
  const weights = RAINFALL_PATTERNS[EVENT.rainfallPattern].weights;
  const baseDrains = createSyntheticDrains(false);
  const cases = [];
  for (const definition of PILOT_SOLVER_CASE_DEFINITIONS) {
    const plan = definition.plan ? buildDrainagePlan({ baseDrains, ...definition.plan }) : null;
    if (definition.plan && !plan) throw new Error(`Case ${definition.caseId} does not change the baseline.`);
    const drains = plan ? plan.drains : baseDrains;
    const manifest = await createRunManifest({
      scenarioName: plan ? plan.scenarioName : "Baseline rainfall",
      parentRunId: null,
      rainfallMm: EVENT.rainfallMm,
      durationHours: EVENT.durationHours,
      rainfallPattern: EVENT.rainfallPattern,
      hyetographWeights: weights,
      drains,
      changes: plan ? plan.changes : [],
      timeStepMinutes: 5,
    });
    cases.push(await buildPilotSolverCase({
      manifest,
      cells,
      caseId: definition.caseId,
      title: definition.title,
      parentCaseId: definition.parentCaseId,
      orderedDrains: drains,
    }));
  }
  return cases;
}
