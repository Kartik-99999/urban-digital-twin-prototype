import test from "node:test";
import assert from "node:assert/strict";
import { STUDY } from "../src/model.js";
import { createWgs84EnuFrame } from "../src/geodesy.js";
import { attestGeoJsonImportForSession, parseGeoJsonImport } from "../src/geospatial-import.js";
import { buildPilotLocationIndex, searchPilotLocations } from "../src/spatial-search.js";

const SHA = "sha256:" + "d".repeat(64);
const REVIEWED_AT = "2026-11-27T11:30:00.000Z";
const studyFrame = createWgs84EnuFrame({ longitudeDeg: STUDY.centerLon, latitudeDeg: STUDY.centerLat });

test("spatial search indexes synthetic landmarks and reviewed imported features with clear provenance", () => {
  const pt = studyFrame.groundToGeographic(25, -15);
  const parsed = parseGeoJsonImport(JSON.stringify({
    type: "FeatureCollection",
    features: [{
      type: "Feature",
      properties: { name: "North Pumping Station" },
      geometry: { type: "Point", coordinates: [pt.longitudeDeg, pt.latitudeDeg] },
    }],
  }), {
    layerName: "Local notes",
    sourceName: "Field note",
    assetCategory: "drainage",
    sourceContentSha256: SHA,
  });
  const reviewed = attestGeoJsonImportForSession(parsed, { authorized: true, reviewedAt: REVIEWED_AT });

  const index = buildPilotLocationIndex({
    syntheticBuildings: [{ x: 10, y: 10, widthM: 12, lengthM: 12 }],
    reviewedImports: [reviewed],
  });

  const roadMatches = searchPilotLocations(index, "corridor s1");
  assert.equal(roadMatches.length, 1);
  assert.equal(roadMatches[0].provenanceStatus, "synthetic");
  assert.equal(roadMatches[0].northM, -42);

  const importMatches = searchPilotLocations(index, "pumping");
  assert.equal(importMatches.length, 1);
  assert.equal(importMatches[0].provenanceStatus, "unverified-user-import");
  assert.ok(Math.abs(importMatches[0].eastM - 25) < 1e-6);

  assert.deepEqual(searchPilotLocations(index, "   "), []);
});
