import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  assertReviewedGeoJsonImport,
  attestGeoJsonImportForSession,
  parseGeoJsonImport,
} from "../src/geospatial-import.js";

const collection = (features) => JSON.stringify({ type: "FeatureCollection", features });
const lineFeature = {
  type: "Feature",
  properties: { asset: "illustration" },
  geometry: { type: "LineString", coordinates: [[80.26, 13.07], [80.27, 13.08]] },
};

test("GeoJSON import preserves geometry while clearly marking provenance as unverified", () => {
  const parsed = parseGeoJsonImport(collection([lineFeature]), {
    sourceName: "Authorized test file",
    license: "Review required",
    sourceDate: "2025-02-28",
  }, "pipes.geojson");
  assert.equal(parsed.featureCount, 1);
  assert.equal(parsed.coordinateCount, 2);
  assert.equal(parsed.geojson.features[0].geometry.type, "LineString");
  assert.equal(parsed.metadata.verificationStatus, "unverified-user-import");
  assert.equal(parsed.metadata.metadataClaimsVerified, false);
  assert.equal(parsed.metadata.coordinateReferenceSystem, "OGC:CRS84");
  assert.deepEqual(parsed.metadata.geometryTypes, ["LineString"]);
  assert.deepEqual(parsed.metadata.spatialExtentWgs84, [80.26, 13.07, 80.27, 13.08]);
  assert.equal(parsed.metadata.accessReviewStatus, "pending-human-review");
  assert.equal(parsed.metadata.userAttestedAuthorized, false);
});

test("provenance review records user authorization without verifying source claims", () => {
  const source = collection([lineFeature]);
  const digest = createHash("sha256").update(source).digest("hex");
  const parsed = parseGeoJsonImport(source, {
    sourceName: "Municipal GIS export",
    sourceLocation: "Pilot ward · user supplied label",
    assetCategory: "drainage",
    positionalAccuracyM: "2.4",
    positionalAccuracyBasis: "Accuracy field in supplied metadata; unverified",
    extractionMethod: "direct-gis-export",
    sourceContentSha256: `sha256:${digest}`,
  }, "drainage.geojson");
  const reviewed = attestGeoJsonImportForSession(parsed, {
    authorized: true,
    reviewedAt: "2026-11-27T12:00:00.000Z",
  });

  assert.equal(reviewed.metadata.sourceDocument, "drainage.geojson");
  assert.equal(reviewed.metadata.assetCategory, "drainage");
  assert.equal(reviewed.metadata.positionalAccuracyM, 2.4);
  assert.equal(reviewed.metadata.userAttestedAuthorized, true);
  assert.equal(reviewed.metadata.accessReviewStatus, "user-attested-for-session-display");
  assert.equal(reviewed.metadata.humanReviewedAt, "2026-11-27T12:00:00.000Z");
  assert.equal(reviewed.metadata.verificationStatus, "unverified-user-import");
  assert.equal(reviewed.metadata.metadataClaimsVerified, false);
  assert.equal(parsed.metadata.userAttestedAuthorized, false);
  assert.equal(assertReviewedGeoJsonImport(reviewed), reviewed);
  assert.throws(() => assertReviewedGeoJsonImport(parsed), /attest local display authorization/);
  assert.throws(() => assertReviewedGeoJsonImport({
    ...reviewed,
    metadata: { ...reviewed.metadata, humanReviewedAt: "not-a-date" },
  }), /attest local display authorization/);
  assert.throws(() => attestGeoJsonImportForSession(parsed, { authorized: false }), /Confirm authorization/);
});

test("provenance import rejects invalid asset category, uncertainty, and content hashes", () => {
  const source = collection([lineFeature]);
  assert.throws(() => parseGeoJsonImport(source, { assetCategory: "unknown-network" }), /Asset category is unsupported/);
  assert.throws(() => parseGeoJsonImport(source, { positionalAccuracyM: -1 }), /positional accuracy/);
  assert.throws(() => parseGeoJsonImport(source, { sourceContentSha256: "sha256:BAD" }), /lowercase SHA-256/);
});

test("a layer cannot pass human review without an actual source fingerprint", () => {
  const parsed = parseGeoJsonImport(collection([lineFeature]));
  assert.throws(() => attestGeoJsonImportForSession(parsed, { authorized: true }), /SHA-256 fingerprint is required/);
});

test("GeoJSON import accepts supported geometries and no-CRS RFC 7946 coordinates", () => {
  const features = [
    { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [80.2, 13.1] } },
    { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [[[80.2, 13.1], [80.3, 13.1], [80.3, 13.2], [80.2, 13.1]]] } },
  ];
  const parsed = parseGeoJsonImport(collection(features));
  assert.equal(parsed.featureCount, 2);
});

test("GeoJSON declared EPSG:32644 is transformed to WGS84 and records the operation", () => {
  const source = JSON.stringify({
    type: "FeatureCollection",
    crs: { type: "name", properties: { name: "urn:ogc:def:crs:EPSG::32644" } },
    bbox: [419_000, 1_444_000, 421_000, 1_446_000],
    features: [{
      type: "Feature",
      id: "asset-1",
      bbox: [419_000, 1_444_000, 421_000, 1_446_000],
      properties: { asset: "synthetic test geometry" },
      geometry: { type: "Point", coordinates: [420_000, 1_445_000] },
    }, {
      type: "Feature",
      properties: {},
      geometry: { type: "LineString", coordinates: [[419_000, 1_444_000], [421_000, 1_446_000]] },
    }],
  });
  const parsed = parseGeoJsonImport(source, {}, "utm44-test.geojson");
  const point = parsed.geojson.features[0];
  const [longitude, latitude] = point.geometry.coordinates;

  assert.equal(parsed.metadata.sourceCoordinateReferenceSystem, "EPSG:32644");
  assert.equal(parsed.metadata.coordinateReferenceSystem, "OGC:CRS84");
  assert.match(parsed.metadata.coordinateTransformation, /EPSG:32644 to OGC:CRS84/);
  assert.equal(parsed.metadata.verticalReferenceSystem, "unknown");
  assert.equal(parsed.metadata.processingMethod, "geojson-utm44n-inverse-v1");
  assert.equal(parsed.metadata.verificationStatus, "unverified-user-import");
  assert.ok(longitude > 80.25 && longitude < 80.28);
  assert.ok(latitude > 13.05 && latitude < 13.09);
  assert.equal(point.id, "asset-1");
  assert.deepEqual(point.properties, { asset: "synthetic test geometry" });
  assert.equal("bbox" in parsed.geojson, false);
  assert.equal("bbox" in point, false);
  assert.deepEqual(parsed.metadata.spatialExtentWgs84, [
    parsed.geojson.features[1].geometry.coordinates[0][0],
    parsed.geojson.features[1].geometry.coordinates[0][1],
    parsed.geojson.features[1].geometry.coordinates[1][0],
    parsed.geojson.features[1].geometry.coordinates[1][1],
  ]);
});

test("projected GeoJSON rejects undeclared vertical coordinates and out-of-zone data", () => {
  const makeSource = (coordinates) => JSON.stringify({
    type: "Feature",
    crs: { type: "name", properties: { name: "EPSG:32644" } },
    properties: {},
    geometry: { type: "Point", coordinates },
  });
  assert.throws(() => parseGeoJsonImport(makeSource([420_000, 1_445_000, 12])), /2D easting\/northing/);
  assert.throws(() => parseGeoJsonImport(makeSource([850_000, 1_445_000])), /outside the northern area/);
  assert.throws(() => parseGeoJsonImport(JSON.stringify({
    type: "Feature",
    crs: { type: "name", properties: { name: "EPSG:32643" } },
    properties: {},
    geometry: { type: "Point", coordinates: [420_000, 1_445_000] },
  })), /explicitly declared EPSG:32644/);
});

test("GeoJSON import rejects unsupported CRS, out-of-range coordinates, and open polygon rings", () => {
  const unsupported = JSON.stringify({
    type: "FeatureCollection",
    crs: { type: "name", properties: { name: "EPSG:4326" } },
    features: [lineFeature],
  });
  assert.throws(() => parseGeoJsonImport(unsupported), /Only WGS84 longitude\/latitude/);
  assert.throws(() => parseGeoJsonImport(collection([{
    ...lineFeature,
    geometry: { type: "Point", coordinates: [280, 13] },
  }])), /outside WGS84/);
  assert.throws(() => parseGeoJsonImport(collection([{
    ...lineFeature,
    geometry: { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1]]] },
  }])), /must be closed/);
});

test("GeoJSON import rejects malformed dates and oversize inputs", () => {
  assert.throws(() => parseGeoJsonImport(collection([lineFeature]), { sourceDate: "2025-02-30" }), /real calendar date/);
  assert.throws(() => parseGeoJsonImport(" ".repeat(20_000_001)), /character import limit/);
});
