import test from "node:test";
import assert from "node:assert/strict";
import {
  runAnalyticalBenchmarkSuite,
  runSyntheticRoutingInvariantSuite,
  runSyntheticWetDryBenchmarkSuite,
  runTimeStepSensitivitySuite,
} from "../src/solver-benchmarks.js";

test("flat-grid analytical accounting benchmarks pass and state their limits", () => {
  const report = runAnalyticalBenchmarkSuite();
  assert.equal(report.passed, true);
  assert.equal(report.cases.length, 3);
  assert.ok(report.cases.every((item) => item.pass));
  assert.ok(report.cases.every((item) => Math.abs(item.observed.massBalanceErrorM3) <= 1e-7));
  assert.match(report.scope, /does not validate surface routing/);
});

test("synthetic slope routing moves storage downhill and mirrors when slope reverses", () => {
  const report = runSyntheticRoutingInvariantSuite();

  assert.equal(report.passed, true);
  assert.equal(report.checks.eastDownhillShift, true);
  assert.equal(report.checks.westDownhillShift, true);
  assert.equal(report.checks.mirroredSlopeResponse, true);
  assert.equal(report.checks.closedDomainVolumeBalance, true);
  assert.equal(report.checks.rainfallStoredWithoutLoss, true);
  assert.equal(report.checks.nonNegativeDepths, true);
  assert.ok(Math.abs(report.observed.eastStoredVolumeM3 - report.expectedRainfallVolumeM3) < 1e-7);
  assert.ok(Math.abs(report.observed.westStoredVolumeM3 - report.expectedRainfallVolumeM3) < 1e-7);
  assert.match(report.scope, /Does not validate hydraulic equations/);
});

test("flat-grid rainfall pulse follows the declared wet-to-dry known-answer sequence", () => {
  const report = runSyntheticWetDryBenchmarkSuite();

  assert.equal(report.passed, true);
  assert.deepEqual(report.checks, {
    knownAnswerDepthSequence: true,
    frameTimesMatchForcing: true,
    volumeTermsClose: true,
    depthsRemainFiniteAndNonNegative: true,
  });
  assert.deepEqual(report.observed.frameTimesSeconds, report.expected.frameTimesSeconds);
  assert.ok(report.observed.maximumDepthErrorM <= report.tolerances.frameDepthM);
  assert.ok(report.observed.maximumAbsoluteVolumeTermErrorM3 <= report.tolerances.volumeM3);
  assert.match(report.scope, /Does not test infiltration physics/);
});

test("timestep sensitivity reports refinement differences without claiming convergence", () => {
  const report = runTimeStepSensitivitySuite();

  assert.equal(report.passed, true);
  assert.equal(report.runs.length, 4);
  assert.deepEqual(report.runs.map((run) => run.timeStepMinutes), [10, 5, 2.5, 1.25]);
  assert.ok(report.runs.every((run) => run.finalTimeSeconds === 1800));
  assert.ok(report.runs.every((run) => run.finiteAndNonNegative));
  assert.equal(report.successiveRefinements.length, 3);
  assert.ok(report.successiveRefinements.every((result) => Number.isFinite(result.finalFrameL1DifferenceM3)));
  assert.equal(report.acceptanceCriteria.convergenceThreshold, null);
  assert.match(report.acceptanceCriteria.convergenceReason, /not accuracy/);
  assert.match(report.scope, /do not establish convergence/);
});
