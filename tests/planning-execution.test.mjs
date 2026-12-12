import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { createPlanningExecution } from "../src/planning-execution.js";
import { isVerifiedSolverRunRecord } from "../src/solver-results.js";

const RESULT_DIR = new URL("../data/solver-results/anuga-pilot/", import.meta.url);
const CATALOG = {
  ...JSON.parse(await readFile(new URL("catalog.json", RESULT_DIR))),
  baseUrl: "http://127.0.0.1:4179/data/",
};
const PAGE = new URL("http://127.0.0.1:4179/");
const SOLVER = "http://127.0.0.1:8787";
const BLOCK = Object.freeze({ type: "derateSyntheticInletGroup", group: "central-crossing", blockedFraction: 1 });
const ADD = Object.freeze({ type: "addSyntheticInlet", eastM: 28, northM: -52, capacityM3s: 0.012 });

function intent(alternatives = [BLOCK], totalMm = 150) {
  return {
    version: 1, type: "compareSyntheticDrainage",
    rainfall: { totalMm, durationMinutes: 180, pattern: "uniform" },
    alternatives,
  };
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function catalogueWithFixtures(t, { tamperBaseline = false } = {}) {
  return t.mock.method(globalThis, "fetch", async (url) => {
    const parsed = new URL(url);
    assert.equal(parsed.origin, PAGE.origin);
    const file = parsed.pathname.split("/").at(-1);
    assert.ok(CATALOG.entries.some((entry) => entry.file === file));
    const bytes = await readFile(new URL(file, RESULT_DIR));
    if (tamperBaseline && file.startsWith("baseline")) bytes[17] ^= 1;
    return new Response(bytes);
  });
}

test("review resolves an immutable baseline, affected pilot cells and existing physical identities without a request", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => assert.fail("Review must not use the network."));
  let baselineIdentity = "run-selected-baseline";
  const planner = createPlanningExecution({
    getBaselineIdentity: () => baselineIdentity,
    getCatalog: () => assert.fail("Review must not read the catalogue."),
  });
  const draft = intent();
  const reviewed = await planner.review(draft);
  draft.rainfall.totalMm = 10;
  assert.equal(reviewed.baselineIdentity, "run-selected-baseline");
  assert.deepEqual(reviewed.intent.rainfall, { totalMm: 150, durationMinutes: 180, pattern: "uniform" });
  assert.deepEqual(reviewed.cases.map(({ id }) => id), ["baseline", "alternative-1"]);
  assert.deepEqual(
    reviewed.cases.map(({ solverCaseKey }) => solverCaseKey),
    CATALOG.entries.slice(0, 2).map(({ solverCaseKey }) => solverCaseKey),
  );
  assert.equal(reviewed.cases[1].affectedCells.length, 2);
  assert.ok(reviewed.cases[1].affectedCells.every(({ row, column, index }) => row * 32 + column === index));
  assert.equal(reviewed.cases[1].inputs.drainage.inlets.filter((item) => item.capacity_m3_per_s === 0).length, 2);
  assert.notEqual(reviewed.cases[0].browserRunId, reviewed.cases[1].browserRunId);
  assert.throws(() => { reviewed.cases[1].affectedCells[0].index = 0; }, TypeError);
  assert.throws(() => { reviewed.intent.rainfall.totalMm = 20; }, TypeError);
  await assert.rejects(planner.confirm({ ...reviewed }), /Review the current experiment/);
  baselineIdentity = "run-new-baseline";
  await assert.rejects(planner.confirm(reviewed), /Review the current experiment/);
  planner.invalidate();
  baselineIdentity = "run-selected-baseline";
  await assert.rejects(planner.confirm(reviewed), /Review the current experiment/);
  assert.equal(fetch.mock.callCount(), 0);
});

test("reject malformed inputs and alternatives with the same modeled cell capacities", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => assert.fail("Invalid inputs must not use the network."));
  const planner = createPlanningExecution();
  for (const inject of [
    { ...intent(), solverUrl: "https://outside.invalid" },
    { ...intent(), approval: true },
    { ...intent(), rainfall: { ...intent().rainfall, totalMm: NaN } },
    intent([{ ...ADD, eastM: 125 }]),
    intent([{ ...ADD, percent: 100 }]),
    intent([{ ...BLOCK, group: "municipal-sewer" }]),
  ]) await assert.rejects(planner.review(inject));
  await assert.rejects(planner.review(intent([ADD, { ...ADD, northM: -51 }])), /same modeled cell capacities/);
  const plan = await planner.review(intent([{ ...ADD, eastM: 28.123, capacityM3s: 0.012345678 }]));
  assert.equal(plan.cases[1].intervention.eastM, 28.1);
  assert.equal(plan.cases[1].intervention.capacityM3s, 0.012346);
  assert.equal(plan.cases[1].intervention.requested.eastM, 28.123);
  assert.equal(fetch.mock.callCount(), 0);
});

test("confirmation uses real catalogue bytes, binds lineage and exports deterministic evidence and Pareto facts", async (t) => {
  const fetch = catalogueWithFixtures(t);
  const planner = createPlanningExecution({ getCatalog: () => CATALOG });
  const progress = [];
  const reviewed = await planner.review(intent());
  assert.equal(fetch.mock.callCount(), 0);
  const result = await planner.confirm(reviewed, { onStatus: ({ status }) => progress.push(status) });
  assert.deepEqual(progress, ["approved", "verifying", "verified", "verifying", "verified"]);
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(result.status, "verified");
  const [base, alternate] = result.outcomes;
  assert.ok(isVerifiedSolverRunRecord(base.record) && isVerifiedSolverRunRecord(alternate.record));
  assert.equal(alternate.record.manifest.parentRunId, base.record.manifest.runId);
  assert.equal(alternate.comparison.status, "ready");
  assert.equal(alternate.comparison.depthThresholdM, 0.05);
  assert.equal(alternate.comparison.rows.length, 6);
  assert.deepEqual(alternate.comparison.probe.original, {
    eastM: -4, northM: -76, cellIndex: 207, timeSeconds: 10_800,
    depthM: base.record.renderResult.frames.at(-1).waterDepthM[207],
  });
  assert.ok(alternate.comparison.rows.every(({ original, proposed, delta }) => delta === proposed - original));
  assert.ok(result.evidence.pareto.nondominated.includes("baseline"));
  assert.deepEqual(result.evidence.pareto.objectives, ["storedVolumeM3", "affectedAreaM2", "finalProbeDepthM"]);
  const exported = JSON.parse(JSON.stringify(result.evidence));
  assert.equal(exported.approved.cases[1].solverCaseKey, alternate.record.manifest.solverCaseKey);
  assert.equal(exported.outcomes[1].result.resultSha256, alternate.record.renderResult.provenance.resultSha256);
  assert.equal(exported.outcomes[1].result.frames.timeSeconds.length, 37);
  assert.equal(exported.outcomes[1].result.producer.source, "precomputed");
  assert.equal(exported.outcomes[1].result.verification.checks.volumeLedgerCloses, true);
  assert.ok(!Object.hasOwn(exported.outcomes[1], "record"));
  await assert.rejects(planner.confirm(reviewed), /Review the current experiment/);
});

test("tampered bytes stop a failed baseline without comparisons or alternative execution", async (t) => {
  const fetch = catalogueWithFixtures(t, { tamperBaseline: true });
  const planner = createPlanningExecution({ getCatalog: () => CATALOG });
  const result = await planner.confirm(await planner.review(intent()));
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(result.status, "failed");
  assert.deepEqual(result.outcomes.map(({ status }) => status), ["failed", "not-run"]);
  assert.match(result.outcomes[0].reason, /fingerprint/);
  assert.ok(result.evidence.outcomes.every((item) => !Object.hasOwn(item, "result") && !Object.hasOwn(item, "comparison")));
  assert.equal(result.evidence.pareto, null);
});

test("one failed alternative leaves another verified comparison and withholds a full-set ranking", async (t) => {
  const fetch = catalogueWithFixtures(t);
  const planner = createPlanningExecution({ getCatalog: () => CATALOG, solverOrigin: "https://outside.invalid", pageLocation: PAGE });
  const result = await planner.confirm(await planner.review(intent([ADD, BLOCK])));
  assert.equal(result.status, "partial");
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(result.outcomes[1].status, "failed");
  assert.match(result.outcomes[1].reason, /opt-in loopback solver/);
  assert.equal(result.outcomes[2].comparison.status, "ready");
  assert.equal(result.evidence.pareto, null);
});

test("changing the current baseline while a loopback request is pending rejects the stale response", async (t) => {
  const { promise: posted, resolve: observePost } = deferred();
  const { promise: release, resolve: finishRequest } = deferred();
  let baseline = "run-selected";
  const planner = createPlanningExecution({
    solverOrigin: SOLVER, pageLocation: PAGE, getCatalog: () => null, getBaselineIdentity: () => baseline,
  });
  const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, SOLVER + "/cases");
    assert.equal(options.method, "POST");
    const input = JSON.parse(options.body);
    observePost(input);
    await release;
    return Response.json({ status: "queued", solverCaseKey: input.solverCaseKey }, { status: 202 });
  });
  const request = await planner.review(intent([ADD], 120));
  const watching = planner.confirm(request);
  const check = assert.rejects(watching, { name: "AbortError" });
  const submitted = await posted;
  assert.equal(submitted.solverCaseKey, request.cases[0].solverCaseKey);
  baseline = "run-changed";
  planner.invalidate();
  finishRequest();
  await check;
  assert.equal(fetch.mock.callCount(), 1);
});

test("stopping a shared catalogue wait permits a new review without awaiting the shared request", { timeout: 1_500 }, async (t) => {
  const { promise: waiting, resolve: catalogStarted } = deferred();
  const { promise: shared, resolve: releaseShared } = deferred();
  let attempts = 0;
  const planner = createPlanningExecution({ getCatalog: () => {
    attempts += 1;
    if (attempts > 1) return CATALOG;
    catalogStarted();
    return shared;
  } });
  const fetch = catalogueWithFixtures(t);
  const initial = planner.confirm(await planner.review(intent()));
  const stopped = assert.rejects(initial, { name: "AbortError" });
  await waiting;
  planner.invalidate();
  await stopped;

  const replacement = await planner.confirm(await planner.review(intent()));
  assert.equal(replacement.status, "verified");
  releaseShared(CATALOG);
  assert.equal(fetch.mock.callCount(), 2);
});

test("stopping observation aborts an in-flight catalogue result download", { timeout: 1_500 }, async (t) => {
  const { promise: waiting, resolve: downloadStarted } = deferred();
  const planner = createPlanningExecution({ getCatalog: () => CATALOG });
  const fetch = t.mock.method(globalThis, "fetch", async (url, { signal }) => {
    assert.match(url, /baseline-150mm/);
    downloadStarted(signal);
    await new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
    assert.fail("The stale result must never be delivered.");
  });
  const initial = planner.confirm(await planner.review(intent()));
  const stopped = assert.rejects(initial, { name: "AbortError" });
  const requestSignal = await waiting;
  planner.invalidate();
  await stopped;
  assert.equal(requestSignal.aborted, true);
  assert.equal(fetch.mock.callCount(), 1);
});

test("catalogue result download stops when a streamed body exceeds the declared bytes", async (t) => {
  let cancelled = false;
  const planner = createPlanningExecution({ getCatalog: () => CATALOG });
  const baselineEntry = CATALOG.entries[0];
  const oversized = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(baselineEntry.bytes));
      controller.enqueue(new Uint8Array(1));
    },
    cancel() { cancelled = true; },
  });
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(oversized, {
    headers: { "Content-Length": String(baselineEntry.bytes) },
  }));
  const result = await planner.confirm(await planner.review(intent()));
  assert.equal(result.status, "failed");
  assert.match(result.outcomes[0].reason, /exceeds its size limit/);
  assert.equal(cancelled, true);
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(result.outcomes.map(({ status }) => status), ["failed", "not-run"]);
});
