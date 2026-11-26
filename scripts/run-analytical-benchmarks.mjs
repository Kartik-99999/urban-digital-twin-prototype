import { runAnalyticalBenchmarkSuite } from "../src/solver-benchmarks.js";

const report = runAnalyticalBenchmarkSuite();
process.stdout.write(JSON.stringify(report, null, 2) + "\n");
if (!report.passed) process.exitCode = 1;
