// Verify measured solver states through the existing component balances.
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { reconcileCoupledRun } from "../../src/coupling-ledger.js";

const duration = 40;
const capacity = 0.008;
const secondsPerHour = 3600;
const handoffTolerance = 1e-8;
const surchargeTimeToleranceSeconds = 1e-8;
const networkTolerance = 0.1;
const sensitivityTolerance = 0.12;
const sourceCommit = "df786253eccdc678e888e333cb9447fadd7b529c";
const versions = { anuga: "4.2.0", pyswmm: "2.2.0", "swmm-toolkit": "0.17.0" };
const specs = {
  "dry-1s": [0, 0, 0, 1, 0.05, false, "standard"],
  "capture-1s": [0.20, 0.08, 0, 1, 0.025, false, "small-junction"],
  "capture-2s": [0.20, 0.08, 0, 2, 0.025, false, "small-junction"],
  "capture-finer-routing": [0.20, 0.08, 0, 1, 0.0125, false, "small-junction"],
  "blocked-1s": [0.20, 0.08, 0, 1, 0.025, true, "small-junction"],
  "surcharge-1s": [0.05, 0.65, 0.055, 1, 0.05, false, "standard"],
  "surcharge-2s": [0.05, 0.65, 0.055, 2, 0.05, false, "standard"],
  "surcharge-finer-routing": [0.05, 0.65, 0.055, 1, 0.025, false, "standard"],
};
const stateMetrics = [
  "surfaceStorageM3", "networkStorageM3", "chamberStorageM3", "junctionStorageM3", "linkStorageM3",
  "surfaceHeadM", "chamberHeadM", "junctionHeadM", "feedFlowM3s", "outletFlowM3s", "outfallFlowM3s",
  "cumulativeRequestedM3", "cumulativeNetworkGainAtInletM3", "cumulativeSurfaceGainAtInletM3",
  "cumulativeExternalNetworkInflowM3", "cumulativeJunctionFloodingM3", "junctionSurchargeDuration",
  "cumulativeOutfallM3", "cumulativeSurfaceBoundaryM3",
];
const signature = bytes => "sha256:" + createHash("sha256").update(bytes).digest("hex");

function dryConduitVolume(diameterM, lengthM) {
  // SWMM 5.2 initializes the dry conduit depth to FUDGE = 0.0001 ft.
  // Interpolate the first three entries of the engine's circular area table.
  const depthFractionInFirstInterval = 0.0001 * 0.3048 / diameterM / 0.02;
  const normalizedArea = 0.00471 * depthFractionInFirstInterval
    + depthFractionInFirstInterval * (depthFractionInFirstInterval - 1) * (0.0134 / 2 - 0.00471);
  return Math.PI * diameterM ** 2 / 4 * lengthM * normalizedArea;
}

const expectedDryConduitStorageM3 = dryConduitVolume(0.12, 6) + dryConduitVolume(0.10, 8);

function dryControl(samples, exchangeAndOutfall) {
  return samples.every(s => Math.max(Math.abs(s.surfaceStorageM3), Math.abs(s.chamberStorageM3),
    Math.abs(s.junctionStorageM3), Math.abs(s.linkStorageM3 - expectedDryConduitStorageM3),
    Math.abs(s.feedFlowM3s), Math.abs(s.outletFlowM3s), Math.abs(s.outfallFlowM3s)) <= handoffTolerance)
    && Math.max(...exchangeAndOutfall.map(Math.abs)) <= handoffTolerance;
}

function requestedVolume(sample, stride, blocked) {
  if (blocked) return 0;
  // The fixture has a flat bed at datum zero and no request smoothing.
  const headDifference = sample.chamberHeadM - sample.surfaceHeadM;
  const orificeFactor = 0.67 * 0.05;
  const gravityTwice = 2 * 9.81;
  const deadbandM = 0.001;
  if (headDifference > deadbandM) return -orificeFactor * Math.sqrt(gravityTwice * headDifference) * stride;
  let capture = 0;
  if (sample.chamberHeadM < 0 && sample.surfaceHeadM > deadbandM) {
    capture = 0.67 * 0.10 * sample.surfaceHeadM * Math.sqrt(gravityTwice * sample.surfaceHeadM);
  } else if (sample.chamberHeadM >= 0 && headDifference < -deadbandM) {
    capture = orificeFactor * Math.sqrt(-gravityTwice * headDifference);
  }
  return Math.min(capture * stride, capacity * stride, sample.surfaceStorageM3);
}

export function verifyNetworkExchange(id, run) {
  if (!Object.hasOwn(specs, id)) throw new Error("Unknown network fixture");
  const [surface, depth, external, stride, routing, blocked, profile] = specs[id];
  const fixture = run.fixture || {};
  const { samples } = run;
  if (run.engineVersion !== "5.2.4" || fixture.stride_seconds !== stride ||
      fixture.routing_step_seconds !== routing || fixture.surface_depth_m !== surface ||
      fixture.chamber_depth_m !== depth || fixture.external_inflow_m3s !== external || fixture.blocked !== blocked ||
      fixture.routing_profile !== profile ||
      !Array.isArray(samples) || samples.length !== duration / stride + 1 ||
      samples.some((s, i) => s.surfaceTimeS !== i * stride || s.networkTimeS !== i * stride ||
        stateMetrics.some(key => !Number.isFinite(s[key])))) {
    throw new Error("Invalid run settings, clocks or sample data");
  }

  const start = samples[0];
  const end = samples.at(-1);
  const steps = [];
  let maxHandoffErrorM3 = 0;
  let maxRequestedErrorM3 = 0;
  let measuredReturnDuringReverseRequestM3 = 0;
  let highestRequestedCaptureM3s = 0;
  let bounded = true;
  let boundariesMonotone = true;
  let validSurchargeClock = Math.abs(start.junctionSurchargeDuration * secondsPerHour) <= surchargeTimeToleranceSeconds;
  for (let i = 1; i < samples.length; i++) {
    const before = samples[i - 1];
    const after = samples[i];
    const gain = after.cumulativeNetworkGainAtInletM3 - before.cumulativeNetworkGainAtInletM3;
    const applied = after.cumulativeSurfaceGainAtInletM3 - before.cumulativeSurfaceGainAtInletM3;
    const requested = after.cumulativeRequestedM3 - before.cumulativeRequestedM3;
    const outfall = after.cumulativeOutfallM3 - before.cumulativeOutfallM3;
    const flood = after.cumulativeJunctionFloodingM3 - before.cumulativeJunctionFloodingM3;
    const externalIn = after.cumulativeExternalNetworkInflowM3 - before.cumulativeExternalNetworkInflowM3;
    const surfaceBoundary = after.cumulativeSurfaceBoundaryM3 - before.cumulativeSurfaceBoundaryM3;
    const surchargeSeconds = (after.junctionSurchargeDuration - before.junctionSurchargeDuration) * secondsPerHour;
    maxHandoffErrorM3 = Math.max(maxHandoffErrorM3, Math.abs(applied + gain));
    maxRequestedErrorM3 = Math.max(maxRequestedErrorM3, Math.abs(requested - requestedVolume(before, stride, blocked)));
    if (requested < -handoffTolerance) measuredReturnDuringReverseRequestM3 += Math.max(0, -gain);
    highestRequestedCaptureM3s = Math.max(highestRequestedCaptureM3s, requested / stride);
    bounded &&= Math.max(gain, requested) <= Math.min(before.surfaceStorageM3, capacity * stride) + handoffTolerance;
    boundariesMonotone &&= Math.min(externalIn, flood, outfall) >= -handoffTolerance;
    validSurchargeClock &&= surchargeSeconds >= -surchargeTimeToleranceSeconds &&
      surchargeSeconds <= stride + surchargeTimeToleranceSeconds;
    steps.push({
      time: { startSeconds: before.surfaceTimeS, endSeconds: after.surfaceTimeS },
      surface: {
        storageStartM3: before.surfaceStorageM3, storageEndM3: after.surfaceStorageM3,
        externalInM3: Math.max(0, surfaceBoundary), externalOutM3: Math.max(0, -surfaceBoundary),
      },
      network: {
        storageStartM3: before.networkStorageM3, storageEndM3: after.networkStorageM3,
        externalInM3: Math.max(0, externalIn), externalOutM3: Math.max(0, outfall) + Math.max(0, flood),
      },
      exchanges: [{
        id: "opening", from: gain >= 0 ? "surface" : "network",
        to: gain >= 0 ? "network" : "surface", volumeM3: Math.abs(gain),
      }],
    });
  }

  const ledger = reconcileCoupledRun(steps, { absoluteVolumeM3: networkTolerance, relativeVolume: 0 });
  const maxSurfaceErrorM3 = Math.max(...ledger.steps.map(step => Math.abs(step.balances.surface.residualM3)),
    Math.abs(ledger.balances.surface.residualM3));
  const outfall = end.cumulativeOutfallM3 - start.cumulativeOutfallM3;
  const overflow = end.cumulativeJunctionFloodingM3 - start.cumulativeJunctionFloodingM3;
  const externalIn = end.cumulativeExternalNetworkInflowM3 - start.cumulativeExternalNetworkInflowM3;
  const nativeJunctionSurchargeDurationSeconds = end.junctionSurchargeDuration * secondsPerHour;
  const peakOutletFlowM3s = Math.max(...samples.map(s => s.outletFlowM3s));
  const { surfaceToNetworkM3, networkToSurfaceM3 } = ledger.totals;
  const instantForward = highestRequestedCaptureM3s >= capacity - handoffTolerance;
  const observedCase = id.startsWith("dry")
    ? dryControl(samples, [outfall, overflow, surfaceToNetworkM3, networkToSurfaceM3])
    : id.startsWith("blocked")
      ? Math.max(surfaceToNetworkM3, networkToSurfaceM3) <= handoffTolerance && outfall > 0.001
      : id.startsWith("capture")
        ? surfaceToNetworkM3 > 0.05 && networkToSurfaceM3 <= handoffTolerance && outfall > 0.001 && instantForward
        : measuredReturnDuringReverseRequestM3 > 0.05 && nativeJunctionSurchargeDurationSeconds > 0 &&
          overflow > 0.001 && outfall > 0.001;
  const checks = {
    startsWithDeclaredWater: Math.abs(start.surfaceStorageM3 - 16 * surface) <= handoffTolerance &&
      Math.abs(start.chamberStorageM3 - 16 * depth) <= handoffTolerance,
    storageComponents: samples.every(s => Math.abs(s.networkStorageM3 -
      (s.chamberStorageM3 + s.junctionStorageM3 + s.linkStorageM3)) <= handoffTolerance),
    transfersEqualAndOpposite: maxHandoffErrorM3 <= handoffTolerance,
    closedSurface: samples.every(s => Math.abs(s.cumulativeSurfaceBoundaryM3) <= handoffTolerance),
    surfaceLedger: maxSurfaceErrorM3 <= handoffTolerance,
    networkAndCombinedLedgers: ledger.passed,
    boundedTransfers: bounded,
    requestedExchangeMatchesHeads: maxRequestedErrorM3 <= handoffTolerance,
    nativeSurchargeClock: validSurchargeClock &&
      nativeJunctionSurchargeDurationSeconds <= duration + surchargeTimeToleranceSeconds,
    independentBoundaryAccounting: boundariesMonotone &&
      Math.abs(externalIn - external * duration) <= external * routing + handoffTolerance,
    observedCase,
    nativeRouting: Array.isArray(run.nativeReportWarnings) && run.nativeReportWarnings.length === 0 &&
      Number.isFinite(run.nativeRoutingContinuityErrorPercent) && Math.abs(run.nativeRoutingContinuityErrorPercent) <= 2,
  };
  const residuals = Object.fromEntries(Object.entries(ledger.balances)
    .map(([key, balance]) => [key, balance.residualM3]));
  return {
    inputSha256: run.inputSha256,
    fixture,
    stepCount: steps.length,
    surfaceToNetworkM3,
    networkToSurfaceM3,
    netNetworkGainAtInletM3: surfaceToNetworkM3 - networkToSurfaceM3,
    finalSurfaceStorageM3: end.surfaceStorageM3,
    initialNetworkStorageM3: start.networkStorageM3,
    finalNetworkStorageM3: end.networkStorageM3,
    initialLinkStorageM3: start.linkStorageM3,
    finalLinkStorageM3: end.linkStorageM3,
    ...(id.startsWith("dry") ? { expectedDryConduitStorageM3 } : {}),
    outfallM3: outfall,
    uncoupledJunctionOverflowM3: overflow,
    externalNetworkInflowM3: externalIn,
    peakJunctionHeadM: Math.max(...samples.map(s => s.junctionHeadM)),
    nativeJunctionSurchargeDurationSeconds,
    peakOutletFlowM3s,
    maxHandoffErrorM3,
    maxRequestedErrorM3,
    measuredReturnDuringReverseRequestM3,
    maxSurfaceErrorM3,
    postedRoutingContinuityErrorPercent: run.nativeRoutingContinuityErrorPercent,
    residualsM3: residuals,
    nativeReportWarnings: run.nativeReportWarnings,
    checks,
    passed: Object.values(checks).every(Boolean),
  };
}

function compareScenario(runs, fromId, toId) {
  const measurable = ["netNetworkGainAtInletM3", "finalSurfaceStorageM3", "finalNetworkStorageM3",
    "outfallM3", "uncoupledJunctionOverflowM3"];
  const differencesM3 = Object.fromEntries(measurable.map(key => [key, runs[toId][key] - runs[fromId][key]]));
  return { fromId, toId, differencesM3,
    passed: Object.values(differencesM3).every(difference => Math.abs(difference) <= sensitivityTolerance) };
}

async function main(directory) {
  const bytes = await readFile(join(directory, "samples.json"));
  const raw = JSON.parse(bytes);
  if (raw.fixtureVersion !== "surface-pipe-junction-outfall/2" || raw.upstreamCommit !== sourceCommit ||
      raw.durationSeconds !== duration || raw.captureCapacityM3s !== capacity ||
      Object.entries(versions).some(([name, pinned]) => raw.packages?.[name] !== pinned) ||
      Object.keys(raw.cases).sort().join(",") !== Object.keys(specs).sort().join(",")) {
    throw new Error("Unknown coupling runtime or experiment");
  }
  const cases = {};
  for (const id of Object.keys(specs)) {
    const input = await readFile(join(directory, id, "network.inp"));
    if (signature(input) !== raw.cases[id].inputSha256) throw new Error("SWMM input fingerprint mismatch");
    cases[id] = verifyNetworkExchange(id, raw.cases[id]);
  }
  const sensitivity = [compareScenario(cases, "capture-2s", "capture-1s"),
    compareScenario(cases, "capture-1s", "capture-finer-routing"),
    compareScenario(cases, "surcharge-2s", "surcharge-1s"),
    compareScenario(cases, "surcharge-1s", "surcharge-finer-routing")];
  const report = {
    fixtureVersion: raw.fixtureVersion, inputSamplesSha256: signature(bytes),
    upstreamCommit: raw.upstreamCommit, platform: raw.platform, python: raw.python, packages: raw.packages,
    tolerances: { handoffTolerance, networkTolerance, sensitivityTolerance, surchargeTimeToleranceSeconds },
    cases, sensitivity,
    passed: Object.values(cases).every(run => run.passed) && sensitivity.every(pair => pair.passed),
  };
  const output = JSON.stringify(report, null, 2) + "\n";
  await writeFile(join(directory, "summary.json"), output);
  console.log(output);
  if (!report.passed) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3) throw new Error("Usage: node check-network-exchange.mjs OUTPUT_DIRECTORY");
  await main(process.argv[2]);
}
