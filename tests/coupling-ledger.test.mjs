import test from "node:test";
import assert from "node:assert/strict";
import { reconcileCoupledRun, reconcileCoupledStep } from "../src/coupling-ledger.js";

function makeStep({
  startSeconds = 0,
  endSeconds = 300,
  surfaceStart = 0,
  surfaceEnd = 0,
  surfaceIn = 0,
  surfaceOut = 0,
  networkStart = 0,
  networkEnd = 0,
  networkIn = 0,
  networkOut = 0,
  exchanges = [],
} = {}) {
  return {
    time: { startSeconds, endSeconds },
    surface: {
      storageStartM3: surfaceStart,
      storageEndM3: surfaceEnd,
      externalInM3: surfaceIn,
      externalOutM3: surfaceOut,
    },
    network: {
      storageStartM3: networkStart,
      storageEndM3: networkEnd,
      externalInM3: networkIn,
      externalOutM3: networkOut,
    },
    exchanges,
  };
}

test("surface-to-network capture is booked once on both sides and cancels in the combined balance", () => {
  const result = reconcileCoupledStep(makeStep({
    surfaceEnd: 6,
    surfaceIn: 10,
    networkEnd: 1,
    networkOut: 3,
    exchanges: [{ id: "inlet-1", from: "surface", to: "network", volumeM3: 4 }],
  }));

  assert.equal(result.passed, true);
  assert.equal(result.exchangeVolumesM3.surfaceToNetwork, 4);
  assert.equal(result.balances.surface.residualM3, 0);
  assert.equal(result.balances.network.residualM3, 0);
  assert.equal(result.balances.combined.residualM3, 0);
  assert.match(result.scope, /does not calculate inlet capture/);
});

test("network-to-surface exchange is recorded without creating mass", () => {
  const result = reconcileCoupledStep(makeStep({
    surfaceEnd: 5,
    networkStart: 10,
    networkEnd: 3,
    networkOut: 2,
    exchanges: [{ id: "manhole-1", from: "network", to: "surface", volumeM3: 5 }],
  }));

  assert.equal(result.passed, true);
  assert.equal(result.exchangeVolumesM3.networkToSurface, 5);
  assert.equal(result.balances.surface.residualM3, 0);
  assert.equal(result.balances.network.residualM3, 0);
  assert.equal(result.balances.combined.residualM3, 0);
});

test("dry timestep with no forcing or exchange closes with zero residual", () => {
  const result = reconcileCoupledStep(makeStep());
  assert.equal(result.passed, true);
  assert.equal(result.balances.combined.residualM3, 0);
});

test("run reconciliation checks local balances, adjacent state continuity, and run totals", () => {
  const first = makeStep({
    surfaceEnd: 6,
    surfaceIn: 10,
    networkEnd: 4,
    exchanges: [{ id: "inlet-1", from: "surface", to: "network", volumeM3: 4 }],
  });
  const second = makeStep({
    startSeconds: 300,
    endSeconds: 600,
    surfaceStart: 6,
    surfaceEnd: 7,
    networkStart: 4,
    networkEnd: 2,
    networkOut: 1,
    exchanges: [{ id: "manhole-1", from: "network", to: "surface", volumeM3: 1 }],
  });
  const result = reconcileCoupledRun([first, second]);

  assert.equal(result.passed, true);
  assert.equal(result.stepCount, 2);
  assert.equal(result.discontinuities.length, 0);
  assert.equal(result.totals.surfaceToNetworkM3, 4);
  assert.equal(result.totals.networkToSurfaceM3, 1);
  assert.equal(result.balances.combined.residualM3, 0);
});

test("run reconciliation rejects a broken state handoff even when each step balances locally", () => {
  const first = makeStep({ surfaceEnd: 1, surfaceIn: 1 });
  const second = makeStep({
    startSeconds: 300,
    endSeconds: 600,
    surfaceStart: 2,
    surfaceEnd: 2,
  });
  const result = reconcileCoupledRun([first, second]);

  assert.equal(result.steps.every((step) => step.passed), true);
  assert.equal(result.passed, false);
  assert.ok(result.discontinuities.some((item) => item.kind === "surface-storage"));
});

test("invalid exchange records and unbalanced solver output are not silently accepted", () => {
  assert.throws(() => reconcileCoupledStep(makeStep({
    exchanges: [{ id: "bad", from: "surface", to: "network", volumeM3: -1 }],
  })), /finite, non-negative/);
  assert.throws(() => reconcileCoupledStep(makeStep({
    exchanges: [
      { id: "same", from: "surface", to: "network", volumeM3: 1 },
      { id: "same", from: "surface", to: "network", volumeM3: 1 },
    ],
  })), /Duplicate exchange id/);

  const result = reconcileCoupledStep(makeStep({ surfaceEnd: 1 }));
  assert.equal(result.passed, false);
  assert.notEqual(result.balances.surface.residualM3, 0);
});
