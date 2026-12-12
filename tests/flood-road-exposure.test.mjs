import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  compareFloodRoadRoutes, intersectRoadSegmentWithGrid, loadPilotRoadExposure,
} from "../src/flood-road-exposure.js";
import { createSyntheticDrains, createSyntheticGrid } from "../src/model.js";
import { runRainfallScenario } from "../src/scenario.js";
import {
  createMatchedSolverRunRecord, createSolverRenderResult, parseVerifiedSolverPayload,
} from "../src/solver-results.js";

const resultFolder = new URL("../data/solver-results/anuga-pilot/", import.meta.url);
const grid = { originEastM: 0, originNorthM: 0, cellSizeM: 8, columns: 2, rows: 2 };
const point = (eastM, northM) => ({ eastM, northM });
const fetchPinned = async (url) => new Response(await readFile(url));
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} differs from ${expected}`);

const record = await (async () => {
  const { entries: [entry] } = JSON.parse(await readFile(new URL("catalog.json", resultFolder)));
  const payload = await parseVerifiedSolverPayload(await readFile(new URL(entry.file, resultFolder)), entry);
  const cells = createSyntheticGrid();
  const browserRecord = await runRainfallScenario({
    scenarioName: "Synthetic road exposure baseline", rainfallMm: 150, durationHours: 3,
    rainfallPattern: "uniform", cells, drains: createSyntheticDrains(false),
  });
  const renderResult = await createSolverRenderResult(payload, entry, { cells });
  return createMatchedSolverRunRecord({ payload, renderResult, browserRecord });
})();
const study = await loadPilotRoadExposure(record, { frameIndex: 36, thresholdM: 0.2, fetchResource: fetchPinned });

test("clips road segments to model support and samples only positive-length cells", () => {
  const { sourceLengthM, modelled } = intersectRoadSegmentWithGrid(point(-8, -8), point(24, 24), grid);
  close(sourceLengthM, Math.hypot(32, 32));
  close(modelled.lengthM, Math.hypot(16, 16));
  assert.deepEqual(modelled.from, point(0, 0));
  assert.deepEqual(modelled.to, point(16, 16));
  assert.deepEqual(modelled.pieces.map(({ point: sample }) => sample), [point(4, 4), point(12, 12)]);
  assert.equal(modelled.fromIsSource, false);
  assert.equal(modelled.toIsSource, false);
  assert.equal(intersectRoadSegmentWithGrid(point(-4, 4), point(4, -4), grid).modelled, null);
  assert.equal(intersectRoadSegmentWithGrid(point(0, 0), point(0, 0), grid).modelled, null);
  assert.equal(intersectRoadSegmentWithGrid(point(-4, -1), point(4, -1), grid).modelled, null);
});

test("retains short crossed-cell intervals and stable grid-line samples", () => {
  const short = intersectRoadSegmentWithGrid(point(0, 7.99), point(16, 8.02), grid).modelled;
  assert.equal(short.pieces.length, 3);
  assert.ok(short.pieces[0].point.northM < 8 && short.pieces[1].point.northM > 8);
  close(short.pieces.reduce((sum, item) => sum + item.lengthM, 0), short.lengthM);
  const line = intersectRoadSegmentWithGrid(point(16, 8), point(0, 8), grid).modelled;
  assert.deepEqual(line.pieces.map(({ point: sample }) => sample), [point(12, 8), point(4, 8)]);
  assert.throws(() => intersectRoadSegmentWithGrid(point(Infinity, 0), point(16, 8), grid), TypeError);
  assert.throws(() => intersectRoadSegmentWithGrid(point(0, 0), point(16, 8), { ...grid, rows: 200 }), RangeError);
});

test("pins attributed road bytes and requires a real verified solver record and saved frame", async () => {
  assert.equal(study.provenance.geography.attribution, "© OpenStreetMap contributors");
  assert.match(study.provenance.geography.license, /ODbL/);
  assert.equal(study.provenance.solver.resultSha256, record.renderResult.provenance.resultSha256);
  assert.equal(study.provenance.solver.solverCaseKey, record.manifest.solverCaseKey);
  assert.equal(study.provenance.solver.timeSeconds, 10800);
  assert.ok(study.provenance.geography.sourceContentSha256.startsWith("sha256:"));
  await assert.rejects(loadPilotRoadExposure({ ...record }, { frameIndex: 36, thresholdM: 0.2, fetchResource: fetchPinned }), /verified/);
  await assert.rejects(loadPilotRoadExposure(record, { frameIndex: 37, thresholdM: 0.2, fetchResource: fetchPinned }), /saved/);
  await assert.rejects(loadPilotRoadExposure(record, { frameIndex: 36, thresholdM: NaN, fetchResource: fetchPinned }), /depth threshold/);
  await assert.rejects(loadPilotRoadExposure(record, {
    frameIndex: 36, thresholdM: 0.2, fetchResource: async () => new Response("{}"),
  }), /pinned SHA-256/);
});

test("binds road exposure to the actual saved cell field and distinguishes unmodelled length", () => {
  assert.equal(study.edges.length, 102);
  assert.equal(study.nodes.length, 91);
  assert.deepEqual(
    [study.coverage.modelled, study.coverage.partial, study.coverage["outside-model"]],
    [85, 10, 7],
  );
  assert.equal(study.edges.filter(({ exceedsThreshold }) => exceedsThreshold).length, 3);
  assert.ok(study.coverage.unmodelledLengthM > 48 && study.coverage.unmodelledLengthM < 49);
  for (const edge of study.edges) {
    close(edge.modelledLengthM + edge.unmodelledLengthM, edge.sourceLengthM);
    if (edge.coverage === "outside-model") {
      assert.equal(edge.maximumDepthM, null);
      assert.equal(edge.exceedsThreshold, null);
      assert.equal(edge.fromNodeId, undefined);
      continue;
    }
    close(edge.cells.reduce((total, cell) => total + cell.lengthM, 0), edge.modelledLengthM);
    for (const { cellIndex, depthM } of edge.cells) {
      assert.equal(depthM, record.renderResult.frames[36].waterDepthM[cellIndex]);
    }
    assert.equal(edge.maximumDepthM, Math.max(...edge.cells.map(({ depthM }) => depthM)));
  }
  const boundary = study.nodes.filter(({ kind }) => kind === "domain-boundary");
  assert.ok(boundary.length >= 10);
  assert.equal(new Set(boundary.map(({ id }) => id)).size, boundary.length);
});

test("finds a longer verified geometric route or reports disconnection in the same modeled coverage", () => {
  const fromNodeId = "b:way/1177893279:2:start";
  const toNodeId = "v:80.2649227,13.0745248";
  const routes = compareFloodRoadRoutes(study, { fromNodeId, toNodeId });
  assert.equal(routes.baseline.status, "connected");
  assert.equal(routes.constrained.status, "connected");
  close(routes.baseline.distanceM, 286.82352639854133);
  close(routes.constrained.distanceM, 344.75083779626226);
  assert.ok(routes.distanceDeltaM > 57 && routes.distanceDeltaM < 58);
  const byId = new Map(study.edges.map((edge) => [edge.id, edge]));
  assert.ok(routes.baseline.edgeIds.some((id) => byId.get(id).exceedsThreshold));
  assert.ok(routes.constrained.edgeIds.every((id) => byId.get(id).exceedsThreshold === false));

  const lost = compareFloodRoadRoutes(study, { fromNodeId, toNodeId: "v:80.2644322,13.074555" });
  assert.equal(lost.baseline.status, "connected");
  assert.equal(lost.constrained.status, "disconnected");
  assert.equal(lost.distanceDeltaM, null);

  const unknown = compareFloodRoadRoutes(study, { fromNodeId, toNodeId: "missing" });
  assert.equal(unknown.baseline.status, "unsupported-endpoint");
  assert.equal(unknown.constrained.distanceM, null);
  const navigableIds = new Set(study.nodes.map(({ id }) => id));
  const outside = study.edges.flatMap(({ source }) => [source.from.id, source.to.id])
    .find((id) => !navigableIds.has(id));
  assert.equal(compareFloodRoadRoutes(study, { fromNodeId, toNodeId: outside }).baseline.status, "outside-model");
  assert.throws(() => compareFloodRoadRoutes(study, { fromNodeId, toNodeId: {} }), TypeError);
  assert.throws(() => compareFloodRoadRoutes({ ...study }, { fromNodeId, toNodeId }), /verified road exposure/);
});

test("holds threshold equality and zero-depth cases distinct from uncontrolled route connectivity", async () => {
  const edge = study.edges.find(({ exceedsThreshold }) => exceedsThreshold);
  const sameThreshold = await loadPilotRoadExposure(record, { frameIndex: 36, thresholdM: edge.maximumDepthM, fetchResource: fetchPinned });
  assert.equal(sameThreshold.edges.find(({ id }) => id === edge.id).exceedsThreshold, false);
  const initial = await loadPilotRoadExposure(record, { frameIndex: 0, thresholdM: 0, fetchResource: fetchPinned });
  assert.ok(initial.edges.filter(({ coverage }) => coverage !== "outside-model").every(({ exceedsThreshold }) => exceedsThreshold === false));
  const route = compareFloodRoadRoutes(initial, { fromNodeId: edge.fromNodeId, toNodeId: edge.toNodeId });
  assert.deepEqual(route.baseline, route.constrained);
  assert.equal(route.distanceDeltaM, 0);
  assert.throws(() => { initial.edges[0].coverage = "different"; }, TypeError);
  assert.deepEqual(await loadPilotRoadExposure(record, { frameIndex: 36, thresholdM: 0.2, fetchResource: fetchPinned }), study);
});
