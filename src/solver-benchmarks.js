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
