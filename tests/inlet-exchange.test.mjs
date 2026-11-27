import test from "node:test";
import assert from "node:assert/strict";
import { calculateInletExchange, limitSurfaceCapture } from "../src/inlet-exchange.js";
import { reconcileCoupledStep } from "../src/coupling-ledger.js";

function input(overrides = {}) {
  return {
    sewerHeadM: -0.2,
    surfaceDepthM: 0.1,
    inletBedM: 0,
    weirLengthM: 0.5,
    openingAreaM2: 0.04,
    weirCoefficient: 0.67,
    orificeCoefficient: 0.67,
    headDeadbandM: 0.001,
    gravityMPerS2: 9.81,
    ...overrides,
  };
}

function closeTo(actual, expected, tolerance = 1e-12) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);
}

test("free surface capture uses an explicit weir relation and signed convention", () => {
  const result = calculateInletExchange(input());
  const expected = 0.67 * 0.5 * 0.1 * Math.sqrt(2 * 9.81 * 0.1);

  assert.equal(result.version, "urban-inlet-exchange/1");
  assert.equal(result.regime, "surface-to-network-weir");
  closeTo(result.dischargeM3PerS, expected);
  assert.match(result.scope, /require calibration/);
});

test("submerged surface capture uses the surface-to-network orifice head", () => {
  const result = calculateInletExchange(input({
    sewerHeadM: 2.2,
    inletBedM: 2,
    surfaceDepthM: 0.5,
  }));
  const expected = 0.67 * 0.04 * Math.sqrt(2 * 9.81 * 0.3);

  assert.equal(result.regime, "surface-to-network-orifice");
  closeTo(result.drivingHeadM, 0.3);
  closeTo(result.dischargeM3PerS, expected);
});

test("higher network head produces negative surcharge discharge", () => {
  const result = calculateInletExchange(input({
    sewerHeadM: 3,
    inletBedM: 2,
    surfaceDepthM: 0.5,
  }));
  const expected = -0.67 * 0.04 * Math.sqrt(2 * 9.81 * 0.5);

  assert.equal(result.regime, "network-to-surface-surcharge");
  closeTo(result.dischargeM3PerS, expected);
});

test("dry surface, deadband heads, and zero-width weirs do not invent exchange", () => {
  assert.equal(calculateInletExchange(input({ surfaceDepthM: 0 })).dischargeM3PerS, 0);
  assert.equal(calculateInletExchange(input({ sewerHeadM: 0.1005 })).regime, "head-deadband");
  assert.equal(calculateInletExchange(input({ weirLengthM: 0 })).dischargeM3PerS, 0);
});

test("surface availability cap prevents overdraw and leaves surcharge direction intact", () => {
  const capture = limitSurfaceCapture(0.5, 2, 10);
  assert.equal(capture.appliedDischargeM3PerS, 0.2);
  assert.equal(capture.appliedVolumeM3, 2);
  assert.equal(capture.limitedBySurfaceAvailability, true);

  const surcharge = limitSurfaceCapture(-0.1, 0, 10);
  assert.equal(surcharge.appliedDischargeM3PerS, -0.1);
  assert.equal(surcharge.networkToSurfaceVolumeM3, 1);
  assert.equal(surcharge.limitedBySurfaceAvailability, false);
});

test("weir calculation and bounded exchange feed the existing conservative ledger", () => {
  const exchange = calculateInletExchange(input());
  const applied = limitSurfaceCapture(exchange.dischargeM3PerS, 2, 10);
  const volume = applied.surfaceToNetworkVolumeM3;
  const result = reconcileCoupledStep({
    time: { startSeconds: 0, endSeconds: 10 },
    surface: { storageStartM3: 2, storageEndM3: 2 - volume, externalInM3: 0, externalOutM3: 0 },
    network: { storageStartM3: 0, storageEndM3: volume, externalInM3: 0, externalOutM3: 0 },
    exchanges: [{ id: "analytic-inlet", from: "surface", to: "network", volumeM3: volume }],
  });

  assert.equal(result.passed, true);
  assert.equal(result.exchangeVolumesM3.surfaceToNetwork, volume);
  assert.equal(result.balances.combined.residualM3, 0);
});

test("exchange calculation rejects missing, non-finite, and physically invalid inputs", () => {
  assert.throws(() => calculateInletExchange(), /input must be an object/);
  assert.throws(() => calculateInletExchange(input({ sewerHeadM: Infinity })), /finite number/);
  assert.throws(() => calculateInletExchange(input({ surfaceDepthM: -0.1 })), /non-negative/);
  assert.throws(() => calculateInletExchange(input({ gravityMPerS2: 0 })), /must be positive/);
  assert.throws(() => limitSurfaceCapture(1, 1, 0), /stepSeconds must be positive/);
});
