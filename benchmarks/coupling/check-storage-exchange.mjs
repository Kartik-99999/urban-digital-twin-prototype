// Replay measured solver states through the same ledger as the application.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { reconcileCoupledRun } from "../../src/coupling-ledger.js";

const durationS = 20;
const areaM2 = 16;
const volumeToleranceM3 = 0.001;
const handoffToleranceM3 = 1e-9;
const transferRelativeTolerance = 0.025;
const fixtures = {
  "dry-1s": [0, 0, 1],
  "capture-1s": [0.4, 0.1, 1],
  "capture-2s": [0.4, 0.1, 2],
  "return-1s": [0.1, 0.4, 1],
  "return-2s": [0.1, 0.4, 2],
};

function analyticalTransfer(surfaceHeadM, tankHeadM) {
  // For equal areas A, d|H|/dt = -(2/A) Cd a sqrt(2g |H|).
  const difference = surfaceHeadM - tankHeadM;
  const coefficient = 0.67 * 0.05 * Math.sqrt(2 * 9.81);
  const finalRoot = Math.max(0, Math.sqrt(Math.abs(difference)) - coefficient / areaM2 * durationS);
  return Math.sign(difference) * areaM2 / 2 * (Math.abs(difference) - finalRoot ** 2);
}

function checkCase(run, [surfaceM, tankM, stride]) {
  const {samples} = run;
  if (samples.length !== durationS / stride + 1 || samples.some((s, i) =>
    s.surfaceTimeS !== i * stride || s.networkTimeS !== i * stride)) {
    throw new Error("Incomplete or misaligned solver clocks");
  }
  const start = samples[0];
  const end = samples.at(-1);
  const expected = analyticalTransfer(surfaceM, tankM);
  const observed = end.cumulativeNetworkGainAtInletM3 - start.cumulativeNetworkGainAtInletM3;
  const steps = [];
  let maxHandoffErrorM3 = 0;
  let exchangeDirection = true;
  let withinDonorStorage = true;
  for (let i = 1; i < samples.length; i++) {
    const before = samples[i - 1];
    const after = samples[i];
    const gain = after.cumulativeNetworkGainAtInletM3 - before.cumulativeNetworkGainAtInletM3;
    const applied = after.cumulativeSurfaceGainAtInletM3 - before.cumulativeSurfaceGainAtInletM3;
    maxHandoffErrorM3 = Math.max(maxHandoffErrorM3, Math.abs(applied + gain));
    const requested = after.cumulativeRequestedM3 - before.cumulativeRequestedM3;
    const available = gain > 0 ? before.surfaceStorageM3 : before.networkStorageM3;
    withinDonorStorage &&= Math.max(Math.abs(requested), Math.abs(gain)) <= available + handoffToleranceM3;
    exchangeDirection &&= Math.sign(gain) === Math.sign(expected);
    const boundary = after.cumulativeSurfaceBoundaryM3 - before.cumulativeSurfaceBoundaryM3;
    const outfall = after.cumulativeOutfallM3 - before.cumulativeOutfallM3;
    steps.push({
      time: {startSeconds: before.surfaceTimeS, endSeconds: after.surfaceTimeS},
      surface: {storageStartM3: before.surfaceStorageM3, storageEndM3: after.surfaceStorageM3,
        externalInM3: Math.max(0, boundary), externalOutM3: Math.max(0, -boundary)},
      network: {storageStartM3: before.networkStorageM3, storageEndM3: after.networkStorageM3,
        externalInM3: 0, externalOutM3: outfall},
      exchanges: [{id: "opening", from: gain >= 0 ? "surface" : "network",
        to: gain >= 0 ? "network" : "surface", volumeM3: Math.abs(gain)}],
    });
  }

  const ledger = reconcileCoupledRun(steps, {absoluteVolumeM3: volumeToleranceM3, relativeVolume: 0});
  const closed = samples.every(s => s.cumulativeOutfallM3 === 0 && s.cumulativeSurfaceBoundaryM3 === 0);
  const checks = {
    pinnedEngine: run.engineVersion === "5.2.4",
    initialConditions: Math.abs(start.surfaceStorageM3 - surfaceM * areaM2) < handoffToleranceM3 &&
      Math.abs(start.networkStorageM3 - tankM * areaM2) < handoffToleranceM3,
    headsAndStorage: samples.every(s => Number.isFinite(s.networkHeadM) && Number.isFinite(s.surfaceHeadM)
      && Math.abs(s.networkStorageM3 - s.networkHeadM * areaM2) < volumeToleranceM3
      && Math.abs(s.surfaceStorageM3 - s.surfaceHeadM * areaM2) < volumeToleranceM3),
    closedBoundaries: closed,
    exchangeDirection, withinDonorStorage,
    equalAndOppositeAtEveryHandoff: maxHandoffErrorM3 <= handoffToleranceM3 &&
      Math.abs(observed + end.cumulativeSurfaceGainAtInletM3 - start.cumulativeSurfaceGainAtInletM3) <= handoffToleranceM3,
    analyticalEndpoint: Math.abs(observed - expected) <= Math.max(handoffToleranceM3, Math.abs(expected) * transferRelativeTolerance),
    componentAccounting: ledger.passed,
    nativeRouting: run.nativeReportWarnings.length === 0 && Math.abs(run.nativeRoutingContinuityErrorPercent) <= 0.1,
  };
  return {
    stepCount: steps.length, inputSha256: run.inputSha256, swmmEngine: run.engineVersion,
    expectedTransferM3: expected, requestedTransferM3: end.cumulativeRequestedM3, observedTransferM3: observed,
    initialStorageM3: {surface: start.surfaceStorageM3, tank: start.networkStorageM3},
    finalStorageM3: {surface: end.surfaceStorageM3, tank: end.networkStorageM3},
    finalHeadsM: {surface: end.surfaceHeadM, tank: end.networkHeadM},
    analyticalErrorM3: observed - expected, maxHandoffErrorM3,
    ledgerResidualM3: Object.fromEntries(Object.entries(ledger.balances).map(([key, val]) => [key, val.residualM3])),
    ledgerDefaultTolerancePassed: reconcileCoupledRun(steps).passed,
    nativeRoutingContinuityErrorPercent: run.nativeRoutingContinuityErrorPercent,
    nativeReportWarnings: run.nativeReportWarnings, checks, passed: Object.values(checks).every(Boolean),
  };
}

if (process.argv.length !== 3) throw new Error("Usage: node check-storage-exchange.mjs OUTPUT_DIRECTORY");
const directory = process.argv[2];
const raw = JSON.parse(await readFile(join(directory, "samples.json"), "utf8"));
if (raw.fixtureVersion !== "storage-orifice/1") throw new Error("Unknown fixture version");
if (raw.upstreamCommit !== "df786253eccdc678e888e333cb9447fadd7b529c" ||
    raw.packages.anuga !== "4.2.0" || raw.packages.pyswmm !== "2.2.0" ||
    raw.packages["swmm-toolkit"] !== "0.17.0") throw new Error("Unrecognised coupling runtime");
const cases = Object.fromEntries(Object.entries(fixtures).map(([id, fixture]) => [id, checkCase(raw.cases[id], fixture)]));
const refinement = ["capture", "return"].every(regime =>
  Math.abs(cases[regime + "-1s"].analyticalErrorM3) < Math.abs(cases[regime + "-2s"].analyticalErrorM3));
const report = {
  fixtureVersion: raw.fixtureVersion, python: raw.python, platform: raw.platform, packages: raw.packages,
  upstreamCommit: raw.upstreamCommit,
  tolerances: {volumeToleranceM3, handoffToleranceM3, transferRelativeTolerance},
  cases, errorSmallerAtOneSecond: refinement, passed: refinement && Object.values(cases).every(c => c.passed),
};
await writeFile(join(directory, "summary.json"), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
if (!report.passed) process.exitCode = 1;
