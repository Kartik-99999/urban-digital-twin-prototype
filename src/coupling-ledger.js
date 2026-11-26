const VERSION = "urban-coupling-ledger/1";
const COMPONENTS = ["surface", "network"];
const DEFAULT_TOLERANCES = Object.freeze({
  absoluteVolumeM3: 1e-8,
  relativeVolume: 1e-10,
  timeSeconds: 1e-9,
});

function requireRecord(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${label} must be an object.`);
  }
  return value;
}

function requireNonNegative(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} must be a finite, non-negative number.`);
  }
  return value;
}

function resolveTolerances(options = {}) {
  const source = { ...DEFAULT_TOLERANCES, ...requireRecord(options, "options") };
  for (const key of Object.keys(DEFAULT_TOLERANCES)) {
    requireNonNegative(source[key], `options.${key}`);
  }
  return source;
}

function storageBalance({ startM3, endM3, externalInM3, externalOutM3, exchangeInM3, exchangeOutM3 }, tolerances) {
  const storageDeltaM3 = endM3 - startM3;
  const expectedDeltaM3 = externalInM3 - externalOutM3 + exchangeInM3 - exchangeOutM3;
  const residualM3 = storageDeltaM3 - expectedDeltaM3;
  const scaleM3 = Math.max(1, startM3 + endM3 + externalInM3 + externalOutM3 + exchangeInM3 + exchangeOutM3);
  const toleranceM3 = tolerances.absoluteVolumeM3 + tolerances.relativeVolume * scaleM3;
  if (![storageDeltaM3, expectedDeltaM3, residualM3, scaleM3, toleranceM3].every(Number.isFinite)) {
    throw new RangeError("Volume accounting overflowed; reduce the inputs or split the timestep.");
  }
  return Object.freeze({
    storageDeltaM3,
    expectedDeltaM3,
    residualM3,
    toleranceM3,
    passed: Math.abs(residualM3) <= toleranceM3,
  });
}

function normalizeStep(input) {
  const step = requireRecord(input, "step");
  const time = requireRecord(step.time, "step.time");
  const timeStartSeconds = requireNonNegative(time.startSeconds, "step.time.startSeconds");
  const timeEndSeconds = requireNonNegative(time.endSeconds, "step.time.endSeconds");
  if (!(timeEndSeconds > timeStartSeconds)) {
    throw new RangeError("step.time.endSeconds must be greater than startSeconds.");
  }

  const normalized = { time: { startSeconds: timeStartSeconds, endSeconds: timeEndSeconds } };
  for (const component of COMPONENTS) {
    const value = requireRecord(step[component], `step.${component}`);
    normalized[component] = {
      storageStartM3: requireNonNegative(value.storageStartM3, `step.${component}.storageStartM3`),
      storageEndM3: requireNonNegative(value.storageEndM3, `step.${component}.storageEndM3`),
      externalInM3: requireNonNegative(value.externalInM3, `step.${component}.externalInM3`),
      externalOutM3: requireNonNegative(value.externalOutM3, `step.${component}.externalOutM3`),
    };
  }

  if (!Array.isArray(step.exchanges)) throw new TypeError("step.exchanges must be an array.");
  const ids = new Set();
  normalized.exchanges = step.exchanges.map((exchange, index) => {
    const value = requireRecord(exchange, `step.exchanges[${index}]`);
    if (typeof value.id !== "string" || value.id.trim() === "") {
      throw new TypeError(`step.exchanges[${index}].id must be a non-empty string.`);
    }
    if (ids.has(value.id)) throw new TypeError(`Duplicate exchange id in step: ${value.id}.`);
    ids.add(value.id);
    if (!COMPONENTS.includes(value.from) || !COMPONENTS.includes(value.to) || value.from === value.to) {
      throw new TypeError(`step.exchanges[${index}] must transfer between surface and network.`);
    }
    return Object.freeze({
      id: value.id,
      from: value.from,
      to: value.to,
      volumeM3: requireNonNegative(value.volumeM3, `step.exchanges[${index}].volumeM3`),
    });
  });
  normalized.exchanges = Object.freeze(normalized.exchanges);
  return normalized;
}

/**
 * Reconcile one solver timestep. Exchange volumes are represented once, so the
 * same transfer is credited to one model and debited from the other by construction.
 * This is an accounting check, not a hydraulic exchange law.
 */
export function reconcileCoupledStep(input, options = {}) {
  const step = normalizeStep(input);
  const tolerances = resolveTolerances(options);
  const exchangeVolumesM3 = { surfaceToNetwork: 0, networkToSurface: 0 };
  const exchangeByComponent = {
    surface: { inM3: 0, outM3: 0 },
    network: { inM3: 0, outM3: 0 },
  };

  for (const exchange of step.exchanges) {
    const key = exchange.from === "surface" ? "surfaceToNetwork" : "networkToSurface";
    exchangeVolumesM3[key] += exchange.volumeM3;
    exchangeByComponent[exchange.from].outM3 += exchange.volumeM3;
    exchangeByComponent[exchange.to].inM3 += exchange.volumeM3;
  }

  const balances = {};
  for (const component of COMPONENTS) {
    const state = step[component];
    balances[component] = storageBalance({
      startM3: state.storageStartM3,
      endM3: state.storageEndM3,
      externalInM3: state.externalInM3,
      externalOutM3: state.externalOutM3,
      exchangeInM3: exchangeByComponent[component].inM3,
      exchangeOutM3: exchangeByComponent[component].outM3,
    }, tolerances);
  }

  balances.combined = storageBalance({
    startM3: step.surface.storageStartM3 + step.network.storageStartM3,
    endM3: step.surface.storageEndM3 + step.network.storageEndM3,
    externalInM3: step.surface.externalInM3 + step.network.externalInM3,
    externalOutM3: step.surface.externalOutM3 + step.network.externalOutM3,
    exchangeInM3: 0,
    exchangeOutM3: 0,
  }, tolerances);

  const report = {
    version: VERSION,
    time: Object.freeze(step.time),
    surface: Object.freeze(step.surface),
    network: Object.freeze(step.network),
    exchangeVolumesM3: Object.freeze(exchangeVolumesM3),
    exchanges: step.exchanges,
    balances: Object.freeze(balances),
    passed: Object.values(balances).every((balance) => balance.passed),
    scope: "Volume bookkeeping only; this report does not calculate inlet capture, pipe flow, surcharge, or surface hydraulics.",
  };
  return Object.freeze(report);
}

/** Reconcile an ordered series and verify adjacent state/time continuity. */
export function reconcileCoupledRun(inputs, options = {}) {
  if (!Array.isArray(inputs) || inputs.length === 0) {
    throw new TypeError("steps must be a non-empty array.");
  }
  const tolerances = resolveTolerances(options);
  const steps = inputs.map((step) => reconcileCoupledStep(step, tolerances));
  const discontinuities = [];

  for (let index = 1; index < steps.length; index += 1) {
    const previous = steps[index - 1];
    const current = steps[index];
    const timeGapSeconds = current.time.startSeconds - previous.time.endSeconds;
    if (Math.abs(timeGapSeconds) > tolerances.timeSeconds) {
      discontinuities.push(Object.freeze({
        index,
        kind: "time",
        residual: timeGapSeconds,
        tolerance: tolerances.timeSeconds,
      }));
    }
    for (const component of COMPONENTS) {
      const storageGapM3 = current[component].storageStartM3 - previous[component].storageEndM3;
      const scaleM3 = Math.max(1, current[component].storageStartM3 + previous[component].storageEndM3);
      const toleranceM3 = tolerances.absoluteVolumeM3 + tolerances.relativeVolume * scaleM3;
      if (Math.abs(storageGapM3) > toleranceM3) {
        discontinuities.push(Object.freeze({
          index,
          kind: `${component}-storage`,
          residual: storageGapM3,
          tolerance: toleranceM3,
        }));
      }
    }
  }

  const first = steps[0];
  const last = steps.at(-1);
  const totals = {
    surfaceExternalInM3: 0,
    surfaceExternalOutM3: 0,
    networkExternalInM3: 0,
    networkExternalOutM3: 0,
    surfaceToNetworkM3: 0,
    networkToSurfaceM3: 0,
  };
  for (const step of steps) {
    totals.surfaceExternalInM3 += step.surface.externalInM3;
    totals.surfaceExternalOutM3 += step.surface.externalOutM3;
    totals.networkExternalInM3 += step.network.externalInM3;
    totals.networkExternalOutM3 += step.network.externalOutM3;
    totals.surfaceToNetworkM3 += step.exchangeVolumesM3.surfaceToNetwork;
    totals.networkToSurfaceM3 += step.exchangeVolumesM3.networkToSurface;
  }

  const balances = {};
  for (const component of COMPONENTS) {
    const exchangeInM3 = component === "surface" ? totals.networkToSurfaceM3 : totals.surfaceToNetworkM3;
    const exchangeOutM3 = component === "surface" ? totals.surfaceToNetworkM3 : totals.networkToSurfaceM3;
    balances[component] = storageBalance({
      startM3: first[component].storageStartM3,
      endM3: last[component].storageEndM3,
      externalInM3: totals[`${component}ExternalInM3`],
      externalOutM3: totals[`${component}ExternalOutM3`],
      exchangeInM3,
      exchangeOutM3,
    }, tolerances);
  }
  balances.combined = storageBalance({
    startM3: first.surface.storageStartM3 + first.network.storageStartM3,
    endM3: last.surface.storageEndM3 + last.network.storageEndM3,
    externalInM3: totals.surfaceExternalInM3 + totals.networkExternalInM3,
    externalOutM3: totals.surfaceExternalOutM3 + totals.networkExternalOutM3,
    exchangeInM3: 0,
    exchangeOutM3: 0,
  }, tolerances);

  const passed = steps.every((step) => step.passed)
    && discontinuities.length === 0
    && Object.values(balances).every((balance) => balance.passed);
  return Object.freeze({
    version: VERSION,
    time: Object.freeze({ startSeconds: first.time.startSeconds, endSeconds: last.time.endSeconds }),
    stepCount: steps.length,
    steps: Object.freeze(steps),
    discontinuities: Object.freeze(discontinuities),
    totals: Object.freeze(totals),
    balances: Object.freeze(balances),
    passed,
    scope: "Volume bookkeeping only; this report does not calculate inlet capture, pipe flow, surcharge, or surface hydraulics.",
  });
}
