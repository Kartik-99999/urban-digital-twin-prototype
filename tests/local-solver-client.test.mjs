import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { localSolverOrigin, solveLocalPilotCase } from "../src/local-solver-client.js";
import { createSyntheticDrains, createSyntheticGrid } from "../src/model.js";
import { buildPilotSolverCase, buildPilotSolverCases } from "../src/pilot-solver-cases.js";
import { createRunManifest } from "../src/scenario.js";
import { jsonEqualWithin } from "../src/solver-cases.js";

const ORIGIN = "http://127.0.0.1:8787";
const localPage = new URL("http://127.0.0.1:4173");
const fixture = JSON.parse(await readFile(new URL(
  "../data/solver-results/anuga-pilot/baseline-150mm-3h-uniform.json", import.meta.url,
)));
const { solverCaseKey } = fixture;
const caseId = `live-${solverCaseKey.slice(7)}`;
const payloadBytes = Buffer.from(JSON.stringify({ ...fixture, caseId }));
const digest = (bytes) => "sha256:" + createHash("sha256").update(bytes).digest("hex");
const completed = {
  status: "complete",
  solverCaseKey,
  caseId,
  source: "computed",
  bytes: payloadBytes.length,
  sha256: digest(payloadBytes),
};
const testCase = { solverCaseKey, caseId, title: "Existing 150 mm fixture for protocol testing" };

test("local solver requires an explicit loopback origin from a local page", () => {
  assert.equal(localSolverOrigin(ORIGIN, localPage), ORIGIN);
  for (const rejected of [null, "/local", ORIGIN + "/cases", ORIGIN + "?a=b", ORIGIN + "#hash",
    "https://127.0.0.1:8787", "http://test@127.0.0.1:8787", "http://localhost:8787",
    "http://127.0.0.1.example.test:8787"]) {
    assert.equal(localSolverOrigin(rejected, localPage), null);
  }
  assert.equal(localSolverOrigin(ORIGIN, new URL("https://example.test")), null);
});

test("the shared case builder preserves every catalogued case and gives a 120 mm case its own identity", async () => {
  const catalogue = await buildPilotSolverCases();
  for (const item of catalogue) {
    const pinned = JSON.parse(await readFile(new URL(`../benchmarks/anuga/pilot-cases/${item.caseId}.json`, import.meta.url)));
    assert.ok(jsonEqualWithin(item, pinned));
  }
  const cells = createSyntheticGrid();
  const drains = createSyntheticDrains(false);
  const manifest = await createRunManifest({ scenarioName: "120 mm", rainfallMm: 120, durationHours: 3, drains });
  const live = await buildPilotSolverCase({ manifest, cells });
  const renamed = await buildPilotSolverCase({
    manifest: await createRunManifest({ scenarioName: "Same forcing", rainfallMm: 120, durationHours: 3, drains }), cells,
  });
  assert.equal(live.solverCaseKey, renamed.solverCaseKey);
  assert.equal(live.caseId, renamed.caseId);
  assert.equal(live.grid.gridFingerprint, catalogue[0].grid.gridFingerprint);
  assert.notEqual(live.solverCaseKey, catalogue[0].solverCaseKey);
  assert.equal(live.rainfall.intervals.reduce((sum, interval) => sum + interval.depthMm, 0), 120);
});

test("a live solve reports queued, running and verified download, with a distinct cache source", async (t) => {
  const progress = [];
  const requests = [];
  const states = [Response.json({ solverCaseKey, status: "queued" }, { status: 202 }),
    Response.json({ solverCaseKey, status: "running" }, { status: 202 }),
    Response.json(completed), new Response(payloadBytes),
    Response.json({ ...completed, source: "cache" }), new Response(payloadBytes)];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.headers["X-Urban-Twin-Solver"], "1");
    assert.equal(options.redirect, "error");
    requests.push([new URL(url).pathname, options.method]);
    return states.shift();
  });
  const fresh = await solveLocalPilotCase(ORIGIN, testCase, { onStatus: (state) => progress.push(state), pollIntervalMs: 0 });
  const cached = await solveLocalPilotCase(ORIGIN, testCase);
  assert.deepEqual(progress, ["queued", "running", "verifying"]);
  assert.equal(fresh.entry.source, "on-demand");
  assert.equal(cached.entry.source, "on-demand-cache");
  assert.equal(fresh.payload.solverCaseKey, solverCaseKey);
  assert.equal(fresh.entry.sha256, cached.entry.sha256);
  assert.deepEqual(requests, [
    ["/cases", "POST"], [`/cases/${solverCaseKey}`, "GET"], [`/cases/${solverCaseKey}`, "GET"],
    [`/cases/${solverCaseKey}/result`, "GET"], ["/cases", "POST"], [`/cases/${solverCaseKey}/result`, "GET"],
  ]);
});

test("case mismatch, worker failure, and changed result bytes cannot be published", async (t) => {
  const otherKey = "sha256:" + "1".repeat(64);
  const changed = Buffer.from(payloadBytes);
  changed[5] ^= 1;
  const states = [
    Response.json({ solverCaseKey: otherKey, status: "running" }, { status: 202 }),
    Response.json({ solverCaseKey, status: "failed", message: "Calculation timed out." }),
    Response.json(completed), new Response(changed),
    Response.json(completed), new Response(Buffer.concat([payloadBytes, Buffer.from("x")])),
  ];
  t.mock.method(globalThis, "fetch", async () => states.shift());
  await assert.rejects(solveLocalPilotCase(ORIGIN, testCase), /unexpected case identity/);
  await assert.rejects(solveLocalPilotCase(ORIGIN, testCase), /Calculation timed out/);
  await assert.rejects(solveLocalPilotCase(ORIGIN, testCase), /fingerprint/);
  await assert.rejects(solveLocalPilotCase(ORIGIN, testCase), /size limit/);
});

test("a superseded local calculation stops polling and never downloads a result", async (t) => {
  const controller = new AbortController();
  const request = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ solverCaseKey, status: "queued" }, { status: 202 }));
  await assert.rejects(solveLocalPilotCase(ORIGIN, testCase, {
    signal: controller.signal,
    onStatus: () => controller.abort(),
  }), { name: "AbortError" });
  assert.equal(request.mock.callCount(), 1);
});
