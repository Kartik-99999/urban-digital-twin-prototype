import assert from "node:assert/strict";
import test from "node:test";
import { verifyNetworkExchange } from "../benchmarks/coupling/check-network-exchange.mjs";

// Manufactured states exercise the ledger verifier. Solver output is collected
// independently by the pinned network fixture.
function surchargeLedger() {
  let requested = 0;
  const samples = Array.from({ length: 41 }, (_, i) => {
    const networkStorageM3 = 10.4 + i * (0.055 - 0.025 - 0.01 - 0.004);
    const sample = {
      surfaceTimeS: i, networkTimeS: i,
      surfaceStorageM3: 0.8 + i * 0.025,
      networkStorageM3,
      chamberStorageM3: networkStorageM3, junctionStorageM3: 0, linkStorageM3: 0,
      surfaceHeadM: (0.8 + i * 0.025) / 16, chamberHeadM: networkStorageM3 / 16 - 0.3,
      junctionHeadM: -0.202, feedFlowM3s: -0.02, outletFlowM3s: 0.004, outfallFlowM3s: 0.004,
      cumulativeRequestedM3: requested, cumulativeNetworkGainAtInletM3: -i * 0.025,
      cumulativeSurfaceGainAtInletM3: i * 0.025, cumulativeSurfaceBoundaryM3: 0,
      cumulativeExternalNetworkInflowM3: i * 0.055, cumulativeJunctionFloodingM3: i * 0.01,
      junctionSurchargeDuration: i / 3600, cumulativeOutfallM3: i * 0.004,
    };
    requested -= (0.67 * 0.05) * Math.sqrt(19.62 * (sample.chamberHeadM - sample.surfaceHeadM));
    return sample;
  });
  return {
    engineVersion: "5.2.4", fixture: {
      surface_depth_m: 0.05, chamber_depth_m: 0.65, external_inflow_m3s: 0.055,
      stride_seconds: 1, routing_step_seconds: 0.05, blocked: false, routing_profile: "standard",
    },
    nativeRoutingContinuityErrorPercent: 0, nativeReportWarnings: [],
    samples,
  };
}

test("network ledger counts uncoupled flooding and outfall outside the surface exchange", () => {
  const accepted = verifyNetworkExchange("surcharge-1s", surchargeLedger());
  assert.equal(accepted.passed, true);
  assert.equal(accepted.networkToSurfaceM3, 1);
  assert.equal(accepted.measuredReturnDuringReverseRequestM3, 1);
  assert.equal(accepted.nativeJunctionSurchargeDurationSeconds, 40);
  assert.equal(accepted.uncoupledJunctionOverflowM3, 0.4);
  assert.equal(accepted.outfallM3, 0.16);
  assert.ok(Math.abs(accepted.residualsM3.combined) <= 1e-8);

  const changed = surchargeLedger();
  changed.samples.at(-1).cumulativeJunctionFloodingM3 += 0.2;
  const rejected = verifyNetworkExchange("surcharge-1s", changed);
  assert.equal(rejected.checks.networkAndCombinedLedgers, false);
  assert.equal(rejected.passed, false);
});

test("a recorded return cannot replace independently measured surface gain", () => {
  const changed = surchargeLedger();
  changed.samples[10].cumulativeSurfaceGainAtInletM3 -= 0.01;
  const checked = verifyNetworkExchange("surcharge-1s", changed);
  assert.equal(checked.checks.transfersEqualAndOpposite, false);
  assert.equal(checked.passed, false);
});

test("wrong stride, settings, nonfinite states, and misaligned clocks are refused", () => {
  let changed = surchargeLedger();
  changed.samples[5].networkTimeS = 4;
  assert.throws(() => verifyNetworkExchange("surcharge-1s", changed), /settings, clocks or sample data/);
  changed = surchargeLedger();
  changed.samples.at(-1).outfallFlowM3s = Number.NaN;
  assert.throws(() => verifyNetworkExchange("surcharge-1s", changed), /settings, clocks or sample data/);
  changed = surchargeLedger();
  changed.fixture.external_inflow_m3s = 0.05;
  assert.throws(() => verifyNetworkExchange("surcharge-1s", changed), /settings, clocks or sample data/);
  assert.throws(() => verifyNetworkExchange("constructor", surchargeLedger()), /Unknown network fixture/);
});

test("a balanced return requires a reverse request consistent with the preceding heads", () => {
  const wrongHead = surchargeLedger();
  for (const sample of wrongHead.samples) sample.chamberHeadM = sample.surfaceHeadM - 0.02;
  assert.equal(verifyNetworkExchange("surcharge-1s", wrongHead).checks.requestedExchangeMatchesHeads, false);

  const missingRequest = surchargeLedger();
  for (const sample of missingRequest.samples) sample.cumulativeRequestedM3 = 0;
  const missing = verifyNetworkExchange("surcharge-1s", missingRequest);
  assert.equal(missing.checks.requestedExchangeMatchesHeads, false);
  assert.equal(missing.checks.observedCase, false);
});

test("native surcharge duration cannot exceed elapsed time or run backwards", () => {
  const impossible = surchargeLedger();
  impossible.samples.at(-1).junctionSurchargeDuration = 1000;
  assert.equal(verifyNetworkExchange("surcharge-1s", impossible).checks.nativeSurchargeClock, false);

  const nonMonotone = surchargeLedger();
  nonMonotone.samples[5].junctionSurchargeDuration = nonMonotone.samples[3].junctionSurchargeDuration;
  assert.equal(verifyNetworkExchange("surcharge-1s", nonMonotone).checks.nativeSurchargeClock, false);
});

function dryLedger() {
  const run = surchargeLedger();
  run.fixture.surface_depth_m = 0;
  run.fixture.chamber_depth_m = 0;
  run.fixture.external_inflow_m3s = 0;
  run.fixture.routing_profile = "standard";
  for (const sample of run.samples) {
    for (const key of Object.keys(sample)) if (!key.endsWith("TimeS")) sample[key] = 0;
    // The failed hosted attempt measured this native conduit regularization
    // volume in its physically dry state, with zero exchange and zero flux.
    sample.networkStorageM3 = 0.000005000034337690168;
    sample.linkStorageM3 = sample.networkStorageM3;
  }
  return run;
}

test("dry control independently recognizes the native pipe volume floor and no physical exchange", () => {
  const correct = dryLedger();
  const result = verifyNetworkExchange("dry-1s", correct);
  assert.equal(result.passed, true, JSON.stringify(result.checks));
  assert.ok(Math.abs(result.expectedDryConduitStorageM3 - 0.000005000034337690168) <= 1e-8);

  const inflated = dryLedger();
  for (const row of inflated.samples) {
    row.networkStorageM3 += 1e-6;
    row.linkStorageM3 += 1e-6;
  }
  assert.equal(verifyNetworkExchange("dry-1s", inflated).checks.observedCase, false);

  const wetNode = dryLedger();
  for (const row of wetNode.samples) {
    row.junctionStorageM3 = row.linkStorageM3;
    row.linkStorageM3 = 0;
  }
  assert.equal(verifyNetworkExchange("dry-1s", wetNode).checks.observedCase, false);
});

test("native routing gate still rejects the measured 3.29 percent closure error", () => {
  const run = dryLedger();
  run.nativeRoutingContinuityErrorPercent = 3.29;
  assert.equal(verifyNetworkExchange("dry-1s", run).checks.nativeRouting, false);
});
