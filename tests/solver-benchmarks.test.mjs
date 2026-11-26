import test from "node:test";
import assert from "node:assert/strict";
import { runAnalyticalBenchmarkSuite } from "../src/solver-benchmarks.js";

test("flat-grid analytical accounting benchmarks pass and state their limits", () => {
  const report = runAnalyticalBenchmarkSuite();
  assert.equal(report.passed, true);
  assert.equal(report.cases.length, 3);
  assert.ok(report.cases.every((item) => item.pass));
  assert.ok(report.cases.every((item) => Math.abs(item.observed.massBalanceErrorM3) <= 1e-7));
  assert.match(report.scope, /does not validate surface routing/);
});
