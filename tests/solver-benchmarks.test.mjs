import test from "node:test";
import assert from "node:assert/strict";
import {
  runAnalyticalBenchmarkSuite,
  runSyntheticRoutingInvariantSuite,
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
