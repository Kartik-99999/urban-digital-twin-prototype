import {
  runAnalyticalBenchmarkSuite,
  runSyntheticRoutingInvariantSuite,
  runSyntheticWetDryBenchmarkSuite,
  runTimeStepSensitivitySuite,
} from "../src/solver-benchmarks.js";

const suites = [
  runAnalyticalBenchmarkSuite(),
  runSyntheticRoutingInvariantSuite(),
  runSyntheticWetDryBenchmarkSuite(),
  runTimeStepSensitivitySuite(),
];
const report = { suites, passed: suites.every((suite) => suite.passed) };
process.stdout.write(JSON.stringify(report, null, 2) + "\n");
if (!report.passed) process.exitCode = 1;
