import { RAINFALL_PATTERNS, STUDY, createSyntheticGrid, simulateRainfall } from "./model.js";
import { MODEL_VERSION } from "./scenario.js";

const AREA_M2 = STUDY.cols * STUDY.rows * STUDY.cellSizeM ** 2;
const VOLUME_TOLERANCE_M3 = 1e-7;
const DEPTH_TOLERANCE_M = 1e-7;

function flatCells(infiltrationMmHr) {
  return createSyntheticGrid().map((cell) => ({
    ...cell,
    elevationM: 0,
    infiltrationMmHr,
    roughness: 0.03,
  }));
}

function makeCase({ id, description, result, expected }) {
  const observed = {
    rainfallVolumeM3: result.metrics.rainfallVolumeM3,
    infiltrationVolumeM3: result.metrics.infiltrationVolumeM3,
    drainedVolumeM3: result.metrics.drainedVolumeM3,
    finalStoredVolumeM3: result.metrics.storedVolumeM3,
    peakDepthM: result.metrics.peakDepthM,
    massBalanceErrorM3: result.metrics.massBalanceErrorM3,
    firstFrameDepthM: result.frames[1].depths[0],
  };
  const tolerances = {
    rainfallVolumeM3: VOLUME_TOLERANCE_M3,
    infiltrationVolumeM3: VOLUME_TOLERANCE_M3,
    drainedVolumeM3: VOLUME_TOLERANCE_M3,
    finalStoredVolumeM3: VOLUME_TOLERANCE_M3,
    peakDepthM: DEPTH_TOLERANCE_M,
    massBalanceErrorM3: VOLUME_TOLERANCE_M3,
    firstFrameDepthM: DEPTH_TOLERANCE_M,
  };
  const checked = Object.keys(expected);
  const errors = Object.fromEntries(checked.map((key) => [key, observed[key] - expected[key]]));
  const pass = checked.every((key) => Math.abs(errors[key]) <= tolerances[key]);
  return { id, description, expected, observed, errors, tolerances, pass };
}

export function runAnalyticalBenchmarkSuite() {
  const cases = [];
  const noInfiltration = flatCells(0);
  const noDrains = [];

  const impermeableRainMm = 50;
  const impermeable = simulateRainfall({
    rainfallMm: impermeableRainMm,
    durationHours: 1,
    cells: noInfiltration,
    drains: noDrains,
  });
  const impermeableVolume = impermeableRainMm / 1000 * AREA_M2;
  cases.push(makeCase({
    id: "flat-closed-impermeable",
    description: "Flat closed grid, no infiltration, no drains: rainfall must remain in surface storage.",
    result: impermeable,
    expected: {
      rainfallVolumeM3: impermeableVolume,
      infiltrationVolumeM3: 0,
      drainedVolumeM3: 0,
      finalStoredVolumeM3: impermeableVolume,
      peakDepthM: impermeableRainMm / 1000,
      massBalanceErrorM3: 0,
    },
  }));

  const infiltrationRateMmHr = 2;
  const infiltratingRainMm = 10;
  const infiltrationResult = simulateRainfall({
    rainfallMm: infiltratingRainMm,
    durationHours: 1,
    cells: flatCells(infiltrationRateMmHr),
    drains: noDrains,
  });
  const expectedInfiltration = infiltrationRateMmHr / 1000 * AREA_M2;
  const expectedResidual = (infiltratingRainMm - infiltrationRateMmHr) / 1000 * AREA_M2;
  cases.push(makeCase({
    id: "flat-closed-fixed-infiltration",
    description: "Flat closed grid with constant infiltration below rainfall: infiltration and residual storage have exact volume totals.",
    result: infiltrationResult,
    expected: {
      rainfallVolumeM3: infiltratingRainMm / 1000 * AREA_M2,
      infiltrationVolumeM3: expectedInfiltration,
      drainedVolumeM3: 0,
      finalStoredVolumeM3: expectedResidual,
      peakDepthM: (infiltratingRainMm - infiltrationRateMmHr) / 1000,
      massBalanceErrorM3: 0,
    },
  }));

  const burstRainMm = 150;
  const burstDurationHours = 3;
  const burstProfile = RAINFALL_PATTERNS.earlyBurst;
  const burst = simulateRainfall({
    rainfallMm: burstRainMm,
    durationHours: burstDurationHours,
    rainfallPattern: "earlyBurst",
    hyetographWeights: burstProfile.weights,
    cells: noInfiltration,
    drains: noDrains,
  });
  const weightsTotal = burstProfile.weights.reduce((sum, weight) => sum + weight, 0);
  const firstStepDepthM = burstRainMm / 1000
    * (burst.timeStepMinutes * burstProfile.weights.length * burstProfile.weights[0])
    / (burstDurationHours * 60 * weightsTotal);
  const burstVolume = burstRainMm / 1000 * AREA_M2;
  cases.push(makeCase({
    id: "flat-closed-early-burst",
    description: "Flat closed grid, no infiltration, no drains: total storage and the first five-minute pulse must match the six-interval hyetograph.",
    result: burst,
    expected: {
      rainfallVolumeM3: burstVolume,
      infiltrationVolumeM3: 0,
      drainedVolumeM3: 0,
      finalStoredVolumeM3: burstVolume,
      peakDepthM: burstRainMm / 1000,
      firstFrameDepthM: firstStepDepthM,
      massBalanceErrorM3: 0,
    },
  }));

  return {
    suite: "analytical-flat-grid-accounting",
    suiteVersion: 1,
    modelVersion: MODEL_VERSION,
    studyGrid: {
      rows: STUDY.rows,
      cols: STUDY.cols,
      cellSizeM: STUDY.cellSizeM,
      areaM2: AREA_M2,
      provenance: "synthetic benchmark grid; elevations replaced with a flat plane",
    },
    scope: "Checks volume accounting and rainfall timing in flat, closed limiting cases only. It does not validate surface routing, drain hydraulics, urban flooding, or Chennai conditions.",
    cases,
    passed: cases.every((item) => item.pass),
  };
}

function slopeCells(elevationSign) {
  return flatCells(0).map((cell) => ({
    ...cell,
    elevationM: elevationSign * 0.01 * cell.x,
  }));
}

function finalStorageCentroidXM(result) {
  const depths = result.frames.at(-1).depths;
  let volumeM3 = 0;
  let momentXM4 = 0;
  for (let index = 0; index < depths.length; index += 1) {
    const column = index % STUDY.cols;
    const centerXM = (column + 0.5) * STUDY.cellSizeM - STUDY.extentM / 2;
    const cellVolumeM3 = depths[index] * STUDY.cellSizeM ** 2;
    volumeM3 += cellVolumeM3;
    momentXM4 += cellVolumeM3 * centerXM;
  }
  return volumeM3 > 0 ? momentXM4 / volumeM3 : 0;
}

/**
 * Check algorithmic routing direction and closed-domain accounting on a
 * deliberately simple synthetic plane. These are invariants, not a hydraulic
 * benchmark or validation against physical observations.
 */
export function runSyntheticRoutingInvariantSuite() {
  const settings = {
    rainfallMm: 50,
    durationHours: 0.5,
    timeStepMinutes: 5,
    drains: [],
  };
  const eastDown = simulateRainfall({ ...settings, cells: slopeCells(-1) });
  const westDown = simulateRainfall({ ...settings, cells: slopeCells(1) });
  const eastCentroidXM = finalStorageCentroidXM(eastDown);
  const westCentroidXM = finalStorageCentroidXM(westDown);
  const expectedRainfallVolumeM3 = settings.rainfallMm / 1000 * AREA_M2;
  const maxBalanceErrorM3 = Math.max(
    Math.abs(eastDown.metrics.massBalanceErrorM3),
    Math.abs(westDown.metrics.massBalanceErrorM3),
  );
  const minimumDepthM = Math.min(
    ...eastDown.frames.at(-1).depths,
    ...westDown.frames.at(-1).depths,
  );
  const centroidSymmetryErrorM = Math.abs(eastCentroidXM + westCentroidXM);
  const rainfallStorageErrorM3 = Math.max(
    Math.abs(eastDown.metrics.storedVolumeM3 - expectedRainfallVolumeM3),
    Math.abs(westDown.metrics.storedVolumeM3 - expectedRainfallVolumeM3),
  );
  const checks = {
    eastDownhillShift: eastCentroidXM > 1,
    westDownhillShift: westCentroidXM < -1,
    mirroredSlopeResponse: centroidSymmetryErrorM <= 1e-3,
    closedDomainVolumeBalance: maxBalanceErrorM3 <= VOLUME_TOLERANCE_M3,
    rainfallStoredWithoutLoss: rainfallStorageErrorM3 <= VOLUME_TOLERANCE_M3,
    nonNegativeDepths: minimumDepthM >= 0,
  };

  return {
    suite: "synthetic-slope-routing-invariants",
    suiteVersion: 1,
    modelVersion: MODEL_VERSION,
    studyGrid: {
      rows: STUDY.rows,
      cols: STUDY.cols,
      cellSizeM: STUDY.cellSizeM,
      areaM2: AREA_M2,
      provenance: "synthetic grid; zero infiltration and drains; planar east-west slope",
    },
    forcing: {
      rainfallMm: settings.rainfallMm,
      durationHours: settings.durationHours,
      timeStepMinutes: settings.timeStepMinutes,
      slopeMagnitudeMPerM: 0.01,
    },
    expectedRainfallVolumeM3,
    observed: {
      eastDownhillStorageCentroidXM: eastCentroidXM,
      westDownhillStorageCentroidXM: westCentroidXM,
      mirroredCentroidErrorM: centroidSymmetryErrorM,
      maximumAbsoluteMassBalanceErrorM3: maxBalanceErrorM3,
      maximumRainfallStorageErrorM3: rainfallStorageErrorM3,
      minimumFinalDepthM: minimumDepthM,
      eastStoredVolumeM3: eastDown.metrics.storedVolumeM3,
      westStoredVolumeM3: westDown.metrics.storedVolumeM3,
    },
    checks,
    scope: "Checks downhill direction, slope-reversal symmetry, nonnegative depth, and closed-domain volume accounting for the synthetic screen model. Does not validate hydraulic equations, wetting fronts, timestep convergence, drainage, or real terrain.",
    passed: Object.values(checks).every(Boolean),
  };
}

export function runSyntheticWetDryBenchmarkSuite() {
  const expectedDepthsM = [0, 20, 40, 35, 30, 25, 20, 15, 10, 5, 0, 0, 0]
    .map((depthMm) => depthMm / 1000);
  const rainfallMm = 50;
  const durationHours = 1;
  const timeStepMinutes = 5;
  const areaM2 = AREA_M2;
  const result = simulateRainfall({
    rainfallMm,
    durationHours,
    timeStepMinutes,
    cells: flatCells(60),
    drains: [],
    hyetographWeights: [1, 0, 0, 0, 0, 0],
  });
  const observedDepthsM = result.frames.map((frame) => {
    let minimum = Infinity;
    let maximum = -Infinity;
    for (const depth of frame.depths) {
      minimum = Math.min(minimum, depth);
      maximum = Math.max(maximum, depth);
    }
    return { minimum, maximum };
  });
  const depthErrorsM = observedDepthsM.map(({ minimum, maximum }, index) => Math.max(
    Math.abs(minimum - expectedDepthsM[index]),
    Math.abs(maximum - expectedDepthsM[index]),
  ));
  const expectedRainfallVolumeM3 = rainfallMm / 1000 * areaM2;
  const massBalanceErrorM3 = Math.max(
    Math.abs(result.metrics.massBalanceErrorM3),
    Math.abs(result.metrics.rainfallVolumeM3 - expectedRainfallVolumeM3),
    Math.abs(result.metrics.infiltrationVolumeM3 - expectedRainfallVolumeM3),
    Math.abs(result.metrics.storedVolumeM3),
    Math.abs(result.metrics.drainedVolumeM3),
  );
  const expectedFrameTimesSeconds = expectedDepthsM.map((_, index) => index * timeStepMinutes * 60);
  const frameTimesCorrect = result.frames.length === expectedFrameTimesSeconds.length
    && result.frames.every((frame, index) => frame.minute * 60 === expectedFrameTimesSeconds[index]);
  const maximumDepthErrorM = Math.max(...depthErrorsM);
  const checks = {
    knownAnswerDepthSequence: maximumDepthErrorM <= DEPTH_TOLERANCE_M,
    frameTimesMatchForcing: frameTimesCorrect,
    volumeTermsClose: massBalanceErrorM3 <= VOLUME_TOLERANCE_M3,
    depthsRemainFiniteAndNonNegative: result.frames.every((frame) => Array.from(frame.depths)
      .every((depth) => Number.isFinite(depth) && depth >= 0)),
  };

  return {
    suite: "synthetic-wet-dry-known-answer",
    suiteVersion: 1,
    modelVersion: MODEL_VERSION,
    forcing: {
      rainfallMm,
      durationHours,
      timeStepMinutes,
      rainfallWeights: [1, 0, 0, 0, 0, 0],
      infiltrationMmHr: 60,
      drainCount: 0,
      terrain: "flat, closed boundary",
    },
    expected: {
      frameTimesSeconds: expectedFrameTimesSeconds,
      spatiallyUniformDepthM: expectedDepthsM,
      rainfallVolumeM3: expectedRainfallVolumeM3,
      infiltrationVolumeM3: expectedRainfallVolumeM3,
      finalStoredVolumeM3: 0,
    },
    observed: {
      frameCount: result.frames.length,
      frameTimesSeconds: result.frames.map((frame) => frame.minute * 60),
      spatialDepthRangesM: observedDepthsM,
      maximumDepthErrorM,
      rainfallVolumeM3: result.metrics.rainfallVolumeM3,
      infiltrationVolumeM3: result.metrics.infiltrationVolumeM3,
      drainedVolumeM3: result.metrics.drainedVolumeM3,
      finalStoredVolumeM3: result.metrics.storedVolumeM3,
      massBalanceErrorM3: result.metrics.massBalanceErrorM3,
      maximumAbsoluteVolumeTermErrorM3: massBalanceErrorM3,
    },
    tolerances: {
      frameDepthM: DEPTH_TOLERANCE_M,
      volumeM3: VOLUME_TOLERANCE_M3,
    },
    checks,
    scope: "Known-answer dry-to-wet-to-dry pulse on a flat synthetic grid with fixed infiltration. Does not test infiltration physics, spatial wetting fronts, or real soils.",
    passed: Object.values(checks).every(Boolean),
  };
}

function compareFinalDepths(coarse, fine) {
  const coarseDepths = coarse.frames.at(-1).depths;
  const fineDepths = fine.frames.at(-1).depths;
  if (coarseDepths.length !== fineDepths.length) throw new RangeError("Timestep comparison grids do not match.");
  let l1DifferenceM3 = 0;
  let maxAbsDepthDifferenceM = 0;
  for (let index = 0; index < coarseDepths.length; index += 1) {
    const differenceM = Math.abs(coarseDepths[index] - fineDepths[index]);
    l1DifferenceM3 += differenceM * STUDY.cellSizeM ** 2;
    maxAbsDepthDifferenceM = Math.max(maxAbsDepthDifferenceM, differenceM);
  }
  return {
    coarseTimeStepMinutes: coarse.timeStepMinutes,
    fineTimeStepMinutes: fine.timeStepMinutes,
    finalFrameL1DifferenceM3: l1DifferenceM3,
    maximumCellDepthDifferenceM: maxAbsDepthDifferenceM,
    peakDepthDifferenceM: Math.abs(coarse.metrics.peakDepthM - fine.metrics.peakDepthM),
  };
}

export function runTimeStepSensitivitySuite() {
  const timeStepsMinutes = [10, 5, 2.5, 1.25];
  const rainfallMm = 50;
  const durationHours = 0.5;
  const expectedRainfallVolumeM3 = rainfallMm / 1000 * AREA_M2;
  const runs = timeStepsMinutes.map((timeStepMinutes) => simulateRainfall({
    rainfallMm,
    durationHours,
    timeStepMinutes,
    cells: slopeCells(-1),
    drains: [],
  }));
  const runSummaries = runs.map((result, index) => {
    const minimumDepthM = Math.min(...result.frames.at(-1).depths);
    const finiteAndNonNegative = result.frames.every((frame) => Array.from(frame.depths)
      .every((depth) => Number.isFinite(depth) && depth >= 0));
    return {
      timeStepMinutes: timeStepsMinutes[index],
      finalTimeSeconds: result.frames.at(-1).minute * 60,
      frameCount: result.frames.length,
      rainfallVolumeM3: result.metrics.rainfallVolumeM3,
      finalStoredVolumeM3: result.metrics.storedVolumeM3,
      peakDepthM: result.metrics.peakDepthM,
      minimumFinalDepthM: minimumDepthM,
      massBalanceErrorM3: result.metrics.massBalanceErrorM3,
      finiteAndNonNegative,
    };
  });
  const comparisons = runs.slice(0, -1).map((result, index) => compareFinalDepths(result, runs[index + 1]));
  const checks = {
    endpointAndFrameCount: runSummaries.every((run, index) => (
      run.finalTimeSeconds === durationHours * 3600
      && run.frameCount === durationHours * 60 / timeStepsMinutes[index] + 1
    )),
    rainfallVolumePreserved: runSummaries.every((run) => (
      Math.abs(run.rainfallVolumeM3 - expectedRainfallVolumeM3) <= VOLUME_TOLERANCE_M3
    )),
    finalStorageMatchesClosedDomainInput: runSummaries.every((run) => (
      Math.abs(run.finalStoredVolumeM3 - expectedRainfallVolumeM3) <= VOLUME_TOLERANCE_M3
    )),
    massBalanceCloses: runSummaries.every((run) => (
      Math.abs(run.massBalanceErrorM3) <= VOLUME_TOLERANCE_M3
    )),
    finiteNonNegativeDepths: runSummaries.every((run) => run.finiteAndNonNegative),
    differencesAreFinite: comparisons.every((comparison) => Object.entries(comparison)
      .filter(([key]) => key !== "coarseTimeStepMinutes" && key !== "fineTimeStepMinutes")
      .every(([, value]) => Number.isFinite(value))),
  };
  const l1ChangesDecreaseWithRefinement = comparisons.slice(1).every((comparison, index) => (
    comparison.finalFrameL1DifferenceM3 <= comparisons[index].finalFrameL1DifferenceM3
  ));

  return {
    suite: "synthetic-slope-time-step-sensitivity",
    suiteVersion: 1,
    modelVersion: MODEL_VERSION,
    forcing: {
      rainfallMm,
      durationHours,
      slopeMagnitudeMPerM: 0.01,
      infiltrationMmHr: 0,
      drainCount: 0,
      boundary: "closed",
    },
    acceptanceCriteria: {
      massBalanceToleranceM3: VOLUME_TOLERANCE_M3,
      rainfallAndStorageToleranceM3: VOLUME_TOLERANCE_M3,
      finalTimeSeconds: durationHours * 3600,
      convergenceThreshold: null,
      convergenceReason: "No independent reference solution is available; timestep differences are reported as sensitivity, not accuracy.",
    },
    runs: runSummaries,
    successiveRefinements: comparisons,
    diagnostic: {
      l1ChangesDecreaseWithRefinement,
      interpretation: "Diagnostic only; no convergence or accuracy claim is made.",
    },
    checks,
    scope: "Measures final-field sensitivity to timestep refinement for a synthetic slope and closed domain. Acceptance covers finite output, time endpoints, and volume accounting only; field differences have no pass threshold and do not establish convergence.",
    passed: Object.values(checks).every(Boolean),
  };
}
