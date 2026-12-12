// Run against the pinned loopback worker with an empty cache.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { createSyntheticDrains, createSyntheticGrid } from "../src/model.js";
import { runRainfallScenario } from "../src/scenario.js";
import { buildPilotSolverCase, buildPilotSolverCases } from "../src/pilot-solver-cases.js";
import { solveLocalPilotCase } from "../src/local-solver-client.js";
import { createSolverRenderResult, createSolverRunRecord } from "../src/solver-results.js";

const directory = process.argv[2];
if (!directory) throw new Error("Provide an evidence output directory.");
const worker = "http://127.0.0.1:8787";
const browserOrigin = "http://127.0.0.1:4179";
const browserFetch = globalThis.fetch;
globalThis.fetch = (url, options) => {
  assert.equal(new URL(url).origin, worker);
  return browserFetch(url, { ...options, headers: { ...options.headers, Origin: browserOrigin } });
};

const cells = createSyntheticGrid();
const drains = createSyntheticDrains(false);
const build = async (rainfallMm) => {
  const browserRecord = await runRainfallScenario({
    scenarioName: `Synthetic ${rainfallMm} mm uniform event`, rainfallMm,
    durationHours: 3, rainfallPattern: "uniform", cells, drains,
  });
  return { browserRecord, input: await buildPilotSolverCase({ manifest: browserRecord.manifest, cells }) };
};
const { browserRecord, input } = await build(120);
assert.ok(!(await buildPilotSolverCases()).some(({ solverCaseKey }) => solverCaseKey === input.solverCaseKey));
const changed = (await build(121)).input.solverCaseKey;
assert.notEqual(changed, input.solverCaseKey);

const observed = new Set();
const started = performance.now();
const computed = await solveLocalPilotCase(worker, input, { onStatus: (status) => observed.add(status) });
const computedSeconds = (performance.now() - started) / 1000;
assert.equal(computed.entry.source, "on-demand");
assert.ok(computed.workerSeconds > 0);
assert.ok(observed.has("queued") || observed.has("running"));
const renderResult = await createSolverRenderResult(computed.payload, computed.entry, { cells, source: computed.entry.source });
const verified = createSolverRunRecord({ payload: computed.payload, renderResult, browserRecord });
assert.equal(renderResult.frames.length, 37);
assert.equal(renderResult.frames.at(-1).timeSeconds, 10800);
assert.equal(verified.manifest.model.producer.solverVersion, "4.2.0");
assert.ok(Math.abs(verified.output.metrics.massBalanceErrorM3) <= 0.001);

const cachedStarted = performance.now();
const cached = await solveLocalPilotCase(worker, input);
const cachedSeconds = (performance.now() - cachedStarted) / 1000;
assert.equal(cached.entry.source, "on-demand-cache");
assert.equal(cached.entry.sha256, computed.entry.sha256);
assert.deepEqual(cached.payload, computed.payload);
const response = await fetch(`${worker}/cases/${input.solverCaseKey}/result`, {
  headers: { "X-Urban-Twin-Solver": "1" },
});
assert.ok(response.ok);
const originalBytes = Buffer.from(await response.arrayBuffer());
assert.equal(originalBytes.length, computed.entry.bytes);
assert.equal("sha256:" + createHash("sha256").update(originalBytes).digest("hex"), computed.entry.sha256);
const evidence = {
  solver: computed.payload.solver, caseKey: input.solverCaseKey, changedCaseKey: changed,
  runId: verified.manifest.runId, resultSha256: computed.entry.sha256, resultBytes: computed.entry.bytes,
  observedStatuses: [...observed], computedSeconds, cachedSeconds, workerSeconds: computed.workerSeconds,
  outputFrames: renderResult.frames.length, checks: verified.solverChecks,
  quantities: {
    rainfallVolumeM3: verified.output.metrics.rainfallVolumeM3,
    storedVolumeM3: verified.output.metrics.storedVolumeM3,
    peakDepthM: verified.output.metrics.peakDepthM,
    peakAffectedAreaM2: verified.output.metrics.peakAffectedAreaM2,
    massBalanceErrorM3: verified.output.metrics.massBalanceErrorM3,
  },
};
await mkdir(directory, { recursive: true });
await writeFile(join(directory, "evidence.json"), JSON.stringify(evidence, null, 2) + "\n");
await writeFile(join(directory, "case.json"), JSON.stringify(input, null, 2) + "\n");
await writeFile(join(directory, "result.json"), originalBytes);
console.log(JSON.stringify(evidence, null, 2));
