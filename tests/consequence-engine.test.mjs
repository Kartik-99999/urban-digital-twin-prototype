import test from "node:test";
import assert from "node:assert/strict";
import { STUDY, SYNTHETIC_ROAD_CORRIDORS, createSyntheticDrains, createSyntheticGrid } from "../src/model.js";
import { createWgs84EnuFrame } from "../src/geodesy.js";
import { runRainfallScenario } from "../src/scenario.js";
import { createSyntheticRenderResult, sampleSimulationFieldAtLocal } from "../src/simulation-result.js";
import { attestGeoJsonImportForSession, parseGeoJsonImport } from "../src/geospatial-import.js";
import { parseOsmXmlImport } from "../src/osm-import.js";
import {
  CONSEQUENCE_GRAPH_FORMAT,
  CONSEQUENCE_GRAPH_VERSION,
  createConsequenceGraph,
  extractReviewedRoadCorridors,
} from "../src/consequence-engine.js";

const SHA = "sha256:" + "b".repeat(64);
const REVIEWED_AT = "2026-11-27T10:00:00.000Z";
const studyFrame = createWgs84EnuFrame({ longitudeDeg: STUDY.centerLon, latitudeDeg: STUDY.centerLat });

async function makeScenarioRuns({ rainfallMm = 200, durationHours = 2 } = {}) {
  const cells = createSyntheticGrid();
  const baseline = await runRainfallScenario({
    scenarioName: "Consequence baseline",
    rainfallMm,
    durationHours,
    cells,
    drains: createSyntheticDrains(false),
  });
  const branch = await runRainfallScenario({
    scenarioName: "Consequence branch",
    parentRunId: baseline.manifest.runId,
    rainfallMm,
    durationHours,
    cells,
    drains: createSyntheticDrains(true),
    changes: [{ type: "add_virtual_drains", count: 2, provenance_status: "synthetic" }],
  });
  return {
    cells,
    baseline,
    branch,
    baselineRenderResult: createSyntheticRenderResult(baseline.output, baseline.manifest, { cells }),
    branchRenderResult: createSyntheticRenderResult(branch.output, branch.manifest, { cells }),
  };
}

test("consequence graph distinguishes input, model output, derived geometry, conditional flags, and assumptions", async () => {
  const { baseline, baselineRenderResult } = await makeScenarioRuns({ rainfallMm: 250, durationHours: 2 });
  const graph = createConsequenceGraph({ baseline, baselineRenderResult });

  assert.equal(graph.format, CONSEQUENCE_GRAPH_FORMAT);
  assert.equal(graph.version, CONSEQUENCE_GRAPH_VERSION);
  assert.equal(graph.riskScoringDisabled, true);
  assert.equal(graph.corridorEvaluations.baseline.length, SYNTHETIC_ROAD_CORRIDORS.length);

  const categories = new Set(graph.nodes.map((node) => node.category));
  assert.deepEqual(
    [...categories].sort(),
    ["conditional-consequence", "derived-calculation", "direct-simulation-output", "unverified-assumption", "user-defined-change"],
  );

  // Verify every evaluated corridor's peak depth and peak coordinates match exact source-frame sampling.
  for (const evaluation of graph.corridorEvaluations.baseline) {
    assert.equal(evaluation.inSimulationGrid, true);
    assert.equal(evaluation.provenanceStatus, "synthetic");
    const sampled = sampleSimulationFieldAtLocal(
      baselineRenderResult,
      evaluation.peakFrameIndex,
      evaluation.peakLocationLocal.eastM,
      evaluation.peakLocationLocal.northM,
    );
    assert.equal(sampled.waterDepthM, evaluation.peakDepthM);
  }
  assert.ok(graph.corridorEvaluations.baseline.some((item) => item.screeningStatus !== "below-screening-threshold"));
});

test("branch consequence comparisons trace virtual drain effects without fabricating risk scores", async () => {
  const { baseline, branch, baselineRenderResult, branchRenderResult } = await makeScenarioRuns({ rainfallMm: 200, durationHours: 2 });
  const graph = createConsequenceGraph({ baseline, baselineRenderResult, branch, branchRenderResult });

  assert.equal(graph.branchRunId, branch.manifest.runId);
  assert.equal(graph.branchComparisons.length, SYNTHETIC_ROAD_CORRIDORS.length);
  for (const comparison of graph.branchComparisons) {
    assert.equal(comparison.peakDepthDeltaM, comparison.branchPeakDepthM - comparison.baselinePeakDepthM);
    assert.equal(comparison.disruptionLengthDeltaM, comparison.branchDisruptedLengthM - comparison.baselineDisruptedLengthM);
  }
  assert.ok(graph.edges.some((edge) => edge.relation === "alters-sink-capacity"));
  assert.ok(graph.edges.some((edge) => edge.relation === "conditional-screening-rule"));
});

test("reviewed OSM and GeoJSON road corridors remain unverified and outside-grid lines do not extrapolate", async () => {
  const inGridStart = studyFrame.groundToGeographic(-60, -42);
  const inGridEnd = studyFrame.groundToGeographic(60, -42);
  const outStart = studyFrame.groundToGeographic(400, 400);
  const outEnd = studyFrame.groundToGeographic(450, 400);

  const geojson = {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { name: "User Road Segment" },
        geometry: { type: "LineString", coordinates: [[inGridStart.longitudeDeg, inGridStart.latitudeDeg], [inGridEnd.longitudeDeg, inGridEnd.latitudeDeg]] },
      },
      {
        type: "Feature",
        properties: { name: "Distant Road" },
        geometry: { type: "LineString", coordinates: [[outStart.longitudeDeg, outStart.latitudeDeg], [outEnd.longitudeDeg, outEnd.latitudeDeg]] },
      },
    ],
  };
  const parsed = parseGeoJsonImport(JSON.stringify(geojson), {
    layerName: "Local roads",
    sourceName: "Field trace",
    assetCategory: "roads",
    sourceContentSha256: SHA,
  });
  assert.throws(() => extractReviewedRoadCorridors(parsed), /attest local display authorization/);
  const reviewed = attestGeoJsonImportForSession(parsed, { authorized: true, reviewedAt: REVIEWED_AT });
  const extracted = extractReviewedRoadCorridors(reviewed);
  assert.equal(extracted.summary.extracted, 2);

  const osmXml = `<?xml version="1.0" encoding="UTF-8"?>
<osm version="0.6">
  <node id="1" lat="${inGridStart.latitudeDeg}" lon="${inGridStart.longitudeDeg}"/>
  <node id="2" lat="${inGridEnd.latitudeDeg}" lon="${inGridEnd.longitudeDeg}"/>
  <way id="10"><nd ref="1"/><nd ref="2"/><tag k="highway" v="residential"/><tag k="name" v="Pilot Lane"/></way>
</osm>`;
  const osmReviewed = attestGeoJsonImportForSession(
    parseOsmXmlImport(osmXml, { sourceContentSha256: SHA }, "roads.osm"),
    { authorized: true, reviewedAt: REVIEWED_AT },
  );
  const osmCorridors = extractReviewedRoadCorridors(osmReviewed);
  assert.equal(osmCorridors.corridors.length, 1);
  assert.equal(osmCorridors.corridors[0].name, "Pilot Lane");

  const { baseline, baselineRenderResult } = await makeScenarioRuns({ rainfallMm: 150, durationHours: 2 });
  const graph = createConsequenceGraph({
    baseline,
    baselineRenderResult,
    syntheticCorridors: [],
    importedCorridors: [...extracted.corridors, ...osmCorridors.corridors],
  });
  assert.equal(graph.corridorEvaluations.baseline[0].provenanceStatus, "unverified-user-import");
  assert.equal(graph.corridorEvaluations.baseline[0].sourceContentSha256, SHA);
  assert.equal(graph.corridorEvaluations.baseline[1].screeningStatus, "outside-simulation-grid");
  assert.equal(graph.corridorEvaluations.baseline[1].peakDepthM, null);
});

test("consequence graph rejects mismatched run IDs and inverted depth thresholds", async () => {
  const { baseline, branch, baselineRenderResult, branchRenderResult } = await makeScenarioRuns();
  assert.throws(
    () => createConsequenceGraph({
      baseline,
      baselineRenderResult,
      thresholds: { cautionDepthM: 0.4, disruptionDepthM: 0.2 },
    }),
    /greater than or equal to cautionDepthM/,
  );

  const otherRun = await runRainfallScenario({
    scenarioName: "Other run",
    rainfallMm: 50,
    durationHours: 1,
    cells: createSyntheticGrid(),
    drains: createSyntheticDrains(false),
  });
  assert.throws(
    () => createConsequenceGraph({
      baseline: otherRun,
      baselineRenderResult,
    }),
    /does not match baseline\.manifest\.runId/,
  );

  const orphanBranch = { ...branch, manifest: { ...branch.manifest, parentRunId: "run-00000000000000000000" } };
  assert.throws(
    () => createConsequenceGraph({ baseline, baselineRenderResult, branch: orphanBranch, branchRenderResult }),
    /parentRunId does not match/,
  );
});

test("MapScene focusLocalArea centers target marker and inspects exact simulation cell", async () => {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevResizeObserver = globalThis.ResizeObserver;
  globalThis.window = {
    addEventListener() {},
    removeEventListener() {},
    devicePixelRatio: 1,
    matchMedia: () => ({ matches: false }),
  };
  globalThis.document = { addEventListener() {}, removeEventListener() {} };
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };

  try {
    const { MapScene } = await import("../src/map-scene.js");
    const noopContext = new Proxy({}, { get: () => () => {} });
    const inspected = [];
    const { baselineRenderResult } = await makeScenarioRuns({ rainfallMm: 150, durationHours: 2 });
    const scene = new MapScene({
      container: { clientWidth: 0, clientHeight: 0, style: {} },
      canvas: { hidden: true, clientWidth: 0, clientHeight: 0, getContext: () => noopContext, addEventListener() {} },
      errorBanner: { hidden: true, textContent: "" },
      grid: createSyntheticGrid(),
      onPick: () => {},
      onFieldInspect: (sample) => inspected.push(sample),
    });

    scene.setSimulationResult(baselineRenderResult);
    const target = scene.focusLocalArea({ eastM: -80, northM: -42, label: "Synthetic Corridor W1" });
    assert.deepEqual(target, { eastM: -80, northM: -42, label: "Synthetic Corridor W1" });
    assert.equal(inspected.at(-1).inBounds, true);
    assert.equal(inspected.at(-1).cellCenterEastM, -76);
    scene.destroy();
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.ResizeObserver = prevResizeObserver;
  }
});
