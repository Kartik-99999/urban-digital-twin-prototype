import test from "node:test";
import assert from "node:assert/strict";
import { STUDY } from "../src/model.js";
import { createWgs84EnuFrame } from "../src/geodesy.js";
import { attestGeoJsonImportForSession, parseGeoJsonImport } from "../src/geospatial-import.js";
import { screenExcavationWithContext } from "../src/excavation-screening.js";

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
