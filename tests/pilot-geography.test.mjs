import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { webcrypto } from "node:crypto";
import { loadPilotStreetLayer } from "../src/pilot-geography.js";
import { attestGeoJsonImportForSession, GEOGRAPHIC_REFERENCE_ONLY, parseGeoJsonImport } from "../src/geospatial-import.js";
import { extractReviewedRoadCorridors } from "../src/consequence-engine.js";
import { screenExcavationWithContext } from "../src/excavation-screening.js";

if (!globalThis.crypto) globalThis.crypto = webcrypto;
const root = new URL("../data/chennai-streets/", import.meta.url);
const readBundled = async (url) => new Response(await readFile(url));

test("pinned Chennai roads match the version lock, cover the anchor, and await local review", async () => {
  const record = await loadPilotStreetLayer(readBundled);
  const lock = JSON.parse(await readFile(new URL("osm-versions.json", root), "utf8"));
  assert.equal(record.metadata.sourceContentSha256, `sha256:${lock.layerSha256}`);
  assert.equal(record.metadata.contentClass, GEOGRAPHIC_REFERENCE_ONLY);
  assert.equal(record.metadata.userAttestedAuthorized, false);
  assert.equal(record.metadata.positionalAccuracyM, null);
  assert.equal(record.metadata.sourceDate, null);
  assert.equal(record.featureCount, Object.keys(lock.ways).length);
  const [west, south, east, north] = record.metadata.spatialExtentWgs84;
  assert.ok(west >= lock.bbox[0] && south >= lock.bbox[1] && east <= lock.bbox[2] && north <= lock.bbox[3]);
  assert.ok(west < 80.265 && east > 80.265 && south < 13.075 && north > 13.075);
  for (const feature of record.geojson.features) {
    const { osm_way, osm_version } = feature.properties;
    assert.equal(osm_version, lock.ways[osm_way]);
    assert.ok(Object.keys(feature.properties).every((key) => ["osm_way", "osm_version", "name", "highway"].includes(key)));
  }
  assert.ok(record.geojson.features.some((f) => f.properties.name === "Pantheon Road"));
  assert.throws(() => extractReviewedRoadCorridors(record), /attest local display/);
  const reviewed = attestGeoJsonImportForSession(record, { authorized: true });
  assert.equal(extractReviewedRoadCorridors(reviewed).corridors.length, 0);
});

test("Chennai street review rejects unavailable or altered remote bytes", async () => {
  await assert.rejects(loadPilotStreetLayer(async () => new Response(null, { status: 404 })), /HTTP 404/);
  await assert.rejects(loadPilotStreetLayer(async () => new Response("{}")), /differs from its pinned SHA-256/);
});

test("manual file import preserves reference-only intent through consequence and excavation screening", () => {
  const text = JSON.stringify({ type: "FeatureCollection", contentClass: GEOGRAPHIC_REFERENCE_ONLY,
    features: [{ type: "Feature", properties: { tags: { highway: "residential" } },
      geometry: { type: "LineString", coordinates: [[80.265, 13.075], [80.26501, 13.075]] } }] });
  const record = parseGeoJsonImport(text, { assetCategory: "unclassified", sourceContentSha256: "sha256:" + "0".repeat(64) });
  const reviewed = attestGeoJsonImportForSession(record, { authorized: true });
  assert.equal(extractReviewedRoadCorridors(reviewed).corridors.length, 0);
  const result = screenExcavationWithContext({ x: 0, y: 0, widthM: 4, lengthM: 4, depthM: 1 }, { reviewedImports: [reviewed] });
  assert.equal(result.importedLayerOverlaps.length, 0);
});
