import test from "node:test";
import assert from "node:assert/strict";
import { STUDY, SYNTHETIC_ROAD_CORRIDORS, createSyntheticDrains, createSyntheticGrid } from "../src/model.js";
import { createWgs84EnuFrame } from "../src/geodesy.js";
import { runRainfallScenario } from "../src/scenario.js";
import { createSyntheticRenderResult } from "../src/simulation-result.js";
import { attestGeoJsonImportForSession, parseGeoJsonImport } from "../src/geospatial-import.js";
import { buildExcavationProfileDiagramData, screenExcavationWithContext } from "../src/excavation-screening.js";

const SHA = "sha256:" + "c".repeat(64);
const REVIEWED_AT = "2026-11-27T11:00:00.000Z";
const studyFrame = createWgs84EnuFrame({ longitudeDeg: STUDY.centerLon, latitudeDeg: STUDY.centerLat });

test("excavation screening detects synthetic building overlaps and setback proximity", () => {
  const building = { x: 15, y: 0, widthM: 10, lengthM: 10, heightM: 12 };
  const direct = screenExcavationWithContext(
    { x: 12, y: 0, widthM: 2, lengthM: 4, depthM: 1.5, angleDeg: 0 },
    { syntheticUtilities: [], syntheticBuildings: [building] },
  );
  assert.equal(direct.overallStatus, "potential-conflict");
  assert.equal(direct.syntheticBuildingProximity.direct.length, 1);

  const nearby = screenExcavationWithContext(
    { x: 7, y: 0, widthM: 1, lengthM: 4, depthM: 1.5, angleDeg: 0 },
    { syntheticUtilities: [], syntheticBuildings: [building] },
  );
  assert.equal(nearby.overallStatus, "nearby");
  assert.equal(nearby.syntheticBuildingProximity.nearby.length, 1);
});

test("excavation screening flags imported lines with declared or unknown accuracy buffers and unknown depths", () => {
  const start = studyFrame.groundToGeographic(-20, 4);
  const end = studyFrame.groundToGeographic(20, 4);
  const geojson = {
    type: "FeatureCollection",
    features: [{
      type: "Feature",
      properties: { name: "Imported storm pipe" },
      geometry: {
        type: "LineString",
        coordinates: [[start.longitudeDeg, start.latitudeDeg], [end.longitudeDeg, end.latitudeDeg]],
      },
    }],
  };

  // Unattested import must be rejected.
  const unreviewed = parseGeoJsonImport(JSON.stringify(geojson), {
    layerName: "Imported drain",
    sourceName: "Field note",
    assetCategory: "drainage",
    sourceContentSha256: SHA,
  });
  assert.throws(
    () => screenExcavationWithContext({ x: 0, y: 0, widthM: 2, lengthM: 2, depthM: 2 }, {
      syntheticUtilities: [],
      reviewedImports: [unreviewed],
    }),
    /attest local display authorization/,
  );

  // Unknown positionalAccuracyM applies default 5 m uncertainty buffer and flags depth unknown.
  const reviewedUnknownAcc = attestGeoJsonImportForSession(unreviewed, { authorized: true, reviewedAt: REVIEWED_AT });
  const flagged = screenExcavationWithContext(
    { x: 0, y: 0, widthM: 2, lengthM: 2, depthM: 2 },
    { syntheticUtilities: [], reviewedImports: [reviewedUnknownAcc] },
  );
  assert.equal(flagged.overallStatus, "horizontal-overlap-depth-unknown");
  assert.equal(flagged.importedLayerOverlaps.length, 1);
  assert.equal(flagged.importedLayerOverlaps[0].overlapType, "horizontal-uncertainty-buffer-overlap");
  assert.equal(flagged.importedLayerOverlaps[0].effectiveBufferM, 5);
  assert.equal(flagged.importedLayerOverlaps[0].depthKnown, false);
  assert.equal(flagged.uncertaintyIndicators.hasUnknownImportedAccuracy, true);
  assert.equal(flagged.uncertaintyIndicators.hasUnknownVerticalDepth, true);
});

test("excavation screening detects synthetic road corridor overlap, modeled water exposure, and profile diagram data", async () => {
  const cells = createSyntheticGrid();
  const run = await runRainfallScenario({
    scenarioName: "Excavation wet test",
    rainfallMm: 180,
    durationHours: 2,
    cells,
    drains: createSyntheticDrains(false),
  });
  const renderResult = createSyntheticRenderResult(run.output, run.manifest, { cells });

  const roadAndWetCut = { x: 18, y: -42, widthM: 2, lengthM: 12, depthM: 2.4, angleDeg: 0 };
  const screening = screenExcavationWithContext(roadAndWetCut, {
    syntheticRoadCorridors: SYNTHETIC_ROAD_CORRIDORS,
    simulationRenderResult: renderResult,
    frameIndex: renderResult.frames.length - 1,
  });

  assert.ok(screening.roadCorridorOverlaps.some((item) => item.id === "synthetic-corridor-s1"));
  assert.equal(screening.surfaceWaterExposure.available, true);
  assert.equal(screening.surfaceWaterExposure.runId, run.manifest.runId);
  assert.ok(screening.surfaceWaterExposure.wetCellCount > 0);
  assert.ok(screening.surfaceWaterExposure.peakWaterDepthM >= 0.004);
  assert.equal(screening.surfaceWaterExposure.dewateringAdvisory, true);

  const profile = buildExcavationProfileDiagramData(roadAndWetCut, screening);
  assert.equal(profile.trenchDepthM, 2.4);
  assert.equal(profile.trenchWidthM, 2);
  assert.ok(profile.maxProfileDepthM >= 4);
  assert.ok(profile.utilities.length >= 1);
  assert.equal(profile.waterExposure.dewateringAdvisory, true);
});
