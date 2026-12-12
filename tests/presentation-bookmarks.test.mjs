import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { createSyntheticGrid, STUDY } from "../src/model.js";
import { buildPilotSolverCases } from "../src/pilot-solver-cases.js";
import {
  applyBookmarkCamera, captureBookmarkCamera, createPresentationBookmark, exportPresentationBookmarks,
  parsePresentationBookmarks, PRESENTATION_BOOKMARK_LIMITS, resolvePresentationBookmarkRun,
  validatePresentationBookmark,
} from "../src/presentation-bookmarks.js";
import { runRainfallScenario } from "../src/scenario.js";
import { createMatchedSolverRunRecord, createSolverRenderResult, parseVerifiedSolverPayload } from "../src/solver-results.js";

const camera = {
  longitudeDeg: STUDY.centerLon, latitudeDeg: STUDY.centerLat, ellipsoidHeightM: 410,
  headingDeg: 38, pitchDeg: -62, rollDeg: 7,
};
const draft = { id: "pilot-view", label: "  Pilot overview  ", context: { kind: "original-city" }, camera };
const digest = "sha256:" + "ab".repeat(32);
const resultReference = { resultSha256: digest, runId: "solver-" + digest.slice(7, 27), frameTimeSeconds: 900 };
const road = { kind: "road-exposure", ...resultReference, thresholdM: 0.1 };

test("versioned presentation collections round-trip and preserve the five reference shapes", () => {
  const contexts = [
    draft.context,
    { kind: "alternative-proposal", workspaceSha256: digest, branchId: "branch-2" },
    { kind: "drainage-intervention", ...resultReference },
    { kind: "flood-observation", ...resultReference },
    road,
  ];
  const entries = contexts.map((context, index) => createPresentationBookmark({ ...draft, id: `view-${index + 1}`, context }));
  const json = exportPresentationBookmarks(entries);
  const collection = parsePresentationBookmarks(json);
  assert.equal(collection.format, "urban-presentation-bookmarks");
  assert.equal(collection.version, 1);
  assert.deepEqual(collection.bookmarks, entries);
  assert.equal(collection.bookmarks[0].label, "Pilot overview");
  assert.deepEqual(collection.bookmarks.map(({ context }) => context), contexts);
  assert.equal(exportPresentationBookmarks(collection.bookmarks), json);
  assert.ok(Object.isFrozen(collection.bookmarks[0].camera));
});

test("malformed presentation envelopes, identities and camera poses are rejected", () => {
  for (const [key, value] of [
    ["longitudeDeg", STUDY.centerLon - 180], ["latitudeDeg", 91], ["longitudeDeg", STUDY.centerLon + 0.05],
    ["ellipsoidHeightM", 129], ["ellipsoidHeightM", 6001], ["headingDeg", Infinity], ["headingDeg", 361],
    ["pitchDeg", 0.01], ["pitchDeg", -91], ["rollDeg", -181], ["rollDeg", NaN],
  ]) assert.throws(() => createPresentationBookmark({ ...draft, camera: { ...camera, [key]: value } }), RangeError);
  assert.throws(() => createPresentationBookmark({ ...draft, camera: {
    ...camera, longitudeDeg: STUDY.centerLon - 180, latitudeDeg: -STUDY.centerLat,
  } }), /within the pilot area/);
  for (const context of [
    { ...draft.context, caseKey: digest },
    { kind: "alternative-proposal", workspaceSha256: digest, branchId: "branch-0" },
    { ...road, runId: "solver-123" }, { ...road, thresholdM: -1 }, { ...road, frameTimeSeconds: 301 },
  ]) assert.throws(() => createPresentationBookmark({ ...draft, context }));
  assert.throws(() => createPresentationBookmark({ ...draft, label: "Hidden\u202Emark" }), /plain bookmark label/);
  const entry = createPresentationBookmark(draft);
  assert.throws(() => validatePresentationBookmark({ ...entry, version: 2 }), /version/);
  assert.throws(() => exportPresentationBookmarks([entry, entry]), /unique/);
  const tooMany = Array.from({ length: PRESENTATION_BOOKMARK_LIMITS.maxEntries + 1 }, (_, index) => ({ ...entry, id: `view-${index}` }));
  assert.throws(() => exportPresentationBookmarks(tooMany), /up to twelve/);
  assert.throws(() => parsePresentationBookmarks("é".repeat(PRESENTATION_BOOKMARK_LIMITS.maxImportBytes)), /size limit/);
  assert.throws(() => parsePresentationBookmarks('{"format":"urban-presentation-bookmarks","version":2,"bookmarks":[]}'), /collection/);
});

test("Cesium receives fixed-frame geodetic coordinates and radian orientation", () => {
  const radians = (angle) => angle * Math.PI / 180;
  const captured = captureBookmarkCamera({
    positionCartographic: { longitude: radians(camera.longitudeDeg), latitude: radians(camera.latitudeDeg), height: camera.ellipsoidHeightM },
    heading: radians(-20), pitch: radians(camera.pitchDeg), roll: radians(353),
  });
  assert.equal(captured.headingDeg, 340);
  assert.ok(Math.abs(captured.rollDeg + 7) < 1e-10);
  const calls = [];
  const identity = {};
  const cesium = { Cartesian3: { fromDegrees: (...args) => args }, Matrix4: { IDENTITY: identity } };
  const viewerCamera = { cancelFlight: () => calls.push("cancel"), setView: (view) => calls.push(view) };
  const bookmark = createPresentationBookmark(draft);
  assert.equal(applyBookmarkCamera(viewerCamera, cesium, bookmark), true);
  assert.deepEqual(calls, ["cancel", {
    destination: [camera.longitudeDeg, camera.latitudeDeg, camera.ellipsoidHeightM],
    orientation: { heading: radians(38), pitch: radians(-62), roll: radians(7) },
    endTransform: identity,
  }]);
  assert.equal(captureBookmarkCamera(null), null);
  assert.equal(applyBookmarkCamera(null, null, bookmark), false);
});

test("verified pilot result and exact saved frames resolve through the existing provenance gate", async () => {
  const resultDir = new URL("../data/solver-results/anuga-pilot/", import.meta.url);
  const catalogue = JSON.parse(await readFile(new URL("catalog.json", resultDir)));
  const cases = await buildPilotSolverCases();
  const cells = createSyntheticGrid();
  async function load(index, baseline = null) {
    const pilot = cases[index];
    const entry = catalogue.entries.find(({ caseId }) => caseId === pilot.caseId);
    const payload = await parseVerifiedSolverPayload(await readFile(new URL(entry.file, resultDir)), entry);
    const browserRecord = await runRainfallScenario({
      cells, rainfallMm: 150, durationHours: 3, scenarioName: pilot.title,
      parentRunId: baseline?.manifest.model.producer.matchedBrowserRunId ?? null,
      drains: pilot.keyInputs.drainage.inlets.map(({ id, kind, local_position_m, capacity_m3_per_s, provenance }) => ({
        id, kind, x: local_position_m.east, y: local_position_m.north, capacityM3s: capacity_m3_per_s, provenance,
      })),
    });
    const renderResult = await createSolverRenderResult(payload, entry, { cells });
    return createMatchedSolverRunRecord({ payload, renderResult, browserRecord }, baseline);
  }
  const baseline = await load(0);
  const intervention = await load(1, baseline);
  function referenced(record, kind, frameTimeSeconds = 900) {
    const { runId } = record.manifest;
    const { resultSha256 } = record.renderResult.provenance;
    return createPresentationBookmark({ ...draft, context: { kind, runId, resultSha256, frameTimeSeconds } });
  }
  const flood = referenced(baseline, "flood-observation");
  const drainage = referenced(intervention, "drainage-intervention");
  assert.deepEqual(resolvePresentationBookmarkRun(flood, baseline), { status: "available", frameIndex: 3 });
  assert.deepEqual(resolvePresentationBookmarkRun(drainage, intervention), { status: "available", frameIndex: 3 });
  assert.match(resolvePresentationBookmarkRun(flood, { ...baseline }).reason, /verified result/);
  assert.match(resolvePresentationBookmarkRun(flood, intervention).reason, /verified result/);
  const wrongDigest = createPresentationBookmark({ ...draft, context: {
    ...flood.context, resultSha256: flood.context.resultSha256.slice(0, 27) + "0".repeat(44),
  } });
  assert.match(resolvePresentationBookmarkRun(wrongDigest, baseline).reason, /verified result/);
  assert.match(resolvePresentationBookmarkRun(referenced(baseline, "flood-observation", 43_200), baseline).reason, /saved frame/);
  assert.match(resolvePresentationBookmarkRun(referenced(baseline, "drainage-intervention"), baseline).reason, /drainage baseline/);
});
